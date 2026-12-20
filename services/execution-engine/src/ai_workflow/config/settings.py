from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from pydantic import AliasChoices, Field, field_validator
from pydantic import ValidationError as PydanticValidationError
from pydantic_settings import BaseSettings, SettingsConfigDict

from ai_workflow.providers.registry import ProviderRegistry

SERVICE_ROOT = Path(__file__).resolve().parents[3]
REPO_ROOT = SERVICE_ROOT.parent.parent
DEFAULT_ENV_FILE = SERVICE_ROOT / ".env"
DEFAULT_CONTRACTS_ROOT = REPO_ROOT / "contracts"

REQUIRED_ENV_VARS = (
    "AIW_DATABASE_URL",
    "AIW_RABBITMQ_URL",
    "AIW_SERVICE_ROLE",
)

_REQUIRED_FIELDS: tuple[tuple[str, str], ...] = (
    ("database_url", "AIW_DATABASE_URL"),
    ("rabbitmq_url", "AIW_RABBITMQ_URL"),
    ("service_role", "AIW_SERVICE_ROLE"),
)


class SettingsLoadError(RuntimeError):
    """Raised when required settings are missing or invalid."""


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        extra="ignore",
        populate_by_name=True,
    )

    database_url: str = Field(alias="AIW_DATABASE_URL")
    rabbitmq_url: str = Field(alias="AIW_RABBITMQ_URL")
    service_role: str = Field(alias="AIW_SERVICE_ROLE")
    log_level: str = Field(default="INFO", alias="AIW_LOG_LEVEL")

    max_graph_nodes: int = Field(default=500, alias="AIW_MAX_GRAPH_NODES", ge=1)
    max_loop_iterations: int = Field(default=100, alias="AIW_MAX_LOOP_ITERATIONS", ge=1)
    max_run_seconds: int = Field(default=300, alias="AIW_MAX_RUN_SECONDS", ge=1)
    max_payload_bytes: int = Field(default=1_048_576, alias="AIW_MAX_PAYLOAD_BYTES", ge=1)
    max_fan_out_items: int = Field(default=1000, alias="AIW_MAX_FAN_OUT_ITEMS", ge=1)
    max_node_executions: int = Field(default=10_000, alias="AIW_MAX_NODE_EXECUTIONS", ge=1)
    max_parallel_nodes: int = Field(default=32, alias="AIW_MAX_PARALLEL_NODES", ge=1)
    max_task_seconds: int = Field(default=3600, alias="AIW_MAX_TASK_SECONDS", ge=1)
    max_task_provider_calls: int = Field(
        default=500,
        alias="AIW_MAX_TASK_PROVIDER_CALLS",
        ge=1,
    )
    max_task_artifact_bytes: int = Field(
        default=52_428_800,
        alias="AIW_MAX_TASK_ARTIFACT_BYTES",
        ge=1,
    )
    max_task_estimated_cost: float | None = Field(
        default=None,
        alias="AIW_MAX_TASK_ESTIMATED_COST",
        ge=0,
    )
    contracts_root: Path = Field(default=DEFAULT_CONTRACTS_ROOT, alias="AIW_CONTRACTS_ROOT")

    openai_api_key: str | None = Field(default=None, alias="OPENAI_API_KEY")
    meta_api_key: str | None = Field(default=None, alias="META_API_KEY")
    zenmux_api_key: str | None = Field(default=None, alias="ZENMUX_API_KEY")
    zenmusk_api_key: str | None = Field(default=None, alias="ZENMUSK_API_KEY")
    deepseek_api_key: str | None = Field(default=None, alias="AIW_DEEPSEEK_API_KEY")
    gemini_api_key: str | None = Field(default=None, alias="GEMINI_API_KEY")
    google_api_key: str | None = Field(default=None, alias="GOOGLE_API_KEY")

    chat_base_url_override: str | None = Field(
        default=None,
        validation_alias=AliasChoices("AIW_CHAT_BASE_URL", "chat_base_url_override"),
    )
    chat_routing_provider: str = Field(
        default="meta",
        validation_alias=AliasChoices(
            "AIW_CHAT_PROVIDER",
            "AIW_CHAT_ROUTING_PROVIDER",
            "chat_routing_provider",
        ),
    )
    chat_model_id: str = Field(
        default="muse-ember-1.1",
        validation_alias=AliasChoices("AIW_CHAT_MODEL", "chat_model_id"),
    )
    image_provider: str = Field(
        default="meta",
        validation_alias=AliasChoices("AIW_IMAGE_PROVIDER", "image_provider"),
    )
    image_base_url_override: str | None = Field(
        default=None,
        validation_alias=AliasChoices("AIW_IMAGE_BASE_URL", "image_base_url_override"),
    )
    image_generation_model: str = Field(
        default="muse-image-2.0",
        validation_alias=AliasChoices(
            "AIW_IMAGE_MODEL",
            "AIW_IMAGE_GENERATION_MODEL",
            "image_generation_model",
        ),
    )
    embedding_provider: str = Field(
        default="gemini",
        validation_alias=AliasChoices("AIW_EMBEDDING_PROVIDER", "embedding_provider"),
    )
    fake_llm: bool = Field(default=False, alias="AIW_FAKE_LLM")
    fake_image: bool = Field(default=False, alias="AIW_FAKE_IMAGE")
    fake_embeddings: bool = Field(default=False, alias="AIW_FAKE_EMBEDDINGS")
    embedding_model: str = Field(
        default="gemini-embedding-001",
        alias="AIW_EMBEDDING_MODEL",
    )
    embedding_dimensions: int = Field(default=1536, alias="AIW_EMBEDDING_DIMENSIONS", ge=8)

    control_plane_internal_url: str | None = Field(
        default=None,
        alias="AIW_CONTROL_PLANE_INTERNAL_URL",
    )
    internal_auth_token: str | None = Field(default=None, alias="AIW_INTERNAL_AUTH_TOKEN")
    artifact_dir: Path = Field(
        default=SERVICE_ROOT / "artifacts",
        alias="AIW_ARTIFACT_DIR",
    )
    minio_endpoint: str | None = Field(default=None, alias="AIW_MINIO_ENDPOINT")
    minio_access_key: str | None = Field(default=None, alias="AIW_MINIO_ACCESS_KEY")
    minio_secret_key: str | None = Field(default=None, alias="AIW_MINIO_SECRET_KEY")
    minio_bucket: str = Field(default="aiw-artifacts", alias="AIW_MINIO_BUCKET")
    worker_prefetch: int = Field(default=10, alias="AIW_WORKER_PREFETCH", ge=1)

    @field_validator("contracts_root", "artifact_dir", mode="before")
    @classmethod
    def _coerce_contracts_root(cls, value: object) -> Path:
        if isinstance(value, Path):
            return value
        return Path(str(value))

    @field_validator(
        "openai_api_key",
        "meta_api_key",
        "zenmux_api_key",
        "zenmusk_api_key",
        "deepseek_api_key",
        "gemini_api_key",
        "google_api_key",
        "chat_base_url_override",
        "image_base_url_override",
        mode="before",
    )
    @classmethod
    def _empty_key_to_none(cls, value: object) -> object:
        if value is None:
            return None
        text = str(value).strip()
        return text or None

    def provider_registry(self) -> ProviderRegistry:
        return ProviderRegistry.load(self.contracts_root)

    def known_api_keys(self) -> dict[str, str | None]:
        return {
            "OPENAI_API_KEY": self.openai_api_key,
            "META_API_KEY": self.meta_api_key,
            "ZENMUX_API_KEY": self.zenmux_api_key,
            "ZENMUSK_API_KEY": self.zenmusk_api_key,
            "AIW_DEEPSEEK_API_KEY": self.deepseek_api_key,
            "GEMINI_API_KEY": self.gemini_api_key,
            "GOOGLE_API_KEY": self.google_api_key,
        }

    @property
    def chat_base_url(self) -> str:
        return self.provider_registry().resolve_base_url(
            self.chat_routing_provider,
            self.chat_base_url_override,
        )

    @property
    def image_base_url(self) -> str:
        return self.provider_registry().resolve_base_url(
            self.image_provider,
            self.image_base_url_override,
        )

    @property
    def chat_api_key(self) -> str | None:
        return self.provider_registry().resolve_api_key(
            self.chat_routing_provider,
            self.known_api_keys(),
        )

    @property
    def image_api_key(self) -> str | None:
        return self.provider_registry().resolve_api_key(
            self.image_provider,
            self.known_api_keys(),
        )

    @property
    def embedding_api_key(self) -> str | None:
        return self.provider_registry().resolve_api_key(
            self.embedding_provider,
            self.known_api_keys(),
        )

    @property
    def chat_model(self) -> str:
        return self.provider_registry().normalize_model(
            self.chat_routing_provider,
            self.chat_model_id,
        )

    @field_validator(
        "control_plane_internal_url",
        "internal_auth_token",
        "minio_endpoint",
        "minio_access_key",
        "minio_secret_key",
        mode="before",
    )
    @classmethod
    def _empty_optional_to_none(cls, value: object) -> object:
        if value is None:
            return None
        text = str(value).strip()
        return text or None

    @field_validator("fake_llm", "fake_image", "fake_embeddings", mode="before")
    @classmethod
    def _coerce_fake_llm(cls, value: object) -> object:
        if isinstance(value, str):
            lowered = value.strip().lower()
            if lowered in {"1", "true", "yes", "on"}:
                return True
            if lowered in {"0", "false", "no", "off", ""}:
                return False
        return value


