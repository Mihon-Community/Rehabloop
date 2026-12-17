from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class VisionSettings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    vision_mode: str = "fixture"
    movenet_model_path: str = ""
    movenet_model_name: str = "movenet-singlepose-lightning"
    movenet_target_side: str = "left"
    log_level: str = "INFO"
    max_frame_rate: int = Field(default=8)
    # Labelled synthetic sequence replayed in fixture mode. Empty selects
    # fixtures/synthetic_keypoint_sequences/clean_8_reps.json, which resolves to
    # the repo-root fixtures/ locally and the read-only /fixtures mount in Docker.
    fixture_sequence_path: str = ""
    # Shadow exercise-recognition bundle (joblib). Empty disables the shadow
    # classifier entirely; see exercise_shadow.py. The bundle is a trained
    # model artifact mounted from outside the image, never baked in.
    exercise_shadow_model_path: str = ""

    @property
    def mode(self) -> str:
        return self.vision_mode.lower().strip()


@lru_cache
def get_settings() -> VisionSettings:
    return VisionSettings()
