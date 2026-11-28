"""PROPOSED (needs Steve's review): clinician follow-up overview route."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Request

from ...core.auth import AuthUser, current_user
from ...schemas.common import ErrorResponse
from ...schemas.follow_up import FollowUpOverviewResponse
from ...services.follow_up import FollowUpService

router = APIRouter(prefix="/api/v1")


def follow_up_service(request: Request) -> FollowUpService:
    return FollowUpService(request.app.state.repository)


@router.get(
    "/clinicians/me/follow-up",
    response_model=FollowUpOverviewResponse,
    responses={401: {"model": ErrorResponse}, 403: {"model": ErrorResponse}},
    tags=["patients"],
)
async def my_follow_up(
    user: Annotated[AuthUser, Depends(current_user)],
    service: Annotated[FollowUpService, Depends(follow_up_service)],
) -> FollowUpOverviewResponse:
    """PROPOSED (needs Steve's review): when each of the caller's assigned
    patients last completed a recorded session, against the optional
    clinician-set ``follow_up_interval_days`` protocol parameter."""
    return await service.overview(user)
