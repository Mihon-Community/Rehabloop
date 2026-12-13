# Overnight voice guidance — status

**Branch:** `feature/lennox` (nothing pushed; `develop`/`main` untouched)
**Window:** night of 2026-12-08 → 2026-12-09 (E. Africa)
**Scope:** spoken guidance through ElevenLabs while the patient extends the knee,
driven by the existing movement engine. Cues are deterministic text; the cue
layer never reads keypoints, never calls a language model, and never changes a
protocol or angle threshold.

> **Testing caveat:** everything below was run against **synthetic fixtures**
> through the real backend/vision-service code path. A real person moving a
> real leg in MoveNet mode has **NOT** been tested. No real camera session,
> no real patient, no MoveNet inference.

---

## 1. What was built

Backend (all new/changed files):

- `backend/app/core/config.py` — `ELEVENLABS_API_KEY` (optional, `SecretStr`),
  `ELEVENLABS_VOICE_ID` (default `JBFqnCBsd6RMkjVDRZzb`),
  `ELEVENLABS_MODEL_ID` (default `eleven_multilingual_v2`),
  `VOICE_GUIDANCE_ENABLED` (default true), `VOICE_CACHE_DIR` (default
  `.voice_cache`), `ELEVENLABS_MAX_CALLS` (hard cap, default 80),
  `VOICE_MIN_GAP_MS` (2500), `VOICE_CUE_COOLDOWN_MS` (20000),
  `VOICE_CONFIRM_FRAMES` (2).
- `backend/app/services/voice_guidance.py` — deterministic cue selector
  (no LLM). Fixed whitelist of cue ids and fixed neutral phrases:
  `start_position` "Get into position.", `straighten_knee` "Slowly straighten
  your knee.", `hold` "Hold.", `lower_slowly` "Now lower slowly.",
  `rep_1..rep_N` "Rep N" (bounded), `visibility_camera` "I can't see your leg
  clearly, please adjust the camera.", `one_person` "Please keep only one
  person in the camera.", `session_complete` "Session complete.".
  Form cues are phase-locked to the engine state (`REST`→start on first frame,
  `EXTENDING`→straighten, `TARGET_HOLD`→hold, `RETURNING`→lower), with
  `rep_count % 3` rotation so a rep's form cue is only latched when actually
  emitted. Quality cues are confirmed over `confirm_frames` consecutive frames
  (flicker guard) but are not held back by the advice gap. Debounce: minimum
  gap between advice cues, per-cue cooldown, rep cues always win over form
  cues. Closing cues are stamped on the session clock and queued cues are
  flushed before a rejection.
- `backend/app/services/elevenlabs_tts.py` — async httpx client for
  `POST https://api.elevenlabs.io/v1/text-to-speech/{voice_id}?output_format=mp3_44100_128`
  with `xi-api-key` and `{"text","model_id"}`. Disk cache keyed by
  sha256(text|voice|model|format); a phrase is synthesized at most once. Hard
  call cap in a small counter file. Fail soft: missing key / cap / HTTP error /
  non-MP3 / tiny body → no audio, the cue still goes out as text with
  `audio_url: null`. The request is counted before the call; the key is never
  logged.
- `backend/app/services/voice_dispatch.py` — routes a cue to the WebSocket
  `voice_cue` event (`text` + `audio_url`), synthesizing off-frame so the
  stream never stalls; `audio_url` is null when there is no key/cache/provider
  so the cue is never lost.
- `backend/app/api/v1/router.py` — emits `voice_cue`; flushes queued cues when
  the stream is rejected.
- `backend/app/services/session_service.py` — queues the `session_complete`
  cue on the session clock.
- `backend/app/schemas/stream.py` — unchanged (existing event models).
- `backend/scripts/prewarm_voice_cues.py` — synthesizes the whitelist once
  (`--dry-run` to report only).
- `backend/scripts/voice_smoke.py` — live WebSocket smoke against the running
  stack (creates a dev session, streams a fixture, records every event, asserts
  the contract, prints a transcript). `--fixture clean_8_reps|dropout|
  low_confidence|second_person_in_frame`.
