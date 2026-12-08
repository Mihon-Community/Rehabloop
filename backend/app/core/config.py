from functools import lru_cache
from typing import Literal

from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Server-side settings. Secrets are never logged and never sent to the browser."""

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_env: str = "development"
    auth_mode: Literal["supabase", "dev"] = "supabase"
    vision_mode: Literal["fixture", "movenet"] = "fixture"
    movenet_model_name: str = "movenet-singlepose-lightning"
    movenet_keypoint_mapping_version: str = "rehabloop-movenet-knee-map-1.0"
    log_level: str = "INFO"
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    supabase_url: str = ""
    supabase_jwks_url: str = ""
    supabase_anon_key: SecretStr = Field(default_factory=lambda: SecretStr(""))
    supabase_service_role_key: SecretStr = Field(default_factory=lambda: SecretStr(""))
    nvidia_api_key: SecretStr = Field(default_factory=lambda: SecretStr(""))
    nvidia_base_url: str = "https://integrate.api.nvidia.com/v1"
    nvidia_model_id: str = ""

    # Voice guidance (ElevenLabs). Server-side only: the API key never reaches
    # the browser and no patient data is sent to the TTS provider - only fixed
    # whitelisted movement phrases.
    elevenlabs_api_key: SecretStr = Field(default_factory=lambda: SecretStr(""))
    elevenlabs_voice_id: str = "JBFqnCBsd6RMkjVDRZzb"
    elevenlabs_model_id: str = "eleven_multilingual_v2"
    voice_guidance_enabled: bool = True
    voice_cache_dir: str = ".voice_cache"
    # Hard cost cap for real ElevenLabs requests for the whole process lifetime.
    elevenlabs_max_calls: int = Field(default=80, ge=0, le=100000)
    # Cue debounce: minimum gap between advice cues and the cooldown before the
    # same cue may be repeated. Rep-count cues are exempt from the gap.
    voice_min_gap_ms: int = Field(default=2500, ge=0)
    voice_cue_cooldown_ms: int = Field(default=20000, ge=0)
    # A state or quality change must be seen on this many consecutive frames
    # before a cue is emitted, so single-frame flicker never speaks.
    voice_confirm_frames: int = Field(default=2, ge=1, le=10)

    store_raw_video: bool = False
    # Server-side frame cap. Kept above the frontend's 8 fps sampling so timer
    # jitter does not drop frames (at 8 = 8 about a third were dropped).
    max_frame_rate: int = Field(default=10, ge=1, le=60)
    vision_service_url: str = "http://vision_service:8001"
    session_token_ttl_seconds: int = Field(default=300, ge=1, le=3600)
    # Operational session housekeeping (not clinical parameters). Sessions left
    # in draft/ready/active/paused with no activity for this long are aborted.
    session_idle_timeout_seconds: int = Field(default=7200, ge=60)
    # How often the idle-session sweep runs; 0 disables the background sweep.
    session_sweep_interval_seconds: int = Field(default=600, ge=0)
    # Aggregate-metric checkpoint cadence during streaming, so a backend restart
    # mid-session loses at most this much. Aggregates only; never frames.
    metrics_checkpoint_seconds: float = Field(default=5.0, gt=0)

    # Movement engine / quality gates — protocol-configurable at runtime.
    landmark_min_confidence: float = Field(default=0.6, ge=0, le=1)
    knee_angle_smoothing_alpha: float = Field(default=0.4, gt=0, le=1)
    analytics_version: str = "knee-extension-engine-0.1.0"
    keypoint_mapping_version: str = "rehabloop-knee-map-1.0"

    @property
    def allowed_origins(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def storage_mode(self) -> Literal["memory", "supabase"]:
        return (
            "supabase"
            if self.supabase_url and self.supabase_service_role_key.get_secret_value()
            else "memory"
        )

    @model_validator(mode="after")
    def enforce_local_safety(self) -> "Settings":
        if self.auth_mode == "dev" and self.app_env != "local":
            raise ValueError("AUTH_MODE=dev is allowed only when APP_ENV=local")
        if self.store_raw_video:
            raise ValueError("STORE_RAW_VIDEO must remain false")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
