# Post-discharge video follow-up: frontend implementation

**Status (2026-11-29):** Frontend implemented on `feature/jess` and merged to
`develop` (PR #33). The dated comparison only shows live data once the backend's
PROPOSED `started_at` and `comparison` fields reach `develop`; see
[Implementation status](#implementation-status). This is a small addition to
RehabLoop's existing video-session result and history screens, not a new
follow-up or appointment system.

## Goal

After a completed video session, let the patient and physiotherapist review the
current recorded measurements beside the most recent earlier completed session
on the same protocol. The display should make the session dates, measure names,
units, and recording quality easy to scan. It presents measurements for
clinician review; it does not interpret them as clinical progress.

The comparison rule is owned by the backend. The frontend renders the selected
comparison and must not pick a prior session from another patient or protocol.

## Implementation status

What exists in `frontend/` now:

- **Data:** `SessionSummary.started_at` and `SummaryPayload.comparison` are
  typed (`types/index.ts`). `loadProgress` maps `session_id` and nested
  `metrics` into the display record and keeps `started_at` when supplied;
  missing metrics stay undefined. Patient home calls the progress endpoint for
  the signed-in patient.
- **Comparison rules:** `features/follow-up/comparison.ts` builds the table rows
  from the current session and the backend's `comparison`. It returns "no
  comparison" for `null`, refuses a comparison whose protocol ID or version
  differs, writes "Not recorded" for missing values, and computes no change.
- **Session result:** `SessionResultScreen` shows a **Session-to-session
  measurement comparison** section (`ComparisonSection.tsx`) below the stored
  measurements, with a link to the follow-up record.
- **Follow-up record page:** `/follow-up` (signed-in patient) and
  `/follow-up/:patientId` (clinician view of a selected patient) show a dated
  session history and the comparison for the latest completed, dated session.
  It is linked from the sidebar, patient home and each clinician dashboard
  patient row.
- **Tests:** `comparison.test.ts` and `FollowUpScreen.test.tsx` cover pairing,
  missing values, refusing cross-version comparisons, no judging language,
  neutral states and simulated labelling.

Still open:

- **Backend fields:** `started_at` and `comparison` are implemented on
  `feature/lennox` and recorded under **PROPOSED** in its `api_contract.md`, but
  are not on `develop`. Until they merge, live records show "Date not recorded"
  and "No earlier session to compare with". The demo record shows a complete,
  labelled-simulated example.
- **Clinician patient list:** the dashboard still lists fixture patients, so the
  clinician view reaches live records only with a real patient ID. Wiring
  `GET /api/v1/clinicians/me/patients` (also PROPOSED on `feature/lennox`)
  closes this.
- **Review:** Steve's review of the contract additions, and a browser check of
  the rendered pages, are still needed.

## Required contract and data handling

Before displaying a dated comparison, coordinate a small additive contract
change with the backend owner and record it under **PROPOSED** in
[`api_contract.md`](api_contract.md) for Steve and Lennox to review:

- Include the current session's `started_at` in session/progress data.
- Include an optional `comparison` object in the `POST
  /api/v1/sessions/{id}/summary` response. It should contain the prior session's
  ID, start time, protocol ID/version, and canonical metrics. Return
  `comparison: null` when there is no earlier completed session on the same
  protocol.
- Keep current and previous metrics numeric and traceable to their stored
  session records. Do not make the UI infer a comparison from generated text.

Normalize live progress responses in `lib/data.ts` instead of casting them:
map `session_id` to the display record ID, retain `started_at`, and flatten the
fields used by the session list and chart. Keep the existing simulated fixture
fallback visibly labeled. Use the authenticated patient's ID for the patient
history request.

## Screen changes

### Session result

Add a section to `SessionResultScreen` titled **Session-to-session measurement
comparison**. Use a semantic table with these columns:

| Measure | Current video (date) | Previous video (date) | Quality / context |
|---|---|---|---|
| Completed repetitions / configured target | Recorded count | Recorded count | Counted by session movement logic |
| Projected knee-angle range | Recorded range in degrees | Recorded range in degrees | Rounded 2D estimate from one camera view |
| Usable sampled frames | Recorded percentage | Recorded percentage | Share passing configured quality checks |

Show only available canonical values. Use 'Not recorded' or an equivalent
plain label for missing values; never turn missing data into zero. Keep quality
flags and the simulated/persisted state visible. Do not use color, arrows,
'better'/'worse' labels, or a calculated change to judge the result.

If there is no comparable earlier session, show a neutral message and retain
the current session measurements. If the comparison cannot load, say so without
hiding or replacing the current record. If the API reports `persisted=false`,
do not say the result was saved.

### Patient history

Connect the existing recent-session area in `PatientHomeScreen` to the live
progress helper for the signed-in patient. Keep the current fixture fallback
for demo/unavailable mode and show its simulated badge. Reuse the existing
history/chart components; no new navigation or appointment screen is needed.

### Clinician review

Reuse the existing clinician progress view and display the same paired values
when reviewing a selected patient's session. The API's patient assignment
checks remain authoritative; selecting a patient in the UI is not an access
control.

## Display and scope rules

- Put the session date, protocol/version, measure label, and unit beside every
  displayed value. Spell out labels instead of relying on unfamiliar
  abbreviations.
- Label knee angles as projected estimates from one camera view and round them
  as required by the API contract.
- Show quality limitations and unavailable measurements. Do not interpolate,
  invent, or compare sessions from different protocol versions.
- Keep the summary descriptive. Do not display a diagnosis, recovery claim,
  prognosis, treatment recommendation, or protocol change.
- Keep fixture values labeled simulated and preserve loading, empty, error, and
  not-persisted states.

## Acceptance criteria

Status as of 2026-11-29. "Met in the frontend" means implemented and covered by
unit/component tests; nothing here has been checked in a browser or against a
backend that returns the accepted additive fields.

- **Waiting on backend.** A result shows the current session and, when supplied
  by the backend, the correct previous completed session on the same protocol,
  with both dates. The frontend renders this; it needs `started_at` and
  `comparison` on `develop`.
- **Met in the frontend.** Missing or incomparable previous data produces a
  clear neutral state; the current session record remains visible.
- **Met in the frontend.** Patient history uses the authenticated patient's
  records in live mode and labels synthetic fallback data as simulated.
- **Partly met.** The same comparison can be reviewed in the clinician view
  (`/follow-up/:patientId`) without weakening server-side authorization. The
  clinician patient list is still fixtures until the assigned-patients endpoint
  is wired.
- **Met in the frontend.** The display contains no calculated clinical judgment
  and makes the projected angle and recording-quality limits clear.

## Ownership and related documents

`frontend/` is owned by Steve. Coordinate implementation with Steve and keep
the API changes additive and under **PROPOSED** until the shared review is
complete. This document is a frontend plan; it does not authorize changing the
shared API contract by itself.

- [Post-discharge follow-up scope](post_discharge_follow_up.md)
- [Backend implementation proposal](post_discharge_follow_up_backend.md)
- [API contract](api_contract.md)
- [Frontend guide](frontend_guide.md)
- [Architecture](ARCHITECTURE.md)
