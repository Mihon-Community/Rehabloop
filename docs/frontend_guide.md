# Frontend guide

Owner: **Steve** (`frontend/`). This guide describes the frontend on
`feature/lennox` as of 2026-12-13; frontend changes still need Steve's review.
It separates live API behavior from demo-only UI and lists the remaining
integration gaps. Source code and the API schemas are the source of truth when
behavior changes.

For a visual reference, open the [frontend screen reference](frontend_visual_reference.pdf)
or its [HTML source](frontend_visual_reference.html). That reference predates
the current visual system (section 3); its screen content was updated on
2026-12-13 for landmarks/voice, but its styling is older — use it for content,
not styling.

Read alongside [the API contract](api_contract.md),
[the architecture overview](ARCHITECTURE.md),
[the backend guide](backend_guide.md), and [the repository instructions](../AGENTS.md).

## 1. Product and implementation status

RehabLoop is a prototype for capturing and displaying projected movement
measurements from one camera view. It does not diagnose, prescribe treatment,
or decide whether a patient should continue an exercise. A clinician owns the
protocol and interprets the measurements.

Status labels used below:

- **Implemented UI** means a working screen or interaction exists; it may still
  use fixtures or local state.
- **Live integration** means the screen calls a backend endpoint and maps its
  response.
- **Waiting on backend** means the frontend already handles the field or
  endpoint, but the backend change is not yet on `develop`.
- **Gap** means work remains before the flow can use real records end to end.

| Area | Current state |
|---|---|
| App shell and navigation | Implemented UI: floating sidebar, mobile bottom bar, Ctrl/Cmd+K command palette, six themes, toasts. Theme, demo role, notifications and camera mode remain browser/demo behavior. |
| Route access | Implemented presentation guard and expired-session handling (section 4.1). Backend authorization remains authoritative. |
| Sign in and sign up | Implemented UI; Supabase credentials are used when configured. **Gap:** the development-only synthetic sign-in button is no longer rendered (section 4.1). |
| Patient home | Live integration for assigned protocols and the signed-in patient's session history; labelled fixtures in demo mode. |
| Protocol detail | Implemented read-only UI; values come from the assigned-protocol endpoint or labelled fixtures. |
| Camera setup and consent prompt | Live integration for profile, protocols, session creation/start, and consent markers; consent wording still needs review. |
| Live camera session | Live WebSocket flow for sampled frames, measurements, quality feedback, pause/resume and completion. Ending asks for confirmation. |
| Session result | Live session and summary, with summary provenance, storage status and the follow-up comparison section mapped. |
| Follow-up record | Implemented UI at `/follow-up` and `/follow-up/:patientId`. Dated comparison is **waiting on backend** (`started_at`, `comparison`). |
| Clinician dashboard | Progress is mapped and the protocol editor saves through the real endpoints for real patient IDs. Patient list loads the signed-in clinician's active assignments through the real endpoint (fixtures only when signed out). |
| Movement Replay | Interactive projected-angle replay of the stored trace for live and fixture sessions, knee extension only (section 4.8). The tracked 3D rig renders where WebGL is available, with a labelled 2D schematic fallback. |

The top bar's **DEMO** label describes the demo UI; it does not report the
backend's inference or storage mode. Screens show **SIMULATED** for fixture
data, including fixture inference that arrives over a live connection
(`model_version` starting with `fixture-`).

## 2. Routes and source map

The route definitions live in `frontend/src/app/routes.tsx`. Every screen
except the landing, sign-in and sign-up pages is lazy-loaded behind a shared
page skeleton. The app shell routes sit inside `RequireSession`.

