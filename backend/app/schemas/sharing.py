"""PROPOSED (needs Steve's review): patient-to-clinician record sharing."""

from pydantic import BaseModel, Field


class ShareRecipient(BaseModel):
    clinician_id: str
    display_name: str | None = None


class ShareResponse(BaseModel):
    """Result of a patient sharing one completed session with their assigned clinician(s)."""

    session_id: str
    shared_at: str
    shared_with: list[ShareRecipient] = Field(default_factory=list)
    persisted: bool = False


class SharedRecord(BaseModel):
    """A session record a patient shared with the calling clinician."""

    session_id: str
    patient_id: str
    patient_display_name: str | None = None
    session_started_at: str | None = None
    session_status: str | None = None
    shared_at: str
    viewed_at: str | None = None


class SharedRecordsResponse(BaseModel):
    clinician_id: str
    records: list[SharedRecord] = Field(default_factory=list)
    unviewed_count: int = 0
    persisted: bool = False


class ShareViewedResponse(BaseModel):
    session_id: str
    viewed: bool
