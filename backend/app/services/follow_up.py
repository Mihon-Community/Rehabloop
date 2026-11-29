"""Clinician follow-up overview: recorded-session activity per assigned patient.

This reports when each of the caller's assigned patients last completed a
recorded session, relative to an optional interval the clinician set on the
patient's protocol (``follow_up_interval_days``). It is schedule adherence
only: it reads dates and counts, never measurement values, and it attaches no
clinical meaning to a patient's status. When the clinician has not set an
interval, nothing is flagged; no default interval is ever assumed.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable, Sequence
from datetime import UTC, datetime
from typing import Any

from fastapi import HTTPException

from ..core.auth import AuthUser
from ..schemas.follow_up import (
    FollowUpLastSession,
    FollowUpOverviewResponse,
    FollowUpPatient,
    FollowUpProtocol,
    FollowUpStatus,
)
from .session_repository import SessionRepository
from .session_service import _parse_timestamp, follow_up_interval_days

# "overdue" first, then "no_sessions_recorded", then everything else; ties
# (including within the last group) are ordered by display name.
_STATUS_RANK: dict[str, int] = {"overdue": 0, "no_sessions_recorded": 1}
_OTHER_STATUS_RANK = 2
# Patients fetched at once. Each patient costs up to five storage reads on
# Supabase (sessions plus their protocol/metric/flag lookups, and protocols).
DEFAULT_MAX_CONCURRENT_PATIENTS = 8


def _utc_now() -> datetime:
    return datetime.now(UTC)


class FollowUpService:
    def __init__(
        self,
        repository: SessionRepository,
        *,
        clock: Callable[[], datetime] = _utc_now,
        max_concurrent_patients: int = DEFAULT_MAX_CONCURRENT_PATIENTS,
    ) -> None:
        if max_concurrent_patients < 1:
            raise ValueError("max_concurrent_patients must be positive")
        self.repository = repository
        self._clock = clock
        self._max_concurrent_patients = max_concurrent_patients

    async def overview(self, user: AuthUser) -> FollowUpOverviewResponse:
        """The caller's own active patient assignments; never another clinician's.

        Patient IDs come only from the caller's active assignment links, never
        from request input.
        """
        if user.role != "clinician":
            raise HTTPException(status_code=403, detail="Clinician role required")
        now = self._clock()
        if now.tzinfo is None:
            raise ValueError("follow-up clock must return a timezone-aware time")
        now = now.astimezone(UTC)
        rows = await self.repository.list_clinician_patients(user.user_id)
        limit = asyncio.Semaphore(self._max_concurrent_patients)

        async def entry(row: dict[str, Any]) -> FollowUpPatient:
            patient_id = str(row["patient_id"])
            async with limit:
                sessions, protocols = await asyncio.gather(
                    self.repository.list_sessions(patient_id),
                    self.repository.list_protocols(patient_id),
                )
            return follow_up_entry(patient_id, row.get("display_name"), sessions, protocols, now)

        patients = list(await asyncio.gather(*(entry(row) for row in rows)))
        patients.sort(key=_sort_key)
        return FollowUpOverviewResponse(
            clinician_id=user.user_id,
            generated_at=now.isoformat(),
            patients=patients,
            persisted=self.repository.storage_mode == "supabase",
        )


def follow_up_entry(
    patient_id: str,
    display_name: str | None,
    sessions: Sequence[dict[str, Any]],
    protocols: Sequence[dict[str, Any]],
    now: datetime,
) -> FollowUpPatient:
    """One patient's overview row from their stored sessions and protocols.

    A session counts only if it is completed and has a parseable
    ``started_at``; an undated session cannot be placed on the schedule.
    Sessions on any of the patient's protocols count.
    """
    completed: list[tuple[datetime, dict[str, Any]]] = []
    for record in sessions:
        if (
            record.get("patient_id", patient_id) != patient_id
            or record.get("status") != "completed"
        ):
            continue
        started = _parse_timestamp(record.get("started_at"))
        if started is not None:
            completed.append((started, record))

    last_session: FollowUpLastSession | None = None
    days_since_last: int | None = None
    if completed:
        started, record = max(completed, key=lambda item: item[0])
        last_session = FollowUpLastSession(
            session_id=str(record["session_id"]),
            started_at=str(record["started_at"]),
            protocol_id=str(record["protocol_id"]),
            protocol_version=int(record["protocol_version"]),
            quality_flags=list(record.get("quality_flags", [])),
        )
        days_since_last = _whole_days(started, now)

    protocol = select_active_protocol(
        [item for item in protocols if item.get("patient_id", patient_id) == patient_id]
    )
    active: FollowUpProtocol | None = None
    days_since_approval: int | None = None
    if protocol is not None:
        active = FollowUpProtocol(
            protocol_id=str(protocol["id"]),
            protocol_name=protocol.get("protocol_name") or "",
            version=int(protocol["version"]),
            approved_at=protocol.get("approved_at"),
            follow_up_interval_days=_stored_interval(protocol.get("parameters")),
        )
        approved = _parse_timestamp(protocol.get("approved_at"))
        if approved is not None:
            days_since_approval = _whole_days(approved, now)

    return FollowUpPatient(
        patient_id=patient_id,
        display_name=display_name,
        completed_session_count=len(completed),
        last_completed_session=last_session,
        days_since_last_session=days_since_last,
        active_protocol=active,
        follow_up_status=follow_up_status(
            interval_days=active.follow_up_interval_days if active is not None else None,
            days_since_last_session=days_since_last,
            days_since_approval=days_since_approval,
        ),
    )


def select_active_protocol(protocols: Sequence[dict[str, Any]]) -> dict[str, Any] | None:
    """The patient's most recently approved active protocol.

    A patient may have several active protocols (for example from more than
    one clinician). The follow-up status is measured against the one with the
    latest ``approved_at``; protocols without a parseable approval time sort
    oldest, and ties fall back to the higher version, then the protocol ID, so
    the choice is deterministic.
    """
    oldest = datetime.min.replace(tzinfo=UTC)
    active = [protocol for protocol in protocols if protocol.get("active")]
    if not active:
        return None
    return max(
        active,
        key=lambda protocol: (
            _parse_timestamp(protocol.get("approved_at")) or oldest,
            int(protocol.get("version") or 0),
            str(protocol.get("id")),
        ),
    )


def follow_up_status(
    *,
    interval_days: int | None,
    days_since_last_session: int | None,
    days_since_approval: int | None,
) -> FollowUpStatus:
    """Classify one patient against the clinician-set interval, in this order.

    1. ``overdue``: an interval is set and either the last completed session
       started more than ``interval_days`` whole days ago, or no session has
       been completed and the protocol was approved more than
       ``interval_days`` whole days ago.
    2. ``no_sessions_recorded``: no completed session and not overdue (no
       interval set, still within it, or no approval time to measure from).
    3. ``no_interval_set``: sessions exist but the clinician set no interval.
    4. ``within_interval``: otherwise.
    """
    if days_since_last_session is None:
        if (
            interval_days is not None
            and days_since_approval is not None
            and days_since_approval > interval_days
        ):
            return "overdue"
        return "no_sessions_recorded"
    if interval_days is None:
        return "no_interval_set"
    return "overdue" if days_since_last_session > interval_days else "within_interval"


def _stored_interval(parameters: object) -> int | None:
    """A stored protocol's interval, or None if absent or not valid.

    New and updated protocols are validated on write; an invalid stored value
    is reported as no interval rather than guessed at, so it never flags.
    """
    if not isinstance(parameters, dict):
        return None
    try:
        return follow_up_interval_days(parameters)
    except ValueError:
        return None


def _whole_days(earlier: datetime, now: datetime) -> int:
    """Whole UTC days elapsed; a time slightly in the future counts as 0."""
    return max(0, (now - earlier).days)


def _sort_key(patient: FollowUpPatient) -> tuple[int, bool, str, str]:
    name = patient.display_name
    return (
        _STATUS_RANK.get(patient.follow_up_status, _OTHER_STATUS_RANK),
        name is None,
        (name or "").casefold(),
        patient.patient_id,
    )
