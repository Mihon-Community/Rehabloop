"""PROPOSED (needs Steve's review): read-only session review-record routes."""

from __future__ import annotations

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response

from ...core.auth import AuthUser, current_user
from ...schemas.common import ErrorResponse
from ...schemas.review_record import RepEventsResponse, ReviewRecordResponse
from ...services.review_record import ReviewRecordService, render_markdown

router = APIRouter(prefix="/api/v1")

# Records hold patient measurements: never let a browser or proxy cache them.
_NO_STORE = {"Cache-Control": "no-store"}


def review_record_service(request: Request) -> ReviewRecordService:
    return ReviewRecordService(request.app.state.session_service)


@router.get(
    "/sessions/{session_id}/rep-events",
    response_model=RepEventsResponse,
    responses={401: {"model": ErrorResponse}, 404: {"model": ErrorResponse}},
    tags=["sessions"],
)
async def session_rep_events(
    session_id: UUID,
    response: Response,
    user: Annotated[AuthUser, Depends(current_user)],
    service: Annotated[ReviewRecordService, Depends(review_record_service)],
) -> RepEventsResponse:
    """PROPOSED (needs Steve's review): stored per-repetition timing and
    projected angle estimates. Empty unless the session is completed."""
    response.headers.update(_NO_STORE)
    return await service.rep_events(user, str(session_id))


@router.get(
    "/sessions/{session_id}/review-record",
    response_model=ReviewRecordResponse,
    responses={
        200: {"content": {"text/markdown": {}}},
        401: {"model": ErrorResponse},
        404: {"model": ErrorResponse},
        409: {"model": ErrorResponse},
    },
    tags=["sessions"],
)
async def session_review_record(
    session_id: UUID,
    response: Response,
    user: Annotated[AuthUser, Depends(current_user)],
    service: Annotated[ReviewRecordService, Depends(review_record_service)],
    output_format: Annotated[Literal["json", "markdown"], Query(alias="format")] = "json",
) -> ReviewRecordResponse | Response:
    """PROPOSED (needs Steve's review): a dated measurement record of a
    completed session beside the backend-selected previous comparable session.
    ``?format=markdown`` returns the same record as printable text/markdown."""
    record = await service.review_record(user, str(session_id))
    if output_format == "markdown":
        return Response(
            content=render_markdown(record),
            media_type="text/markdown; charset=utf-8",
            headers=_NO_STORE,
        )
    response.headers.update(_NO_STORE)
    return record
