"""Protocol and session lifecycle with server-side authorization and state checks."""

from __future__ import annotations

import asyncio
import logging
import time
from datetime import UTC, datetime, timedelta
from math import isfinite
from statistics import median
from typing import Any, NamedTuple
from uuid import uuid4

from fastapi import HTTPException

from ..core.auth import AuthUser, SessionTokenStore
from ..core.config import Settings
from ..schemas.protocol import CreateProtocolRequest, UpdateProtocolRequest
from ..schemas.session import (
    AssignedPatient,
    AssignedPatientsResponse,
    CompleteSessionRequest,
    CreateSessionRequest,
    ProgressResponse,
    SessionSummaryResponse,
    StartSessionRequest,
)
from ..schemas.stream import FrameEvent, VisionResponse
from ..schemas.summary import (
    ExercisePatternSummary,
    SummaryComparison,
    SummaryRequest,
    SummaryResult,
)
from .exercise_catalog import (
    Exercise,
    Side,
    effective_side,
    require_exercise,
)
from .movement_engine import EngineFrameResult, MovementEngine, ProjectedPoint, RepConfig
from .nvidia_summary import _joint_label, generate_summary
from .schemas_metrics import SessionMetrics
from .session_baseline import baseline_lines, build_baseline
from .session_repository import SessionRepository
from .vision_client import VisionInferenceClient, VisionUnavailableError
from .voice_guidance import (
    VoiceCue,
    VoiceGuidanceSelector,
    guidance_frame_from_result,
)

_logger = logging.getLogger(__name__)


class ResolvedProtocol(NamedTuple):
    exercise: Exercise
    side: Side
    rep_config: RepConfig
    target_reps: int


# Quality flag for a session completed after its in-process movement engine was
# lost (backend restart/reload). Its metrics are the last stored checkpoint, not
# the full session.
PROCESSING_STATE_LOST = "PROCESSING_STATE_LOST"


