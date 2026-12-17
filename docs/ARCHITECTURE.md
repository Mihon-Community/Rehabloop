# RehabLoop architecture

The current implementation references are this architecture map,
`backend_guide.md`, and `api_contract.md`.

## Boundaries

| Component | Tech | Responsibility |
|---|---|---|
| Patient/clinician UI | React + TypeScript (Vite) | Auth-aware screens, camera permission + sampling, live metrics, charts, movement replay |
| API service | Python + FastAPI | Session lifecycle, protocol management, authorization, persistence, NVIDIA call, audit |
| Vision service | Python 3.12+, LiteRT, MoveNet SinglePose Lightning | CPU pose inference, output parsing, inference metadata |
| Movement engine | Python module in API | Landmark validation, smoothing, projected knee angle, rep state machine, aggregates |
| Database | Hosted Supabase Postgres | Users, roles, links, protocols, sessions, metrics, events, consent, audit; RLS |
| Language model | NVIDIA hosted API | Structured explanation of approved numeric output only |

The vision runtime is deliberately separate for fault isolation from
auth/session routes. It supports labelled fixtures and the real CPU MoveNet
path without changing the patient-facing app. Only `fixture` and `movenet` are
supported; `sapien`/Meta Sapiens2 is not a mode. The backend's `VISION_MODE`
must match the vision service's mode: fixture is the default/dev path, and
movenet is the real CPU path with the model outside Git.

## Data flow (text)

```
browser --getUserMedia (consent)--> sampled frames (5-10 fps, secure context)
   --> WS /sessions/{id}/stream (short-lived session token)
   --> API movement engine --> private vision /infer --> named 2D keypoints
   --> confidence gates + smoothing + projected angle + rep state machine
   --> measurement / quality_warning events (with optional transient landmarks) back over WS
   --> optional voice_cue events (text + bearer-token audio_url)
   --> Movement replay reads the stored angle trace
session end --> API persists aggregates + versions to Supabase (RLS)
   --> minimised numeric metrics --> NVIDIA --> validated explanation (or deterministic fallback)
```

Supabase stays hosted; no local DB stack in Docker Compose. Fixture mode means
no GPU and no weights are needed for local development; movenet needs the CPU
model and the CPU overlay.

## Safety boundaries (binding)

- MoveNet pose is 2D; the angle is a **projected estimate**, not validated 3D
  biomechanics or an anatomical measurement.
- No diagnosis, treatment advice, exercise prescription or autonomous plan change.
- No raw video stored by default (`STORE_RAW_VIDEO=false`); transient frames only.
- Fixture output is labelled simulated; movenet output is real CPU inference but still an estimate. No fabricated output is presented as inference.
- MoveNet's Apache-2.0 licence does not replace consent, privacy or clinical validation.
- Backend authorization is authoritative; UI role is cosmetic. Service-role key
  is server-side only.

## Current stream payload

- `measurement`/`quality_warning` events may include `landmarks`: selected hip/knee/ankle `{x, y, confidence, valid}` in normalized 0–1 frame coordinates. They are transient live-only data, never persisted; render them over the live camera (handling mirroring) and do not treat them as clinical measurements.
- Optional `voice_cue` carries fixed text and an `audio_url`; the client fetches the MP3 with the session bearer token (an `<audio>` element cannot attach the header) and falls back to the caption on failure. Voice cues are backend-only, optional, and not persisted.
- Fixture-derived events are `simulated: true`; movenet events are real (`simulated: false`). The backend labels the session/model version from its own `VISION_MODE`; keep it equal to the vision service's mode.

## Repository map

See the ownership table and service layout in the root `README.md`. Ownership:
Steve → `frontend/`; Lennox → `backend/`, `vision_service/`, `supabase/`,
`fixtures/`; shared → `docs/`, `docker-compose*.yml`, `.env.example`, `.github/`,
root config.

Contracts: `docs/api_contract.md`. Workflow: `docs/GIT_WORKFLOW.md`.

## 2026-12-13 — multi-exercise architecture

The catalog in `backend/app/services/exercise_catalog.py` is the single source
of truth for knee extension, elbow flexion, shoulder abduction and shoulder
flexion: each entry carries the three-keypoint triplet per side, direction
(opens/closes) and visibility. The movement engine takes that triplet, side
and direction; closing exercises are mirrored internally for the state machine
while always reporting real measured angles. Metrics expose generic
`projected_angle_min/max_deg` and `projected_range_deg` for all exercises, with
the knee-specific keys retained only for knee extension. Session, summary,
progress and review records carry `exercise_type`, `measured_joint`, `side` and
`camera_view`; legacy knee rows keep `side: unknown` provenance.

The vision service accepts an internal exercise/side hint on `/infer` to select
a side-labelled synthetic fixture in fixture mode; MoveNet ignores it. Fixtures
are 33 labelled sequences with true left/right geometry. The frontend loads the
catalog from `/api/v1/exercises`, uses it in setup, and labels results and the
recovery twin by measured joint; non-knee sessions show an explicit 3D empty
state. All angle bands, reps and hold times remain clinician-supplied; there
are no built-in thresholds. Additions are PROPOSED in `docs/api_contract.md`
and need Steve's review.
