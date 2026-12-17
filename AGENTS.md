# Repository guide

## Layout and ownership

- frontend/ is owned by Steve; no edits and no running/building the
  frontend container without the user's explicit approval.
- backend/, vision_service/, supabase/, and fixtures/ are owned by Lennox.
- docs/api_contract.md and docker-compose*.yml are shared; API changes need
  Steve's review before merge.
- Keep model weights, patient footage, and real patient data out of Git.
- Do not add AI attribution anywhere: no `Co-Authored-By` trailers, no
  "Generated with ..." lines, no author/contributor fields in created files.

## What RehabLoop is today

- FastAPI backend + separate FastAPI vision service, producing non-clinical
  numeric movement measurements for catalogued single-joint exercises
  (currently knee extension, elbow flexion, shoulder abduction, and shoulder
  flexion enabled), with a constrained LLM summary layer and a React
  frontend (out of scope).
- Pose estimation: MoveNet SinglePose Lightning (pretrained, LiteRT on CPU),
  not fine-tuned here (`vision_service/app/movenet_runner.py`).
  `VISION_MODE=fixture` (default) replays labelled synthetic keypoints,
  always marked simulated; `VISION_MODE=movenet` runs the real CPU model
  with weights outside Git. These are the only two modes.
- Movement analysis: deterministic geometry plus a rep-counting state
  machine, no ML (`backend/app/services/movement_engine.py`). The engine is
  parameterised by catalog triplet, side, and direction; angle bands are
  clinician-supplied protocol parameters, never invented, with no built-in
  bands for any exercise.
- LLM summary: NVIDIA-hosted model, validated numeric metrics in, validated
  text out (`backend/app/services/nvidia_summary.py`). The disallowed-claims
  filter rejects clinical language in generated text; the clinician-review
  note and disclaimer are fixed constants, never provider-controlled.
- Storage: Supabase Postgres with RLS, or an in-memory repository for local
  dev (`AUTH_MODE=dev`, `APP_ENV=local` only).
- No PyTorch and no Meta Sapiens2 anywhere. Offline R&D baselines live in
  `ml/` (CPU-only scikit-learn exercise recognition on pose features) and
  stay out of the production path unless their rights are cleared.

## Common commands

- Backend: cd backend; activate .venv; run ruff check ., ruff format --check .,
  mypy app, and pytest.
- Vision: cd vision_service; activate .venv; run ruff check ., mypy app, pytest.
 - Fixture/dev stack: docker compose up --build; check /api/v1/health and /health.
  Use the CPU overlay (`docker-compose.cpu.yml`) for real MoveNet; set
  `VISION_MODE=movenet` consistently in the backend and vision service.
- Synthetic fixtures: python backend/scripts/generate_synthetic_fixtures.py.

## Safety and data handling

- Never print, log, stage, or commit .env values. Check git check-ignore .env
  before every commit. Keep dependencies in repository-local virtual envs.
- STORE_RAW_VIDEO must remain false. Frames are transient and never go to NVIDIA.
- Internal R&D may build and evaluate exercise recognition, repetition
  segmentation/counting, and classifiers for movement categories or deviations
  that are explicitly defined by permitted dataset annotations. Outputs must
  describe the observed or dataset-defined movement pattern, not infer injury,
  danger, or a patient's clinical status. This covers pattern description
  only; recovery, prognosis, progression, treatment, and exercise targets
  stay excluded per the rules below.
- Longitudinal features may report changes in validated numeric measurements
  with their uncertainty and measurement limits. Do not present those changes
  as recovery, prognosis, or clinical progression, and do not recommend
  treatment or prescribe exercise targets. Clinical interpretation and targets
  belong to qualified professionals.
- LLM input is limited to validated numeric metrics; reject invented numbers,
  diagnosis, treatment, medication, prognosis, and unsupported recovery or
  clinical progression claims. LLM summaries may describe measured values and
  trends only, without assigning them a clinical meaning.
- Dataset `license_class` labels and withholding results from production do not
  grant permission to download, process, or use data for internal R&D. Verify
  the actual terms for the intended use before acquisition and use; do not use
  data whose terms are unclear or prohibit that use until permission is
  verified. Honor participant consent and originating ethics/IRB scope; do not
  infer that a project's ownership or an internal-only label expands it. Record
  attribution and restrictions, and keep research-only derivatives out of
  production unless the relevant rights are cleared.
- The backend guide's DPIA/legal-advice gate (§10) applies before any
  real-patient pilot and still blocks real-patient use. It does not by itself
  block training/evaluating on already-published third-party research datasets
  within their own license and consent scope; that use is governed by the
  dataset-verification rule above instead.
- Dataset/model discovery tools may research pose-estimation models
  (measurement accuracy, not diagnosis) or keypoint-validation datasets.
  Downloading any dataset still needs licence/consent verification first,
  and real patient data is never downloaded or used.
- Label all fixture output simulated/synthetic. Do not claim in-memory data was
  saved. Round projected angles and call them estimates.
- Never guess pose keypoint indices; use the active model's YAML mapping and
  fail closed while indices are placeholders.
- Dev auth is allowed only with APP_ENV=local. No auth or RLS bypasses.

## Working rules

- For ordinary work in Lennox-owned areas: inspect before changing, plan,
  implement, run the app/tests, fix what breaks, re-verify, update
  docs/tracker, and keep the app working. Prove it works (run it, hit the
  real endpoint, read the real output) before calling it done. Never
  manufacture test results or accuracy numbers.
- Make ordinary engineering decisions without asking; document them (commit
  message, doc update, or tracker note) and continue.
- Ask first before: destructive operations, production deployments, real
  patient data, paid external compute, unclear-license datasets, clinical
  protocol/threshold changes, irreversible external actions, or user-only
  credentials. Never bypass a safety rule to move faster.
- Project MCP servers are declared in `.mcp.json`; any interactive
  auth/approval for them needs the user in an interactive session.

## Changes and review

- Add migrations; never rewrite an applied migration. Do not apply migrations
  without the authorized Supabase workflow, never via improvised raw SQL
  against the live project.
- Keep API changes backward compatible and put unreviewed contract additions
  under PROPOSED (needs Steve's review).
- Work on feature/lennox. Never force-push or delete branches.
