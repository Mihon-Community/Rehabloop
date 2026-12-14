from typing import Literal

from pydantic import BaseModel


class ExerciseCatalogItem(BaseModel):
    """Read-only catalog entry used by the protocol editor and patient picker."""

    id: str
    name: str
    measured_joint: str
    landmarks: dict[str, list[str]]
    camera_view: Literal["side", "front"]
    direction: Literal["opens", "closes"]
    visibility: str
    cue_ids: list[str]
    visibility_cue_id: str
    mapping_version: str
    movenet_mapping_version: str
    analytics_version: str
    enabled: bool = True
