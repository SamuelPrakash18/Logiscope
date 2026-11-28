"""Tests for the Logiscope backend HTTP service and configuration.

External dependencies (Kafka, database) are never contacted: configuration is
driven purely through environment variables and the app is exercised with the
in-process FastAPI TestClient.
"""

from __future__ import annotations

import importlib
import signal
import time

import pytest
from fastapi.testclient import TestClient

from app import __version__
from app.config import ConfigurationError, get_settings, reset_settings_cache


@pytest.fixture(autouse=True)
def _clean_env(monkeypatch: pytest.MonkeyPatch):
    """Ensure each test starts from a known, minimal environment."""
    for var in (
        "HTTP_SERVER_HOST",
        "HTTP_SERVER_PORT",
        "LOG_LEVEL",
        "ENVIRONMENT",
        "DATABASE_URL",
        "KAFKA_ENABLED",
        "KAFKA_BROKER_URL",
        "KAFKA_SASL_USERNAME",
        "KAFKA_SASL_PASSWORD",
    ):
        monkeypatch.delenv(var, raising=False)
    reset_settings_cache()
    yield
    reset_settings_cache()


def _client() -> TestClient:
    """Import the app fresh so module-level state reflects current env."""
    import app.main as main_module

    importlib.reload(main_module)
    return TestClient(main_module.app)


# --------------------------------------------------------------------------
# /health — happy path and dependency reporting
# --------------------------------------------------------------------------


def test_health_returns_ok_when_no_dependencies_configured():
    """Default config: service is up, DB and Kafka report not_configured."""
    with _client() as client:
        resp = client.get("/health")

    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["version"] == __version__
    assert body["environment"] == "development"
    assert body["uptimeSeconds"] >= 0

    services = {s["name"]: s["status"] for s in body["services"]}
    assert services == {"database": "not_configured", "kafka": "not_configured"}


def test_health_reports_database_ok_when_url_set(monkeypatch: pytest.MonkeyPatch):
    """DATABASE_URL present -> database dependency reported as ok."""
    monkeypatch.setenv("DATABASE_URL", "postgresql://user:pass@localhost:5432/db")
    with _client() as client:
        body = client.get("/health").json()

    services = {s["name"]: s["status"] for s in body["services"]}
    assert services["database"] == "ok"


def test_health_reports_kafka_ok_when_enabled(monkeypatch: pytest.MonkeyPatch):
    """A fully specified Kafka block -> kafka dependency reported as ok."""
    monkeypatch.setenv("KAFKA_ENABLED", "true")
    monkeypatch.setenv("KAFKA_BROKER_URL", "broker:9092")
    monkeypatch.setenv("KAFKA_SASL_USERNAME", "user")
    monkeypatch.setenv("KAFKA_SASL_PASSWORD", "secret")
    with _client() as client:
        body = client.get("/health").json()

    services = {s["name"]: s["status"] for s in body["services"]}
    assert services["kafka"] == "ok"


def test_health_uses_camel_case_aliases():
    """Response must use the frontend's camelCase contract."""
    with _client() as client:
        body = client.get("/health").json()

    assert "uptimeSeconds" in body
    assert "uptime_seconds" not in body


# --------------------------------------------------------------------------
# Configuration validation — error cases
# --------------------------------------------------------------------------


def test_kafka_enabled_without_broker_fails_fast(monkeypatch: pytest.MonkeyPatch):
    """KAFKA_ENABLED=true but no broker -> ConfigurationError."""
    monkeypatch.setenv("KAFKA_ENABLED", "true")
    reset_settings_cache()

    with pytest.raises(ConfigurationError):
        get_settings()


def test_kafka_enabled_without_sasl_credentials_fails_fast(
    monkeypatch: pytest.MonkeyPatch,
):
    """SASL protocol selected but credentials missing -> ConfigurationError."""
    monkeypatch.setenv("KAFKA_ENABLED", "true")
    monkeypatch.setenv("KAFKA_BROKER_URL", "broker:9092")
    reset_settings_cache()

    with pytest.raises(ConfigurationError):
        get_settings()


def test_invalid_log_level_rejected(monkeypatch: pytest.MonkeyPatch):
    """Unknown LOG_LEVEL -> ConfigurationError."""
    monkeypatch.setenv("LOG_LEVEL", "VERBOSE")
    reset_settings_cache()

    with pytest.raises(ConfigurationError):
        get_settings()


def test_invalid_port_rejected(monkeypatch: pytest.MonkeyPatch):
    """Out-of-range port -> ConfigurationError."""
    monkeypatch.setenv("HTTP_SERVER_PORT", "70000")
    reset_settings_cache()

    with pytest.raises(ConfigurationError):
        get_settings()


# --------------------------------------------------------------------------
# Configuration validation — happy paths and edge cases
# --------------------------------------------------------------------------


def test_defaults_are_applied():
    """With an empty environment, documented defaults apply."""
    settings = get_settings()
    assert settings.HTTP_SERVER_HOST == "0.0.0.0"
    assert settings.HTTP_SERVER_PORT == 8000
    assert settings.LOG_LEVEL == "INFO"
    assert settings.ENVIRONMENT == "development"
    assert settings.DATABASE_URL is None
    assert settings.KAFKA_ENABLED is False


def test_log_level_is_upper_cased(monkeypatch: pytest.MonkeyPatch):
    """Lowercase LOG_LEVEL is normalised."""
    monkeypatch.setenv("LOG_LEVEL", "debug")
    reset_settings_cache()
    assert get_settings().LOG_LEVEL == "DEBUG"


def test_kafka_block_valid_when_fully_specified(monkeypatch: pytest.MonkeyPatch):
    """A complete Kafka block validates and exposes use_sasl."""
    monkeypatch.setenv("KAFKA_ENABLED", "true")
    monkeypatch.setenv("KAFKA_BROKER_URL", "broker:9092")
    monkeypatch.setenv("KAFKA_SASL_USERNAME", "user")
    monkeypatch.setenv("KAFKA_SASL_PASSWORD", "secret")
    reset_settings_cache()

    settings = get_settings()
    assert settings.KAFKA_ENABLED is True
    assert settings.use_sasl is True


# --------------------------------------------------------------------------
# Graceful shutdown
# --------------------------------------------------------------------------


def test_sigterm_sets_shutting_down_and_degrades_health():
    """SIGTERM flips the shutdown flag; /health then reports degraded."""
    import app.main as main_module

    importlib.reload(main_module)
    main_module._SHUTTING_DOWN = False

    main_module._install_signal_handlers()
    try:
        signal.raise_signal(signal.SIGTERM)
    except (ValueError, OSError):
        pytest.skip("signal handling unavailable in this environment")

    assert main_module._SHUTTING_DOWN is True

    with TestClient(main_module.app) as client:
        body = client.get("/health").json()
    assert body["status"] == "degraded"


def test_uptime_increases_over_time():
    """uptimeSeconds is measured from process start and is non-decreasing."""
    with _client() as client:
        first = client.get("/health").json()["uptimeSeconds"]
        time.sleep(0.01)
        second = client.get("/health").json()["uptimeSeconds"]

    assert second >= first
