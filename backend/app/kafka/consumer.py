"""Telemetry consumer with manual offset management and dead-letter routing.

Delivery semantics
------------------
**At-least-once.** Offsets are committed manually, only *after* a message has
been processed (or routed to the DLQ). A crash between processing and commit
means the message is redelivered — never lost.

The poll loop runs as a background asyncio task. ``confluent_kafka``'s
``consume``/``commit`` calls are blocking, so they run in a worker thread via
``asyncio.to_thread`` to keep the event loop responsive.
"""

from __future__ import annotations

import asyncio
import json
import logging
from typing import Any

from ..config import Settings
from .client import build_consumer_config
from .handler import handle_telemetry

logger = logging.getLogger("logiscope.backend.kafka.consumer")


class TelemetryConsumer:
    """Consumes telemetry events, produces alerts, manages offsets."""

    def __init__(self, settings: Settings, producer: Any) -> None:
        self._settings = settings
        self._producer = producer  # AlertProducer (duck-typed to avoid a cycle)
        self._consumer: Any = None
        self._task: asyncio.Task[None] | None = None
        self._stop = asyncio.Event()
        self._running = False

    @property
    def running(self) -> bool:
        return self._running

    async def start(self) -> None:
        """Create the consumer, subscribe and launch the poll loop."""
        if self._running:
            return
        from confluent_kafka import Consumer  # lazy import

        self._consumer = Consumer(build_consumer_config(self._settings))
        self._consumer.subscribe([self._settings.KAFKA_INPUT_TOPIC])
        self._stop.clear()
        self._running = True
        self._task = asyncio.create_task(self._poll_loop())
        logger.info(
            "telemetry consumer started",
            extra={"input_topic": self._settings.KAFKA_INPUT_TOPIC},
        )

    async def stop(self) -> None:
        """Signal the loop to stop, await it, and close the consumer."""
        if not self._running:
            return
        self._stop.set()
        if self._task is not None:
            try:
                await asyncio.wait_for(self._task, timeout=self._settings.SHUTDOWN_GRACE_PERIOD_SECONDS)
            except asyncio.TimeoutError:  # pragma: no cover - shutdown race
                logger.warning("consumer task did not stop within grace period")
                self._task.cancel()
        if self._consumer is not None:
            await asyncio.to_thread(self._consumer.close)
            self._consumer = None
        self._running = False
        logger.info("telemetry consumer stopped")

    async def _poll_loop(self) -> None:
        """Poll, process, and commit until stopped."""
        assert self._consumer is not None
        timeout = self._settings.KAFKA_CONSUMER_POLL_TIMEOUT_MS / 1000.0

        while not self._stop.is_set():
            msg = await asyncio.to_thread(self._consumer.poll, timeout)
            if msg is None:
                continue

            if msg.error():
                logger.warning("consumer error", extra={"error": str(msg.error())})
                continue

            await self._process(msg)
            # Commit only after successful processing (or DLQ routing).
            await asyncio.to_thread(self._consumer.commit, message=msg, asynchronous=False)

    async def _process(self, msg: Any) -> None:
        """Decode, handle, and publish alerts for a single message."""
        raw = msg.value()
        try:
            event = json.loads(raw.decode("utf-8") if raw else "{}")
        except (ValueError, UnicodeDecodeError) as exc:
            logger.error("invalid telemetry payload; routing to DLQ", extra={"error": str(exc)})
            await self._dead_letter(raw, f"invalid JSON: {exc}")
            return

        if not isinstance(event, dict) or not event.get("vehicleId"):
            logger.error("telemetry missing vehicleId; routing to DLQ")
            await self._dead_letter(raw, "missing vehicleId")
            return

        try:
            alerts = handle_telemetry(event)
        except Exception as exc:  # noqa: BLE001 - never let one message kill the loop
            logger.error("telemetry handling failed; routing to DLQ", extra={"error": str(exc)})
            await self._dead_letter(raw, f"handler error: {exc}")
            return

        for alert in alerts:
            await self._producer.publish_alert(alert, key=event.get("vehicleId"))

    async def _dead_letter(self, raw: bytes | None, reason: str) -> None:
        """Best-effort routing of an unprocessable message to the DLQ."""
        if self._producer is None:
            return
        try:
            await self._producer._publish(  # noqa: SLF001 - intentional internal use
                topic=self._settings.KAFKA_DLQ_TOPIC,
                payload={"reason": reason, "raw": (raw.decode("utf-8", "replace") if raw else None)},
                key=None,
            )
        except Exception:  # noqa: BLE001 - DLQ is best-effort
            logger.error("failed to route message to DLQ", exc_info=True)
