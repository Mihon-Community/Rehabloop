"""Ephemeral local repository. Responses always identify non-persisted data."""

from __future__ import annotations

from copy import deepcopy
from datetime import UTC, datetime
from typing import Any, Literal

from ..core.auth import DEV_CLINICIAN_ID, DEV_PATIENT_ID

DEMO_CONSENT_ID = "demo-consent-record"
ABORTABLE_STATUSES = frozenset({"draft", "ready", "active", "paused"})


class InMemoryRepository:
    def __init__(self) -> None:
        self._protocols: dict[str, dict[str, Any]] = {}
        self._sessions: dict[str, dict[str, Any]] = {}
        self._summaries: dict[str, dict[str, Any]] = {}
        self._rep_events: dict[str, list[dict[str, Any]]] = {}
        self._shares: dict[tuple[str, str], dict[str, Any]] = {}
        self._consents = {(DEMO_CONSENT_ID, DEV_PATIENT_ID)}

    @property
    def storage_mode(self) -> Literal["memory"]:
        return "memory"

    async def clinician_has_patient(self, clinician_id: str, patient_id: str) -> bool:
        return clinician_id == DEV_CLINICIAN_ID and patient_id == DEV_PATIENT_ID

    async def list_clinician_patients(self, clinician_id: str) -> list[dict[str, Any]]:
        if clinician_id != DEV_CLINICIAN_ID:
            return []
        return [{"patient_id": DEV_PATIENT_ID, "display_name": "Demo Patient"}]

    async def list_patient_clinicians(self, patient_id: str) -> list[dict[str, Any]]:
        if patient_id != DEV_PATIENT_ID:
            return []
        return [{"clinician_id": DEV_CLINICIAN_ID, "display_name": "Demo Clinician"}]

    async def share_session(self, shares: list[dict[str, Any]]) -> list[dict[str, Any]]:
        stored = []
        for share in shares:
            key = (share["session_id"], share["clinician_id"])
            row = {**deepcopy(share), "viewed_at": None}
            row.setdefault("id", f"share-{len(self._shares) + 1}")
            if key in self._shares:
                row["id"] = self._shares[key]["id"]
            self._shares[key] = row
            stored.append(deepcopy(row))
        return stored

    async def list_clinician_shares(self, clinician_id: str) -> list[dict[str, Any]]:
        rows = [deepcopy(r) for r in self._shares.values() if r["clinician_id"] == clinician_id]
        return sorted(rows, key=lambda r: r["shared_at"], reverse=True)

    async def mark_share_viewed(self, session_id: str, clinician_id: str, viewed_at: str) -> bool:
        row = self._shares.get((session_id, clinician_id))
        if row is None:
            return False
        row["viewed_at"] = row["viewed_at"] or viewed_at
        return True

    async def get_profile(self, user_id: str) -> dict[str, Any] | None:
        profiles = {
            DEV_PATIENT_ID: {
                "id": DEV_PATIENT_ID,
                "role": "patient",
                "display_name": "Demo Patient",
            },
            DEV_CLINICIAN_ID: {
                "id": DEV_CLINICIAN_ID,
                "role": "clinician",
                "display_name": "Demo Clinician",
            },
        }
        profile = profiles.get(user_id)
        return deepcopy(profile) if profile is not None else None

    async def consent_is_valid(self, consent_id: str, patient_id: str) -> bool:
        return (consent_id, patient_id) in self._consents

    async def create_protocol(self, protocol: dict[str, Any]) -> dict[str, Any]:
        stored = deepcopy(protocol)
        self._protocols[stored["id"]] = stored
        return deepcopy(stored)

    async def get_protocol(self, protocol_id: str) -> dict[str, Any] | None:
        protocol = self._protocols.get(protocol_id)
        return deepcopy(protocol) if protocol is not None else None

    async def list_protocols(self, patient_id: str) -> list[dict[str, Any]]:
        return [
            deepcopy(protocol)
            for protocol in self._protocols.values()
            if protocol["patient_id"] == patient_id and protocol["active"]
        ]

    async def deactivate_protocol(self, protocol_id: str) -> None:
        if protocol_id in self._protocols:
            self._protocols[protocol_id]["active"] = False

    async def update_protocol_version(
        self, protocol_id: str, protocol: dict[str, Any]
    ) -> dict[str, Any] | None:
        current = self._protocols.get(protocol_id)
        if current is None:
            return None
        if not current["active"]:
            return None
        current["active"] = False
        stored = deepcopy(protocol)
        self._protocols[stored["id"]] = stored
        return deepcopy(stored)

    async def create_session(self, session: dict[str, Any]) -> dict[str, Any]:
        stored = deepcopy(session)
        self._sessions[stored["session_id"]] = stored
        return deepcopy(stored)

    async def get_session(self, session_id: str) -> dict[str, Any] | None:
        session = self._sessions.get(session_id)
        return deepcopy(session) if session is not None else None

    async def update_session(
        self, session_id: str, updates: dict[str, Any]
    ) -> dict[str, Any] | None:
        session = self._sessions.get(session_id)
        if session is None:
            return None
        session.update(deepcopy(updates))
        return deepcopy(session)

    async def pause_active_session(self, session_id: str) -> bool:
        session = self._sessions.get(session_id)
        if session is None or session["status"] != "active":
            return False
        session["status"] = "paused"
        return True

    async def complete_session(
        self,
        session_id: str,
        ended_at: str,
        metrics: dict[str, Any],
        quality_flags: list[str],
        rep_events: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any] | None:
        session = self._sessions.get(session_id)
        if session is None or session["status"] not in {"active", "paused"}:
            return None
        self._rep_events[session_id] = deepcopy(rep_events or [])
        session.update(
            {
                "status": "completed",
                "ended_at": ended_at,
                "metrics": deepcopy(metrics),
                "quality_flags": deepcopy(quality_flags),
                "raw_video_stored": False,
            }
        )
        return deepcopy(session)

    async def checkpoint_metrics(self, session_id: str, metrics: dict[str, Any]) -> None:
        session = self._sessions.get(session_id)
        if session is not None and session["status"] in {"active", "paused"}:
            session["metrics"] = deepcopy(metrics)

    async def abort_session(self, session_id: str, ended_at: str) -> dict[str, Any] | None:
        session = self._sessions.get(session_id)
        if session is None or session["status"] not in ABORTABLE_STATUSES:
            return None
        session.update({"status": "aborted", "ended_at": ended_at})
        return deepcopy(session)

    async def abort_stale_sessions(self, cutoff: str, exclude_ids: list[str]) -> list[str]:
        aborted = []
        for session_id, session in self._sessions.items():
            reference = session.get("started_at") or session.get("created_at")
            if (
                session_id not in exclude_ids
                and session["status"] in ABORTABLE_STATUSES
                and reference is not None
                and datetime.fromisoformat(reference) < datetime.fromisoformat(cutoff)
            ):
                session.update({"status": "aborted", "ended_at": datetime.now(UTC).isoformat()})
                aborted.append(session_id)
        return aborted

    def rep_events_for(self, session_id: str) -> list[dict[str, Any]]:
        return deepcopy(self._rep_events.get(session_id, []))

    async def list_rep_events(self, session_id: str) -> list[dict[str, Any]]:
        return sorted(self.rep_events_for(session_id), key=lambda event: event["rep_index"])

    async def list_sessions(self, patient_id: str) -> list[dict[str, Any]]:
        return [
            deepcopy(session)
            for session in self._sessions.values()
            if session["patient_id"] == patient_id
        ]

    async def save_summary(self, session_id: str, summary: dict[str, Any]) -> bool:
        if session_id not in self._sessions:
            return False
        self._summaries[session_id] = deepcopy(summary)
        return False

    async def get_summary(self, session_id: str) -> dict[str, Any] | None:
        summary = self._summaries.get(session_id)
        return deepcopy(summary) if summary is not None else None