class SessionService:
    def __init__(
        self,
        settings: Settings,
        repository: SessionRepository,
        token_store: SessionTokenStore,
        vision_client: VisionInferenceClient | None = None,
    ) -> None:
        self.settings = settings
        self.repository = repository
        self.token_store = token_store
        # Optional: only used to fetch the vision service's shadow status when
        # summarising a session. None disables the pattern enrichment.
        self._vision_client = vision_client
        # Per-session movement engines live in this process only, so the API
        # must run as a single worker. Aggregates are checkpointed to storage
        # so a restart loses at most one checkpoint interval.
        self._engines: dict[str, MovementEngine] = {}
        self._last_activity: dict[str, float] = {}
        self._last_checkpoint: dict[str, float] = {}
        # session_id -> owning patient for sessions with an open stream grant.
        # Checked per frame instead of re-reading the session from storage
        # (several Supabase round trips per frame made live streams fall behind
        # the 750 ms gap limit). Every status change runs in this process.
        self._streaming: dict[str, str] = {}
        # At most one background checkpoint write per session. Completion,
        # abort and pause wait for it, so a late checkpoint can never land after
        # (and overwrite) a session's final metrics.
        self._checkpoints: dict[str, asyncio.Task[None]] = {}
        # Deterministic voice cue selection per session and the cues that have
        # been selected but not yet delivered to the stream (waiting on audio).
        self._voice_selectors: dict[str, VoiceGuidanceSelector] = {}
        self._voice_cues: dict[str, list[VoiceCue]] = {}
        self._voice_simulated: dict[str, bool] = {}
        self._voice_last_timestamp: dict[str, int] = {}
        # Per-frame angle samples for the Recovery Twin replay, stored with
        # the final metrics at completion (additive metrics key, no schema
        # change). Capped so a very long session cannot grow unboundedly.
        self._angle_traces: dict[str, list[dict[str, Any]]] = {}

    async def create_protocol(self, user: AuthUser, body: CreateProtocolRequest) -> dict[str, Any]:
        if user.role != "clinician":
            raise HTTPException(status_code=403, detail="Clinician role required")
        patient_id = str(body.patient_id)
        if not await self.repository.clinician_has_patient(user.user_id, patient_id):
            raise HTTPException(status_code=403, detail="Patient assignment required")
        self._protocol_configuration(body.parameters)
        now = datetime.now(UTC).isoformat()
        protocol = {
            "id": str(uuid4()),
            "patient_id": patient_id,
            "clinician_id": user.user_id,
            "protocol_name": body.protocol_name,
            "version": 1,
            "parameters": body.parameters,
            "approved_at": now,
            "active": True,
            "persisted": False,
        }
        return await self.repository.create_protocol(protocol)

    async def update_protocol(
        self, user: AuthUser, protocol_id: str, body: UpdateProtocolRequest
    ) -> dict[str, Any]:
        if user.role != "clinician":
            raise HTTPException(status_code=403, detail="Clinician role required")
        current = await self.repository.get_protocol(protocol_id)
        if current is None:
            raise HTTPException(status_code=404, detail="Protocol not found")
        if current[
            "clinician_id"
        ] != user.user_id or not await self.repository.clinician_has_patient(
            user.user_id, current["patient_id"]
        ):
            raise HTTPException(status_code=404, detail="Protocol not found")
        parameters = current["parameters"]
        if body.parameters is not None:
            current_exercise = current["parameters"].get("exercise_type", "knee_extension")
            requested_exercise = body.parameters.get("exercise_type", current_exercise)
            if requested_exercise != current_exercise:
                raise HTTPException(
                    status_code=422,
                    detail=(
                        "exercise_type is fixed for an existing protocol; "
                        "create a new protocol instead"
                    ),
                )
            # A patch merges into the current parameters: keys the editor does
            # not control (dwell, minimum-rep timing, unknown extras) survive,
            # and a missing exercise_type/side keeps the current value instead
            # of defaulting to knee/left.
            parameters = {**current["parameters"], **body.parameters}
        self._protocol_configuration(parameters)
        updated = {
            **current,
            "id": str(uuid4()),
            "version": current["version"] + 1,
            "parameters": parameters,
            "active": current["active"] if body.active is None else body.active,
            "approved_at": datetime.now(UTC).isoformat(),
            "persisted": False,
        }
        version = await self.repository.update_protocol_version(protocol_id, updated)
        if version is None:
            raise HTTPException(
                status_code=409, detail="Protocol changed; reload it before updating"
            )
        return version

    async def my_protocols(self, user: AuthUser) -> list[dict[str, Any]]:
        if user.role != "patient":
            raise HTTPException(status_code=403, detail="Patient role required")
        return await self.repository.list_protocols(user.user_id)

    async def patient_protocols(self, user: AuthUser, patient_id: str) -> list[dict[str, Any]]:
        """Active protocols for one patient: the patient themself, or a clinician
        with an active assignment. Anyone else gets 404, as for sessions."""
        if user.role == "patient" and user.user_id == patient_id:
            return await self.repository.list_protocols(patient_id)
        if user.role == "clinician" and await self.repository.clinician_has_patient(
            user.user_id, patient_id
        ):
            return await self.repository.list_protocols(patient_id)
        raise HTTPException(status_code=404, detail="Patient not found")

    async def create_session(self, user: AuthUser, body: CreateSessionRequest) -> dict[str, Any]:
        protocol = await self.repository.get_protocol(str(body.protocol_id))
        if protocol is None or not protocol["active"]:
            raise HTTPException(status_code=404, detail="Protocol not found")
        if user.role == "patient":
            if protocol["patient_id"] != user.user_id:
                raise HTTPException(status_code=404, detail="Protocol not found")
        elif user.role == "clinician":
            if not await self.repository.clinician_has_patient(
                user.user_id, protocol["patient_id"]
            ):
                raise HTTPException(status_code=404, detail="Protocol not found")
        else:
            raise HTTPException(status_code=403, detail="Role cannot create sessions")

        resolved = self._protocol_configuration(protocol["parameters"])
        exercise = resolved.exercise
        if self.settings.vision_mode == "fixture":
            model_version = "fixture-simulated"
            mapping_version = exercise.mapping_version
        else:
            model_version = self.settings.movenet_model_name
            mapping_version = exercise.movenet_mapping_version
        session_id = str(uuid4())
        engine = self._build_engine(resolved, model_version, mapping_version)
        self._engines[session_id] = engine
        self._last_activity[session_id] = time.monotonic()
        session = {
            "session_id": session_id,
            "protocol_id": protocol["id"],
            "protocol_version": protocol["version"],
            "patient_id": protocol["patient_id"],
            "clinician_id": protocol["clinician_id"],
            "model_version": model_version,
            "keypoint_mapping_version": mapping_version,
            "analytics_version": exercise.analytics_version,
            "exercise_type": exercise.id,
            "measured_joint": exercise.measured_joint,
            "side": resolved.side,
            "camera_view": exercise.camera_view,
            "status": "draft",
            "metrics": engine.metrics(),
            "quality_flags": engine.quality_flags,
            "raw_video_stored": False,
            "persisted": False,
            "created_at": datetime.now(UTC).isoformat(),
        }
        return await self.repository.create_session(session)

    async def start_session(
        self, user: AuthUser, session_id: str, body: StartSessionRequest
    ) -> SessionSummaryResponse:
        session = await self._get_authorized_session(user, session_id)
        if session["patient_id"] != user.user_id:
            raise HTTPException(status_code=403, detail="Only the session owner can start it")
        if session["status"] not in {"draft", "ready", "paused"}:
            raise HTTPException(
                status_code=409, detail="Session cannot be started from its current state"
            )
        if not body.camera_checks_passed:
            raise HTTPException(status_code=409, detail="Camera setup checks have not passed")
        if not await self.repository.consent_is_valid(
            body.consent_record_id, session["patient_id"]
        ):
            raise HTTPException(status_code=403, detail="Valid camera consent is required")
        if session_id not in self._engines:
            if session.get("started_at"):
                # Measurements from before the restart cannot be merged with a
                # fresh engine without double counting or gaps.
                raise HTTPException(
                    status_code=409,
                    detail=(
                        "Session processing state was lost after a server restart; "
                        "complete or abort this session and start a new one"
                    ),
                )
            protocol = await self.repository.get_protocol(session["protocol_id"])
            if protocol is None:
                raise HTTPException(status_code=404, detail="Protocol not found")
            resolved = self._protocol_configuration(protocol["parameters"])
            session_exercise = session.get("exercise_type")
            session_side = session.get("side")
            if isinstance(session_exercise, str) and session_side in ("left", "right"):
                try:
                    exercise = require_exercise(session_exercise)
                except KeyError:
                    exercise = resolved.exercise
                else:
                    resolved = ResolvedProtocol(
                        exercise, session_side, resolved.rep_config, resolved.target_reps
                    )
            self._engines[session_id] = self._build_engine(
                resolved,
                session["model_version"],
                session["keypoint_mapping_version"],
            )
        # Resuming a paused session keeps its original start time: started_at
        # orders follow-up comparisons and dates the session in responses.
        updates: dict[str, Any] = {"status": "active"}
        if not session.get("started_at"):
            updates["started_at"] = datetime.now(UTC).isoformat()
        updated = await self.repository.update_session(session_id, updates)
        if updated is None:
            raise HTTPException(status_code=404, detail="Session not found")
        self._last_activity[session_id] = time.monotonic()
        self._streaming[session_id] = session["patient_id"]
        token = self.token_store.issue(user, session_id, self.settings.session_token_ttl_seconds)
        return self._response(updated, stream_token=token)

    async def complete_session(
        self, user: AuthUser, session_id: str, _body: CompleteSessionRequest
    ) -> SessionSummaryResponse:
        session = await self._get_authorized_session(user, session_id)
        if user.user_id != session["patient_id"] and user.role != "clinician":
            raise HTTPException(status_code=403, detail="Session completion denied")
        if session["status"] not in {"active", "paused"}:
            raise HTTPException(
                status_code=409, detail="Session cannot be completed from its current state"
            )
        await self._stop_streaming(session_id)
        engine = self._engines.get(session_id)
        quality_flags = list(session.get("quality_flags", []))
        rep_events: list[dict[str, Any]] = []
        if engine is not None:
            metrics = engine.metrics()
            quality_flags.extend(engine.quality_flags)
            rep_events = _rep_event_rows(engine)
            angle_trace = self._angle_traces.get(session_id)
            if angle_trace:
                metrics["angle_trace"] = angle_trace
        else:
            # Engine lost (restart): keep the last checkpoint and say so.
            metrics = session["metrics"]
            quality_flags.append(PROCESSING_STATE_LOST)
        if not metrics.get("usable_frame_pct"):
            quality_flags.append("NO_VALID_FRAMES")
        updated = await self.repository.complete_session(
            session_id,
            datetime.now(UTC).isoformat(),
            metrics,
            sorted(set(quality_flags)),
            rep_events,
        )
        if updated is None:
            raise HTTPException(
                status_code=409, detail="Session changed; reload it before completing"
            )
        # Queue the closing cue before dropping per-session state so an open
        # stream can flush it one last time.
        self.queue_session_complete(session_id)
        self._forget(session_id, drop_cues=False)
        return self._response(updated)

    async def abort_session(self, user: AuthUser, session_id: str) -> SessionSummaryResponse:
        """End an unfinished session without completing it. Nothing is
        summarized or compared; stored checkpoint aggregates are kept."""
        session = await self._get_authorized_session(user, session_id)
        if user.user_id != session["patient_id"] and user.role != "clinician":
            raise HTTPException(status_code=403, detail="Session abort denied")
        await self._stop_streaming(session_id)
        updated = await self.repository.abort_session(session_id, datetime.now(UTC).isoformat())
        if updated is None:
            raise HTTPException(
                status_code=409, detail="Session cannot be aborted from its current state"
            )
        self._forget(session_id)
        return self._response(updated)

    async def sweep_idle_sessions(self) -> list[str]:
        """Abort unfinished sessions idle longer than the configured timeout.

        Sessions with recent activity in this process are excluded; others are
        judged by their stored start (or creation) time.
        """
        timeout = self.settings.session_idle_timeout_seconds
        now = time.monotonic()
        recent = [
            session_id for session_id, last in self._last_activity.items() if now - last < timeout
        ]
        cutoff = (datetime.now(UTC) - timedelta(seconds=timeout)).isoformat()
        aborted = await self.repository.abort_stale_sessions(cutoff, recent)
        for session_id in aborted:
            self._forget(session_id)
        if aborted:
            _logger.info("Aborted %d idle session(s)", len(aborted))
        return aborted

    def _forget(self, session_id: str, *, drop_cues: bool = True) -> None:
        self.token_store.revoke_session(session_id)
        self._engines.pop(session_id, None)
        self._last_activity.pop(session_id, None)
        self._last_checkpoint.pop(session_id, None)
        self._streaming.pop(session_id, None)
        self._voice_selectors.pop(session_id, None)
        self._voice_simulated.pop(session_id, None)
        self._voice_last_timestamp.pop(session_id, None)
        self._angle_traces.pop(session_id, None)
        if drop_cues:
            self._voice_cues.pop(session_id, None)
        task = self._checkpoints.pop(session_id, None)
        if task is not None and not task.done():
            task.cancel()

    async def get_session(self, user: AuthUser, session_id: str) -> SessionSummaryResponse:
        session = await self._get_authorized_session(user, session_id)
        return self._response(session)

    async def process_frame(
        self,
        user: AuthUser,
        session_id: str,
        frame: FrameEvent,
        vision_client: VisionInferenceClient,
    ) -> dict[str, Any]:
        if frame.session_id != session_id:
            raise HTTPException(status_code=422, detail="Frame session ID does not match stream")
        owner = self._streaming.get(session_id)
        if owner is None:
            raise HTTPException(status_code=409, detail="Session is not active")
        if user.user_id != owner:
            raise HTTPException(status_code=403, detail="Only the session owner can stream frames")
        engine = self._engines.get(session_id)
        if engine is None:
            raise HTTPException(status_code=409, detail="Session processing state is unavailable")
        try:
            vision: VisionResponse = await vision_client.infer_exercise(
                frame, engine.exercise_type, engine.side
            )
        except VisionUnavailableError as exc:
            raise HTTPException(status_code=503, detail="vision service unavailable") from exc
        if vision.sequence != frame.sequence or vision.timestamp_ms != frame.timestamp_ms:
            raise HTTPException(
                status_code=502, detail="Vision response did not match the input frame"
            )

        landmarks = {
            name: ProjectedPoint(
                x=point.x,
                y=point.y,
                confidence=point.confidence,
                valid=point.valid,
            )
            for name, point in vision.landmarks.items()
        }
        # Landmarks are transient live-only data; aggregates store metrics only.
        landmark_payload = {
            name: {
                "x": point.x,
                "y": point.y,
                "confidence": point.confidence,
                "valid": point.valid,
            }
            for name, point in landmarks.items()
        }
        result = engine.process(
            landmarks,
            vision.timestamp_ms,
            person_count=1 if vision.person_detected else 0,
            model_version=vision.model,
            mapping_version=vision.mapping_version,
            simulated=vision.simulated,
        )
        cue = self._voice_cue(session_id, result)
        if cue is not None:
            self._voice_cues.setdefault(session_id, []).append(cue)
        trace_angle = result.projected_angle_deg
        if trace_angle is None:
            trace_angle = result.projected_knee_angle_deg
        trace = self._angle_traces.setdefault(session_id, [])
        if len(trace) < 3600:
            trace.append(
                {
                    "timestamp_ms": frame.timestamp_ms,
                    "angle_deg": round(trace_angle, 2) if trace_angle is not None else None,
                    "rep_count": result.rep_count,
                    "state": result.state,
                    "usable": result.usable,
                }
            )
        await self._record_activity(session_id, engine)
        confidence_values = [
            point.confidence
            for name, point in vision.landmarks.items()
            if name in engine.landmark_names
        ]
        confidence = round(min(confidence_values), 2) if confidence_values else None
        if result.usable and result.projected_angle_deg is not None:
            return {
                "type": "measurement",
                "sequence": frame.sequence,
                "timestamp_ms": frame.timestamp_ms,
                "projected_angle_deg": result.projected_angle_deg,
                "projected_knee_angle_deg": result.projected_knee_angle_deg,
                "exercise_type": result.exercise_type,
                "measured_joint": result.measured_joint,
                "side": result.side,
                "rep_count": result.rep_count,
                "state": result.state,
                "quality": {"usable": True, "reason": None, "confidence": confidence},
                "model_version": vision.model,
                "simulated": vision.simulated,
                "landmarks": landmark_payload,
            }
        reason = result.quality_flags[0] if result.quality_flags else "MEASUREMENT_UNAVAILABLE"
        return {
            "type": "quality_warning",
            "sequence": frame.sequence,
            "timestamp_ms": frame.timestamp_ms,
            "reason": reason,
            "message": "Measurement unavailable for this frame.",
            "rep_count": result.rep_count,
            "model_version": vision.model,
            "simulated": vision.simulated,
            "landmarks": landmark_payload,
            "projected_angle_deg": result.projected_angle_deg,
            "exercise_type": result.exercise_type,
            "measured_joint": result.measured_joint,
            "side": result.side,
        }

    def _voice_cue(self, session_id: str, result: EngineFrameResult) -> VoiceCue | None:
        """Advance this session's deterministic cue selector for one frame.

        Pure selection (no I/O, no network): the returned cue is queued for the
        stream and synthesized off the frame path.
        """
        self._voice_simulated[session_id] = result.simulated
        self._voice_last_timestamp[session_id] = result.timestamp_ms
        if not self.settings.voice_guidance_enabled:
            return None
        selector = self._voice_selectors.get(session_id)
        if selector is None:
            exercise = require_exercise(result.exercise_type)
            selector = VoiceGuidanceSelector(
                min_gap_ms=self.settings.voice_min_gap_ms,
                cooldown_ms=self.settings.voice_cue_cooldown_ms,
                confirm_frames=self.settings.voice_confirm_frames,
                form_cues=exercise.form_cues,
                visibility_cue_id=exercise.visibility_cue_id,
            )
            self._voice_selectors[session_id] = selector
        cue = selector.advance(
            guidance_frame_from_result(
                timestamp_ms=result.timestamp_ms,
                rep_count=result.rep_count,
                state=result.state,
                usable=result.usable,
                quality_flags=result.quality_flags,
                simulated=result.simulated,
            )
        )
        return cue

    def consume_voice_cues(self, session_id: str) -> list[VoiceCue]:
        """Cues selected since the last call, in order (the stream drains these)."""
        return self._voice_cues.pop(session_id, [])

    def queue_session_complete(self, session_id: str) -> None:
        """Queue the session-complete cue so the stream can flush it before it closes.

        Uses the last engine timestamp so the cue stays on the session's clock
        rather than the wall clock.
        """
        if not self.settings.voice_guidance_enabled:
            return
        selector = self._voice_selectors.get(session_id)
        if selector is None:
            return
        cue = selector.complete(
            self._voice_last_timestamp.get(session_id, 0),
            simulated=self._voice_simulated.get(session_id, False),
        )
        if cue is not None:
            self._voice_cues.setdefault(session_id, []).append(cue)

    async def _record_activity(self, session_id: str, engine: MovementEngine) -> None:
        now = time.monotonic()
        self._last_activity[session_id] = now
        last = self._last_checkpoint.get(session_id)
        if last is not None and now - last < self.settings.metrics_checkpoint_seconds:
            return
        in_flight = self._checkpoints.get(session_id)
        if in_flight is not None and not in_flight.done():
            return
        self._last_checkpoint[session_id] = now
        # Off the frame path: a slow storage write must not delay frames.
        self._checkpoints[session_id] = asyncio.create_task(
            self._write_checkpoint(session_id, engine.metrics())
        )

    async def _write_checkpoint(self, session_id: str, metrics: dict[str, Any]) -> None:
        try:
            await self.repository.checkpoint_metrics(session_id, metrics)
        except Exception:  # noqa: BLE001 - a checkpoint must never break the stream
            _logger.warning("Metric checkpoint failed for a session; streaming continues")

    async def _stop_streaming(self, session_id: str) -> None:
        """Reject further frames, then wait for any in-flight checkpoint."""
        self._streaming.pop(session_id, None)
        task = self._checkpoints.pop(session_id, None)
        if task is not None:
            await task

    async def pause_stream(self, session_id: str) -> None:
        await self._stop_streaming(session_id)
        engine = self._engines.get(session_id)
        if engine is not None:
            try:
                await self.repository.checkpoint_metrics(session_id, engine.metrics())
            except Exception:  # noqa: BLE001
                _logger.warning("Metric checkpoint on pause failed for a session")
        await self.repository.pause_active_session(session_id)
        self.token_store.revoke_session(session_id)

    async def progress(self, user: AuthUser, patient_id: str) -> ProgressResponse:
        if user.role == "patient" and user.user_id != patient_id:
            raise HTTPException(status_code=404, detail="Patient not found")
        if user.role == "clinician" and not await self.repository.clinician_has_patient(
            user.user_id, patient_id
        ):
            raise HTTPException(status_code=404, detail="Patient not found")
        if user.role not in {"patient", "clinician"}:
            raise HTTPException(status_code=403, detail="Role cannot view progress")
        records = await self.repository.list_sessions(patient_id)
        return ProgressResponse(
            patient_id=patient_id,
            sessions=[self._response(record) for record in records],
            persisted=self.repository.storage_mode == "supabase",
        )

    async def assigned_patients(self, user: AuthUser) -> AssignedPatientsResponse:
        """The caller's own active patient assignments; never another clinician's."""
        if user.role != "clinician":
            raise HTTPException(status_code=403, detail="Clinician role required")
        rows = await self.repository.list_clinician_patients(user.user_id)
        return AssignedPatientsResponse(
            clinician_id=user.user_id,
            patients=[AssignedPatient(**row) for row in rows],
            persisted=self.repository.storage_mode == "supabase",
        )

    async def generate_session_summary(
        self,
        user: AuthUser,
        session_id: str,
        request: SummaryRequest,
    ) -> SummaryResult:
        session = await self._get_authorized_session(user, session_id)
        if session["status"] != "completed":
            raise HTTPException(
                status_code=409, detail="Complete the session before requesting a summary"
            )
        if not request.regenerate:
            cached = await self.repository.get_summary(session_id)
            if cached is not None:
                return SummaryResult.model_validate(cached).model_copy(
                    update={"persisted": self.repository.storage_mode == "supabase"}
                )
        metrics = SessionMetrics.model_validate(session["metrics"])
        earlier = await self._comparable_earlier_sessions(session)
        previous_record: dict[str, Any] | None = None
        previous_metrics: SessionMetrics | None = None
        if earlier and earlier[-1][1] is not None:
            previous_record, previous_metrics = earlier[-1]
        result = await generate_summary(
            metrics,
            self.settings,
            previous_metrics=previous_metrics,
            quality_flags=session.get("quality_flags", []),
        )
        baseline = build_baseline(
            [m for _record, m in earlier if m is not None],
            protocol_id=session["protocol_id"],
            protocol_version=session["protocol_version"],
            model_version=session["model_version"],
            keypoint_mapping_version=session["keypoint_mapping_version"],
            analytics_version=session["analytics_version"],
        )
        updates: dict[str, Any] = {}
        if previous_record is not None:
            updates["comparison"] = self._comparison(previous_record)
        extra_lines: list[str] = []
        if baseline is not None:
            updates["baseline"] = baseline
            extra_lines.extend(baseline_lines(baseline, joint_label=_joint_label(metrics)))
        pattern = await self._exercise_pattern(session)
        if pattern is not None:
            updates["exercise_pattern"] = pattern
            extra_lines.append(_pattern_line(pattern))
        if extra_lines:
            updates["observed_values"] = [*result.observed_values, *extra_lines]
        if updates:
            result = result.model_copy(update=updates)
        stored_copy = result.model_copy(
            update={"persisted": self.repository.storage_mode == "supabase"}
        )
        stored = await self.repository.save_summary(session_id, stored_copy.model_dump(mode="json"))
        return result.model_copy(update={"persisted": stored})

    async def _exercise_pattern(self, session: dict[str, Any]) -> ExercisePatternSummary | None:
        """Shadow movement-pattern verdict for this session, if any.

        Best-effort enrichment: a missing client, an unreadable snapshot or
        too few matching windows yields None, never an error.
        """
        if self._vision_client is None:
            return None
        try:
            snapshot = await self._vision_client.shadow_snapshot()
        except Exception:  # noqa: BLE001 - a pattern lookup must never fail a summary
            return None
        if snapshot is None:
            return None
        exercise_type, _side = await self._effective_provenance(session)
        return _summarise_pattern(
            snapshot,
            exercise_type,
            _parse_timestamp(session.get("started_at")),
            _parse_timestamp(session.get("ended_at")),
        )

    async def _comparable_earlier_sessions(
        self, session: dict[str, Any]
    ) -> list[tuple[dict[str, Any], SessionMetrics | None]]:
        """Every comparable earlier completed session, oldest first.

        Comparability is the follow-up identity: same patient, completed,
        started before this session, same protocol ID/version, same exercise
        and side, and the same model, keypoint-mapping and analytics
        versions. Metrics are validated per session; an unreadable session
        yields ``None`` in its pair and is skipped by baseline consumers,
        while the previous-session lookup below still refuses to step
        around it.
        """
        current_start = _parse_timestamp(session.get("started_at"))
        if current_start is None:
            return []
        current_exercise, current_side = await self._effective_provenance(session)
        identity = (
            "protocol_id",
            "protocol_version",
            "model_version",
            "keypoint_mapping_version",
            "analytics_version",
        )
        candidates: list[tuple[datetime, dict[str, Any]]] = []
        for record in await self.repository.list_sessions(session["patient_id"]):
            if (
                record["session_id"] == session["session_id"]
                or record.get("patient_id", session["patient_id"]) != session["patient_id"]
                or record["status"] != "completed"
                or any(record.get(key) != session.get(key) for key in identity)
                or any(_unknown_version(record.get(key)) for key in identity)
            ):
                continue
            # Follow-up is only within one exercise and one side. Legacy rows
            # have no stored provenance, so derive it from their protocol
            # parameters (exercise_type defaults to knee; side is required for
            # non-knee and recorded as unknown when absent).
            record_exercise, record_side = await self._effective_provenance(record)
            if (record_exercise, record_side) != (current_exercise, current_side):
                continue
            started = _parse_timestamp(record.get("started_at"))
            if started is not None and started < current_start:
                candidates.append((started, record))
        candidates.sort(key=lambda item: item[0])
        validated: list[tuple[dict[str, Any], SessionMetrics | None]] = []
        for _started, record in candidates:
            try:
                validated.append((record, SessionMetrics.model_validate(record["metrics"])))
            except (TypeError, ValueError):
                validated.append((record, None))
        return validated

    async def _previous_comparable_session(
        self, session: dict[str, Any]
    ) -> tuple[dict[str, Any], SessionMetrics] | None:
        """The same patient's latest completed session that started before this
        one, on the same protocol ID and version, measured with the same model,
        keypoint-mapping and analytics versions.

        Anything else is not comparable: a different protocol version can have
        different clinician-set targets, and a different measurement version
        can produce different numbers for the same movement. Returns None
        rather than an older session when the latest candidate's metrics are
        unreadable, so a gap is never silently filled.
        """
        earlier = await self._comparable_earlier_sessions(session)
        if not earlier:
            return None
        latest_record, latest_metrics = earlier[-1]
        if latest_metrics is None:
            return None
        return latest_record, latest_metrics

    async def _effective_provenance(self, record: dict[str, Any]) -> tuple[str, str]:
        """Return (exercise_id, side), deriving legacy rows from their protocol.

        New sessions store this provenance on the session/metrics. Old sessions
        do not; their protocol parameters still carry ``side`` and implicitly
        knee_extension. Missing side is ``unknown``, never guessed.
        """
        exercise_id = record.get("exercise_type")
        side = record.get("side")
        metrics = record.get("metrics") or {}
        if not isinstance(exercise_id, str):
            exercise_id = metrics.get("exercise_type")
        if side not in ("left", "right"):
            side = metrics.get("side")
        if not isinstance(exercise_id, str) or side not in ("left", "right"):
            protocol = await self.repository.get_protocol(record["protocol_id"])
            parameters = (protocol or {}).get("parameters") or {}
            exercise_id = parameters.get("exercise_type", "knee_extension")
            side = parameters.get("side", "unknown")
        if not isinstance(exercise_id, str):
            exercise_id = "knee_extension"
        if side not in ("left", "right"):
            side = "unknown"
        try:
            require_exercise(exercise_id)
        except KeyError:
            exercise_id = "knee_extension"
        return exercise_id, side

    def _comparison(self, record: dict[str, Any]) -> SummaryComparison:
        return SummaryComparison(
            previous_session_id=record["session_id"],
            previous_started_at=record["started_at"],
            protocol_id=record["protocol_id"],
            protocol_version=record["protocol_version"],
            model_version=record["model_version"],
            keypoint_mapping_version=record["keypoint_mapping_version"],
            analytics_version=record["analytics_version"],
            metrics=dict(record["metrics"]),
            quality_flags=list(record.get("quality_flags", [])),
        )

    async def _get_authorized_session(self, user: AuthUser, session_id: str) -> dict[str, Any]:
        session = await self.repository.get_session(session_id)
        if session is None:
            raise HTTPException(status_code=404, detail="Session not found")
        if session["patient_id"] == user.user_id:
            return session
        if user.role == "clinician" and await self.repository.clinician_has_patient(
            user.user_id, session["patient_id"]
        ):
            return session
        raise HTTPException(status_code=404, detail="Session not found")

    def _response(
        self, session: dict[str, Any], *, stream_token: str | None = None
    ) -> SessionSummaryResponse:
        return SessionSummaryResponse(
            **{
                key: session[key]
                for key in (
                    "session_id",
                    "protocol_id",
                    "protocol_version",
                    "model_version",
                    "keypoint_mapping_version",
                    "analytics_version",
                    "status",
                    "metrics",
                    "quality_flags",
                    "raw_video_stored",
                )
            },
            persisted=session.get("persisted", self.repository.storage_mode == "supabase"),
            stream_token=stream_token,
            started_at=session.get("started_at"),
            exercise_type=session.get("exercise_type", "knee_extension"),
            measured_joint=session.get("measured_joint", "knee"),
            side=session.get("side", "unknown"),
            camera_view=session.get("camera_view"),
        )

    def _build_engine(
        self,
        resolved: ResolvedProtocol | dict[str, Any],
        model_version: str,
        mapping_version: str,
    ) -> MovementEngine:
        if isinstance(resolved, dict):
            resolved = self._protocol_configuration(resolved)
        return MovementEngine(
            rep_config=resolved.rep_config,
            target_reps=resolved.target_reps,
            min_confidence=self.settings.landmark_min_confidence,
            smoothing_alpha=self.settings.knee_angle_smoothing_alpha,
            model_version=model_version,
            mapping_version=mapping_version,
            exercise_type=resolved.exercise.id,
            measured_joint=resolved.exercise.measured_joint,
            side=resolved.side,
            landmark_names=resolved.exercise.triplet(resolved.side),
            angle_direction=resolved.exercise.direction,
            mirror_angles=resolved.exercise.direction == "closes",
            camera_view=resolved.exercise.camera_view,
        )

    @staticmethod
    def _protocol_configuration(parameters: dict[str, Any]) -> ResolvedProtocol:
        required = ("rest_min_deg", "rest_max_deg", "target_min_deg", "target_max_deg")
        missing = [name for name in required if name not in parameters]
        if "target_reps" not in parameters:
            missing.append("target_reps")
        if missing:
            raise HTTPException(
                status_code=422,
                detail=f"Clinician protocol is missing required fields: {', '.join(missing)}",
            )

        exercise_id = parameters.get("exercise_type", "knee_extension")
        if not isinstance(exercise_id, str):
            raise HTTPException(status_code=422, detail="exercise_type must be a string")
        try:
            exercise = require_exercise(exercise_id)
        except KeyError as exc:
            raise HTTPException(
                status_code=422, detail=f"Unknown exercise_type: {exercise_id}"
            ) from exc

        side = effective_side(parameters)
        if exercise.id != "knee_extension" and side is None:
            raise HTTPException(
                status_code=422,
                detail=f"side must be left or right for {exercise.id}",
            )
        if side is None:
            # Legacy knee protocols predate the side field. The old engine used
            # the vision service's target side (default left); knee measurements
            # are symmetric in the landmark triplet, so this preserves behavior.
            side = "left"

        try:
            for name in required:
                raw_value = parameters[name]
                if (
                    isinstance(raw_value, bool)
                    or not isinstance(raw_value, (int, float))
                    or not isfinite(float(raw_value))
                ):
                    raise ValueError(f"{name} must be a finite number")

            def integer_parameter(name: str, default: int | None = None) -> int:
                raw_value = parameters.get(name, default)
                if (
                    isinstance(raw_value, bool)
                    or not isinstance(raw_value, (int, float))
                    or not float(raw_value).is_integer()
                ):
                    raise ValueError(f"{name} must be an integer")
                return int(raw_value)

            rest_min = float(parameters["rest_min_deg"])
            rest_max = float(parameters["rest_max_deg"])
            target_min = float(parameters["target_min_deg"])
            target_max = float(parameters["target_max_deg"])
            dwell_ms = integer_parameter("dwell_ms", 200)
            hold_ms = integer_parameter("hold_ms", 400)
            min_rep_duration_ms = integer_parameter("min_rep_duration_ms", 250)
            target_reps = integer_parameter("target_reps")
            if target_reps < 1:
                raise ValueError("target_reps must be positive")

            if exercise.direction == "opens":
                if target_min <= rest_max:
                    raise ValueError("target range must be above the rest range")
                config = RepConfig(
                    rest_min_deg=rest_min,
                    rest_max_deg=rest_max,
                    target_min_deg=target_min,
                    target_max_deg=target_max,
                    dwell_ms=dwell_ms,
                    hold_ms=hold_ms,
                    min_rep_duration_ms=min_rep_duration_ms,
                )
            else:
                if target_max >= rest_min:
                    raise ValueError("target range must be below the rest range")
                # Mirror the closing angle onto the state machine's opening
                # axis. The engine reports the real angle from a parallel track.
                config = RepConfig(
                    rest_min_deg=180.0 - rest_max,
                    rest_max_deg=180.0 - rest_min,
                    target_min_deg=180.0 - target_max,
                    target_max_deg=180.0 - target_min,
                    dwell_ms=dwell_ms,
                    hold_ms=hold_ms,
                    min_rep_duration_ms=min_rep_duration_ms,
                )
            follow_up_interval_days(parameters)
        except (TypeError, ValueError, OverflowError) as exc:
            raise HTTPException(
                status_code=422, detail="Invalid clinician protocol parameters"
            ) from exc
        return ResolvedProtocol(exercise, side, config, target_reps)


