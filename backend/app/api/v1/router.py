"""Version 1 routes using server-side identity and session authorization."""

from __future__ import annotations

import asyncio
import time
from pathlib import Path
from typing import Annotated, cast
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from pydantic import ValidationError

from ...core.auth import AuthUser, StreamGrant, current_user
from ...schemas.common import ErrorResponse, HealthResponse, ProfileResponse
from ...schemas.exercise import ExerciseCatalogItem
from ...schemas.protocol import CreateProtocolRequest, ProtocolResponse, UpdateProtocolRequest
from ...schemas.session import (
    AssignedPatientsResponse,
    CompleteSessionRequest,
    CreateSessionRequest,
    ProgressResponse,
    SessionSummaryResponse,
    StartSessionRequest,
)
from ...schemas.stream import FrameEvent, StreamErrorEvent
from ...schemas.summary import SummaryRequest, SummaryResponse
from ...services.elevenlabs_tts import (
    OUTPUT_FORMAT,
    cache_path,
    resolve_voice_ids,
)
from ...services.exercise_catalog import Side
from ...services.session_service import SessionService
from ...services.voice_dispatch import VoiceCueDispatcher
from ...services.voice_guidance import VoiceCue, cue_text

router = APIRouter(prefix="/api/v1")


def _service(request: Request) -> SessionService:
    return request.app.state.session_service


@router.get("/health", response_model=HealthResponse, tags=["system"])
def health(request: Request) -> HealthResponse:
    """Public health response contains no sensitive dependency details."""
    settings = request.app.state.settings
    repository = request.app.state.repository
    return HealthResponse(
        status="ok",
        service="rehabloop-api",
        version="0.1.0",
        mode=settings.app_env,
        storage_mode=repository.storage_mode,
    )


@router.get("/me", response_model=ProfileResponse, tags=["auth"])
def me(user: Annotated[AuthUser, Depends(current_user)]) -> ProfileResponse:
    return ProfileResponse(id=user.user_id, role=user.role, display_name=user.display_name)


@router.get(
    "/exercises",
    response_model=list[ExerciseCatalogItem],
    tags=["exercises"],
)
def exercises() -> list[ExerciseCatalogItem]:
    """PROPOSED (needs Steve's review): the read-only exercise catalog.

    The backend is the single source of truth; the frontend must not duplicate
    this list. The response is additive and does not change existing routes.
    """
    from ...services.exercise_catalog import enabled_exercises

    return [
        ExerciseCatalogItem(
            id=exercise.id,
            name=exercise.name,
            measured_joint=exercise.measured_joint,
            landmarks={
                side: list(exercise.triplet(cast(Side, side))) for side in ("left", "right")
            },
            camera_view=exercise.camera_view,
            direction=exercise.direction,
            visibility=exercise.visibility,
            cue_ids=list(exercise.cue_ids),
            visibility_cue_id=exercise.visibility_cue_id,
            mapping_version=exercise.mapping_version,
            movenet_mapping_version=exercise.movenet_mapping_version,
            analytics_version=exercise.analytics_version,
            enabled=True,
        )
        for exercise in enabled_exercises()
    ]


@router.get(
    "/clinicians/me/patients",
    response_model=AssignedPatientsResponse,
    responses={403: {"model": ErrorResponse}},
    tags=["patients"],
)
async def my_patients(
    request: Request, user: Annotated[AuthUser, Depends(current_user)]
) -> AssignedPatientsResponse:
    """PROPOSED (needs Steve's review): the clinician's active patient assignments."""
    return await _service(request).assigned_patients(user)


@router.get(
    "/patients/me/protocols",
    response_model=list[ProtocolResponse],
    tags=["protocols"],
)
async def my_protocols(
    request: Request, user: Annotated[AuthUser, Depends(current_user)]
) -> list[ProtocolResponse]:
    return [ProtocolResponse(**protocol) for protocol in await _service(request).my_protocols(user)]


@router.get(
    "/patients/{patient_id}/protocols",
    response_model=list[ProtocolResponse],
    responses={404: {"model": ErrorResponse}},
    tags=["protocols"],
)
async def patient_protocols(
    patient_id: UUID,
    request: Request,
    user: Annotated[AuthUser, Depends(current_user)],
) -> list[ProtocolResponse]:
    """PROPOSED (needs Steve's review): a patient's active protocols, for the
    patient or an assigned clinician (so the editor can version the real one)."""
    protocols = await _service(request).patient_protocols(user, str(patient_id))
    return [ProtocolResponse(**protocol) for protocol in protocols]


@router.post(
    "/protocols",
    response_model=ProtocolResponse,
    responses={403: {"model": ErrorResponse}, 422: {"model": ErrorResponse}},
    tags=["protocols"],
)
async def create_protocol(
    body: CreateProtocolRequest,
    request: Request,
    user: Annotated[AuthUser, Depends(current_user)],
) -> dict:
    return await _service(request).create_protocol(user, body)