| Path | Component | State | Current behavior / source |
|---|---|---|---|
| `/` | `features/landing/LandingPage.tsx` | Implemented | Public landing page; the 3D preview shows a static poster until it scrolls into view. |
| `/sign-in` | `features/auth/SignInScreen.tsx` | Implemented | Supabase password sign-in when configured; profile lookup selects the role landing page. |
| `/sign-up` | `features/auth/SignUpScreen.tsx` | Implemented | Supabase sign-up; backend profile/role setup still governs access. |
| `/demo` | `features/sessions/AuthScreen.tsx` | Demo | Display-only role selection. Opening it marks the tab as a demo visit for the route guard. |
| `/home` | `features/sessions/PatientHomeScreen.tsx` | Live integration | Assigned protocols and the signed-in patient's progress; fixtures in demo mode. |
| `/protocols/:id` | `features/protocols/ProtocolDetailScreen.tsx` | Implemented | Reads the protocol from the assigned list; read-only. |
| `/setup` | `features/sessions/CameraSetupScreen.tsx` | Live integration | Profile/protocols, consent markers, camera, session start. |
| `/sessions/:id/live` | `features/sessions/LiveSessionScreen.tsx` | Live integration | Sampled frames over the WebSocket; pause/resume/end. |
| `/sessions/:id/result` | `features/sessions/SessionResultScreen.tsx` | Live integration | Session metrics, summary with provenance, comparison section. |
| `/follow-up` | `features/follow-up/FollowUpScreen.tsx` | Implemented | The signed-in patient's dated history and latest comparison. |
| `/follow-up/:patientId` | `features/follow-up/FollowUpScreen.tsx` | Implemented | The same record for a clinician-selected patient; fixtures for demo IDs. |
| `/clinician` | `features/protocols/ClinicianDashboardScreen.tsx` | Partly live | Fixture patient list; mapped progress; protocol editor wired for real IDs. |
| `/twin` | `features/recovery-twin/RecoveryTwinScreen.tsx` | Fixture-backed UI | Replays an illustrative angle trace. |
| `/settings` | `features/settings/SettingsScreen.tsx` | Implemented demo settings | Theme/demo preferences and sign-out. |
| `*` | `LandingPage` | Implemented fallback | Unknown paths return to the landing page. |

Useful source files:

```text
frontend/src/
  main.tsx                             entry point, fonts, BrowserRouter
  App.tsx                              providers, toast container, routes
  app/routes.tsx                       route table and lazy loading
  app/RequireSession.tsx               presentation-only route guard
  app/SessionWatcher.tsx               401 -> clear credential, go to sign-in
  app/themes.ts                        six theme definitions and page titles
  components/layout/                   AppShell, Sidebar, Topbar, MobileNav, ThemePicker, navItems
  components/CommandPalette.tsx        Ctrl/Cmd+K navigation and theme switching
  components/ui/                       Radix-based primitives (dialog, dropdown, tabs, tooltip, sheet, skeleton, toasts, command, input, label)
  components/base/                     Button, Card, Badge, Alert, Field and other shared pieces
  components/ChartCard.tsx             shared chart card with Chart / Data table tabs
  components/TrendChart.tsx            recharts session trends
  components/SafetyBanner.tsx          prototype/safety copy
  features/follow-up/                  follow-up record, comparison table and rules
  features/recovery-twin/              Twin screen, avatar, angle mapping
  index.css                            design tokens (documented at the top of the file)
  styles/                              per-area CSS (nav, auth, charts, dashboard, session, twin, ui primitives)
  lib/api.ts                           HTTP client, WebSocket URL, session-rejected event
  lib/data.ts                          response mappers and labelled fixture fallbacks
  lib/format.ts                        date formatting that never invents a date
  lib/auth.ts                          Supabase auth, demo-access marker, local demo token helpers
  lib/camera.ts                        consent record and active camera stream helpers
  lib/supabase.ts                      public-key browser Supabase client
  lib/mocks/                           explicitly simulated fixtures and events
  types/index.ts                       frontend wire types
```

## 3. Visual system

`frontend/src/index.css` defines the design tokens; the comment block at the
top of the file lists every token. Use those tokens and the shared components
rather than fixed colors.

- **Themes:** six selectable themes (Clinical Teal, Ocean Blue, Sage Green,
  Lavender Calm, Warm Sand, Midnight). Only CSS variables change between them.
  Text and surface token pairs measure at least 4.5:1 contrast in every theme.
- **Surfaces:** frosted glass cards over a soft mesh-gradient background,
  pill-shaped buttons, 44px inputs and touch targets, visible focus rings.
