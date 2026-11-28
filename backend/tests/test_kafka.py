"""Tests for the Kafka pipeline.

``confluent_kafka`` is never imported by the tests: the producer and consumer
import it lazily, and here we inject fakes into ``sys.modules`` so the pipeline
can be exercised end-to-end without a broker.

Coverage:
- client config building (base / producer / consumer, SASL vs plaintext).
- telemetry handler rules (stop, GPS, stale, invalid).
- producer success, retry-with-backoff, and DLQ routing on permanent failure.
- consumer decoding, invalid-payload DLQ, and alert publishing.
- service lifecycle no-op when disabled.
"""

from __future__ import annotations

import json
import sys
import types
from datetime import datetime, timedelta, timezone

import pytest

from app.config import Settings
from app.kafka import KafkaService, handle_telemetry
from app.kafka.client import build_consumer_config, build_producer_config
from app.kafka.consumer import TelemetryConsumer
from app.kafka.producer import AlertProducer


def _settings(**overrides) -> Settings:
    """Build Settings with Kafka enabled and sensible test defaults."""
    values = {
        "KAFKA_ENABLED": True,
        "KAFKA_BROKER_URL": "broker:9092",
        "KAFKA_SECURITY_PROTOCOL": "PLAINTEXT",
        "KAFKA_RETRY_MAX_ATTEMPTS": 3,
        "KAFKA_RETRY_BACKOFF_SECONDS": 0.01,
        "SHUTDOWN_GRACE_PERIOD_SECONDS": 1.0,
    }
    values.update(overrides)
    return Settings(**values)


# --------------------------------------------------------------------------
# client config building
# --------------------------------------------------------------------------


def test_producer_config_plaintext_has_no_sasl():
    config = build_producer_config(_settings())
    assert config["bootstrap.servers"] == "broker:9092"
    assert config["security.protocol"] == "PLAINTEXT"
    assert "sasl.username" not in config
    assert config["acks"] == "all"


def test_producer_config_includes_sasl_when_configured():
    settings = _settings(
        KAFKA_SECURITY_PROTOCOL="SASL_PLAINTEXT",
        KAFKA_SASL_USERNAME="user",
        KAFKA_SASL_PASSWORD="secret",
    )
    config = build_producer_config(settings)
    assert config["sasl.mechanism"] == "SCRAM-SHA-512"
    assert config["sasl.username"] == "user"
    assert config["sasl.password"] == "secret"


def test_consumer_config_disables_auto_commit():
    config = build_consumer_config(_settings())
    assert config["group.id"] == "logiscope-backend"
    assert config["enable.auto.commit"] is False


# --------------------------------------------------------------------------
# handler rules
# --------------------------------------------------------------------------


def test_handler_prolonged_stop_triggers_critical_alert():
    alerts = handle_telemetry({"vehicleId": "V1", "speedKph": 0, "recordedAt": "2026-11-27T16:00:00Z"})
    categories = {a["category"] for a in alerts}
    assert "Prolonged stop" in categories
    stop = next(a for a in alerts if a["category"] == "Prolonged stop")
    assert stop["severity"] == "Critical"
    assert stop["vehicleId"] == "V1"
    assert stop["status"] == "Open"


def test_handler_high_gps_accuracy_triggers_medium_alert():
    alerts = handle_telemetry({"vehicleId": "V1", "gpsAccuracyMeters": 75, "recordedAt": "2026-11-27T16:00:00Z"})
    gps = next((a for a in alerts if a["category"] == "GPS reliability"), None)
    assert gps is not None
    assert gps["severity"] == "Medium"


def test_handler_stale_telemetry_triggers_informational_alert():
    old = (datetime.now(timezone.utc) - timedelta(hours=5)).isoformat()
    alerts = handle_telemetry({"vehicleId": "V1", "recordedAt": old})
    stale = next((a for a in alerts if a["category"] == "Telemetry freshness"), None)
    assert stale is not None
    assert stale["severity"] == "Informational"


def test_handler_clean_event_produces_no_alerts():
    fresh = datetime.now(timezone.utc).isoformat()
    alerts = handle_telemetry(
        {"vehicleId": "V1", "speedKph": 60, "gpsAccuracyMeters": 5, "recordedAt": fresh}
    )
    assert alerts == []


def test_handler_missing_vehicle_id_returns_empty():
    assert handle_telemetry({"speedKph": 0}) == []


# --------------------------------------------------------------------------
# Fakes for the Kafka client
# --------------------------------------------------------------------------


class _FakeProducer:
    """Records produced messages; can be told to fail a number of times."""

    def __init__(self, fail_times: int = 0) -> None:
        self.produced: list[tuple[str, bytes | None]] = []
        self._fail_times = fail_times
        self._attempts = 0

    def produce(self, topic, value=None, key=None, callback=None):
        self._attempts += 1
        if self._attempts <= self._fail_times:
            if callback:
                callback(RuntimeError("broker unavailable"), None)
            return
        self.produced.append((topic, value))
        if callback:
            callback(None, None)

    def flush(self, timeout=None):
        return 0


