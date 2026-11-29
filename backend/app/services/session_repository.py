"""Storage contract shared by the in-memory and Supabase repositories."""

from __future__ import annotations

from typing import Any, Literal, Protocol


class SessionRepository(Protocol):
    @property
    def storage_mode(self) -> Literal["memory", "supabase"]: ...

    async def clinician_has_patient(self, clinician_id: str, patient_id: str) -> bool: ...

    async def list_clinician_patients(self, clinician_id: str) -> list[dict[str, Any]]:
        """Active assignments only, as ``{patient_id, display_name}`` rows."""
        ...

    async def list_patient_clinicians(self, patient_id: str) -> list[dict[str, Any]]:
        """Clinicians with an ACTIVE link to the patient, as ``{clinician_id, display_name}``."""
        ...

    async def share_session(self, shares: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Upsert ``{session_id, patient_id, clinician_id, shared_at}`` rows (one per
        clinician); re-sharing refreshes ``shared_at`` and clears ``viewed_at``."""
        ...

    async def list_clinician_shares(self, clinician_id: str) -> list[dict[str, Any]]:
        """Shares addressed to the clinician, newest first."""
        ...

    async def mark_share_viewed(
        self, session_id: str, clinician_id: str, viewed_at: str
    ) -> bool: ...

    async def get_profile(self, user_id: str) -> dict[str, Any] | None: ...

    async def consent_is_valid(self, consent_id: str, patient_id: str) -> bool: ...

    async def create_protocol(self, protocol: dict[str, Any]) -> dict[str, Any]: ...

    async def get_protocol(self, protocol_id: str) -> dict[str, Any] | None: ...

    async def list_protocols(self, patient_id: str) -> list[dict[str, Any]]: ...

    async def deactivate_protocol(self, protocol_id: str) -> None: ...

    async def update_protocol_version(
        self, protocol_id: str, protocol: dict[str, Any]
    ) -> dict[str, Any] | None: ...

    async def create_session(self, session: dict[str, Any]) -> dict[str, Any]: ...

    async def get_session(self, session_id: str) -> dict[str, Any] | None: ...

    async def update_session(
        self, session_id: str, updates: dict[str, Any]
    ) -> dict[str, Any] | None: ...

    async def pause_active_session(self, session_id: str) -> bool:
        """Move a session to 'paused' only while it is still 'active'.

        Must be a single atomic compare-and-set, never a read followed by a
        write: a stream closing races session completion, and a stale write
        here would revert a completed session to 'paused', permanently
        blocking its summary. Returns whether this call did the transition.
        """
        ...

    async def complete_session(
        self,
        session_id: str,
        ended_at: str,
        metrics: dict[str, Any],
        quality_flags: list[str],
        rep_events: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any] | None:
        """Atomically store aggregates, flags and per-rep events and mark the
        session completed, only while it is active or paused."""
        ...

    async def checkpoint_metrics(self, session_id: str, metrics: dict[str, Any]) -> None:
        """Store in-progress aggregate metrics (never frames) for restart recovery."""
        ...

    async def abort_session(self, session_id: str, ended_at: str) -> dict[str, Any] | None:
        """Compare-and-set to 'aborted' from draft/ready/active/paused only.
        Returns the updated session, or None if it was not in an abortable state."""
        ...

    async def abort_stale_sessions(self, cutoff: str, exclude_ids: list[str]) -> list[str]:
        """Abort unfinished sessions whose start (or creation, if never started)
        is older than ``cutoff``, except ``exclude_ids``. Returns aborted IDs."""
        ...

    async def list_sessions(self, patient_id: str) -> list[dict[str, Any]]: ...

    async def list_rep_events(self, session_id: str) -> list[dict[str, Any]]:
        """Stored per-repetition rows for one session, ordered by ``rep_index``.

        Read-only. Each row has ``rep_index``, ``start_ms``, ``end_ms``,
        ``min_angle_deg``, ``max_angle_deg`` and ``valid``: timing and projected
        angle estimates only, never frames or landmarks. Callers authorize the
        session first; this method does not.
        """
        ...

    async def save_summary(self, session_id: str, summary: dict[str, Any]) -> bool: ...

    async def get_summary(self, session_id: str) -> dict[str, Any] | None: ...