- **Type:** Inter for text and Plus Jakarta Sans for headings and large numbers,
  self-hosted through `@fontsource-variable` packages (no third-party font
  requests). Measured numbers use tabular figures.
- **Components:** Radix-based primitives in `components/ui/` (shadcn pattern),
  `lucide-react` icons through `components/icon`, `sonner` toasts, `cmdk`
  command palette, `motion` for transitions.
- **Charts:** recharts only (echarts was removed). Series colors come only from
  `--chart-1` and `--chart-2`, a pair validated for color-blind separation in
  every theme. Every chart has a data-table tab as its accessible alternative.
- **Motion:** one easing curve; route transitions, hover lifts and one-shot
  entrances. Measured values and the twin's pose never animate on their own.
  Everything is neutralised under `prefers-reduced-motion`. Chart marks draw in
  once on load (also disabled under reduced motion).
- **Navigation:** route changes update `document.title` and move focus to the
  main content.

No browser-based visual regression or automated accessibility audit exists yet;
the contrast figures above come from computing the token pairs, not from
measuring rendered pages.

## 4. Screen behavior and design requirements

### 4.1 Sign in, sign out and route access — implemented

**Sign in:** when public Supabase settings are configured,
`signInWithPassword()` runs, then the frontend calls `GET /api/v1/me`. Patient
profiles go to `/home`, clinician profiles to `/clinician`. **Explore without an
account** gives display-only demo access: it signs nobody in and uses labelled
synthetic data.

**Route guard (`app/RequireSession.tsx`):** when Supabase is configured, a
visitor without a session is sent to `/sign-in`. It lets through a real
Supabase session, the local demo token, a deliberate demo visit (a tab-scoped
marker set by demo access or `/demo`), and builds with no Supabase project. It
re-checks when the auth state changes. It is presentation only.

**Expired sessions (`app/SessionWatcher.tsx`):** when an API request that
carried a credential returns 401, the client clears the stale credential, shows
"Your session has expired" and goes to `/sign-in`.

**Sign out:** the top bar asks for confirmation; the Settings control signs out
immediately. Both clear the Supabase session, the local demo token and the demo
marker.

**Gap — local synthetic sign-in:** `lib/auth.ts` still provides
`setLocalDemoToken()`, but no screen renders the development-only synthetic
sign-in button any more, so local `AUTH_MODE=dev` testing has no UI entry point.
Restore it as a development-build-only control if that flow is still needed.
Local backend auth also requires `APP_ENV=local` and `AUTH_MODE=dev`.

Do not put the service-role key in browser code or in any `VITE_*` variable.

### 4.2 Patient home (`/home`) — live integration

The page loads assigned protocols through `loadProtocols()` and shows the first
active, approved protocol, its configured values ("Not configured" when
absent), a protocol-review link, and an explicit read-only state when no
approved protocol exists.

Recent sessions and the trend chart come from `loadSessions()`. For a signed-in
patient it calls `GET /api/v1/me`, then `GET /api/v1/patients/{id}/progress`,
and maps the response (section 5). Demo mode, a clinician identity, or an
unreachable backend use labelled fixtures. The card links to the follow-up
record.

### 4.3 Protocol detail (`/protocols/:id`) — implemented read-only view

Unchanged: shows protocol identity/version, side, repetitions, target range,
optional hold/camera values, approval state and a read confirmation, then links
to camera setup. Absent or unrecognized parameters stay "Not configured"; the
screen never invents instructions or clinical text.

### 4.4 Camera setup (`/setup`) — implemented

Sequence: load `GET /api/v1/me` and assigned protocols; require a patient
profile and an assigned protocol; require the consent checkbox before enabling
the camera; check secure context and camera support; create the consent record;
request `getUserMedia()` (video only, ideal user-facing camera, `640x480`);
confirm the manual framing checklist; create/start the session and require a
returned `stream_token` before navigating to live.

Camera access requires HTTPS or `localhost`. Permission denial shows an error.
Form controls use the shared input and label components.

**Gap — consent revocation:** a consent row is not revoked when the patient
denies camera permission or leaves setup. This cannot be done from the browser:
migration `20261124120300_backend_write_boundaries.sql` grants signed-in users
only `select` and `insert` on `consent_records`, so revocation needs a backend
endpoint. The consent wording is prototype copy that still needs legal, privacy
and product review.

