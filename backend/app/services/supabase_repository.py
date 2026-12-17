"""Service-role PostgREST access. Credentials never leave this module."""

from __future__ import annotations

import asyncio
import json
import logging
from datetime import UTC, datetime
from typing import Any, Literal

import httpx

from ..core.config import Settings
from .exercise_catalog import require_exercise

CAMERA_CONSENT_VERSION = "camera-processing-v1"
CAMERA_CONSENT_PURPOSE = "camera_processing"
ABORTABLE_STATUSES = ("draft", "ready", "active", "paused")
REP_EVENTS_NOT_STORED = "REP_EVENTS_NOT_STORED"
# Read only these rep_events columns: never the row id or the quality blob.
REP_EVENT_COLUMNS = "rep_index,start_ms,end_ms,min_angle_deg,max_angle_deg,valid"
# PostgREST's error code when an RPC function does not exist in its schema cache.
_MISSING_FUNCTION_CODE = "PGRST202"

_logger = logging.getLogger(__name__)


class SupabaseRepository:
    def __init__(
        self,
        settings: Settings,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.settings = settings
        self._transport = transport
        self._configured = bool(
            settings.supabase_url and settings.supabase_service_role_key.get_secret_value()
        )
        # Reused across requests so each Supabase call skips the TCP/TLS
        # handshake (a new client per call cost a full handshake every time).
        self._http: httpx.AsyncClient | None = None
        self._http_loop: asyncio.AbstractEventLoop | None = None

    @property
    def configured(self) -> bool:
        return self._configured

    @property
    def storage_mode(self) -> Literal["supabase"]:
        return "supabase"

    def _headers(self) -> dict[str, str]:
        if not self._configured:
            raise RuntimeError("Supabase storage requires SUPABASE_URL and service-role key")
        service_key = self.settings.supabase_service_role_key.get_secret_value()
        return {
            "apikey": service_key,
            "Authorization": f"Bearer {service_key}",
            "Content-Type": "application/json",
        }

    async def _request(
        self,
        method: str,
        table: str,
        *,
        params: dict[str, str] | None = None,
        body: dict[str, Any] | list[dict[str, Any]] | None = None,
        prefer: str | None = None,
    ) -> Any:
        headers = self._headers()
        if prefer:
            headers["Prefer"] = prefer
        response = await self._client().request(
            method,
            f"{self.settings.supabase_url.rstrip('/')}/rest/v1/{table}",
            params=params,
            json=body,
            headers=headers,
        )
        response.raise_for_status()
        if not response.content:
            return None
        return response.json()

    def _client(self) -> httpx.AsyncClient:
        # A pooled client is bound to the event loop it first ran on; tests
        # (and any caller using asyncio.run repeatedly) get a fresh one.
        loop = asyncio.get_running_loop()
        if self._http is None or self._http.is_closed or self._http_loop is not loop:
            self._http = httpx.AsyncClient(
                timeout=httpx.Timeout(connect=5, read=10, write=10, pool=5),
                transport=self._transport,
                limits=httpx.Limits(max_connections=20, max_keepalive_connections=10),
            )
            self._http_loop = loop
        return self._http

    async def aclose(self) -> None:
        if self._http is not None and not self._http.is_closed:
            await self._http.aclose()

    async def clinician_has_patient(self, clinician_id: str, patient_id: str) -> bool:
        rows = await self._request(
            "GET",
            "clinician_patient_links",
            params={
                "select": "clinician_id",
                "clinician_id": f"eq.{clinician_id}",
                "patient_id": f"eq.{patient_id}",
                "status": "eq.active",
                "limit": "1",
            },
        )
        return bool(rows)

    async def list_clinician_patients(self, clinician_id: str) -> list[dict[str, Any]]:
        links = await self._request(
            "GET",
            "clinician_patient_links",
            params={
                "select": "patient_id",
                "clinician_id": f"eq.{clinician_id}",
                "status": "eq.active",
                "order": "created_at.asc",
            },
        )
        patient_ids = [str(link["patient_id"]) for link in links or []]
        if not patient_ids:
            return []
        profiles = await self._request(
            "GET",
            "profiles",
            params={
                "select": "id,display_name",
                "id": f"in.({','.join(patient_ids)})",
                "role": "eq.patient",
            },
        )
        names = {str(row["id"]): row.get("display_name") for row in profiles or []}
        # A link whose profile is missing or is not a patient is not listed.
        return [
            {"patient_id": patient_id, "display_name": names[patient_id]}
            for patient_id in patient_ids
            if patient_id in names
        ]

    async def list_patient_clinicians(self, patient_id: str) -> list[dict[str, Any]]:
        links = await self._request(
            "GET",
            "clinician_patient_links",
            params={
                "select": "clinician_id",
                "patient_id": f"eq.{patient_id}",
                "status": "eq.active",
            },
        )
        clinician_ids = [str(link["clinician_id"]) for link in links or []]
        if not clinician_ids:
            return []
        profiles = await self._request(
            "GET",
            "profiles",
            params={
                "select": "id,display_name",
                "id": f"in.({','.join(clinician_ids)})",
                "role": "eq.clinician",
            },
        )
        names = {str(row["id"]): row.get("display_name") for row in profiles or []}
        return [
            {"clinician_id": clinician_id, "display_name": names[clinician_id]}
            for clinician_id in clinician_ids
            if clinician_id in names
        ]

    async def share_session(self, shares: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if not shares:
            return []
        rows = await self._request(
            "POST",
            "session_shares",
            params={"on_conflict": "session_id,clinician_id"},
            body=[{**share, "viewed_at": None} for share in shares],
            prefer="resolution=merge-duplicates,return=representation",
        )
        return [self._share_row(row) for row in rows or []]

    async def list_clinician_shares(self, clinician_id: str) -> list[dict[str, Any]]:
        rows = await self._request(
            "GET",
            "session_shares",
            params={
                "select": "id,session_id,patient_id,clinician_id,shared_at,viewed_at",
                "clinician_id": f"eq.{clinician_id}",
                "order": "shared_at.desc",
            },
        )
        return [self._share_row(row) for row in rows or []]

    async def mark_share_viewed(self, session_id: str, clinician_id: str, viewed_at: str) -> bool:
        # Only the first view is recorded (viewed_at=is.null filter).
        rows = await self._request(
            "PATCH",
            "session_shares",
            params={
                "session_id": f"eq.{session_id}",
                "clinician_id": f"eq.{clinician_id}",
                "viewed_at": "is.null",
            },
            body={"viewed_at": viewed_at},
            prefer="return=representation",
        )
        return bool(rows)

    @staticmethod
    def _share_row(row: dict[str, Any]) -> dict[str, Any]:
        return {
            key: (str(row[key]) if row.get(key) is not None else None)
            for key in ("id", "session_id", "patient_id", "clinician_id", "shared_at", "viewed_at")
        }

    async def get_profile(self, user_id: str) -> dict[str, Any] | None:
        rows = await self._request(
            "GET",
            "profiles",
            params={
                "select": "id,role,display_name",
                "id": f"eq.{user_id}",
                "limit": "1",
            },
        )
        return rows[0] if rows else None

    async def consent_is_valid(self, consent_id: str, patient_id: str) -> bool:
        rows = await self._request(
            "GET",
            "consent_records",
            params={
                "select": "id",
                "id": f"eq.{consent_id}",
                "patient_id": f"eq.{patient_id}",
                "consent_version": f"eq.{CAMERA_CONSENT_VERSION}",
                "purpose": f"eq.{CAMERA_CONSENT_PURPOSE}",
                "revoked_at": "is.null",
                "limit": "1",
            },
        )
        return bool(rows)

    async def create_protocol(self, protocol: dict[str, Any]) -> dict[str, Any]:
        row = {
            "id": protocol["id"],
            "patient_id": protocol["patient_id"],
            "clinician_id": protocol["clinician_id"],
            "protocol_name": protocol["protocol_name"],
            "version": protocol["version"],
            "parameters": protocol["parameters"],
            "approved_at": protocol.get("approved_at"),
            "active": protocol["active"],
        }
        result = await self._request(
            "POST", "exercise_protocols", body=row, prefer="return=representation"
        )
        stored = result[0] if isinstance(result, list) and result else row
        return self._protocol_response(stored)

    async def get_protocol(self, protocol_id: str) -> dict[str, Any] | None:
        rows = await self._request(
            "GET",
            "exercise_protocols",
            params={"select": "*", "id": f"eq.{protocol_id}", "limit": "1"},
        )
        return self._protocol_response(rows[0]) if rows else None

    async def list_protocols(self, patient_id: str) -> list[dict[str, Any]]:
        rows = await self._request(
            "GET",
            "exercise_protocols",
            params={
                "select": "*",
                "patient_id": f"eq.{patient_id}",
                "active": "eq.true",
                "order": "created_at.desc",
            },
        )
        return [self._protocol_response(row) for row in rows]

    async def deactivate_protocol(self, protocol_id: str) -> None:
        await self._request(
            "PATCH",
            "exercise_protocols",
            params={"id": f"eq.{protocol_id}"},
            body={"active": False},
            prefer="return=minimal",
        )

    async def update_protocol_version(
        self, protocol_id: str, protocol: dict[str, Any]
    ) -> dict[str, Any] | None:
        result = await self._request(
            "POST",
            "rpc/backend_update_protocol_version",
            body={
                "p_protocol_id": protocol_id,
                "p_new_id": protocol["id"],
                "p_expected_version": protocol["version"] - 1,
                "p_parameters": protocol["parameters"],
                "p_active": protocol["active"],
                "p_approved_at": protocol.get("approved_at"),
            },
        )
        if not isinstance(result, list) or not result:
            return None
        return self._protocol_response(result[0])

    async def create_session(self, session: dict[str, Any]) -> dict[str, Any]:
        row = {
            "id": session["session_id"],
            "patient_id": session["patient_id"],
            "protocol_id": session["protocol_id"],
            "status": session["status"],
            "model_version": session["model_version"],
            "mapping_version": session["keypoint_mapping_version"],
            "analytics_version": session["analytics_version"],
            "raw_video_stored": False,
        }
        result = await self._request("POST", "sessions", body=row, prefer="return=representation")
        stored = result[0] if isinstance(result, list) and result else row
        session.update({"session_id": stored["id"], "persisted": True})
        return session

    async def get_session(self, session_id: str) -> dict[str, Any] | None:
        rows = await self._request(
            "GET", "sessions", params={"select": "*", "id": f"eq.{session_id}", "limit": "1"}
        )
        if not rows:
            return None
        sessions = await self._assemble_sessions(rows)
        return sessions[0] if sessions else None

    async def _assemble_sessions(
        self, rows: list[dict[str, Any]], *, include_traces: bool = True
    ) -> list[dict[str, Any]]:
        """Attach protocol, metrics and flags to session rows in three batched
        reads, regardless of how many sessions there are."""
        if not rows:
            return []
        session_ids = ",".join(str(row["id"]) for row in rows)
        protocol_ids = ",".join(sorted({str(row["protocol_id"]) for row in rows}))
        protocol_rows, metric_rows, flag_rows = await asyncio.gather(
            self._request(
                "GET",
                "exercise_protocols",
                params={
                    "select": "id,version,clinician_id,parameters",
                    "id": f"in.({protocol_ids})",
                },
            ),
            self._request(
                "GET",
                "session_metrics",
                params={
                    "select": "session_id,metric_key,numeric_value,text_value",
                    "session_id": f"in.({session_ids})",
                },
            ),
            self._request(
                "GET",
                "session_flags",
                params={"select": "session_id,flag_code", "session_id": f"in.({session_ids})"},
            ),
        )
        protocols = {str(protocol["id"]): protocol for protocol in protocol_rows or []}
        metrics: dict[str, dict[str, Any]] = {}
        for metric in metric_rows or []:
            value = (
                metric["numeric_value"]
                if metric["numeric_value"] is not None
                else metric["text_value"]
            )
            if metric["metric_key"] == "angle_trace":
                # Stored as JSON text (see _save_angle_trace). List responses
                # skip it so a history listing stays small; the twin fetches
                # a single session to read the trace.
                if not include_traces:
                    continue
                if isinstance(value, str):
                    try:
                        parsed = json.loads(value)
                    except ValueError:
                        _logger.warning("Stored angle_trace for a session is not valid JSON")
                        continue
                    if not isinstance(parsed, list):
                        _logger.warning("Stored angle_trace for a session is not a list")
                        continue
                    value = parsed
            metrics.setdefault(str(metric["session_id"]), {})[metric["metric_key"]] = value
        flags: dict[str, list[str]] = {}
        for flag in flag_rows or []:
            flags.setdefault(str(flag["session_id"]), []).append(flag["flag_code"])
        return [
            self._session_record(
                row,
                protocols.get(str(row["protocol_id"])),
                metrics.get(str(row["id"]), {}),
                flags.get(str(row["id"]), []),
            )
            for row in rows
        ]

    @staticmethod
    def _session_record(
        row: dict[str, Any],
        protocol: dict[str, Any] | None,
        metrics: dict[str, Any],
        flags: list[str],
    ) -> dict[str, Any]:
        # Session rows do not carry provenance columns. Derive it from the
        # stored metrics and protocol so rehydrated sessions keep the same
        # exercise/joint/side as the in-memory create response (and legacy knee
        # sessions still resolve to knee/unknown rather than guessing).
        parameters = (protocol or {}).get("parameters") or {}
        exercise_type = metrics.get("exercise_type") or parameters.get("exercise_type")
        if not isinstance(exercise_type, str) or not exercise_type:
            exercise_type = "knee_extension"
        # Legacy rows predate side provenance: do not infer it from their
        # protocol, even when a side is present. Explicit knee protocols and
        # new exercises carry an exercise_type, so their protocol side is a
        # valid source; metrics win when they are available.
        side = metrics.get("side")
        if side not in ("left", "right"):
            explicit = parameters.get("exercise_type") is not None
            side = parameters.get("side") if explicit else "unknown"
        if side not in ("left", "right"):
            side = "unknown"
        try:
            exercise = require_exercise(exercise_type)
        except KeyError:
            exercise = require_exercise("knee_extension")
        measured_joint = metrics.get("measured_joint") or exercise.measured_joint
        camera_view = metrics.get("camera_view") or exercise.camera_view
        return {
            "session_id": row["id"],
            "protocol_id": row["protocol_id"],
            "protocol_version": protocol["version"] if protocol else 1,
            "patient_id": row["patient_id"],
            "clinician_id": protocol["clinician_id"] if protocol else "",
            "model_version": row.get("model_version") or "unknown",
            "keypoint_mapping_version": row.get("mapping_version") or "unknown",
            "analytics_version": row.get("analytics_version") or "unknown",
            "status": row["status"],
            "metrics": metrics,
            "quality_flags": flags,
            "raw_video_stored": False,
            "persisted": True,
            "started_at": row.get("started_at"),
            "ended_at": row.get("ended_at"),
            "exercise_type": exercise_type,
            "measured_joint": measured_joint,
            "side": side,
            "camera_view": camera_view,
        }

    async def update_session(
        self, session_id: str, updates: dict[str, Any]
    ) -> dict[str, Any] | None:
        db_updates = {
            key: updates[key] for key in ("status", "started_at", "ended_at") if key in updates
        }
        if "raw_video_stored" in updates and updates["raw_video_stored"] is not False:
            raise ValueError("raw video storage must remain disabled")
        if "metrics" in updates:
            await self._save_metrics(session_id, updates["metrics"])
        if "quality_flags" in updates:
            await self._save_flags(session_id, updates["quality_flags"])
        if db_updates:
            await self._request(
                "PATCH",
                "sessions",
                params={"id": f"eq.{session_id}"},
                body=db_updates,
                prefer="return=minimal",
            )
        return await self.get_session(session_id)

    async def pause_active_session(self, session_id: str) -> bool:
        # The status=eq.active filter makes this a compare-and-set in one round
        # trip, so a stream closing cannot overwrite a session that completed
        # in the meantime. return=representation is what reports whether any
        # row actually matched.
        rows = await self._request(
            "PATCH",
            "sessions",
            params={"id": f"eq.{session_id}", "status": "eq.active"},
            body={"status": "paused"},
            prefer="return=representation",
        )
        return bool(rows)

    async def complete_session(
        self,
        session_id: str,
        ended_at: str,
        metrics: dict[str, Any],
        quality_flags: list[str],
        rep_events: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any] | None:
        session = await self.get_session(session_id)
        if session is None:
            return None
        body: dict[str, Any] = {
            "p_session_id": session_id,
            "p_ended_at": ended_at,
            "p_metrics": metrics,
            "p_flags": quality_flags,
        }
        try:
            result = await self._request(
                "POST",
                "rpc/backend_complete_session_with_reps",
                body={**body, "p_rep_events": rep_events or []},
            )
        except httpx.HTTPStatusError as exc:
            if not _is_missing_function(exc.response):
                raise
            # Migration 20261128213609 not applied yet: still complete the
            # session atomically, but record that rep events were not stored
            # rather than implying they were.
            _logger.warning(
                "backend_complete_session_with_reps is unavailable; completing without "
                "rep events (apply migration 20261128213609_backend_rep_events.sql)"
            )
            quality_flags = sorted({*quality_flags, REP_EVENTS_NOT_STORED})
            body["p_flags"] = quality_flags
            result = await self._request("POST", "rpc/backend_complete_session", body=body)
        if not isinstance(result, list) or not result:
            return None
        row = result[0] if isinstance(result[0], dict) else {}
        numeric_metrics = {
            key: value
            for key, value in metrics.items()
            if isinstance(value, (int, float)) and not isinstance(value, bool)
        }
        # The completion RPC stores numeric metrics only; persist the
        # per-frame angle trace alongside them as JSON text so the twin can
        # replay this session later (no schema change).
        raw_trace = metrics.get("angle_trace")
        stored_trace: list[Any] | None = (
            raw_trace if isinstance(raw_trace, list) and raw_trace else None
        )
        if stored_trace is not None:
            await self._save_angle_trace(session_id, stored_trace)
        session.update(
            {
                "status": row.get("status", "completed"),
                "ended_at": row.get("ended_at", ended_at),
                "metrics": {
                    **session["metrics"],
                    **numeric_metrics,
                    **({"angle_trace": stored_trace} if stored_trace is not None else {}),
                },
                "quality_flags": sorted(set(session["quality_flags"]) | set(quality_flags)),
                "raw_video_stored": False,
                "persisted": True,
            }
        )
        return session

    async def list_sessions(self, patient_id: str) -> list[dict[str, Any]]:
        rows = await self._request(
            "GET",
            "sessions",
            params={"select": "*", "patient_id": f"eq.{patient_id}", "order": "created_at.desc"},
        )
        return await self._assemble_sessions(rows or [], include_traces=False)

    async def list_rep_events(self, session_id: str) -> list[dict[str, Any]]:
        rows = await self._request(
            "GET",
            "rep_events",
            params={
                "select": REP_EVENT_COLUMNS,
                "session_id": f"eq.{session_id}",
                "order": "rep_index.asc",
            },
        )
        return [dict(row) for row in rows or []]

    async def checkpoint_metrics(self, session_id: str, metrics: dict[str, Any]) -> None:
        await self._save_metrics(session_id, metrics)

    async def abort_session(self, session_id: str, ended_at: str) -> dict[str, Any] | None:
        # The status filter makes this a single compare-and-set, like pause.
        rows = await self._request(
            "PATCH",
            "sessions",
            params={"id": f"eq.{session_id}", "status": f"in.({','.join(ABORTABLE_STATUSES)})"},
            body={"status": "aborted", "ended_at": ended_at},
            prefer="return=representation",
        )
        if not rows:
            return None
        return await self.get_session(session_id)

    async def abort_stale_sessions(self, cutoff: str, exclude_ids: list[str]) -> list[str]:
        params = {
            "status": f"in.({','.join(ABORTABLE_STATUSES)})",
            "or": f"(started_at.lt.{cutoff},and(started_at.is.null,created_at.lt.{cutoff}))",
            "select": "id",
        }
        if exclude_ids:
            params["id"] = f"not.in.({','.join(exclude_ids)})"
        rows = await self._request(
            "PATCH",
            "sessions",
            params=params,
            body={"status": "aborted", "ended_at": datetime.now(UTC).isoformat()},
            prefer="return=representation",
        )
        return [str(row["id"]) for row in rows or []]

    async def save_summary(self, session_id: str, summary: dict[str, Any]) -> bool:
        row = {
            "session_id": session_id,
            "provider": summary["source"],
            "model_id": summary.get("model_id") or "deterministic",
            "schema_version": summary["schema_version"],
            "body": summary,
            "validated": True,
        }
        await self._request("POST", "ai_summaries", body=row, prefer="return=minimal")
        return True

    async def get_summary(self, session_id: str) -> dict[str, Any] | None:
        rows = await self._request(
            "GET",
            "ai_summaries",
            params={
                "select": "body",
                "session_id": f"eq.{session_id}",
                "order": "created_at.desc",
                "limit": "1",
            },
        )
        if not rows:
            return None
        body = rows[0].get("body")
        return body if isinstance(body, dict) else None

    async def _save_metrics(self, session_id: str, metrics: dict[str, Any]) -> None:
        rows = [
            {
                "session_id": session_id,
                "metric_key": key,
                "numeric_value": value,
                "text_value": None,
                "unit": None,
            }
            for key, value in metrics.items()
            if isinstance(value, (int, float)) and not isinstance(value, bool)
        ]
        if rows:
            await self._request(
                "POST",
                "session_metrics",
                params={"on_conflict": "session_id,metric_key"},
                body=rows,
                prefer="resolution=merge-duplicates,return=minimal",
            )

    async def _save_angle_trace(self, session_id: str, trace: list[Any]) -> None:
        """Store the per-frame angle trace as one JSON text metric.

        session_metrics has numeric_value/text_value columns, so the trace
        (a list of measured samples) rides in text_value under the
        angle_trace key; _assemble_sessions parses it back. Kept out of
        _save_metrics so routine numeric checkpoints never rewrite it.
        """
        await self._request(
            "POST",
            "session_metrics",
            params={"on_conflict": "session_id,metric_key"},
            body=[
                {
                    "session_id": session_id,
                    "metric_key": "angle_trace",
                    "numeric_value": None,
                    "text_value": json.dumps(trace),
                    "unit": None,
                }
            ],
            prefer="resolution=merge-duplicates,return=minimal",
        )

    async def _save_flags(self, session_id: str, flags: list[str]) -> None:
        rows = [{"session_id": session_id, "flag_code": flag, "severity": "info"} for flag in flags]
        if rows:
            await self._request(
                "POST",
                "session_flags",
                body=rows,
                prefer="return=minimal",
            )

    @staticmethod
    def _protocol_response(row: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": row["id"],
            "patient_id": row["patient_id"],
            "clinician_id": row["clinician_id"],
            "protocol_name": row.get("protocol_name", ""),
            "version": row["version"],
            "parameters": row["parameters"],
            "approved_at": row.get("approved_at"),
            "active": row["active"],
            "persisted": True,
        }


def _is_missing_function(response: httpx.Response) -> bool:
    if response.status_code != 404:
        return False
    try:
        payload = response.json()
    except ValueError:
        return False
    return isinstance(payload, dict) and payload.get("code") == _MISSING_FUNCTION_CODE
