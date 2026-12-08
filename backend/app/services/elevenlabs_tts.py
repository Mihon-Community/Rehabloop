"""Fail-soft ElevenLabs text-to-speech for the fixed voice-cue whitelist.

Only fixed whitelisted phrases ever reach the provider: frames, keypoints,
session identifiers and any other session data are not part of the request
surface. Synthesis is cached on disk keyed by the phrase and voice settings, so
a phrase is synthesized at most once, ever. Everything failure-shaped (no key,
HTTP error, timeout, non-audio body, call cap) degrades to "no audio" and the
caller still sends the cue text to the clinician.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import threading
from collections.abc import Mapping
from datetime import UTC, datetime
from pathlib import Path

import httpx

from ..core.config import Settings

_logger = logging.getLogger(__name__)

ELEVENLABS_TTS_URL = "https://api.elevenlabs.io/v1/text-to-speech/{voice_id}"
OUTPUT_FORMAT = "mp3_44100_128"
DEFAULT_VOICE_ID = "JBFqnCBsd6RMkjVDRZzb"
DEFAULT_MODEL_ID = "eleven_multilingual_v2"
REQUEST_TIMEOUT = httpx.Timeout(connect=5.0, read=20.0, write=10.0, pool=5.0)
MIN_AUDIO_BYTES = 1024


def resolve_voice_ids(settings: Settings) -> tuple[str, str]:
    """Voice and model ids, falling back to the documented defaults when the
    operator left them empty in the environment."""
    return (
        settings.elevenlabs_voice_id or DEFAULT_VOICE_ID,
        settings.elevenlabs_model_id or DEFAULT_MODEL_ID,
    )


def cache_key(text: str, voice_id: str, model_id: str, output_format: str) -> str:
    """Deterministic cache key for a phrase and its synthesis settings."""
    raw = f"{text}|{voice_id}|{model_id}|{output_format}".encode()
    return hashlib.sha256(raw).hexdigest()


def cache_path(
    cache_dir: str | Path,
    text: str,
    voice_id: str,
    model_id: str,
    output_format: str = OUTPUT_FORMAT,
) -> Path:
    return Path(cache_dir) / f"{cache_key(text, voice_id, model_id, output_format)}.mp3"


def looks_like_mp3(data: bytes) -> bool:
    """ID3 tag or an MPEG audio frame sync at the start of the body."""
    if data[:3] == b"ID3":
        return True
    return len(data) >= 2 and data[0] == 0xFF and (data[1] & 0xE0) == 0xE0


class ElevenLabsTTS:
    """Async client with a disk cache, a hard call cap and fail-soft errors."""

    def __init__(
        self,
        settings: Settings,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        counter_path: str | Path | None = None,
    ) -> None:
        self._settings = settings
        self._transport = transport
        self._cache_dir = Path(settings.voice_cache_dir)
        self._counter_path = Path(counter_path) if counter_path else self._cache_dir / "calls.json"
        self._lock = threading.Lock()

    # -- public ------------------------------------------------------------

    @property
    def voice_id(self) -> str:
        return resolve_voice_ids(self._settings)[0]

    @property
    def model_id(self) -> str:
        return resolve_voice_ids(self._settings)[1]

    def cached_path(self, text: str) -> Path:
        return cache_path(self._cache_dir, text, self.voice_id, self.model_id, OUTPUT_FORMAT)

    def is_cached(self, text: str) -> bool:
        path = self.cached_path(text)
        return path.is_file() and path.stat().st_size >= MIN_AUDIO_BYTES

    def calls_used(self) -> int:
        """Real API calls made so far, read from the small local counter file."""
        try:
            raw = json.loads(self._counter_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return 0
        value = raw.get("calls") if isinstance(raw, Mapping) else None
        return value if isinstance(value, int) and value >= 0 else 0

    @property
    def remaining_calls(self) -> int:
        return max(0, self._settings.elevenlabs_max_calls - self.calls_used())

    async def synthesize(self, text: str) -> Path | None:
        """Return the cached-or-new audio path, or None when there is no audio.

        Never raises: a missing key, an HTTP error, a timeout, a non-MP3 body or
        an exhausted call cap all mean "no audio this time", and the caller
        sends the cue text with ``audio_url`` null.
        """
        if not text.strip():
            return None
        if not self._settings.elevenlabs_api_key.get_secret_value():
            _logger.info("ElevenLabs key not configured; voice cues are text only")
            return None

        path = self.cached_path(text)
        if path.is_file() and path.stat().st_size >= MIN_AUDIO_BYTES:
            return path

        if self.calls_used() >= self._settings.elevenlabs_max_calls:
            _logger.warning(
                "ElevenLabs call cap reached (%d/%d); cues continue as text only",
                self.calls_used(),
                self._settings.elevenlabs_max_calls,
            )
            return None

        # Count the attempt before the request so a failed call still consumes
        # budget: it was a real call to the provider.
        self._bump_calls()
        try:
            data = await self._request(text)
        except Exception as exc:  # noqa: BLE001 - fail soft, never break the stream
            _logger.warning(
                "ElevenLabs synthesis failed (%s); cue continues as text only",
                type(exc).__name__,
            )
            return None

        if not looks_like_mp3(data):
            _logger.warning("ElevenLabs returned a body that is not MP3; not caching it")
            return None
        if len(data) < MIN_AUDIO_BYTES:
            _logger.warning("ElevenLabs returned an audio body that is too small")
            return None
        self._write(path, data)
        return path

    # -- internals ---------------------------------------------------------

    async def _request(self, text: str) -> bytes:
        url = f"{ELEVENLABS_TTS_URL.format(voice_id=self.voice_id)}?output_format={OUTPUT_FORMAT}"
        async with httpx.AsyncClient(timeout=REQUEST_TIMEOUT, transport=self._transport) as client:
            response = await client.post(
                url,
                headers={"xi-api-key": self._settings.elevenlabs_api_key.get_secret_value()},
                json={"text": text, "model_id": self.model_id},
            )
            response.raise_for_status()
            return response.content

    def _bump_calls(self) -> None:
        self._counter_path.parent.mkdir(parents=True, exist_ok=True)
        with self._lock:
            used = self.calls_used() + 1
            temporary = self._counter_path.with_suffix(".tmp")
            temporary.write_text(
                json.dumps(
                    {
                        "calls": used,
                        "updated_at": datetime.now(UTC).isoformat(),
                    }
                )
                + "\n",
                encoding="utf-8",
            )
            os.replace(temporary, self._counter_path)

    def _write(self, path: Path, data: bytes) -> Path:
        path.parent.mkdir(parents=True, exist_ok=True)
        # Write-then-rename so a reader never sees a half-written file.
        temporary = path.with_suffix(".tmp")
        temporary.write_bytes(data)
        os.replace(temporary, path)
        return path