### 4.5 Live session (`/sessions/:id/live`) — implemented

Layout, frame capture and event handling are as before: sampled frames capped at
`640px`, JPEG quality `0.65`, `VITE_FRAME_SAMPLE_RATE` clamped to 5–8 fps
(default 8); `measurement` events update repetitions, state, angle and quality;
`quality_warning` clears the stale angle; errors and socket closure pause the
screen and stop the camera. The live stream now carries transient selected landmarks
(`selected_hip`, `selected_knee`, `selected_ankle`); the screen renders a
`PoseOverlay` when all three are valid and usable. Fixture mode is still
labelled simulated; movenet is real CPU inference. Landmarks are live-only and
never persisted. Optional `voice_cue` events carry fixed text and an
`audio_url`; the screen fetches the MP3 with the session bearer token, queues
it, and falls back to the caption when fetch/play fails. The mute toggle
silences audio but keeps captions.

**End session** now opens an "End capture?" confirmation; confirming runs the
unchanged completion call. The live angle is displayed rounded to whole degrees
(the backend transmits one decimal); it is labelled a projected 2D knee-angle
estimate.

### 4.6 Session result (`/sessions/:id/result`) — live integration

Fetches `GET /api/v1/sessions/{id}` and requests
`POST /api/v1/sessions/{id}/summary`. The canonical metrics appear first.

- **Session provenance:** a session whose `model_version` starts with
  `fixture-` keeps the SIMULATED label even when it arrives over a live
  connection.
- **Record storage:** a status pill states "Saved to the database"
  (`persisted=true`), "Not saved — held in temporary memory" (`persisted=false`),
  or "Demonstration data — nothing was saved" for fixtures.
- **Summary provenance:** the explanation is headed "AI-generated" only when the
  backend reports `source: "nvidia"`. A `deterministic_fallback` summary is
  headed "(fixed template)" with a plain-language notice. The backend's
  `disclaimer` is shown, and a summary with `persisted=false` says it was not
  saved.
- **Follow-up comparison:** the session-to-session comparison section
  (section 4.9) sits below the measurements.
- **Share with assigned clinician:** no export endpoint exists, so the button
  shows a notice that nothing was sent (it previously claimed a report was
  prepared).
- The event table and the twin preview are unchanged: `loadSession()` still adds
  empty `events` and `angle_trace` because the backend returns aggregates only.

### 4.7 Clinician dashboard (`/clinician`) — partly live

- **Progress:** `loadProgress()` validates and maps
  `ProgressResponse.sessions[]` (section 5). Fixture patient IDs are not UUIDs;
  the backend's `VALIDATION_ERROR` 422 for them returns labelled fixtures instead
  of an error.
- **Protocol editor:** adds rest-range fields, because the backend requires
  `rest_min_deg` and `rest_max_deg`. For a real patient UUID, **Save as new
  version** calls `POST /api/v1/protocols` (or `PATCH /api/v1/protocols/{id}`
  for a real protocol UUID) with the flat parameter keys the backend validates,
  and shows the server's validation message on failure. A response with
  `persisted=false` is reported as "created — not saved". For fixture patients
  nothing is sent, and the result reads "Version N — not saved".
- Each patient row links to that patient's follow-up record.
- **Gap — patient list:** patients are still fixtures. A
  `GET /api/v1/clinicians/me/patients` endpoint exists on `feature/lennox`
  (PROPOSED) but is not on `develop` and is not wired in the frontend, so live
  saving is only reachable with a real patient ID.
- A PATCH replaces the whole `parameters` map; keys the editor does not expose
  (such as `dwell_ms`) fall back to backend defaults.

### 4.8 Movement Replay (`/replay`) — recorded angle trace, live and fixture

