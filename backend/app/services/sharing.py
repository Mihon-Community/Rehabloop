"""Patient-to-clinician sharing of completed session records.

A share is a pointer to a session the assigned clinician can already read
through the assignment: it copies no measurements, frames or video, and it
goes only to clinicians with an ACTIVE link to the patient (never chosen by
the client). Clinicians see shares only while that link is still active.
"""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime

from fastapi import HTTPException

from ..core.auth import AuthUser
from ..schemas.sharing import (
    SharedRecord,
    SharedRecordsResponse,
    ShareRecipient,
    ShareResponse,
    ShareViewedResponse,
)
from .session_service import SessionService

# Bound the per-share session lookups for the clinician's list.
MAX_SHARED_RECORDS = 50


class SharingService:
    def __init__(self, sessions: SessionService) -> None:
        self.sessions = sessions
        self.repository = sessions.repository

    @property
    def _persisted(self) -> bool:
        return self.repository.storage_mode == "supabase"

    async def share(self, user: AuthUser, session_id: str) -> ShareResponse:
        session = await self.sessions._get_authorized_session(user, session_id)
        if user.role != "patient" or session["patient_id"] != user.user_id:
            raise HTTPException(status_code=403, detail="Only the patient can share their session")
        if session["status"] != "completed":
            raise HTTPException(
                status_code=409, detail="Complete the session before sharing its record"
            )
        clinicians = await self.repository.list_patient_clinicians(user.user_id)
        if not clinicians:
            raise HTTPException(status_code=409, detail="No assigned clinician to share with")
        shared_at = datetime.now(UTC).isoformat()
        await self.repository.share_session(
            [
                {
                    "session_id": session_id,
                    "patient_id": user.user_id,
                    "clinician_id": clinician["clinician_id"],
                    "shared_at": shared_at,
                }
                for clinician in clinicians
            ]
        )
        return ShareResponse(
            session_id=session_id,
            shared_at=shared_at,
            shared_with=[ShareRecipient(**clinician) for clinician in clinicians],
            persisted=self._persisted,
        )

    async def shared_with_me(self, user: AuthUser) -> SharedRecordsResponse:
        if user.role != "clinician":
            raise HTTPException(status_code=403, detail="Clinician role required")
        shares, patients = await asyncio.gather(
            self.repository.list_clinician_shares(user.user_id),
            self.repository.list_clinician_patients(user.user_id),
        )
        names = {patient["patient_id"]: patient.get("display_name") for patient in patients}
        # Only patients still actively assigned; a revoked link hides old shares.
        visible = [share for share in shares if share["patient_id"] in names][:MAX_SHARED_RECORDS]
        sessions = await asyncio.gather(
            *(self.repository.get_session(share["session_id"]) for share in visible)
        )
        records = [
            SharedRecord(
                session_id=share["session_id"],
                patient_id=share["patient_id"],
                patient_display_name=names.get(share["patient_id"]),
                session_started_at=session.get("started_at") if session else None,
                session_status=session.get("status") if session else None,
                shared_at=share["shared_at"],
                viewed_at=share.get("viewed_at"),
            )
            for share, session in zip(visible, sessions, strict=True)
            if session is not None
        ]
        return SharedRecordsResponse(
            clinician_id=user.user_id,
            records=records,
            unviewed_count=sum(1 for record in records if record.viewed_at is None),
            persisted=self._persisted,
        )

    async def mark_viewed(self, user: AuthUser, session_id: str) -> ShareViewedResponse:
        if user.role != "clinician":
            raise HTTPException(status_code=403, detail="Clinician role required")
        await self.sessions._get_authorized_session(user, session_id)
        viewed = await self.repository.mark_share_viewed(
            session_id, user.user_id, datetime.now(UTC).isoformat()
        )
        return ShareViewedResponse(session_id=session_id, viewed=viewed)
