"""Tests for the ElevenLabs TTS client: cache, cap, fail-soft and no key leaks.

Every test injects a MockTransport, so no test here can reach the network.
"""

from __future__ import annotations

import asyncio
import json
import logging
from pathlib import Path

import httpx
import pytest
from app.core.config import Settings
from app.services.elevenlabs_tts import (
    OUTPUT_FORMAT,
    ElevenLabsTTS,
    cache_key,
    cache_path,
    looks_like_mp3,
)

API_KEY = "test-elevenlabs-key-never-log-1234567890"
MP3_BODY = b"ID3" + b"\x00" * 2048
VOICE = "test-voice"
MODEL = "test-model"


def settings(
    tmp_path: Path,
    *,
    api_key: str = API_KEY,
    max_calls: int = 80,
    voice_id: str = VOICE,
    model_id: str = MODEL,
) -> Settings:
    return Settings(
        app_env="local",
        auth_mode="dev",
        vision_mode="fixture",
        supabase_url="",
        supabase_service_role_key="",
        nvidia_api_key="",
        nvidia_model_id="",
        elevenlabs_api_key=api_key,
        elevenlabs_voice_id=voice_id,
        elevenlabs_model_id=model_id,
        voice_cache_dir=str(tmp_path / "cache"),
        elevenlabs_max_calls=max_calls,
    )


def mp3_transport(
    body: bytes = MP3_BODY, *, status: int = 200, raise_exc: Exception | None = None
) -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        if raise_exc is not None:
            raise raise_exc
        return httpx.Response(status, content=body)

    return httpx.MockTransport(handler)


@pytest.fixture(autouse=True)
def no_real_http(monkeypatch: pytest.MonkeyPatch) -> None:
    """Any AsyncClient without an injected transport is a test failure."""

    real = httpx.AsyncClient

    def guarded(*args: object, **kwargs: object) -> httpx.AsyncClient:
        if kwargs.get("transport") is None:
            raise AssertionError("real HTTP is not allowed in tests")
        return real(*args, **kwargs)  # type: ignore[return-value]

    monkeypatch.setattr(httpx, "AsyncClient", guarded)


def test_cache_miss_synthesizes_once_and_caches(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.url.path)
        return httpx.Response(200, content=MP3_BODY)

    transport = httpx.MockTransport(handler)
    client = ElevenLabsTTS(settings(tmp_path), transport=transport)

    async def scenario() -> None:
        first = await client.synthesize("Hold.")
        second = await client.synthesize("Hold.")
        assert first is not None and second is not None
        assert first == second
        assert first.is_file()
        assert first.read_bytes() == MP3_BODY

    with caplog.at_level(logging.DEBUG):
        asyncio.run(scenario())
    assert calls == [f"/v1/text-to-speech/{VOICE}"]
    assert client.calls_used() == 1
    assert json.loads((tmp_path / "cache" / "calls.json").read_text())["calls"] == 1


def test_request_uses_the_documented_url_headers_and_body(tmp_path: Path) -> None:
    seen: dict[str, object] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["headers"] = dict(request.headers)
        seen["json"] = json.loads(request.content)
        return httpx.Response(200, content=MP3_BODY)

    client = ElevenLabsTTS(settings(tmp_path), transport=httpx.MockTransport(handler))

    async def scenario() -> None:
        await client.synthesize("Hold.")

    asyncio.run(scenario())
    assert seen["url"] == (
        f"https://api.elevenlabs.io/v1/text-to-speech/{VOICE}?output_format={OUTPUT_FORMAT}"
    )
    assert str(seen["headers"]).lower().find("xi-api-key") >= 0  # header present
    assert API_KEY in str(seen["headers"])
    assert seen["json"] == {"text": "Hold.", "model_id": MODEL}


def test_cache_hit_makes_no_api_call(tmp_path: Path) -> None:
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append("call")
        return httpx.Response(200, content=MP3_BODY)

    client = ElevenLabsTTS(settings(tmp_path), transport=httpx.MockTransport(handler))
    path = asyncio.run(client.synthesize("Now lower slowly."))
    assert path is not None
    calls_before = len(calls)
    # A fresh client over the same cache directory must not call the API.
    other = ElevenLabsTTS(settings(tmp_path), transport=httpx.MockTransport(handler))
    assert asyncio.run(other.synthesize("Now lower slowly.")) == path
    assert len(calls) == calls_before == 1
    assert other.calls_used() == 1


def test_different_phrase_or_voice_has_a_different_cache_entry(tmp_path: Path) -> None:
    client = ElevenLabsTTS(settings(tmp_path), transport=mp3_transport())
    assert asyncio.run(client.synthesize("Hold.")) is not None
    assert asyncio.run(client.synthesize("Hold.")) is not None
    assert asyncio.run(client.synthesize("Rep 2")) is not None
    assert len(list((tmp_path / "cache").glob("*.mp3"))) == 2

    other_voice = ElevenLabsTTS(
        settings(tmp_path, voice_id="another-voice"), transport=mp3_transport()
    )
    assert asyncio.run(other_voice.synthesize("Hold.")) is not None
    assert len(list((tmp_path / "cache").glob("*.mp3"))) == 3