@router.patch(
    "/protocols/{protocol_id}",
    response_model=ProtocolResponse,
    responses={403: {"model": ErrorResponse}, 404: {"model": ErrorResponse}},
    tags=["protocols"],
)
async def update_protocol(
    protocol_id: UUID,
    body: UpdateProtocolRequest,
    request: Request,
    user: Annotated[AuthUser, Depends(current_user)],
) -> dict:
    return await _service(request).update_protocol(user, str(protocol_id), body)


@router.post(
    "/sessions",
    response_model=SessionSummaryResponse,
    responses={403: {"model": ErrorResponse}, 404: {"model": ErrorResponse}},
    tags=["sessions"],
)
async def create_session(
    body: CreateSessionRequest,
    request: Request,
    user: Annotated[AuthUser, Depends(current_user)],
) -> SessionSummaryResponse:
    session = await _service(request).create_session(user, body)
    return SessionSummaryResponse(**session)


@router.post(
    "/sessions/{session_id}/start",
    response_model=SessionSummaryResponse,
    responses={403: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
    tags=["sessions"],
)
async def start_session(
    session_id: UUID,
    body: StartSessionRequest,
    request: Request,
    user: Annotated[AuthUser, Depends(current_user)],
) -> SessionSummaryResponse:
    return await _service(request).start_session(user, str(session_id), body)


@router.post(
    "/sessions/{session_id}/complete",
    response_model=SessionSummaryResponse,
    responses={403: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
    tags=["sessions"],
)
async def complete_session(
    session_id: UUID,
    body: CompleteSessionRequest,
    request: Request,
    user: Annotated[AuthUser, Depends(current_user)],
) -> SessionSummaryResponse:
    return await _service(request).complete_session(user, str(session_id), body)


@router.post(
    "/sessions/{session_id}/abort",
    response_model=SessionSummaryResponse,
    responses={403: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
    tags=["sessions"],
)
async def abort_session(
    session_id: UUID,
    request: Request,
    user: Annotated[AuthUser, Depends(current_user)],
) -> SessionSummaryResponse:
    """PROPOSED (needs Steve's review): end an unfinished session without completing it."""
    return await _service(request).abort_session(user, str(session_id))


@router.get(
    "/sessions/{session_id}",
    response_model=SessionSummaryResponse,
    responses={404: {"model": ErrorResponse}},
    tags=["sessions"],
)
async def get_session(
    session_id: UUID,
    request: Request,
    user: Annotated[AuthUser, Depends(current_user)],
) -> SessionSummaryResponse:
    return await _service(request).get_session(user, str(session_id))


@router.get(
    "/patients/{patient_id}/progress",
    response_model=ProgressResponse,
    responses={403: {"model": ErrorResponse}, 404: {"model": ErrorResponse}},
    tags=["sessions"],
)
async def progress(
    patient_id: UUID,
    request: Request,
    user: Annotated[AuthUser, Depends(current_user)],
) -> ProgressResponse:
    return await _service(request).progress(user, str(patient_id))


@router.post(
    "/sessions/{session_id}/summary",
    response_model=SummaryResponse,
    responses={403: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
    tags=["summary"],
)
async def summary(
    session_id: UUID,
    request: Request,
    user: Annotated[AuthUser, Depends(current_user)],
    body: SummaryRequest | None = None,
) -> SummaryResponse:
    summary_request = body if body is not None else SummaryRequest()
    result = await _service(request).generate_session_summary(
        user, str(session_id), summary_request
    )
    return SummaryResponse(**result.model_dump())


@router.websocket("/sessions/{session_id}/stream")
async def stream(websocket: WebSocket, session_id: UUID) -> None:
    """Bounded sequential frame processing with a short-lived per-session token."""
    session_key = str(session_id)
    await websocket.accept()
    token = websocket.query_params.get("token", "")
    token_store = websocket.app.state.token_store
    grant: StreamGrant | None = token_store.resolve(token, session_key)
    if grant is None:
        await websocket.send_json(
            StreamErrorEvent(
                code="UNAUTHENTICATED", message="A valid session stream token is required."
            ).model_dump()
        )
        await websocket.close(code=4401)
        return

    service: SessionService = websocket.app.state.session_service
    vision_client = websocket.app.state.vision_client
    dispatcher: VoiceCueDispatcher = websocket.app.state.voice_dispatch
    session = await websocket.app.state.repository.get_session(session_key)
    if session is None or session["patient_id"] != grant.user_id or session["status"] != "active":
        await websocket.send_json(
            StreamErrorEvent(
                code="NOT_FOUND", message="Session is not available for streaming."
            ).model_dump()
        )
        await websocket.close(code=4404)
        token_store.revoke(token)
        return

    user = AuthUser(grant.user_id, grant.role, grant.display_name)
    last_sequence = -1
    last_timestamp_ms = -1
    last_server_receive: float | None = None
    min_interval = 1 / websocket.app.state.settings.max_frame_rate
    try:
        while True:
            try:
                payload = await websocket.receive_json()
                frame = FrameEvent.model_validate(payload)
            except (ValidationError, ValueError, TypeError):
                await websocket.send_json(
                    StreamErrorEvent(
                        code="UNPROCESSABLE",
                        message="Frame payload is invalid or exceeds the allowed size.",
                    ).model_dump()
                )
                continue

            if frame.sequence <= last_sequence or frame.timestamp_ms <= last_timestamp_ms:
                await websocket.send_json(
                    StreamErrorEvent(
                        code="BAD_FRAME_ORDER",
                        message="Frame sequence and timestamp must increase.",
                    ).model_dump()
                )
                continue
            last_sequence = frame.sequence
            last_timestamp_ms = frame.timestamp_ms

            now = time.monotonic()
            if last_server_receive is not None and now - last_server_receive < min_interval:
                await websocket.send_json(
                    StreamErrorEvent(
                        code="RATE_LIMITED",
                        message="Frame skipped to enforce the configured sampling limit.",
                    ).model_dump()
                )
                continue
            last_server_receive = now

            if frame.session_id != session_key:
                await websocket.send_json(
                    StreamErrorEvent(
                        code="UNPROCESSABLE",
                        message="Frame session ID does not match the stream.",
                    ).model_dump()
                )
                continue
            # Flush any cue whose audio has finished (including the
            # session-complete cue queued by /complete) before handling this
            # frame, so the closing cue is never stranded behind the socket.
            for cue, audio_path in dispatcher.drain(session_key):
                await websocket.send_json(_voice_cue_payload(session_key, cue, audio_path))
            try:
                event = await service.process_frame(user, session_key, frame, vision_client)
            except HTTPException as exc:
                # Flush any cue the service queued (notably the
                # session-complete cue from /complete) even though this frame
                # is rejected, so the closing cue is not stranded behind a
                # socket that will not receive another frame.
                for cue in service.consume_voice_cues(session_key):
                    dispatcher.enqueue(session_key, cue)
                deadline = time.monotonic() + 2.0
                while time.monotonic() < deadline:
                    ready = dispatcher.drain(session_key)
                    for cue, audio_path in ready:
                        await websocket.send_json(_voice_cue_payload(session_key, cue, audio_path))
                    if ready:
                        break
                    await asyncio.sleep(0.02)
                code = {
                    409: "INVALID_STATE",
                    422: "UNPROCESSABLE",
                    503: "VISION_UNAVAILABLE",
                }.get(exc.status_code, "STREAM_ERROR")
                await websocket.send_json(
                    StreamErrorEvent(code=code, message=str(exc.detail)).model_dump()
                )
                if exc.status_code == 503:
                    await websocket.close(code=1013)
                    break
                continue
            await websocket.send_json(event)
            for cue in service.consume_voice_cues(session_key):
                dispatcher.enqueue(session_key, cue)
            for cue, audio_path in dispatcher.drain(session_key):
                await websocket.send_json(_voice_cue_payload(session_key, cue, audio_path))
    except WebSocketDisconnect:
        pass
    except (ValueError, TypeError):
        await websocket.close(code=1003)
    finally:
        dispatcher.forget(session_key)
        await service.pause_stream(session_key)
        token_store.revoke(token)


def _voice_cue_payload(
    session_id: str, cue: VoiceCue, audio_path: Path | None
) -> dict[str, object]:
    """The wire format of a voice_cue event (additive to measurement/quality)."""
    return {
        "type": "voice_cue",
        "cue_id": cue.cue_id,
        "text": cue.text,
        "audio_url": (
            f"/api/v1/sessions/{session_id}/voice/{cue.cue_id}" if audio_path is not None else None
        ),
        "sequence": cue.sequence,
        "timestamp_ms": cue.timestamp_ms,
        "simulated": cue.simulated,
    }


@router.get(
    "/sessions/{session_id}/voice/{cue_id}",
    responses={404: {"model": ErrorResponse}},
    tags=["voice"],
)
async def cue_audio(
    session_id: UUID,
    cue_id: str,
    request: Request,
    user: Annotated[AuthUser, Depends(current_user)],
) -> FileResponse:
    """Serve cached audio for a whitelisted cue phrase.

    The cue id is validated against the fixed whitelist and the file path is
    derived from a hash of the fixed phrase, never from the request, so this
    cannot traverse the cache directory. Authorization matches the other session
    routes: the patient owner or an assigned clinician; anything else gets 404.
    """
    service: SessionService = request.app.state.session_service
    await service.get_session(user, str(session_id))
    text = cue_text(cue_id)
    if text is None:
        raise HTTPException(status_code=404, detail="Unknown voice cue")
    settings = request.app.state.settings
    voice_id, model_id = resolve_voice_ids(settings)
    path = cache_path(settings.voice_cache_dir, text, voice_id, model_id, OUTPUT_FORMAT)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Voice cue audio is not available")
    return FileResponse(
        path,
        media_type="audio/mpeg",
        headers={"Cache-Control": "private, max-age=31536000, immutable"},
    )