def _load_dotenv(env_file: Path | None) -> None:
    if env_file is None:
        return
    if env_file.is_file():
        load_dotenv(env_file, override=False)


def _missing_required_env_vars(overrides: dict[str, Any]) -> list[str]:
    missing: list[str] = []
    for field_name, env_var in _REQUIRED_FIELDS:
        if field_name in overrides or env_var in overrides:
            continue
        if not os.environ.get(env_var):
            missing.append(env_var)
    return missing


def load_settings(*, env_file: Path | None = DEFAULT_ENV_FILE, **overrides: Any) -> Settings:
    _load_dotenv(env_file)

    missing = _missing_required_env_vars(overrides)
    if missing:
        joined = ", ".join(sorted(set(missing)))
        raise SettingsLoadError(f"Missing required environment variable(s): {joined}")

    try:
        return Settings(**overrides)
    except PydanticValidationError as exc:
        raise SettingsLoadError("Invalid settings configuration") from exc


def require_service_role(settings: Settings, expected: str) -> None:
    """Refuse to boot when AIW_SERVICE_ROLE does not match this entrypoint."""
    if settings.service_role != expected:
        msg = (
            f"AIW_SERVICE_ROLE={settings.service_role!r} does not match "
            f"this process ({expected})"
        )
        raise SettingsLoadError(msg)