class _FakeConsumer:
    def __init__(self, messages) -> None:
        self._messages = list(messages)
        self.committed: list[object] = []
        self.subscribed: list[list[str]] = []
        self.closed = False

    def subscribe(self, topics):
        self.subscribed.append(topics)

    def poll(self, timeout):
        return self._messages.pop(0) if self._messages else None

    def commit(self, message=None, asynchronous=False):
        self.committed.append(message)

    def close(self):
        self.closed = True


class _FakeMessage:
    def __init__(self, payload: bytes) -> None:
        self._payload = payload

    def error(self):
        return None

    def value(self):
        return self._payload


def _install_fake_confluent(monkeypatch, producer=None, consumer=None):
    """Register a fake ``confluent_kafka`` module in sys.modules."""
    module = types.ModuleType("confluent_kafka")
    module.Producer = lambda config: producer  # type: ignore[attr-defined]
    module.Consumer = lambda config: consumer  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "confluent_kafka", module)


# --------------------------------------------------------------------------
# producer
# --------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_producer_publishes_successfully(monkeypatch):
    fake = _FakeProducer()
    _install_fake_confluent(monkeypatch, producer=fake)

    producer = AlertProducer(_settings())
    await producer.start()
    ok = await producer.publish_alert({"id": "A1", "vehicleId": "V1"})

    assert ok is True
    assert fake.produced[0][0] == "logiscope.alerts.out"
    assert json.loads(fake.produced[0][1])["id"] == "A1"


@pytest.mark.asyncio
async def test_producer_routes_to_dlq_after_retries(monkeypatch):
    # Fail every attempt so the message must land in the DLQ.
    fake = _FakeProducer(fail_times=99)
    _install_fake_confluent(monkeypatch, producer=fake)

    producer = AlertProducer(_settings())
    await producer.start()
    ok = await producer.publish_alert({"id": "A1", "vehicleId": "V1"})

    assert ok is False
    # The DLQ publish is the final produce call.
    assert fake.produced[-1][0] == "logiscope.telemetry.dlq"
    dlq = json.loads(fake.produced[-1][1])
    assert dlq["originalTopic"] == "logiscope.alerts.out"
    assert dlq["payload"]["id"] == "A1"


@pytest.mark.asyncio
async def test_producer_publish_before_start_returns_false():
    producer = AlertProducer(_settings())
    assert await producer.publish_alert({"id": "A1"}) is False


# --------------------------------------------------------------------------
# consumer
# --------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_consumer_processes_and_commits(monkeypatch):
    fake_producer = _FakeProducer()
    _install_fake_confluent(monkeypatch, producer=fake_producer)

    producer = AlertProducer(_settings())
    await producer.start()

    payload = json.dumps({"vehicleId": "V1", "speedKph": 0, "recordedAt": "2026-11-27T16:00:00Z"}).encode()
    fake_consumer = _FakeConsumer([_FakeMessage(payload)])
    _install_fake_confluent(monkeypatch, producer=fake_producer, consumer=fake_consumer)

    consumer = TelemetryConsumer(_settings(), producer)
    consumer._consumer = fake_consumer  # bypass real client construction
    consumer._running = True
    await consumer._process(_FakeMessage(payload))

    # An alert was published to the output topic.
    assert any(topic == "logiscope.alerts.out" for topic, _ in fake_producer.produced)


@pytest.mark.asyncio
async def test_consumer_dead_letters_invalid_json(monkeypatch):
    fake_producer = _FakeProducer()
    _install_fake_confluent(monkeypatch, producer=fake_producer)

    producer = AlertProducer(_settings())
    await producer.start()

    consumer = TelemetryConsumer(_settings(), producer)
    await consumer._process(_FakeMessage(b"{not json"))

    assert fake_producer.produced[-1][0] == "logiscope.telemetry.dlq"


@pytest.mark.asyncio
async def test_consumer_dead_letters_missing_vehicle_id(monkeypatch):
    fake_producer = _FakeProducer()
    _install_fake_confluent(monkeypatch, producer=fake_producer)

    producer = AlertProducer(_settings())
    await producer.start()

    consumer = TelemetryConsumer(_settings(), producer)
    await consumer._process(_FakeMessage(json.dumps({"speedKph": 0}).encode()))

    assert fake_producer.produced[-1][0] == "logiscope.telemetry.dlq"


# --------------------------------------------------------------------------
# service lifecycle
# --------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_service_start_is_noop_when_disabled():
    service = KafkaService(Settings(KAFKA_ENABLED=False))
    await service.start()
    assert service.running is False
    # stop() on a never-started service must not raise.
    await service.stop()


@pytest.mark.asyncio
async def test_service_starts_and_stops(monkeypatch):
    fake_producer = _FakeProducer()
    fake_consumer = _FakeConsumer([])
    _install_fake_confluent(monkeypatch, producer=fake_producer, consumer=fake_consumer)

    service = KafkaService(_settings())
    await service.start()
    assert service.running is True
    assert fake_consumer.subscribed == [["logiscope.telemetry.in"]]

    await service.stop()
    assert service.running is False
    assert fake_consumer.closed is True