# Accepted range for the optional clinician-set follow-up interval. These are
# input-validation limits only; there is deliberately no default interval.
FOLLOW_UP_INTERVAL_MIN_DAYS = 1
FOLLOW_UP_INTERVAL_MAX_DAYS = 365


def follow_up_interval_days(parameters: dict[str, Any]) -> int | None:
    """The optional clinician-set ``follow_up_interval_days`` protocol parameter.

    Returns None when the clinician did not set one; no default is ever
    assumed. Raises ValueError unless the value is a plain ``int`` (not a bool,
    float or string) within the accepted range.
    """
    if "follow_up_interval_days" not in parameters:
        return None
    value = parameters["follow_up_interval_days"]
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError("follow_up_interval_days must be an integer")
    if not FOLLOW_UP_INTERVAL_MIN_DAYS <= value <= FOLLOW_UP_INTERVAL_MAX_DAYS:
        raise ValueError(
            f"follow_up_interval_days must be between {FOLLOW_UP_INTERVAL_MIN_DAYS} "
            f"and {FOLLOW_UP_INTERVAL_MAX_DAYS}"
        )
    return value


def _unknown_version(value: object) -> bool:
    """Missing provenance is never treated as a compatible measurement version."""
    return value is None or value == "" or value == "unknown"


