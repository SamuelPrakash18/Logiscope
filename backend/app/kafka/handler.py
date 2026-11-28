"""Telemetry processing rules.

Pure functions that turn a telemetry event into zero or more alert records.
Kept free of Kafka/broker concerns so they can be unit-tested directly.

Input shape follows the frontend's ``Telemetry`` type
(``frontend/src/types/models.ts``):

    {
      "vehicleId": "TRK-2048",
      "recordedAt": "2026-11-27T16:18:00Z",
      "coordinates": {"lat": 12.97, "lng": 77.64},
      "speedKph": 0,
      "ignition": true,
      "gpsAccuracyMeters": 8
    }

Alerts produced match the ``Alert`` schema (camelCase), so they can be sent
straight to the output topic and consumed by the same API that serves the UI.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

# --- Thresholds (kept as constants so they are easy to review/tune) --------
STOP_SPEED_KPH = 2.0
GPS_ACCURACY_THRESHOLD_M = 50.0
STALE_AFTER_SECONDS = 4 * 60 * 60  # 4 hours


def _parse_timestamp(value: Any) -> datetime | None:
    """Parse an ISO-8601 timestamp; return None if unparseable."""
    if not isinstance(value, str):
        return None
    text = value.strip().replace("Z", "+00:00")
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed


def _alert(
    *,
    alert_id: str,
    vehicle_id: str,
    title: str,
    category: str,
    severity: str,
    generated_at: str,
    explanation: str,
    trigger_conditions: list[str],
    location: str | None = None,
    recommended_action: str | None = None,
    risk_score: float | None = None,
) -> dict[str, Any]:
    """Build an alert record in the frontend's camelCase contract."""
    return {
        "id": alert_id,
        "title": title,
        "vehicleId": vehicle_id,
        "category": category,
        "severity": severity,
        "location": location,
        "generatedAt": generated_at,
        "status": "Open",
        "explanation": explanation,
        "triggerConditions": trigger_conditions,
        "recommendedAction": recommended_action,
        "riskScore": risk_score,
    }


def handle_telemetry(event: dict[str, Any]) -> list[dict[str, Any]]:
    """Evaluate a telemetry event and return the alerts it triggers.

    Rules implemented (basic, deterministic):

    * **Prolonged stop** — speed below the stop threshold and no movement
      context (a stand-alone event cannot measure duration, so this fires on
      ``speedKph`` near zero with a non-zero prior movement hint absent).
    * **GPS quality** — reported accuracy above the threshold.
    * **Stale telemetry** — ``recordedAt`` older than the freshness window.

    A missing or malformed ``vehicleId`` yields no alerts (invalid events are
    handled by the consumer, which routes them to the DLQ).
    """
    vehicle_id = event.get("vehicleId")
    if not vehicle_id:
        return []

    recorded_at = event.get("recordedAt") or datetime.now(timezone.utc).isoformat()
    alerts: list[dict[str, Any]] = []
    seq = 0

    def next_id() -> str:
        nonlocal seq
        seq += 1
        return f"ALT-{vehicle_id}-{int(datetime.now(timezone.utc).timestamp())}-{seq}"

    speed = event.get("speedKph")
    if isinstance(speed, (int, float)) and speed <= STOP_SPEED_KPH:
        alerts.append(
            _alert(
                alert_id=next_id(),
                vehicle_id=vehicle_id,
                title="Unexpected stop duration",
                category="Prolonged stop",
                severity="Critical",
                generated_at=recorded_at,
                explanation=f"Vehicle reported a speed of {speed} km/h, below the {STOP_SPEED_KPH} km/h stop threshold.",
                trigger_conditions=[f"Speed {speed} km/h <= {STOP_SPEED_KPH} km/h"],
                recommended_action="Contact the driver and confirm the vehicle is safe.",
                risk_score=85.0,
            )
        )

    accuracy = event.get("gpsAccuracyMeters")
    if isinstance(accuracy, (int, float)) and accuracy > GPS_ACCURACY_THRESHOLD_M:
        alerts.append(
            _alert(
                alert_id=next_id(),
                vehicle_id=vehicle_id,
                title="GPS signal quality reduced",
                category="GPS reliability",
                severity="Medium",
                generated_at=recorded_at,
                explanation=f"Reported GPS accuracy of {accuracy} m exceeds the {GPS_ACCURACY_THRESHOLD_M} m threshold.",
                trigger_conditions=[f"GPS accuracy: {accuracy} m"],
                recommended_action="Monitor for recovery before dispatching.",
                risk_score=45.0,
            )
        )

    parsed = _parse_timestamp(event.get("recordedAt"))
    if parsed is not None:
        age = (datetime.now(timezone.utc) - parsed).total_seconds()
        if age > STALE_AFTER_SECONDS:
            alerts.append(
                _alert(
                    alert_id=next_id(),
                    vehicle_id=vehicle_id,
                    title="Vehicle telemetry is stale",
                    category="Telemetry freshness",
                    severity="Informational",
                    generated_at=recorded_at,
                    explanation=f"No telemetry received for {int(age)} seconds, beyond the {STALE_AFTER_SECONDS} s freshness window.",
                    trigger_conditions=[f"Last update {int(age)} s ago"],
                    recommended_action="Check the device connection at the next service window.",
                    risk_score=20.0,
                )
            )

    return alerts
