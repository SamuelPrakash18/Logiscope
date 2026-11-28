"""Pydantic schemas mirroring the frontend's ``src/types/models.ts`` contract.

Field names are camelCase to match the existing frontend types exactly, so the
frontend can switch to ``VITE_DATA_MODE=api`` without any code change.

The frontend is the source of truth for this contract: every model here maps
1:1 to an interface in ``frontend/src/types/models.ts``.
"""

from __future__ import annotations

from enum import Enum

from pydantic import BaseModel, ConfigDict, Field


class ApiModel(BaseModel):
    """Base model that serialises using the frontend's camelCase aliases."""

    model_config = ConfigDict(populate_by_name=True, extra="ignore")


# --------------------------------------------------------------------------
# Enumerations — values are the exact strings the frontend uses.
# --------------------------------------------------------------------------


class VehicleStatus(str, Enum):
    ACTIVE = "Active"
    IDLE = "Idle"
    INACTIVE = "Inactive"


class Severity(str, Enum):
    CRITICAL = "Critical"
    HIGH = "High"
    MEDIUM = "Medium"
    INFORMATIONAL = "Informational"


class AlertStatus(str, Enum):
    OPEN = "Open"
    ACKNOWLEDGED = "Acknowledged"
    RESOLVED = "Resolved"


class IncidentStatus(str, Enum):
    INVESTIGATING = "Investigating"
    OPEN = "Open"
    RESOLVED = "Resolved"


class ZoneCategory(str, Enum):
    WAREHOUSE = "Warehouse"
    DELIVERY = "Delivery"
    RESTRICTED = "Restricted"
    TEMPORARY = "Temporary"
    OTHER = "Other"


# --------------------------------------------------------------------------
# Shared value objects
# --------------------------------------------------------------------------


class Coordinates(ApiModel):
    lat: float
    lng: float


# --------------------------------------------------------------------------
# Vehicles
# --------------------------------------------------------------------------


class Vehicle(ApiModel):
    id: str
    type: str | None = None
    status: VehicleStatus
    location_name: str | None = Field(alias="locationName", default=None)
    coordinates: Coordinates | None = None
    last_update: str | None = Field(alias="lastUpdate", default=None)
    current_zone: str | None = Field(alias="currentZone", default=None)
    active_alerts: int = Field(alias="activeAlerts", default=0)
    speed_kph: float | None = Field(alias="speedKph", default=None)
    gps_accuracy_meters: float | None = Field(alias="gpsAccuracyMeters", default=None)
    stale: bool | None = None
    heading: float | None = None


# --------------------------------------------------------------------------
# Zones
# --------------------------------------------------------------------------


class Zone(ApiModel):
    id: str
    name: str
    description: str | None = None
    category: ZoneCategory
    center: Coordinates
    geometry: str | None = None
    radius_meters: float | None = Field(alias="radiusMeters", default=None)
    boundary: list[Coordinates] | None = None
    severity: Severity | None = None
    operating_hours: str | None = Field(alias="operatingHours", default=None)


class ZoneCreate(ApiModel):
    """Payload for creating or replacing a zone (no server-assigned id)."""

    name: str
    description: str | None = None
    category: ZoneCategory
    center: Coordinates
    geometry: str | None = None
    radius_meters: float | None = Field(alias="radiusMeters", default=None)
    boundary: list[Coordinates] | None = None
    severity: Severity | None = None
    operating_hours: str | None = Field(alias="operatingHours", default=None)


# --------------------------------------------------------------------------
# Alerts
# --------------------------------------------------------------------------


class Alert(ApiModel):
    id: str
    title: str
    vehicle_id: str = Field(alias="vehicleId")
    category: str
    severity: Severity
    location: str | None = None
    generated_at: str = Field(alias="generatedAt")
    status: AlertStatus = AlertStatus.OPEN
    explanation: str
    trigger_conditions: list[str] = Field(alias="triggerConditions", default_factory=list)
    recommended_action: str | None = Field(alias="recommendedAction", default=None)
    risk_score: float | None = Field(alias="riskScore", default=None)
    note: str | None = None
    assigned_to: str | None = Field(alias="assignedTo", default=None)


class AlertPatch(ApiModel):
    """Partial update for an alert (only note and assignee are editable)."""

    note: str | None = None
    assigned_to: str | None = Field(alias="assignedTo", default=None)


# --------------------------------------------------------------------------
# Incidents
# --------------------------------------------------------------------------


class Incident(ApiModel):
    id: str
    vehicle_id: str = Field(alias="vehicleId")
    type: str
    severity: Severity
    created_at: str = Field(alias="createdAt")
    correlated_events: int = Field(alias="correlatedEvents", default=0)
    assigned_to: str | None = Field(alias="assignedTo", default=None)
    status: IncidentStatus = IncidentStatus.OPEN
    summary: str
    notes: str | None = None


class IncidentPatch(ApiModel):
    assigned_to: str | None = Field(alias="assignedTo", default=None)
    notes: str | None = None
    status: IncidentStatus | None = None


# --------------------------------------------------------------------------
# Routes and deliveries
# --------------------------------------------------------------------------


class RouteRecord(ApiModel):
    id: str
    vehicle_id: str = Field(alias="vehicleId")
    origin: str
    destination: str
    status: str
    eta: str | None = None
    deviation_meters: float | None = Field(alias="deviationMeters", default=None)
    planned_path: list[Coordinates] | None = Field(alias="plannedPath", default=None)
    actual_path: list[Coordinates] | None = Field(alias="actualPath", default=None)


class Delivery(ApiModel):
    id: str
    route_id: str = Field(alias="routeId")
    status: str
    eta: str | None = None


# --------------------------------------------------------------------------
# System health
# --------------------------------------------------------------------------


class ServiceStatus(ApiModel):
    name: str
    status: str
    detail: str | None = None


class SystemHealth(ApiModel):
    """Response shape for ``GET /health`` consumed by the frontend.

    Combines the operational probe fields (status/version/environment/uptime)
    with the frontend's ``SystemHealth`` interface fields (backendConnected,
    pipelineStatus, ...) so a single call satisfies both consumers.
    """

    status: str
    version: str
    environment: str
    uptime_seconds: float = Field(alias="uptimeSeconds")
    services: list[ServiceStatus] = Field(default_factory=list)

    # Frontend SystemHealth interface fields.
    backend_connected: bool = Field(alias="backendConnected", default=True)
    condense_connected: bool = Field(alias="condenseConnected", default=False)
    pipeline_status: str = Field(alias="pipelineStatus", default="not-connected")
    last_processed_event: str | None = Field(alias="lastProcessedEvent", default=None)
    events_processed: int | None = Field(alias="eventsProcessed", default=None)
    invalid_events: int | None = Field(alias="invalidEvents", default=None)
    alerts_generated: int | None = Field(alias="alertsGenerated", default=None)
    latency_ms: float | None = Field(alias="latencyMs", default=None)