def _rep_event_rows(engine: MovementEngine) -> list[dict[str, Any]]:
    """Counted repetitions as rep_events rows: timing and projected angle
    estimates only, never landmarks or frames."""
    return [
        {
            "rep_index": event.rep_index,
            "start_ms": event.started_at_ms,
            "end_ms": event.completed_at_ms,
            "min_angle_deg": event.projected_angle_min_deg,
            "max_angle_deg": event.projected_angle_max_deg,
            "valid": True,
        }
        for event in engine.rep_events
    ]


def _parse_timestamp(value: object) -> datetime | None:
    """Parse a stored ISO-8601 start time; compare instants, never raw strings.

    PostgREST and the in-memory store format timestamps differently, so string
    ordering is not reliable. Naive values are treated as UTC.
    """
    if not isinstance(value, str) or not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=UTC)


# The only shadow bundle whose vocabulary is known to the backend today:
# the binary shoulder-abduction-family classifier (MobiPhysio E01/E02 vs
# rest), evaluated leave-one-participant-out in ml/experiments. Any other
# bundle mounted in the vision service yields no pattern rather than a
# misread verdict.
_PATTERN_FAMILY_BY_EXERCISE: dict[str, str] = {
    "shoulder_abduction": "shoulder_abduction_family",
}
_PATTERN_BUNDLE_SUFFIX = "shoulder_family_v1.joblib"
_PATTERN_MIN_WINDOWS = 3


