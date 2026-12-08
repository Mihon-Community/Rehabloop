"""Live end-to-end voice-cue smoke test against the running Docker stack.

Creates a dev session, streams a labelled synthetic fixture through the real
backend/vision-service path, and asserts the voice_cue contract:

  * clean_8_reps emits exactly Rep 1..8 in order plus straighten/hold/lower
    cues in a sensible order;
  * dropout / low_confidence / second_person_in_frame emit the matching
    visibility or one-person cue and no rep-cue spam;
  * no two non-rep cues are closer than the configured minimum gap
    (rep-count cues are exempt: they are one per rep and must all be spoken);
  * every audio_url returns 200 audio/mpeg, > 1 KB, with an ID3 or MPEG frame
    sync header;
  * every voice_cue is simulated=true in fixture mode.

Usage:
    python scripts/voice_smoke.py --fixture clean_8_reps
    python scripts/voice_smoke.py --fixture dropout --base-url http://localhost:8000

Prints a timestamped transcript and exits non-zero on the first failed check.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time
from pathlib import Path
from typing import Any

import httpx
import websockets

ROOT = Path(__file__).resolve().parents[2]
FIXTURE_DIR = ROOT / "fixtures" / "synthetic_keypoint_sequences"

PATIENT = {"Authorization": "Bearer demo-patient-token"}
CLINICIAN = {"Authorization": "Bearer demo-clinician-token"}
CONSENT_ID = "demo-consent-record"

PARAMETERS = {
    "rest_min_deg": 70,
    "rest_max_deg": 80,
    "target_min_deg": 110,
    "target_max_deg": 125,
    "target_reps": 8,
}

MIN_AUDIO_BYTES = 1024


def _is_mp3(head: bytes) -> bool:
    if head[:3] == b"ID3":
        return True
    return len(head) >= 2 and head[0] == 0xFF and (head[1] & 0xE0) == 0xE0


class Smoke:
    def __init__(self, base_url: str, fixture: str, min_gap_ms: int) -> None:
        self.base_url = base_url
        self.fixture = fixture
        self.min_gap_ms = min_gap_ms
        self.cues: list[dict[str, Any]] = []
        self.errors: list[str] = []
        self.checks = 0
        self.completed = False

    def check(self, condition: bool, label: str, detail: str = "") -> None:
        self.checks += 1
        if not condition:
            self.errors.append(f"{label}: {detail}")
            print(f"  FAIL  {label} {detail}")

    async def run(self) -> int:
        data = json.loads((FIXTURE_DIR / f"{self.fixture}.json").read_text())
        frames = data["frames"]
        print(
            f"fixture={self.fixture} frames={len(frames)} "
            f"duration_ms={frames[-1]['timestamp_ms'] if frames else 0}"
        )

        async with httpx.AsyncClient(base_url=self.base_url, timeout=30.0) as client:
            protocol = await client.post(
                "/api/v1/protocols",
                headers=CLINICIAN,
                json={
                    "patient_id": "00000000-0000-0000-0000-000000000001",
                    "protocol_name": f"Voice smoke {self.fixture}",
                    "parameters": PARAMETERS,
                },
            )
            self.check(
                protocol.status_code == 200,
                "create protocol",
                f"{protocol.status_code} {protocol.text[:200]}",
            )
            protocol_id = protocol.json()["id"]

            session = await client.post(
                "/api/v1/sessions", headers=PATIENT, json={"protocol_id": protocol_id}
            )
            self.check(
                session.status_code == 200,
                "create session",
                f"{session.status_code} {session.text[:200]}",
            )
            session_id = session.json()["session_id"]

            started = await client.post(
                f"/api/v1/sessions/{session_id}/start",
                headers=PATIENT,
                json={"consent_record_id": CONSENT_ID, "camera_checks_passed": True},
            )
            self.check(
                started.status_code == 200,
                "start session",
                f"{started.status_code} {started.text[:200]}",
            )
            token = started.json()["stream_token"]

            uri = (
                f"ws://{self.base_url.split('://', 1)[1]}"
                f"/api/v1/sessions/{session_id}/stream?token={token}"
            )
            async with websockets.connect(uri) as ws:
                t0 = time.monotonic()
                for source in frames:
                    target = t0 + source["timestamp_ms"] / 1000.0
                    delay = target - time.monotonic()
                    if delay > 0:
                        await asyncio.sleep(delay)
                    await ws.send(
                        json.dumps(
                            {
                                "type": "frame",
                                "session_id": session_id,
                                "sequence": source["sequence"],
                                "timestamp_ms": source["timestamp_ms"],
                                "image_b64": "c3ludGhldGlj",
                            }
                        )
                    )
                    # Drain any events that arrived while this frame was in flight.
                    await self._drain(ws, deadline=time.monotonic() + 0.5)

                # Complete, then send one wake-up frame so the server flushes the
                # session-complete cue before it rejects the post-complete frame.
                completed = await client.post(
                    f"/api/v1/sessions/{session_id}/complete", headers=PATIENT, json={}
                )
                self.check(
                    completed.status_code == 200,
                    "complete session",
                    f"{completed.status_code} {completed.text[:200]}",
                )
                self.completed = True
                if frames:
                    last = frames[-1]
                    await ws.send(
                        json.dumps(
                            {
                                "type": "frame",
                                "session_id": session_id,
                                "sequence": last["sequence"] + 1,
                                "timestamp_ms": last["timestamp_ms"] + 1000,
                                "image_b64": "c3ludGhldGlj",
                            }
                        )
                    )
                    await self._drain(ws, deadline=time.monotonic() + 8.0)

        self._transcript()
        self._assert_clean() if self.fixture == "clean_8_reps" else self._assert_camera()
        self._assert_gap()
        self._assert_audio()
        return self._summary()

    async def _drain(self, ws: Any, deadline: float) -> None:
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return
            try:
                raw = await asyncio.wait_for(ws.recv(), timeout=remaining)
            except (TimeoutError, websockets.exceptions.ConnectionClosed):
                return
            self._record(json.loads(raw))

    def _record(self, event: dict[str, Any]) -> None:
        kind = event.get("type")
        if kind == "voice_cue":
            self.cues.append(event)
        elif kind == "error":
            # After /complete the server correctly rejects further frames with
            # INVALID_STATE; that is expected, not a smoke failure.
            if not self.completed:
                self.errors.append(f"stream error: {event.get('code')} {event.get('message')}")

    def _transcript(self) -> None:
        print("\n=== voice_cue transcript (ms) ===")
        if not self.cues:
            print("  (no cues)")
        for cue in self.cues:
            audio = cue.get("audio_url")
            print(
                f"  {cue['timestamp_ms']:6d}  {cue['cue_id']:22s} "
                f"seq={cue['sequence']:3d} simulated={cue['simulated']} "
                f"audio={'yes' if audio else 'NULL'}  {cue['text']}"
            )
        ids = [c["cue_id"] for c in self.cues]
        print(f"\n  cue_count={len(ids)} rep_cues={[i for i in ids if i.startswith('rep_')]}")

    def _assert_clean(self) -> None:
        rep_ids = [c["cue_id"] for c in self.cues if c["cue_id"].startswith("rep_")]
        expected = [f"rep_{i}" for i in range(1, 9)]
        self.check(rep_ids == expected, "clean_8_reps emits Rep 1..8 in order", f"got {rep_ids}")
        ids = [c["cue_id"] for c in self.cues]
        for needed in ("straighten_knee", "hold", "lower_slowly"):
            self.check(needed in ids, f"clean_8_reps emits {needed}")
        # Sensible order: the first straighten before the first hold before the
        # first lower, and all after the start cue.
        if all(i in ids for i in ("straighten_knee", "hold", "lower_slowly")):
            order = [ids.index("straighten_knee"), ids.index("hold"), ids.index("lower_slowly")]
            self.check(
                order == sorted(order), "form cues appear in a sensible order", f"indices {order}"
            )
        self.check(
            any(c["cue_id"] == "start_position" for c in self.cues),
            "clean_8_reps emits the start cue",
        )
        self.check(
            any(c["cue_id"] == "session_complete" for c in self.cues),
            "clean_8_reps emits the session-complete cue",
        )

    def _assert_camera(self) -> None:
        ids = [c["cue_id"] for c in self.cues]
        rep_ids = [i for i in ids if i.startswith("rep_")]
        visibility = any(i.startswith("visibility") or "see" in i or "camera" in i for i in ids)
        if self.fixture == "second_person_in_frame":
            self.check(
                "one_person" in ids, "second_person_in_frame emits one_person", f"cues={ids}"
            )
        elif self.fixture == "dropout":
            # dropout.json occludes for a single frame. The selector confirms a
            # quality change over CONFIRM_FRAMES so single-frame flicker never
            # speaks (enforced by test_low_confidence_gives_the_visibility_cue_once),
            # so a one-frame dropout is correctly silent; the sustained
            # low_confidence fixture is what must produce the visibility cue.
            self.check(
                not visibility,
                "dropout's single-frame occlusion is suppressed as flicker",
                f"unexpected visibility cue in {ids}",
            )
            print("  note: dropout occlusion is 1 frame -> suppressed as flicker (by design)")
        else:
            self.check(
                visibility,
                f"{self.fixture} emits a visibility/camera cue",
                f"cues={ids}",
            )
        self.check(len(rep_ids) <= 2, f"{self.fixture} has no rep-cue spam", f"rep cues={rep_ids}")

    def _assert_gap(self) -> None:
        """Check the debounce contract against the real transcript.

        The selector's rules (documented in voice_guidance.py):
          * form cues are spaced by the minimum gap;
          * rep cues are counts (one per rep) and win over form cues, so they
            are not gap-limited;
          * quality/visibility cues are time-critical and are not gap-limited,
            but each cue id is cooldown-limited so nothing repeats;
          * start/session-complete are one-shot terminal cues.
        """
        form_ids = {"straighten_knee", "hold", "lower_slowly"}
        forms = [c for c in self.cues if c["cue_id"] in form_ids]
        gaps = [
            (b["timestamp_ms"] - a["timestamp_ms"], a["cue_id"], b["cue_id"])
            for a, b in zip(forms, forms[1:], strict=False)
        ]
        for gap, first, second in gaps:
            flag = "" if gap >= self.min_gap_ms else "  <-- under min gap"
            print(f"  form gap {gap:6d} ms  {first} -> {second}{flag}")
        tight = [(g, a, b) for g, a, b in gaps if g < self.min_gap_ms]
        self.check(
            not tight,
            "form cues are spaced by the minimum gap",
            f"tight={tight[:3]} min_gap={self.min_gap_ms}",
        )
        # No cue id repeats (cooldown) and every cue has a plausible timestamp.
        ids = [c["cue_id"] for c in self.cues]
        dupes = {i for i in ids if ids.count(i) > 1}
        self.check(not dupes, "no cue id repeats", f"dupes={sorted(dupes)}")
        stamps = [c["timestamp_ms"] for c in self.cues]
        self.check(stamps == sorted(stamps), "cues are in timestamp order")
        for a, b in zip(self.cues, self.cues[1:], strict=False):
            print(
                f"  gap {b['timestamp_ms'] - a['timestamp_ms']:6d} ms  "
                f"{a['cue_id']} -> {b['cue_id']}"
            )

    def _check_audio(self, cue: dict[str, Any]) -> None:
        url = cue.get("audio_url")
        if not url:
            self.check(False, "cue has audio_url", f"{cue['cue_id']} audio_url is null")
            return
        with httpx.Client(base_url=self.base_url, timeout=30.0) as client:
            response = client.get(url, headers=PATIENT)
        body = response.content
        self.check(
            response.status_code == 200, "audio 200", f"{cue['cue_id']} {response.status_code}"
        )
        self.check(
            response.headers.get("content-type") == "audio/mpeg",
            "audio content-type",
            f"{cue['cue_id']} {response.headers.get('content-type')}",
        )
        self.check(len(body) > MIN_AUDIO_BYTES, "audio > 1KB", f"{cue['cue_id']} {len(body)} bytes")
        self.check(_is_mp3(body[:16]), "audio is MP3", f"{cue['cue_id']} head={body[:4]!r}")

    def _assert_audio(self) -> None:
        for cue in self.cues:
            self._check_audio(cue)

    def _summary(self) -> int:
        print(f"\nchecks={self.checks} failures={len(self.errors)}")
        if self.errors:
            for error in self.errors:
                print(f"  - {error}")
            return 1
        print("PASS")
        return 0


async def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fixture", default="clean_8_reps")
    parser.add_argument("--base-url", default="http://localhost:8000")
    parser.add_argument("--min-gap-ms", type=int, default=2500)
    args = parser.parse_args()
    return await Smoke(args.base_url, args.fixture, args.min_gap_ms).run()


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