Replays the stored per-frame angle trace (`metrics.angle_trace`, persisted
at completion for live and fixture sessions alike): 3D projected-angle
avatar, timeline scrubbing/playback, visible gaps for unusable frames, and
an earlier-session comparison at the same moments. Sessions completed
before the trace existed show the no-trace empty state. Knee extension
only: the rig is a seated single-leg schematic, so other exercises show
the knee-only gate message (their measured angles still appear on the
result screen). `/twin` redirects here (the feature was named Recovery
Twin until 2026-12-17).

**Rig asset:** the avatar loads `/models/twin-rig.glb`, tracked in Git with
its source/licence record in `frontend/public/models/README.md`. Without
WebGL (or if the asset fails) the viewer shows the labelled 2D schematic
fallback instead of a blank canvas.

### 4.9 Follow-up record (`/follow-up`, `/follow-up/:patientId`) — implemented UI

Implements [the frontend follow-up note](post_discharge_follow_up_frontend.md):

- **Session history:** the patient's (or selected patient's) sessions, newest
  first when dated, with protocol version, status, repetitions, usable frames,
  quality flags and a link to each result. Missing dates read "Date not
  recorded"; no date is invented.
- **Comparison:** for the latest completed, dated session, the page loads the
  session and summary and renders `summary.comparison` as a table: completed
  repetitions against target, projected knee-angle range, usable sampled frames
  and quality flags, each under its video date. Missing values read "Not
  recorded".
- **Rules:** the previous session is the one the backend selected; the
  frontend never picks one, and refuses to show a comparison whose protocol ID
  or version differs. No difference, rate, arrow, color judgment or
  better/worse wording is shown.
- **Neutral states:** no earlier session, comparison failed to load, no dated
  completed session, not-saved and simulated records each have their own
  message; the current record is never hidden.
- **Backend status:** `started_at` on sessions and `comparison` on
  summaries are implemented and accepted on `feature/lennox`
  (2026-12-17) but not yet on `develop`. Until they merge, live records
  on `develop` show "Date not recorded" and "No earlier session to
  compare with". The demo record shows a complete, labelled-simulated
  example.

## 5. Frontend/backend integration

The browser talks to the API through `src/lib/api.ts`. `VITE_API_BASE_URL`
defaults to `http://localhost:8000`; requests include JSON headers, credentials
and the Supabase access token or local demo token. Errors are `ApiError` with
status and body. A 401 on a request that carried a credential dispatches
`rehabloop:session-rejected` (handled by `SessionWatcher`).

| Frontend helper | API path | Current UI usage |
|---|---|---|
| `api.health()` | `GET /api/v1/health` | Consent helper checks storage mode. |
| `api.me()` | `GET /api/v1/me` | Sign in, camera setup, patient history. |
| `api.myProtocols()` | `GET /api/v1/patients/me/protocols` | Patient home, protocol detail, camera setup. |
| `api.createProtocol(body)` | `POST /api/v1/protocols` | Clinician editor, real patient IDs only. |
| `api.updateProtocol(id, body)` | `PATCH /api/v1/protocols/{id}` | Clinician editor, real protocol IDs only. |
| `api.createSession(protocolId)` | `POST /api/v1/sessions` | Camera setup. |
| `api.startSession(id, consentId)` | `POST /api/v1/sessions/{id}/start` | Camera setup and resume. |
| `api.completeSession(id)` | `POST /api/v1/sessions/{id}/complete` | Live session end. |
| `api.getSession(id)` | `GET /api/v1/sessions/{id}` | Result, follow-up, Twin (fixed demo ID). |
| `api.progress(patientId)` | `GET /api/v1/patients/{id}/progress` | Patient home, clinician dashboard, follow-up. |
| `api.createSummary(id)` | `POST /api/v1/sessions/{id}/summary` | Result and follow-up. |
| `sessionStreamUrl(id, token)` | `WS /api/v1/sessions/{id}/stream?token=...` | Live session. |

Not used by the frontend yet: `POST /api/v1/sessions/{id}/abort` and
`GET /api/v1/clinicians/me/patients` (both PROPOSED on `feature/lennox`).

**Response mapping (`lib/data.ts`):**

- `toSessionRecord()` maps a progress item (`session_id`, nested `metrics`) to
  the flat display record. Non-numeric metrics stay undefined (never zero);
  `started_at` is kept when the backend supplies it.