def test_cache_key_includes_text_voice_model_and_format() -> None:
    assert cache_key("Hold.", VOICE, MODEL, OUTPUT_FORMAT) != cache_key(
        "Hold.", VOICE, MODEL, "mp3_44100_64"
    )
    assert cache_key("Hold.", VOICE, MODEL, OUTPUT_FORMAT) != cache_key(
        "Hold", VOICE, MODEL, OUTPUT_FORMAT
    )
    assert cache_key("Hold.", VOICE, MODEL, OUTPUT_FORMAT) == cache_key(
        "Hold.", VOICE, MODEL, OUTPUT_FORMAT
    )
    assert cache_path("dir", "Hold.", VOICE, MODEL, OUTPUT_FORMAT).name == (
        cache_key("Hold.", VOICE, MODEL, OUTPUT_FORMAT) + ".mp3"
    )


def test_missing_key_never_calls_the_api(tmp_path: Path) -> None:
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append("call")
        return httpx.Response(200, content=MP3_BODY)

    client = ElevenLabsTTS(settings(tmp_path, api_key=""), transport=httpx.MockTransport(handler))
    assert asyncio.run(client.synthesize("Hold.")) is None
    assert calls == []
    assert client.calls_used() == 0
    assert not (tmp_path / "cache" / "calls.json").exists()


def test_http_error_fails_soft_and_still_counts_the_call(tmp_path: Path) -> None:
    client = ElevenLabsTTS(settings(tmp_path), transport=mp3_transport(status=500, body=b"nope"))
    assert asyncio.run(client.synthesize("Hold.")) is None
    assert client.calls_used() == 1
    assert not list((tmp_path / "cache").glob("*.mp3"))


def test_timeout_fails_soft(tmp_path: Path) -> None:
    client = ElevenLabsTTS(
        settings(tmp_path),
        transport=mp3_transport(
            raise_exc=httpx.ReadTimeout(
                "slow", request=httpx.Request("POST", "https://api.elevenlabs.io")
            )
        ),
    )
    assert asyncio.run(client.synthesize("Hold.")) is None
    assert client.calls_used() == 1


def test_non_mp3_body_is_not_cached_and_is_retried(tmp_path: Path) -> None:
    client = ElevenLabsTTS(settings(tmp_path), transport=mp3_transport(body=b"not audio at all"))
    assert asyncio.run(client.synthesize("Hold.")) is None
    assert not list((tmp_path / "cache").glob("*.mp3"))
    # A later good response is cached and only then counted once for that phrase.
    good = ElevenLabsTTS(settings(tmp_path), transport=mp3_transport(body=MP3_BODY))
    assert asyncio.run(good.synthesize("Hold.")) is not None
    assert asyncio.run(good.synthesize("Hold.")) is not None


def test_call_cap_is_enforced(tmp_path: Path) -> None:
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.url.path)
        return httpx.Response(200, content=MP3_BODY)

    client = ElevenLabsTTS(settings(tmp_path, max_calls=2), transport=httpx.MockTransport(handler))
    assert asyncio.run(client.synthesize("Hold.")) is not None
    assert asyncio.run(client.synthesize("Rep 2")) is not None
    assert asyncio.run(client.synthesize("Rep 3")) is None
    assert len(calls) == 2
    assert client.calls_used() == 2
    assert client.remaining_calls == 0


def test_cap_survives_a_process_restart_via_the_counter_file(tmp_path: Path) -> None:
    client = ElevenLabsTTS(settings(tmp_path, max_calls=1), transport=mp3_transport())
    assert asyncio.run(client.synthesize("Hold.")) is not None
    restarted = ElevenLabsTTS(settings(tmp_path, max_calls=1), transport=mp3_transport())
    assert asyncio.run(restarted.synthesize("Rep 2")) is None
    assert restarted.calls_used() == 1


def test_key_never_appears_in_logs(tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    client = ElevenLabsTTS(
        settings(tmp_path),
        transport=mp3_transport(status=500, body=b"error"),
    )
    with caplog.at_level(logging.DEBUG):
        assert asyncio.run(client.synthesize("Hold.")) is None
        assert asyncio.run(client.synthesize("Rep 2")) is None
    assert API_KEY not in caplog.text
    assert API_KEY not in (tmp_path / "cache" / "calls.json").read_text()


def test_key_never_appears_in_the_request_url(tmp_path: Path) -> None:
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(str(request.url))
        return httpx.Response(200, content=MP3_BODY)

    client = ElevenLabsTTS(settings(tmp_path), transport=httpx.MockTransport(handler))
    asyncio.run(client.synthesize("Hold."))
    assert API_KEY not in seen[0]
    assert VOICE in seen[0]


def test_looks_like_mp3() -> None:
    assert looks_like_mp3(b"ID3" + b"\x00" * 10)
    assert looks_like_mp3(b"\xff\xfb" + b"\x00" * 10)
    assert not looks_like_mp3(b"NOT-AUDIO")
    assert not looks_like_mp3(b"")


def test_counter_file_is_not_committed_or_sensitive(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    client = ElevenLabsTTS(settings(tmp_path), transport=mp3_transport())
    asyncio.run(client.synthesize("Hold."))
    counter = (tmp_path / "cache" / "calls.json").read_text()
    assert "calls" in counter
    assert API_KEY not in counter
    assert API_KEY not in caplog.text


@pytest.mark.parametrize("text", ["", "   "])
def test_empty_text_does_nothing(tmp_path: Path, text: str) -> None:
    client = ElevenLabsTTS(settings(tmp_path), transport=mp3_transport())
    assert asyncio.run(client.synthesize(text)) is None
    assert client.calls_used() == 0
