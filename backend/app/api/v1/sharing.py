"""PROPOSED (needs Steve's review): patient-to-clinician record sharing routes."""

from __future__ import annotations

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Request

from ...core.auth import AuthUser, current_user
from ...schemas.common import ErrorResponse
from ...schemas.sharing import SharedRecordsResponse, ShareResponse, ShareViewedResponse
from ...services.sharing import SharingService

router = APIRouter(prefix="/api/v1")


def _sharing(request: Request) -> SharingService:
    return SharingService(request.app.state.session_service)


@router.post(
    "/sessions/{session_id}/share",
    response_model=ShareResponse,
    responses={
        403: {"model": ErrorResponse},
        404: {"model": ErrorResponse},
        409: {"model": ErrorResponse},
    },
    tags=["sharing"],
)
async def share_session(
    session_id: UUID, request: Request, user: Annotated[AuthUser, Depends(current_user)]
) -> ShareResponse:
    """The patient shares one completed session with their assigned clinician(s)."""
    return await _sharing(request).share(user, str(session_id))


@router.get(
    "/clinicians/me/shared-records",
    response_model=SharedRecordsResponse,
    responses={403: {"model": ErrorResponse}},
    tags=["sharing"],
)
async def shared_records(
    request: Request, user: Annotated[AuthUser, Depends(current_user)]
) -> SharedRecordsResponse:
    """Session records patients shared with the calling clinician, newest first."""
    return await _sharing(request).shared_with_me(user)


@router.post(
    "/sessions/{session_id}/share/viewed",
    response_model=ShareViewedResponse,
    responses={403: {"model": ErrorResponse}, 404: {"model": ErrorResponse}},
    tags=["sharing"],
)
async def mark_share_viewed(
    session_id: UUID, request: Request, user: Annotated[AuthUser, Depends(current_user)]
) -> ShareViewedResponse:
    """The clinician opened a shared record; only the first view is recorded."""
    return await _sharing(request).mark_viewed(user, str(session_id))