- `toProtocolView()` / `toProtocolParameters()` convert between the backend's
  flat `parameters` keys (`target_min_deg`, `target_max_deg`, `rest_min_deg`,
  `rest_max_deg`, `target_reps`, `hold_ms`, `side`, `camera`) and the display
  shape. Values the clinician did not enter are omitted, so the server's 422
  names them.
- Fallback rule: 404, 501, 502, 503, network failures and `VALIDATION_ERROR`
  422s return labelled fixtures; 401, 403, 409 and domain 422s are surfaced to
  the screen.

All business routes require authenticated identity and backend authorization;
health is public. Hiding a button in React is not security.

### Supabase and consent

The browser client in `src/lib/supabase.ts` is initialized only when
`VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are set. The anon key is public
and relies on Row Level Security. The service-role key, NVIDIA key and other
server credentials must never be referenced by the frontend or bundled in
`VITE_*` values.

The camera flow inserts a consent record through the signed-in Supabase client
so RLS applies. Session start requires an unrevoked consent row with
`purpose=camera_processing` and `consent_version=camera-processing-v1`. Local
synthetic mode selects the seeded/memory consent ID from the API `storage_mode`.

`api_contract.md` still marks these additive fields **PROPOSED / needs Steve's
review**. The frontend now consumes several of them (`persisted`, summary
`source`/`disclaimer`, `stream_token`, `simulated`) and is ready for `started_at`
and `comparison`. Keep that review status visible; do not silently rewrite the
contract's approval state.

### Stream payload and events

Client frame JSON fields are `type: "frame"`, `session_id`, increasing
`sequence`, monotonic `timestamp_ms`, and base64 JPEG `image_b64`. The backend
limits encoded frame length to 2,000,000 characters and enforces rate and
ordering. Server events are `measurement`, `quality_warning`, or `error`;
measurement and quality-warning events may carry `simulated`, and the UI shows
the SIMULATED label for them. A synthetic camera pattern verifies wiring only.

## 6. Backend changes the UI must account for

- **Authentication and authorization:** Supabase access tokens are validated by
  the API; roles come from trusted profile records. Synthetic development auth
  is accepted only when `APP_ENV=local` and `AUTH_MODE=dev`.
- **Storage:** health reports a storage mode; responses may include
  `persisted`. The UI never says data is saved when `persisted=false`.
- **Database boundaries:** RLS limits reads; writes go through reviewed backend
  paths. The browser must not write session metrics directly.
- **Camera and privacy:** `STORE_RAW_VIDEO` stays false. Frames are transient
  and never sent to NVIDIA. Ask for consent before camera access and stop
  tracks on pause/end/unmount.
- **Vision:** CPU MoveNet SinglePose Lightning or labelled fixture mode. The
  frontend receives estimates, quality events, transient landmarks and optional
  voice cues; it does not send keypoints or landmarks to the summary provider.
  Only validated numeric metrics go to NVIDIA. It fetches cue audio with the
  session bearer token and captions any fetch/play failure.
- **Summaries:** only validated numeric metrics go to the provider; the backend
  may return its deterministic fallback, which the UI now labels as such.
- **Operational state:** read health and configuration through approved
  channels rather than assuming the mode from the top-bar `DEMO` label.
- **Supabase migrations:** follow `docs/backend_guide.md`; do not run
  `supabase db push` until the local and remote ledgers are reconciled.

Backend readiness is tracked in [`TASK_TRACKER.md`](../TASK_TRACKER.md) and
[`backend_guide.md`](backend_guide.md).

## 7. Local setup and public configuration

### Whole stack

From the repository root:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
docker compose up --build
```

Open `http://localhost:5173`. API health is at
`http://localhost:8000/api/v1/health`; vision health at
`http://localhost:8001/health`. Do not overwrite an existing `.env`; never
paste or print its values into docs or chat.

### Frontend alone

```powershell
Set-Location frontend
npm ci
npm run dev
```

`node_modules` is shared across branches. Branches that predate PR #33 still
import `echarts`, which `feature/jess`/`develop` no longer install, so run
`npm ci` again after switching between them.

### Browser-visible variables

