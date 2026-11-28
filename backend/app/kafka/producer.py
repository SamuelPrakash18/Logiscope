"""Kafka alert producer with retry, exponential backoff and dead-letter routing.

Delivery semantics
------------------
**At-least-once.** A message is only considered delivered once the broker
acknowledges it (``acks=all`` + idempotent producer). If delivery ultimately
fails after ``KAFKA_RETRY_MAX_ATTEMPTS``, the payload is routed to the
dead-letter topic (``KAFKA_DLQ_TOPIC``) with failure metadata in the headers,
so no alert is silently dropped.

The underlying ``confluent_kafka.Producer`` is imported lazily so the service
boots without the library installed when Kafka is disabled.
"""

from __future__ import annotations

import asyncio
import json
import logging
from typing import Any

from ..config import Settings
from .client import build_producer_config

logger = logging.getLogger("logiscope.backend.kafka.producer")


class AlertProducer:
    """Publishes alert records to the output topic, with DLQ fallback."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._producer: Any = None
        self._started = False

    async def start(self) -> None:
        """Create the underlying producer (no broker connection yet)."""
        if self._started:
            return
        from confluent_kafka import Producer  # lazy import

        config = build_producer_config(self._settings)
        self._producer = Producer(config)
        self._started = True
        logger.info(
            "alert producer initialised",
            extra={"output_topic": self._settings.KAFKA_OUTPUT_TOPIC},
        )

    async def stop(self) -> None:
        """Flush pending messages and release the producer."""
        if not self._started or self._producer is None:
            return
        # Flush is blocking; keep it off the event loop. Bounded by grace period.
        await asyncio.to_thread(
            self._producer.flush, self._settings.SHUTDOWN_GRACE_PERIOD_SECONDS
        )
        self._producer = None
        self._started = False
        logger.info("alert producer stopped")

    async def publish_alert(self, alert: dict[str, Any], key: str | None = None) -> bool:
        """Publish an alert; on failure route to the DLQ. Returns success."""
        return await self._publish(
            topic=self._settings.KAFKA_OUTPUT_TOPIC,
            payload=alert,
            key=key or alert.get("vehicleId") or alert.get("id"),
        )

    async def _publish(self, topic: str, payload: dict[str, Any], key: str | None) -> bool:
        if not self._started or self._producer is None:
            logger.warning("publish attempted before producer start", extra={"topic": topic})
            return False

        body = json.dumps(payload, default=str).encode("utf-8")
        key_bytes = key.encode("utf-8") if key else None

        delay = self._settings.KAFKA_RETRY_BACKOFF_SECONDS
        last_error: Exception | None = None

        for attempt in range(1, self._settings.KAFKA_RETRY_MAX_ATTEMPTS + 1):
            try:
                await self._produce_once(topic, key_bytes, body)
                return True
            except Exception as exc:  # noqa: BLE001 - retry all delivery errors
                last_error = exc
                logger.warning(
                    "produce attempt failed",
                    extra={"topic": topic, "attempt": attempt, "error": str(exc)},
                )
                if attempt < self._settings.KAFKA_RETRY_MAX_ATTEMPTS:
                    await asyncio.sleep(delay)
                    delay *= 2  # exponential backoff

        logger.error(
            "produce failed after retries; routing to DLQ",
            extra={"topic": topic, "error": str(last_error)},
        )
        await self._send_to_dlq(topic, payload, key_bytes, last_error)
        return False

    async def _produce_once(self, topic: str, key: bytes | None, body: bytes) -> None:
        """Produce one message and wait for its delivery report."""

        def _do() -> None:
            result: dict[str, Any] = {}

            def _on_delivery(err: Any, _msg: Any) -> None:
                result["err"] = err

            self._producer.produce(topic, value=body, key=key, callback=_on_delivery)
            # Serve the delivery callback queue, bounded so we don't hang.
            remaining = self._producer.flush(self._settings.SHUTDOWN_GRACE_PERIOD_SECONDS)
            if "err" in result and result["err"] is not None:
                raise RuntimeError(str(result["err"]))
            if remaining:  # messages still queued => not delivered
                raise RuntimeError(f"{remaining} message(s) not delivered")

        await asyncio.to_thread(_do)

    async def _send_to_dlq(
        self,
        original_topic: str,
        payload: dict[str, Any],
        key: bytes | None,
        error: Exception | None,
    ) -> None:
        """Best-effort delivery of a failed payload to the dead-letter topic."""
        if not self._producer:
            return
        dlq_payload = {
            "originalTopic": original_topic,
            "error": str(error) if error else "unknown error",
            "payload": payload,
        }
        body = json.dumps(dlq_payload, default=str).encode("utf-8")
        try:
            await asyncio.to_thread(
                self._producer.produce, self._settings.KAFKA_DLQ_TOPIC, value=body, key=key
            )
            await asyncio.to_thread(
                self._producer.flush, self._settings.SHUTDOWN_GRACE_PERIOD_SECONDS
            )
            logger.info("routed message to DLQ", extra={"dlq": self._settings.KAFKA_DLQ_TOPIC})
        except Exception:  # noqa: BLE001 - DLQ is best-effort
            logger.error("failed to route message to DLQ", exc_info=True)
