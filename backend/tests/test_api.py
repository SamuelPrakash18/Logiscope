"""Tests for the Logiscope backend REST API.

All tests run against the in-memory store with the in-process FastAPI
TestClient — no database, Kafka or network is contacted. The Postgres backend
is exercised only through its pure helpers (row mapping) so the suite needs no
live database.
"""

from __future__ import annotations

import importlib

import pytest
from fastapi.testclient import TestClient

from app.config import reset_settings_cache
from app.store import MemoryStore, _camel_to_snake, _snake_to_camel, _row_to_api


@pytest.fixture(autouse=True)
def _clean_env(monkeypatch: pytest.MonkeyPatch):
    """Ensure each test starts from a known environment (no DB, no Kafka)."""
    for var in ("DATABASE_URL", "KAFKA_ENABLED", "KAFKA_BROKER_URL", "CORS_ALLOWED_ORIGINS"):
        monkeypatch.delenv(var, raising=False)
    reset_settings_cache()
    yield
    reset_settings_cache()


def _client() -> TestClient:
    """Import the app fresh so module-level state reflects the current env."""
    import app.main as main_module

    importlib.reload(main_module)
    return TestClient(main_module.app)


# --------------------------------------------------------------------------
# Vehicles
# --------------------------------------------------------------------------


def test_list_vehicles_returns_seeded_fleet():
    with _client() as client:
        resp = client.get("/vehicles")

    assert resp.status_code == 200
    body = resp.json()
    assert isinstance(body, list)
    assert len(body) == 8
    ids = {v["id"] for v in body}
    assert {"TRK-2048", "VAN-1082"} <= ids


def test_vehicle_uses_camel_case_contract():
    with _client() as client:
        vehicle = client.get("/vehicles").json()[0]

    # camelCase keys the frontend expects, and no snake_case leakage.
    assert "activeAlerts" in vehicle
    assert "active_alerts" not in vehicle


# --------------------------------------------------------------------------
# Zones — CRUD
# --------------------------------------------------------------------------


def test_list_zones_returns_seeded_zones():
    with _client() as client:
        resp = client.get("/zones")

    assert resp.status_code == 200
    assert len(resp.json()) == 5


def test_create_zone_assigns_id_and_returns_201():
    payload = {
        "name": "Test zone",
        "category": "Delivery",
        "center": {"lat": 12.9, "lng": 77.6},
        "radiusMeters": 300,
    }
    with _client() as client:
        resp = client.post("/zones", json=payload)
        assert resp.status_code == 201
        created = resp.json()
        assert created["id"].startswith("Z-")
        assert created["name"] == "Test zone"

        # It is now retrievable in the list.
        ids = {z["id"] for z in client.get("/zones").json()}
        assert created["id"] in ids


def test_update_zone_replaces_record():
    with _client() as client:
        payload = {
            "name": "Renamed zone",
            "category": "Restricted",
            "center": {"lat": 1.0, "lng": 2.0},
        }
        resp = client.put("/zones/Z-001", json=payload)
        assert resp.status_code == 200
        updated = resp.json()
        assert updated["id"] == "Z-001"
        assert updated["name"] == "Renamed zone"


def test_update_missing_zone_returns_404_with_message():
    with _client() as client:
        resp = client.put(
            "/zones/Z-999",
            json={"name": "x", "category": "Delivery", "center": {"lat": 1, "lng": 2}},
        )

    assert resp.status_code == 404
    assert "not found" in resp.json()["message"].lower()


def test_delete_zone_then_404_on_repeat():
    with _client() as client:
        assert client.delete("/zones/Z-002").status_code == 204
        # Deleting again must fail with 404.
        assert client.delete("/zones/Z-002").status_code == 404


def test_create_zone_rejects_invalid_payload():
    with _client() as client:
        # Missing required `center` and `category`.
        resp = client.post("/zones", json={"name": "bad"})

    assert resp.status_code == 422
    assert "message" in resp.json()


# --------------------------------------------------------------------------
# Alerts
# --------------------------------------------------------------------------


def test_list_alerts_returns_seeded_alerts():
    with _client() as client:
        resp = client.get("/alerts")

    assert resp.status_code == 200
    assert len(resp.json()) == 6


def test_acknowledge_alert_sets_status():
    with _client() as client:
        assert client.post("/alerts/ALT-4281/acknowledge").status_code == 204
        alerts = {a["id"]: a for a in client.get("/alerts").json()}

    assert alerts["ALT-4281"]["status"] == "Acknowledged"


def test_resolve_alert_sets_status():
    with _client() as client:
        assert client.post("/alerts/ALT-4280/resolve").status_code == 204
        alerts = {a["id"]: a for a in client.get("/alerts").json()}

    assert alerts["ALT-4280"]["status"] == "Resolved"


def test_acknowledge_alert_returns_bodyless_204():
    """Regression: a 204 endpoint must not declare a response body.

    FastAPI raises ``AssertionError: Status code 204 must not have a response
    body`` at app-build time, which broke Render startup. Building the app and
    asserting an empty body guards against that class of regression.
    """
    with _client() as client:
        resp = client.post("/alerts/ALT-4281/acknowledge")

    assert resp.status_code == 204
    assert resp.content == b""


def test_resolve_alert_returns_bodyless_204():
    """Regression: resolve must also return an empty 204 body."""
    with _client() as client:
        resp = client.post("/alerts/ALT-4280/resolve")

    assert resp.status_code == 204
    assert resp.content == b""


