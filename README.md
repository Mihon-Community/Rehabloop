# RehabLoop

AI-assisted rehabilitation movement and recovery intelligence.

RehabLoop helps a physiotherapist review a patient's clinician-prescribed
single-joint exercise between appointments. The catalog currently covers knee
extension, elbow flexion, shoulder abduction and shoulder flexion; a single
camera and MoveNet SinglePose Lightning estimate body keypoints, and a
deterministic movement engine computes a **projected** joint-angle trace,
repetition events and measurement-quality indicators. Supabase stores structured
results; an NVIDIA-hosted language model explains the already-computed numbers
in plain language. A 3D "Recovery Twin" replays the measured movement plane for
knee extension; non-knee sessions show an explicit empty state rather than a
misleading knee rig. All angle bands, target reps and hold times are
clinician-supplied protocol parameters; the engine has no built-in thresholds.

## Safety and limitations — read this first

**RehabLoop is a competition prototype, not a medical device.** It does not
diagnose, treat, prescribe or give medical advice. It does not decide whether an
exercise is safe, whether a person is recovering, or whether a care plan should
change. The physiotherapist sets the protocol and interprets the evidence. All
angles are 2D projected estimates from one camera view, not validated anatomical
measurements. Raw video is **not** stored by default. MoveNet is an Apache-2.0
licensed general pose model; patient-facing use still requires consent, privacy
review, clinical validation and manual quality review. `fixture` replays labelled synthetic keypoints and is **always** marked simulated — it is never presented as real inference. `movenet` is the real CPU inference path and requires the model outside Git. Only these two modes exist; `sapien`/Meta Sapiens2 is not a mode.

See `docs/ARCHITECTURE.md`, `docs/backend_guide.md`, and
`docs/api_contract.md` for the current architecture and implementation details.

## Architecture (概览 / overview)

```
Browser (React/TS) --camera frames--> Vision service (FastAPI, MoveNet)
       ^                                      | named 2D keypoints
       | measurement / quality events         v
       +---------- API (FastAPI, movement engine) ----> Supabase (RLS)
                          |                              NVIDIA (numbers only)
                          +--> Recovery Twin (measured angle trace)
```

Three local services start together with Docker Compose: frontend `:5173`,
backend `:8000`, vision `:8001`. Supabase stays hosted.

## Quick start

```bash
copy .env.example .env        # then fill in the values you need
docker compose up --build     # default/dev stack in fixture mode, no GPU/weights; use the CPU overlay for real MoveNet
```

Health endpoints: `http://localhost:8000/api/v1/health`,
`http://localhost:8001/health`, `http://localhost:5173/`.

Real pose inference uses the CPU-only MoveNet setup and a local model file
outside the repo. See `docs/model-smoke-test.md` for setup and limitations.

Vision modes are `fixture` and `movenet` only; there is no `sapien`/Meta Sapiens2 mode. The default/dev Compose stack is fixture (deterministic synthetic keypoints, no model or camera needed). For real pose inference use the CPU overlay, which sets both the vision service and backend to `movenet`:

`docker compose -f docker-compose.yml -f docker-compose.cpu.yml up --build`

The backend's `VISION_MODE` labels the session/model version, so it must match the vision service's mode. The vision service fails closed if the model is missing or invalid; it does not fall back to fixture. Fixture is always `simulated: true`; movenet is real (`simulated: false`, model `movenet-singlepose-lightning`). MoveNet is single-person, confidence below 0.6 marks landmarks invalid, and its mapping is not clinically validated.

The live WebSocket carries `measurement`/`quality_warning` events with optional transient `landmarks` (selected hip/knee/ankle, normalized 0–1) and optional `voice_cue` events (fixed text plus a bearer-token `audio_url`). Landmarks are live-only and never persisted; voice audio is fetched with the session token, and captions are the fallback.

## Team and ownership

| Developer | Area | Branch | Owns |
|-----------|------|--------|------|
| Steve | Frontend / experience | `feature/steve` | `frontend/` |
| Lennox | Backend / AI / data | `feature/lennox` | `backend/`, `vision_service/`, `supabase/`, `fixtures/` |
| Both | Shared | PR into `develop` | `docs/`, `docker-compose*.yml`, `.env.example`, `.github/`, root config |

Contract changes to the API or WebSocket require a PR approved by **both**
developers. See `docs/api_contract.md` and `docs/GIT_WORKFLOW.md`.

## Documentation

- `docs/ARCHITECTURE.md` — system boundaries and data flow
- `docs/api_contract.md` — HTTP, WebSocket, errors, state machine (shared source of truth)
- `docs/frontend_guide.md` — Steve's day-one guide
- `docs/backend_guide.md` — Lennox's day-one guide
- `docs/GIT_WORKFLOW.md` — branches, PRs, definition of done
- `docs/model-smoke-test.md`, `docs/camera-setup.md`, `docs/demo-runbook.md`
- `docs/movenet_pipeline_status.md`, `docs/BACKEND_STATUS.md` — measured status and remaining limits
- `TASK_TRACKER.md` — implementation/validation log
- `docs/RehabLoop_Full_Product_and_Technical_Blueprint.pdf` — current product/technical summary; the `_HISTORICAL_sapiens2` PDF is the superseded pre-switch design

## Branch / PR workflow

`main` <- `develop` <- `feature/steve`, `feature/lennox`. Work on your feature
branch, open a PR into `develop`, get the other developer's review, never push
directly to `main` or `develop`. `develop` merges to `main` only for releases
and demos.

No software LICENSE file is included; review third-party model and dependency
licences before distribution.
