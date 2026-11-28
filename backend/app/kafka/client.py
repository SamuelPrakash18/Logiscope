"""Kafka client configuration factory.

Translates the environment-driven :class:`~app.config.Settings` into the
``confluent_kafka`` config dicts used by the producer and consumer.

This is the ONLY place that knows how settings map onto client options, so
credentials and brokers can be changed without touching producer/consumer code.

Nothing is hardcoded: brokers, group id, security protocol and credentials all
come from the environment. SASL/SSL options are only added when the configured
security protocol requires them.
"""

from __future__ import annotations

from typing import Any

from ..config import Settings


def build_base_config(settings: Settings) -> dict[str, Any]:
    """Return the common client options (broker, security, timeouts)."""
    config: dict[str, Any] = {
        "bootstrap.servers": settings.KAFKA_BROKER_URL,
        "security.protocol": settings.KAFKA_SECURITY_PROTOCOL,
        "message.max.bytes": settings.KAFKA_MAX_MESSAGE_BYTES,
    }

    if settings.use_sasl:
        config["sasl.mechanism"] = settings.KAFKA_SASL_MECHANISM
        # Credentials are injected at runtime; validated as present by Settings
        # when KAFKA_ENABLED=true and SASL is selected.
        config["sasl.username"] = settings.KAFKA_SASL_USERNAME
        config["sasl.password"] = settings.KAFKA_SASL_PASSWORD

    return config


def build_producer_config(settings: Settings) -> dict[str, Any]:
    """Return the producer config dict."""
    config = build_base_config(settings)
    config.update(
        {
            # Idempotent producer: safe retries without duplicating messages.
            "enable.idempotence": True,
            "acks": "all",
            "retries": settings.KAFKA_RETRY_MAX_ATTEMPTS,
            # Bound the client's own retry backoff; the application also
            # applies exponential backoff around produce().
            "retry.backoff.ms": int(settings.KAFKA_RETRY_BACKOFF_SECONDS * 1000),
            "linger.ms": 5,
        }
    )
    return config


def build_consumer_config(settings: Settings) -> dict[str, Any]:
    """Return the consumer config dict."""
    config = build_base_config(settings)
    config.update(
        {
            "group.id": settings.KAFKA_CONSUMER_GROUP_ID,
            # Manual commit after successful processing => at-least-once.
            "enable.auto.commit": False,
            # Read from the start if no committed offset exists.
            "auto.offset.reset": "earliest",
        }
    )
    return config
