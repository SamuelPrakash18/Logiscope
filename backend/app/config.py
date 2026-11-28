"""Environment-driven configuration with fail-fast validation.

Every runtime parameter is sourced from the environment so the same image can
run unchanged in local development, on Render, and inside Condense. Nothing is
hardcoded: no brokers, credentials, or topic names appear in this module.
"""

from __future__ import annotations

from functools import lru_cache

from pydantic import Field, ValidationError, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class ConfigurationError(RuntimeError):
    """Raised when required environment variables are missing or invalid."""


class Settings(BaseSettings):
    """Runtime settings resolved from environment variables."""

    model_config = SettingsConfigDict(
        env_file=None,  # environment only: Kubernetes/Render inject the values
        extra="ignore",
        case_sensitive=True,
    )

    # --- HTTP server -------------------------------------------------------
    HTTP_SERVER_HOST: str = "0.0.0.0"
    HTTP_SERVER_PORT: int = Field(default=8000, ge=1, le=65535)
    LOG_LEVEL: str = "INFO"
    ENVIRONMENT: str = "development"

    # --- CORS --------------------------------------------------------------
    # Comma-separated list of allowed browser origins, or "*" for any.
    # Defaults to "*" so local frontend development works out of the box; set
    # explicit origins (e.g. the Render static site URL) in production.
    CORS_ALLOWED_ORIGINS: str = "*"

    # --- Database (optional) -----------------------------------------------
    # Postgres/Neon connection string. When unset the service runs with an
    # in-memory store: the /health endpoint reports the dependency as
    # "not_configured". Set it to persist to Postgres/Neon.
    DATABASE_URL: str | None = None
    DB_POOL_MIN_SIZE: int = Field(default=1, ge=1, le=20)
    DB_POOL_MAX_SIZE: int = Field(default=5, ge=1, le=50)
    DB_SEED_ON_EMPTY: bool = True

    # --- Kafka (optional at runtime) ---------------------------------------
    KAFKA_ENABLED: bool = False
    KAFKA_BROKER_URL: str | None = None
    KAFKA_CONSUMER_GROUP_ID: str = "logiscope-backend"
    KAFKA_SECURITY_PROTOCOL: str = "SASL_PLAINTEXT"
    KAFKA_SASL_MECHANISM: str = "SCRAM-SHA-512"
    KAFKA_SASL_USERNAME: str | None = None
    KAFKA_SASL_PASSWORD: str | None = None

    KAFKA_INPUT_TOPIC: str = "logiscope.telemetry.in"
    KAFKA_OUTPUT_TOPIC: str = "logiscope.alerts.out"
    KAFKA_DLQ_TOPIC: str = "logiscope.telemetry.dlq"

    KAFKA_RETRY_MAX_ATTEMPTS: int = Field(default=5, ge=1, le=50)
    KAFKA_RETRY_BACKOFF_SECONDS: float = Field(default=0.5, gt=0, le=60)
    KAFKA_CONSUMER_POLL_TIMEOUT_MS: int = Field(default=1000, ge=1, le=60_000)
    KAFKA_MAX_MESSAGE_BYTES: int = Field(default=1_048_576, ge=1)

    # --- Shutdown ----------------------------------------------------------
    SHUTDOWN_GRACE_PERIOD_SECONDS: float = Field(default=10.0, gt=0, le=120)

    @field_validator("LOG_LEVEL")
    @classmethod
    def _validate_log_level(cls, value: str) -> str:
        allowed = {"DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"}
        upper = value.upper()
        if upper not in allowed:
            raise ValueError(f"LOG_LEVEL must be one of {sorted(allowed)}, got {value!r}")
        return upper

    @field_validator("KAFKA_SECURITY_PROTOCOL")
    @classmethod
    def _validate_security_protocol(cls, value: str) -> str:
        allowed = {"PLAINTEXT", "SSL", "SASL_PLAINTEXT", "SASL_SSL"}
        upper = value.upper()
        if upper not in allowed:
            raise ValueError(
                f"KAFKA_SECURITY_PROTOCOL must be one of {sorted(allowed)}, got {value!r}"
            )
        return upper

    @field_validator("KAFKA_SASL_MECHANISM")
    @classmethod
    def _validate_sasl_mechanism(cls, value: str) -> str:
        allowed = {"PLAIN", "SCRAM-SHA-256", "SCRAM-SHA-512"}
        upper = value.upper()
        if upper not in allowed:
            raise ValueError(
                f"KAFKA_SASL_MECHANISM must be one of {sorted(allowed)}, got {value!r}"
            )
        return upper

    @model_validator(mode="after")
    def _validate_kafka_block(self) -> "Settings":
        """When Kafka is enabled, the broker and topics must be fully specified."""
        if not self.KAFKA_ENABLED:
            return self

        missing = [
            name
            for name, value in (
                ("KAFKA_BROKER_URL", self.KAFKA_BROKER_URL),
                ("KAFKA_INPUT_TOPIC", self.KAFKA_INPUT_TOPIC),
                ("KAFKA_OUTPUT_TOPIC", self.KAFKA_OUTPUT_TOPIC),
                ("KAFKA_DLQ_TOPIC", self.KAFKA_DLQ_TOPIC),
            )
            if not value
        ]

        if self.KAFKA_SECURITY_PROTOCOL.startswith("SASL"):
            missing.extend(
                name
                for name, value in (
                    ("KAFKA_SASL_USERNAME", self.KAFKA_SASL_USERNAME),
                    ("KAFKA_SASL_PASSWORD", self.KAFKA_SASL_PASSWORD),
                )
                if not value
            )

        if missing:
            raise ValueError(
                "KAFKA_ENABLED=true but required variables are unset: " + ", ".join(sorted(missing))
            )
        return self

    @property
    def use_sasl(self) -> bool:
        return self.KAFKA_SECURITY_PROTOCOL.startswith("SASL")

    @property
    def cors_origins(self) -> list[str]:
        """Return CORS origins as a list; ``*`` means allow any origin."""
        value = (self.CORS_ALLOWED_ORIGINS or "").strip()
        if value == "*" or not value:
            return ["*"]
        return [origin.strip() for origin in value.split(",") if origin.strip()]


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return validated settings, raising a clear error if configuration is bad."""
    try:
        return Settings()
    except ValidationError as exc:
        raise ConfigurationError(
            "Invalid or missing environment configuration:\n" + str(exc)
        ) from exc


def reset_settings_cache() -> None:
    """Clear the settings cache (used by tests)."""
    get_settings.cache_clear()
