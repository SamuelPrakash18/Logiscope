"""Kafka pipeline lifecycle.

Owns the producer and consumer and exposes a simple ``start`` / ``stop`` pair
that the application lifespan calls. When ``KAFKA_ENABLED=false`` (the
default) every method is a no-op, so the service runs with no Kafka dependency.
"""

from __future__ import annotations

import logging

from ..config import Settings
from .consumer import TelemetryConsumer
from .producer import AlertProducer

logger = logging.getLogger("logiscope.backend.kafka")


class KafkaService:
    """Coordinates the telemetry consumer and the alert producer."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._producer = AlertProducer(settings)
        self._consumer = TelemetryConsumer(settings, self._producer)
        self._started = False

    @property
    def enabled(self) -> bool:
        return self._settings.KAFKA_ENABLED

    @property
    def running(self) -> bool:
        return self._started and self._consumer.running

    async def start(self) -> None:
        """Start the producer then the consumer. No-op when disabled."""
        if not self.enabled:
            logger.info("kafka disabled; pipeline not started")
            return
        await self._producer.start()
        await self._consumer.start()
        self._started = True

    async def stop(self) -> None:
        """Stop the consumer then flush the producer. Safe to call always."""
        if not self._started:
            return
        # Stop consuming first so no new alerts are produced during teardown.
        await self._consumer.stop()
        await self._producer.stop()
        self._started = False
        logger.info("kafka pipeline stopped")