Every `VITE_*` variable becomes public browser configuration. Never place
secrets in these values.

| Variable | Read by | Meaning |
|---|---|---|
| `VITE_SUPABASE_URL` | `lib/supabase.ts` | Public Supabase project URL. |
| `VITE_SUPABASE_ANON_KEY` | `lib/supabase.ts` | Public anon/publishable key; access remains subject to RLS. |
| `VITE_API_BASE_URL` | `lib/api.ts` | API base URL; defaults to `http://localhost:8000`. |
| `VITE_FRAME_SAMPLE_RATE` | `LiveSessionScreen.tsx` | Desired live sampling rate; clamped to 5–8 fps. |
| `VITE_POLLING` | `vite.config.ts` | Vite file-watcher setting for Docker/Windows bind mounts. |

## 8. Tests and verification

Frontend tests (Vitest and Testing Library), 14 files:

- `src/App.test.tsx`, `src/app/RequireSession.test.tsx`
- `src/lib/data.test.ts`, `src/lib/data.integration.test.ts`,
  `src/lib/format.test.ts`, `src/lib/stream.test.ts`
- `src/features/sessions/CameraSetupScreen.test.tsx`,
  `LiveSessionScreen.test.tsx`, `PatientHomeScreen.test.tsx`,
  `SessionResultScreen.test.tsx`
- `src/features/follow-up/comparison.test.ts`, `FollowUpScreen.test.tsx`
- `src/features/recovery-twin/angleMapping.test.ts`,
  `RecoveryTwinScreen.test.tsx`

They cover response mapping and fallbacks, summary and session provenance,
protocol saving, the route guard, the follow-up comparison rules (including
that no judging language or calculated change appears), camera/session flows
and fixture replay. `src/test/setup.ts` sets a 5-second wait for async queries,
because lazy-loaded screens are slow under a full parallel run.