def _summarise_pattern(
    snapshot: dict[str, Any],
    exercise_type: str,
    started_at: datetime | None,
    ended_at: datetime | None,
) -> ExercisePatternSummary | None:
    """Count shadow windows recorded during one session for one exercise.

    Pure filtering over the vision service's snapshot: only real-input
    windows (``simulated_input`` is False) whose hint matches the session's
    exercise and whose ``recorded_at`` falls inside the session's
    [started_at, ended_at] window count. Returns None unless at least
    ``_PATTERN_MIN_WINDOWS`` windows match.
    """
    family_label = _PATTERN_FAMILY_BY_EXERCISE.get(exercise_type)
    if family_label is None or started_at is None or ended_at is None:
        return None
    if not snapshot.get("enabled"):
        return None
    model_path = snapshot.get("model_path")
    if not isinstance(model_path, str) or not model_path.endswith(_PATTERN_BUNDLE_SUFFIX):
        return None
    predictions = snapshot.get("predictions")
    if not isinstance(predictions, list):
        return None
    n_windows = 0
    family_windows = 0
    family_confidences: list[float] = []
    for item in predictions:
        if not isinstance(item, dict):
            continue
        if item.get("simulated_input") is not False:
            continue
        if item.get("hint_exercise") != exercise_type:
            continue
        recorded_at = _parse_timestamp(item.get("recorded_at"))
        if recorded_at is None or not started_at <= recorded_at <= ended_at:
            continue
        n_windows += 1
        if item.get("predicted_class") == family_label:
            family_windows += 1
            confidence = item.get("confidence")
            if isinstance(confidence, (int, float)) and isfinite(confidence):
                family_confidences.append(float(confidence))
    if n_windows < _PATTERN_MIN_WINDOWS:
        return None
    return ExercisePatternSummary(
        pattern_class=family_label,
        n_windows=n_windows,
        family_windows=family_windows,
        median_confidence=median(family_confidences) if family_confidences else None,
    )


def _pattern_line(pattern: ExercisePatternSummary) -> str:
    """One deterministic observed-values line describing the pattern counts."""
    label = pattern.pattern_class.replace("_", " ")
    line = (
        f"Shadow pattern check: {pattern.family_windows} of {pattern.n_windows} "
        f"movement windows recorded during this session matched the {label}."
    )
    if pattern.median_confidence is not None:
        line += f" Median confidence of the matching windows: {pattern.median_confidence:.2f}."
    return line