def test_all_204_routes_declare_no_response_body():
    """Every route registered with status 204 must produce an empty body."""
    with _client() as client:
        assert client.post("/alerts/ALT-4281/acknowledge").content == b""
        assert client.post("/alerts/ALT-4280/resolve").content == b""
        # zones delete is the other 204 endpoint.
        created = client.post(
            "/zones",
            json={"name": "Temp", "coordinates": [{"lat": 1.0, "lng": 2.0}]},
        ).json()
        assert client.delete(f"/zones/{created['id']}").content == b""


def test_acknowledge_missing_alert_returns_404():
    with _client() as client:
        resp = client.post("/alerts/ALT-0000/acknowledge")

    assert resp.status_code == 404
    assert "not found" in resp.json()["message"].lower()


def test_patch_alert_updates_note_and_assignee():
    with _client() as client:
        resp = client.patch(
            "/alerts/ALT-4276",
            json={"note": "Calling driver", "assignedTo": "S. Rao"},
        )

    assert resp.status_code == 200
    body = resp.json()
    assert body["note"] == "Calling driver"
    assert body["assignedTo"] == "S. Rao"


def test_patch_missing_alert_returns_404():
    with _client() as client:
        resp = client.patch("/alerts/ALT-0000", json={"note": "x"})

    assert resp.status_code == 404


# --------------------------------------------------------------------------
# Incidents
# --------------------------------------------------------------------------


def test_list_incidents_returns_seeded_incidents():
    with _client() as client:
        resp = client.get("/incidents")

    assert resp.status_code == 200
    assert len(resp.json()) == 3


def test_patch_incident_updates_status_and_assignee():
    with _client() as client:
        resp = client.patch(
            "/incidents/INC-0093",
            json={"status": "Resolved", "assignedTo": "M. Iyer", "notes": "closed"},
        )

    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "Resolved"
    assert body["assignedTo"] == "M. Iyer"
    assert body["notes"] == "closed"


def test_patch_missing_incident_returns_404():
    with _client() as client:
        resp = client.patch("/incidents/INC-0000", json={"notes": "x"})

    assert resp.status_code == 404


def test_patch_incident_rejects_invalid_status():
    with _client() as client:
        resp = client.patch("/incidents/INC-0093", json={"status": "Bogus"})

    assert resp.status_code == 422


# --------------------------------------------------------------------------
# Routes and deliveries
# --------------------------------------------------------------------------


def test_routes_and_deliveries_are_empty_lists():
    with _client() as client:
        assert client.get("/routes").json() == []
        assert client.get("/deliveries").json() == []


# --------------------------------------------------------------------------
# Health — enriched for the frontend
# --------------------------------------------------------------------------


def test_health_reports_frontend_fields():
    with _client() as client:
        body = client.get("/health").json()

    assert body["status"] == "ok"
    assert body["backendConnected"] is True
    assert body["pipelineStatus"] == "not-connected"
    assert body["condenseConnected"] is False


def test_health_reports_in_memory_store_when_no_database():
    with _client() as client:
        body = client.get("/health").json()

    services = {s["name"]: s for s in body["services"]}
    assert services["database"]["status"] == "not_configured"
    assert "in-memory" in services["database"]["detail"]


# --------------------------------------------------------------------------
# Memory store — direct unit tests
# --------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_memory_store_crud_lifecycle():
    store = MemoryStore()
    await store.init()

    # Create
    created = await store.create_zone(
        {"name": "New", "category": "Delivery", "center": {"lat": 1.0, "lng": 2.0}}
    )
    assert created["id"].startswith("Z-")

    # Update
    updated = await store.update_zone(created["id"], {"name": "Renamed", "category": "Other", "center": {"lat": 0, "lng": 0}})
    assert updated is not None and updated["name"] == "Renamed"

    # Update missing -> None
    assert await store.update_zone("Z-999", {"name": "x"}) is None

    # Delete
    assert await store.delete_zone(created["id"]) is True
    assert await store.delete_zone(created["id"]) is False

    await store.close()


@pytest.mark.asyncio
async def test_memory_store_alert_and_incident_patch():
    store = MemoryStore()

    patched_alert = await store.patch_alert("ALT-4281", {"note": "seen"})
    assert patched_alert is not None and patched_alert["note"] == "seen"
    assert await store.patch_alert("ALT-0000", {"note": "x"}) is None

    status = await store.set_alert_status("ALT-4281", "Resolved")
    assert status is not None and status["status"] == "Resolved"

    patched_incident = await store.patch_incident("INC-0093", {"notes": "ok"})
    assert patched_incident is not None and patched_incident["notes"] == "ok"
    assert await store.patch_incident("INC-0000", {"notes": "x"}) is None


# --------------------------------------------------------------------------
# DB row mapping helpers (Postgres backend, no live DB required)
# --------------------------------------------------------------------------


def test_snake_camel_round_trip():
    assert _camel_to_snake("activeAlerts") == "active_alerts"
    assert _snake_to_camel("active_alerts") == "activeAlerts"
    assert _snake_to_camel("id") == "id"


def test_row_to_api_converts_keys():
    row = {"vehicle_id": "V1", "gps_accuracy_meters": 8.0}
    assert _row_to_api(row) == {"vehicleId": "V1", "gpsAccuracyMeters": 8.0}
