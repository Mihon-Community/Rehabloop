"""Off the frame path: synthesize cue audio without ever stalling the stream.

The WebSocket loop must keep receiving frames at the configured rate, so cue
synthesis runs as a background task. A finished cue is placed on a per-session
queue that the stream drains after each frame; until then the cue is held (the
audio is a cache hit on every repeat, so this is normally a few milliseconds).
"""

from __future__ import annotations

import asyncio
from pathlib import Path

from .elevenlabs_tts import ElevenLabsTTS
from .voice_guidance import VoiceCue


class VoiceCueDispatcher:
    def __init__(self, tts: ElevenLabsTTS | None) -> None:
        self._tts = tts
        self._queues: dict[str, asyncio.Queue[tuple[VoiceCue, Path | None]]] = {}

    def enqueue(self, session_id: str, cue: VoiceCue) -> None:
        tts = self._tts
        if tts is None:
            return
        self._queues.setdefault(session_id, asyncio.Queue())
        asyncio.create_task(self._speak(session_id, cue, tts))

    async def _speak(self, session_id: str, cue: VoiceCue, tts: ElevenLabsTTS) -> None:
        try:
            path = await tts.synthesize(cue.text)
        except Exception:  # noqa: BLE001 - synthesize() is fail-soft; belt and braces
            path = None
        queue = self._queues.get(session_id)
        if queue is not None:
            await queue.put((cue, path))

    def drain(self, session_id: str) -> list[tuple[VoiceCue, Path | None]]:
        queue = self._queues.get(session_id)
        if queue is None:
            return []
        ready: list[tuple[VoiceCue, Path | None]] = []
        while True:
            try:
                ready.append(queue.get_nowait())
            except asyncio.QueueEmpty:
                return ready

    def forget(self, session_id: str) -> None:
        self._queues.pop(session_id, None)
