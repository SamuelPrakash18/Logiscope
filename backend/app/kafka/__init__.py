"""Kafka integration: telemetry consumer, alert producer, and lifecycle.

The pipeline is entirely optional — it only runs when ``KAFKA_ENABLED=true``.
Importing this package does not import ``confluent_kafka``; that happens lazily
inside the producer/consumer so the service boots without the library when
Kafka is disabled.
"""

from __future__ import annotations

from .client import build_consumer_config, build_producer_config
from .consumer import TelemetryConsumer
from .handler import handle_telemetry
from .producer import AlertProducer
from .service import KafkaService

__all__ = [
    "AlertProducer",
    "KafkaService",
    "TelemetryConsumer",
    "build_consumer_config",
    "build_producer_config",
    "handle_telemetry",
]