On 2026-11-29, on `feature/jess` (the code merged as PR #33): `npm run lint`
reported 0 errors (3 warnings), `npm run typecheck` 0 errors, `npm test` 107
tests passing in 14 files, `npm run build` passed, and Prettier reported no
issues. These are unit/component results only; there is no end-to-end,
real-camera, browser-rendering, clinical-accuracy or production-readiness
evidence.

Commands from `frontend/`:

```powershell
npm test
npm run lint
npm run typecheck
npm run build
npm run format:check
```

## 9. Remaining frontend work

### Done since the previous version of this guide

- Progress responses are mapped instead of cast; fixture IDs no longer error.
- Patient home uses the signed-in patient's live progress.
- Summary provenance, session fixture provenance and `persisted` are mapped and
  shown.
- Protocol editor saves through the real endpoints for real IDs, with rest
  range and server validation messages; fixture saves no longer claim success.
- Presentation route guard, expired-session handling and a confirmed sign-out
  in the top bar.
- Follow-up record page and session-to-session comparison section.
- New visual system, shared UI primitives, recharts-only charts, route-level
  code splitting.

### Waiting on backend (`feature/lennox`, PROPOSED)

1. `started_at` on session and progress responses — the UI already displays it.
2. `comparison` on summary responses — the UI already renders it.
3. `GET /api/v1/clinicians/me/patients` — wire it to replace the fixture
   patient list, which also makes live protocol saving reachable.
4. `POST /api/v1/sessions/{id}/abort` — not used yet; decide where an abort
   control belongs (for example abandoning setup or a stuck session).

These need Steve's contract review and a merge to `develop` first.

### Frontend gaps

1. Restore the development-only synthetic sign-in control (section 4.1).
2. Add the Twin rig asset and its `.gitignore` exception (section 4.8).
3. Real Twin replay needs an agreed API for per-frame measurements; keep the
   Twin fixture-backed until then.
4. Consent revocation needs a backend endpoint (section 4.4).
5. "Share with assigned clinician" needs an export or notification endpoint.
6. No shared checkbox or radio component; native controls keep their own styling.
7. Optional: display live angles to one decimal to match the contract, if
   reviewed.

### Before patient-facing use

- Review the camera-consent wording and legal/privacy terms.
- Browser-based review of keyboard, mobile, screen-reader behavior and contrast
  on rendered glass surfaces in all six themes.
- Keep projected estimates and generated summaries from being presented as
  diagnosis, treatment, prognosis, recovery or clinical progression.

## 10. UX, safety, and accessibility checklist

- Keep the `SafetyBanner` meaning visible: prototype, not a medical device;
  projected estimates, not clinical measurements; clinician owns protocol and
  interpretation.
- Label the angle **projected 2D knee-angle estimate** and use the precision the
  screen actually displays.
- Pair color with readable text and, where helpful, an icon.
- Associate every input with a label; keep visible keyboard focus and 44px
  touch targets.
- Keep camera consent separate from protocol acknowledgement; explain camera
  use before the browser permission prompt; do not claim frames are stored.
- Stop every media track on denial, loss of stream, pause, route exit or
  completion.
- Show no angle for unusable frames; never invent or interpolate a measurement
  or a date.
- Mark all fixtures as simulated; a passing wiring test is not evidence of pose
  accuracy or patient readiness.
- Rendering transient landmarks is allowed, but they are live-only and never
  persisted; do not treat them as clinical measurements or send them to NVIDIA.
- Voice cue audio requires the session bearer token; the `<audio>` element
  cannot attach that header, so fetch the MP3 and fall back to captions on any
  failure. No cue data is persisted.
- Never present a comparison as better, worse, improvement, decline or
  recovery; show recorded values only.
- Keep service-role, NVIDIA and other backend credentials out of frontend code,
  Vite variables, browser storage, logs, screenshots and commits.

## 11. Further reading

- [API contract](api_contract.md) — endpoints, states, errors and the accepted additive fields.
- [Architecture](ARCHITECTURE.md) — system boundaries and data flow.
- [Backend guide](backend_guide.md) — local services, Supabase, vision and summaries.
- [Task tracker](../TASK_TRACKER.md) — integration checks and remaining limits.
- [Post-discharge follow-up scope](post_discharge_follow_up.md) — use of the session record for follow-up.
- [Post-discharge frontend note](post_discharge_follow_up_frontend.md) — follow-up UI details and status.
- [Camera setup guide](camera-setup.md) — local camera test steps and limitations.
- [Model smoke test](model-smoke-test.md) — fixture and CPU MoveNet wiring checks.
- [Git workflow](GIT_WORKFLOW.md) — PR and shared review practices.
- [Visual screen reference (PDF)](frontend_visual_reference.pdf) — earlier screen mockups.
- [Product and technical blueprint (PDF)](RehabLoop_Full_Product_and_Technical_Blueprint.pdf) — current summary; the `_HISTORICAL_sapiens2` PDF is the superseded pre-switch design.

## 2026-12-13 — routing and verification status

- Setup→live now navigates to `/sessions/{id}/live?start=1` and remounts the
  live screen via `RouteRemountProvider`. A fake-camera fixture browser run
  reached `/live`, rendered the overlay, and opened the WebSocket with 86
  frames sent, but received 0 messages; no `voice_cue` or audio was observed.
  MoveNet was not browser-verified in that run.
- Full frontend suite: 215/215; a 20 s lazy-route timeout in
  `App.test.tsx` removed the timing flake. Typecheck clean. Backend/vision
  suites were green at the last full gate.
- Browser live check with a visible tab and an 8 fps fake camera: elbow
  flexion `…102` completed 8 reps with a 170° peak, usable frames and zero
  quality warnings. A hidden tab throttles the 125 ms frame timer to 1/s and
  the backend correctly rejects the resulting 1 s gaps; that is an E2E harness
  issue, not an app defect. Pause/resume produced no
  TEMPORAL_GAP/NON_MONOTONIC_TIMESTAMP warnings. The vision fixture replay
  restarts only on a genuinely new stream (single-user cursor by design);
  the frontend persists the frame sequence across remounts, so a normal
  pause/resume no longer over-counts (the earlier 13-instead-of-8 run was
  that missing persistence, since fixed).
- `frontend/README.md`, `docs/camera-setup.md`, and this guide had stale
  “no landmarks” wording; those were corrected in this doc pass.