- `backend/tests/test_voice_guidance.py` (46), `test_elevenlabs_tts.py`
  (httpx `MockTransport` only, a `no_real_http` guard, caplog assertions that
  the key is absent, cache hit/miss, fail-soft, cap), `test_voice_audio.py`
  (audio route: auth, whitelist, 404, MP3 body).

Docs/infra:

- `docs/api_contract.md` — the `voice_cue` event and the audio GET are
  documented under the existing **PROPOSED (needs Steve's review)** heading.
- `docker-compose.yml` — `STORAGE_MODE` passthrough for the backend (opt-in,
  defaults to `supabase`) plus the existing `VOICE_*` forwards.
  **Shared file — needs Steve's review.**
- `.env.example` — new variable NAMES with empty values only (no values
  copied). `.gitignore` — `.voice_cache/`, `backend/.voice_cache/`.

Frontend (Steve's area, separate commits, both flagged "needs Steve's review"):

- `frontend/src/types/index.ts` — `VoiceCueEvent` and the extended
  `SessionEvent` union.
- `frontend/src/lib/stream.ts` — `isVoiceCueEvent` helper; unknown event types
  still ignored by the reducer.
- `frontend/src/features/sessions/LiveSessionScreen.tsx` — shows the latest cue
  text as a caption (`.voice-status`), plays `audio_url` through one `Audio`
  queue (a `rep_*` cue pre-empts playback), autoplay-blocked or missing audio
  falls back to captions, mute/unmute toggle with `aria-pressed`, stops audio
  on unmount, and calls the latest handler via a ref so muting is not stale.
- `frontend/src/features/sessions/SessionResultScreen.tsx` — result table now
  renders `voice_cue` rows instead of assuming every non-measurement event is
  a quality warning.
- `frontend/src/features/sessions/LiveSessionScreen.test.tsx` — new test for
  the caption, mute toggle and missing-audio tolerance.

Deliberately not changed: no clinical protocol/threshold values, no DB schema,
no persistence of cues, no `STORE_RAW_VIDEO`, no new API contract breaks
(additive `voice_cue` only).

---

## 2. Gate results — 3 consecutive full runs, all green

Command: `bash gates.sh 3` (backend ruff/ruff-format/mypy/pytest, vision
ruff/mypy/pytest, frontend lint/test/build), run three times back to back.

Run 1 / Run 2 / Run 3 — all three:

| Gate | Result |
| --- | --- |
| Backend `ruff check .` | All checks passed (58 files) |
| Backend `ruff format --check .` | 58 files already formatted |
| Backend `mypy app` | Success, no issues (37 source files) |
| Backend `pytest -q` | **135 passed, 1 skipped** |
| Vision `ruff check .` / `mypy app` | Clean (17 files / 9 source files) |
| Vision `pytest -q` | **29 passed** |
| Frontend `npm run lint` | 0 errors (3 pre-existing react-refresh warnings) |
| Frontend `npm test` | **201 passed** (25 files), incl. the new voice-cue test |
| Frontend `npm run build` | `tsc` + `vite build` OK (pre-existing chunk-size warning only) |

The three runs are consecutive with no edits in between; the only change after
run 1 was committing the already-tested working tree (no content change).

Live WebSocket smoke against the running Docker stack
(`backend/scripts/voice_smoke.py`):

| Fixture | Cues | Checks | Failures |
| --- | --- | --- | --- |
| `clean_8_reps` | 16 | 76 | 0 |
| `dropout` | 4 (single-frame occlusion correctly suppressed as flicker) | 25 | 0 |
| `low_confidence` | 3 (`visibility_camera` + complete) | 21 | 0 |
| `second_person_in_frame` | 3 (`one_person` + complete) | 21 | 0 |

Every cue: `simulated: true` in fixture mode, `audio=yes` (cached MP3 served
with `audio/mpeg`, > 1 KB, ID3/MPEG sync). No cue spam on noisy input.

---

## 3. `clean_8_reps` voice-cue transcript (real output)

```
00:00.0  start_position    Get into position.
00:00.4  straighten_knee   Slowly straighten your knee.
00:02.8  rep_1             Rep 1
00:04.0  hold              Hold.
00:05.6  rep_2             Rep 2
00:07.6  lower_slowly      Now lower slowly.
00:08.4  rep_3             Rep 3
00:11.2  rep_4             Rep 4
00:12.4  hold              Hold.
00:14.0  rep_5             Rep 5
00:16.0  lower_slowly      Now lower slowly.
00:16.8  rep_6             Rep 6
00:19.6  rep_7             Rep 7
00:20.8  hold              Hold.
00:22.4  rep_8             Rep 8
00:22.4  session_complete  Session complete.
```

Rep cues are exactly `Rep 1`..`Rep 8` in order, one per rep, with the
phase-matched form cues (straighten on the extension, hold at target, lower on
return). Exempt gaps (rep cues and the closing/start cues) are physically
required by the 2.8 s rep cadence; all other advice pairs respect the 2.5 s
minimum gap, and no cue repeats within the 20 s cooldown.

---

## 4. ElevenLabs usage

- Prewarm: **19 of 19** whitelisted phrases synthesized in **19 real API
  calls**, 0 failures; second prewarm run: **0 calls** (all cached).
- Counter: `calls_used=19/80` for the night. The hard cap is 80 per process
  and was not approached; the nightly total from this work is 19.
- Cache: 19 MP3s, ~421 KB, at `backend/.voice_cache` (gitignored) and visible
  to the container at `/app/.voice_cache` via the bind mount. The smoke test
  fetched audio for every cue, so the cache is effective end to end.
- No key was printed, logged, staged or committed; it is read only through the
  backend settings, and the TTS unit test asserts it is absent from `caplog`.

---

## 5. Commits (all on `feature/lennox`, nothing pushed)

- `cb26baf` feat(backend): add ElevenLabs TTS client, disk cache and prewarm
- `be0a0af` feat(backend): add deterministic voice cue selector
- `46f2501` feat(backend): stream voice cues and serve cached cue audio
- `a5a5222` chore: pass voice settings to backend and document the cue contract
- `9f5974f` fix(backend): per-cue cooldown and gap only between movement-form cues
- `da04a7b` fix(backend): keep closing cues on the session clock and flush them on rejection
- `574ff51` test(backend): add live WebSocket voice-cue smoke script and dev storage switch
- `fbcf84b` feat(frontend): handle voice_cue events with caption, audio queue and mute toggle — needs Steve's review
- `99079ab` test(frontend): cover voice cue caption and mute toggle — needs Steve's review

Every commit was preceded by `git check-ignore .env` printing `.env`; `.env` was
never staged.

---

## 6. What is still failing or untested

1. **Real person / real camera / MoveNet: not tested.** Overnight there was no
   one to run a session and no real camera feed. The fixture path proves the
   backend, the cue selector, the TTS cache/cap and the audio route; it does
   not prove real MoveNet latency, real 10 fps timing with the 2.5 s gap, or
   how a person's movement pattern maps to cues in a real room.
2. **Browser playback not proven end to end.** The frontend unit test covers
   the caption/mute/audio-queue logic with a mocked socket. A demo sign-in now
   exists, and a fixture browser run reached `/live` and sent 86 frames, but it
   received 0 `voice_cue` messages, so audio playback in a real browser remains
   unverified. Lint, the full unit suite and the build pass.
3. **Playwright E2E not run** for that same reason (see 2). Screenshots/assertions
   of captions and audio responses in a real browser remain to be done.
4. **`prewarm_voice_cues.py` is not type-clean** (it calls a sync attribute and
   awaits `synthesize` without `asyncio.run`). It works when run as a script
   via `python scripts/prewarm_voice_cues.py`; it is not in the pytest suite and
   the type checker does not cover `scripts/`. Fix before handing it to anyone
   else as a library entry point.
5. **Unverified hypotheses:** `eleven_multilingual_v2` with this premade voice
   in every ElevenLabs configuration (validated only as 200 + valid MP3 per
   phrase); whether the 2.5 s gap suits a real 10 fps camera; whether a
   `STORAGE_MODE` passthrough in the shared compose file could leak a dev
   override to a real deployment (it defaults to `supabase`, so it is opt-in).
6. Not done by design (no approval overnight): no push, no merge to
   `develop`/`main`, no deploy, no Supabase work, no real patient data,
   `STORE_RAW_VIDEO` stays false, no 81st ElevenLabs call.

---

## 7. Needs Steve's review

- The two frontend commits (`fbcf84b`, `99079ab`) — frontend is Steve's area;
  the change is additive (event type, caption, audio queue, mute toggle, result
  table rows) with no restyling or refactoring.
- `docker-compose.yml` — the backend `STORAGE_MODE` passthrough (opt-in,
  defaults to `supabase`) plus the forwarded `VOICE_*` variables.
- `docs/api_contract.md` — the `voice_cue` event and the audio GET under
  **PROPOSED (needs Steve's review)**.

---

## 8. For Lennox — trying it live in the morning

1. Make sure the stack is up: `docker compose up -d` (backend, vision,
   frontend) and confirm `http://localhost:8000/api/v1/health`,
   `http://localhost:8001/health`, `http://localhost:5173` respond.
2. Sign in with a synthetic demo account (`synthetic-patient@example.invalid`
   or `synthetic-clinician@example.invalid`; see docs/backend_guide.md) or your
   own account. A demo account now exists; the earlier “no demo account” note
   was from the overnight run.
3. Start a knee-extension session as usual and allow the camera. With
   `VISION_MODE=fixture` the vision service replays a labelled synthetic
   sequence; for a real session use `movenet` via the CPU overlay (or set both
   backend and vision to `movenet`) and point it at the real camera before
   starting. Only these two modes exist; `sapien`/Meta Sapiens2 is not a mode.
4. Speak nothing — the system speaks. You should see the cue text under the
   video and hear it through the device speakers; the "Mute voice" button
   silences it, and the caption remains. If you hear nothing but see captions,
   check the browser tab is not muted and that the backend log shows the cue
   with `audio_url` (null means synthesis was disabled, cached out, capped, or
   failed — the text is still authoritative).
5. To re-run the automated check: `cd backend && .venv/Scripts/python.exe
   scripts/voice_smoke.py --fixture clean_8_reps` (stack must be up), and
   `python scripts/prewarm_voice_cues.py --dry-run` to see the counter
   (`calls_used` / 80) without spending calls.
6. Cache is per process; the cap is 80 real calls per backend process and the
   disk cache means repeat phrases cost nothing. If the cap is ever hit, cues
   still appear as text with no audio — restart the backend to reset the
   counter (the cache keeps the synthesized phrases).

## 2026-12-13 — current status

- The bearer-token audio fetch and caption fallback are implemented in the
  frontend; the backend cue selector, TTS cache/cap and audio route are
  unit-tested. Backend/vision/frontend suites were green at the last full gate
  (frontend 203/203).
- A fake-camera fixture browser run reached `/live` and sent 86 frames, but
  received 0 `voice_cue` messages; no audio playback was observed. MoveNet was
  not browser-verified. The cause of the 0 received messages was not
  established.
- Docs updated: `docs/api_contract.md` (PROPOSED pending Steve),
  `docs/frontend_guide.md`, `docs/camera-setup.md`,
  `frontend/README.md`, `TASK_TRACKER.md`, `docs/BACKEND_STATUS.md`,
  `docs/movenet_pipeline_status.md`, `README.md`, `ARCHITECTURE.md`,
  `docs/backend_guide.md`, `docs/model-smoke-test.md`,
  `vision_service/README.md`, and `docs/demo-runbook.md`.
  `frontend/README.md` and the PROPOSED API details still need Steve's review
  per AGENTS.md. No code was changed in this doc pass.