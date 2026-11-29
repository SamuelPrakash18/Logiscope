"""Tests for JSON/JSONB parameter adaptation in the Postgres store.

Regression coverage for the seeding failure:

    column "coordinates" is of type jsonb but expression is of type text[]

psycopg 3 does not adapt a Python ``dict``/``list`` for a ``jsonb`` column by
itself — without a wrapper the value is sent as a Postgres array literal and
the INSERT is rejected. These tests pin the fix (``psycopg.types.json.Jsonb``)
and prove that everything that worked before — scalars, timestamps, ``None``
and non-JSON columns — still works unchanged.

No database, broker or network is contacted: the store is driven through a
fake :class:`~app.db.Database` and the psycopg JSON wrappers are stubbed so the
suite runs without the driver installed.
"""

from __future__ import annotations

import asyncio
import json

import pytest

from app import seed
from app.store import (
    PostgresStore,
    _adapt_json_params,
    _adapt_mapping,
    _adapt_params,
    _is_structured,
    _json_result,
    _row_from_db,
    _to_db_row,
)

pytestmark = pytest.mark.asyncio


# --------------------------------------------------------------------------
# Stubs: a psycopg-shaped Jsonb wrapper and a fake Database.
# --------------------------------------------------------------------------


class FakeJsonb:
    """Stand-in for ``psycopg.types.json.Jsonb`` that records its payload."""

    def __init__(self, value):
        self.obj = value

    def __repr__(self):  # pragma: no cover - debugging aid
        return f"FakeJsonb({self.obj!r})"


class FakeDatabase:
    """Minimal in-process stand-in for :class:`app.db.Database`.

    Records every executed statement plus its parameters, and serves canned
    rows so the read paths can be exercised without Postgres.
    """

    def __init__(self, counts=None, fetch_all_rows=None, fetch_one_rows=None):
        self._counts = counts or {}
        self._fetch_all_rows = fetch_all_rows or {}
        self._fetch_one_rows = fetch_one_rows or {}
        self.executed: list[tuple[str, tuple]] = []
        self.fetch_all_calls: list[tuple[str, tuple]] = []
        self.fetch_one_calls: list[tuple[str, tuple]] = []

    def init_schema(self) -> None:
        return None

    def close(self) -> None:
        return None

    def count(self, table: str) -> int:
        return int(self._counts.get(table, 0))

    def execute(self, sql: str, params: tuple = ()) -> None:
        self.executed.append((sql, params))

    def fetch_all(self, sql: str, params: tuple = ()):
        self.fetch_all_calls.append((sql, params))
        for key, rows in self._fetch_all_rows.items():
            if key in sql:
                return rows
        return []

    def fetch_one(self, sql: str, params: tuple = ()):
        self.fetch_one_calls.append((sql, params))
        for key, row in self._fetch_one_rows.items():
            if key in sql:
                return row
        return None


@pytest.fixture(autouse=True)
def _stub_jsonb(monkeypatch: pytest.MonkeyPatch):
    """Install the fake Jsonb wrapper so tests need no real psycopg install."""
    import app.store as store_module

    monkeypatch.setattr(store_module, "Jsonb", FakeJsonb)
    monkeypatch.setattr(store_module, "Json", FakeJsonb)
    yield


def _insert_params(db: FakeDatabase) -> tuple:
    """Return the parameters of the first executed INSERT."""
    assert db.executed, "no statement was executed"
    return db.executed[0][1]


# --------------------------------------------------------------------------
# _adapt_json_params — happy path
# --------------------------------------------------------------------------


def test_dict_for_jsonb_column_is_wrapped():
    """A dict bound for a JSONB column is wrapped, not stringified."""
    value = {"lat": 12.9719, "lng": 77.6412}
    adapted = _adapt_json_params("vehicles", "coordinates", value)

    assert isinstance(adapted, FakeJsonb)
    assert adapted.obj == value  # structure preserved, never json.dumps'd


def test_list_for_jsonb_column_is_wrapped():
    """A list (triggerConditions / boundary / path) is wrapped too."""
    value = ["Speed below 2 km/h for 38 min", "Outside approved rest zone"]
    adapted = _adapt_json_params("alerts", "trigger_conditions", value)

    assert isinstance(adapted, FakeJsonb)
    assert adapted.obj == value


def test_every_jsonb_column_in_the_schema_is_adapted():
    """Every JSONB column in the DDL has a working adapter entry."""
    cases = [
        ("vehicles", "coordinates", {"lat": 1.0, "lng": 2.0}),
        ("zones", "center", {"lat": 1.0, "lng": 2.0}),
        ("zones", "boundary", [{"lat": 1.0, "lng": 2.0}]),
        ("alerts", "trigger_conditions", ["a", "b"]),
        ("routes", "planned_path", [{"lat": 1.0, "lng": 2.0}]),
        ("routes", "actual_path", [{"lat": 1.0, "lng": 2.0}]),
    ]
    for table, column, value in cases:
        adapted = _adapt_json_params(table, column, value)
        assert isinstance(adapted, FakeJsonb), f"{table}.{column} not wrapped"
        assert adapted.obj == value


# --------------------------------------------------------------------------
# _adapt_json_params — scalars / edge cases / negatives
# --------------------------------------------------------------------------


@pytest.mark.parametrize(
    "value",
    ["TRK-2048", 64, 12.5, True, False, None, "", 0, "2026-11-27T16:27:00Z"],
)
def test_scalars_timestamps_and_nulls_pass_through_untouched(value):
    """Scalars, timestamps and NULL keep their exact original value."""
    assert _adapt_json_params("vehicles", "coordinates", value) is value
    assert _adapt_json_params("vehicles", "last_update", value) is value


def test_structured_value_for_non_json_column_is_left_alone():
    """A dict bound for a TEXT column is not silently wrapped."""
    value = {"unexpected": "shape"}
    assert _adapt_json_params("vehicles", "location_name", value) is value


def test_structured_value_for_unknown_table_is_left_alone():
    """Unknown tables have no JSON mapping, so nothing is rewritten."""
    value = {"a": 1}
    assert _adapt_json_params("unknown_table", "coordinates", value) is value


def test_tuple_is_treated_as_structured():
    """Tuples are JSON-serialisable sequences and are wrapped."""
    adapted = _adapt_json_params("alerts", "trigger_conditions", ("a", "b"))
    assert isinstance(adapted, FakeJsonb)
    assert adapted.obj == ("a", "b")


def test_is_structured_only_matches_containers():
    assert _is_structured({})
    assert _is_structured([])
    assert _is_structured(())
    assert not _is_structured("text")
    assert not _is_structured(3)
    assert not _is_structured(None)


def test_adapt_params_maps_positionally_and_preserves_order():
    """Parameters are adapted positionally against the column tuple."""
    columns = ("id", "status", "coordinates", "last_update", "stale")
    values = ("TRK-2048", "Active", {"lat": 1.0, "lng": 2.0}, "2026-11-27T16:27:00Z", None)

    adapted = _adapt_params("vehicles", columns, values)

    assert adapted[0] == "TRK-2048"
    assert adapted[1] == "Active"
    assert isinstance(adapted[2], FakeJsonb)
    assert adapted[2].obj == {"lat": 1.0, "lng": 2.0}
    assert adapted[3] == "2026-11-27T16:27:00Z"
    assert adapted[4] is None


def test_adapt_params_length_mismatch_is_returned_unchanged():
    """A mismatched column/value count never mis-maps values."""
    values = ({"lat": 1.0}, "extra")
    assert _adapt_params("vehicles", ("coordinates",), values) == values


def test_adapt_mapping_wraps_only_json_columns():
    """The UPDATE path adapts JSON columns and leaves TEXT columns alone."""
    mapping = {"trigger_conditions": ["a"], "note": "handled by ops"}

    adapted = _adapt_mapping("alerts", mapping)

    assert isinstance(adapted["trigger_conditions"], FakeJsonb)
    assert adapted["note"] == "handled by ops"


def test_adapt_mapping_with_empty_mapping_returns_empty_dict():
    assert _adapt_mapping("alerts", {}) == {}


# --------------------------------------------------------------------------
# _json_result / _row_from_db — read path
# --------------------------------------------------------------------------


def test_json_result_parses_legacy_json_string_rows():
    """Rows written as JSON strings before the fix are decoded on read."""
    assert _json_result("vehicles", "coordinates", '{"lat": 1.0, "lng": 2.0}') == {
        "lat": 1.0,
        "lng": 2.0,
    }
    assert _json_result("alerts", "trigger_conditions", '["a", "b"]') == ["a", "b"]


def test_json_result_leaves_decoded_and_scalar_values_alone():
    decoded = {"lat": 1.0, "lng": 2.0}
    assert _json_result("vehicles", "coordinates", decoded) is decoded
    assert _json_result("vehicles", "status", "Active") == "Active"
    assert _json_result("vehicles", "coordinates", None) is None


def test_json_result_ignores_plain_text_for_json_column():
    """A non-JSON string is returned as-is rather than crashing the read."""
    assert _json_result("vehicles", "coordinates", "not json") == "not json"


def test_json_result_handles_malformed_json_gracefully():
    assert _json_result("vehicles", "coordinates", "{broken") == "{broken"


def test_row_from_db_maps_to_camel_case_and_decodes_json():
    row = {
        "id": "TRK-2048",
        "coordinates": '{"lat": 12.9719, "lng": 77.6412}',
        "active_alerts": 2,
        "last_update": None,
    }

    api_row = _row_from_db("vehicles", row)

    assert api_row["id"] == "TRK-2048"
    assert api_row["coordinates"] == {"lat": 12.9719, "lng": 77.6412}
    assert api_row["activeAlerts"] == 2
    assert api_row["lastUpdate"] is None


def test_row_from_db_returns_none_for_missing_row():
    assert _row_from_db("vehicles", None) is None


# --------------------------------------------------------------------------
# PostgresStore._insert — the failing seed path
# --------------------------------------------------------------------------


async def test_seed_vehicle_insert_wraps_coordinates_as_jsonb():
    """Regression: seeding a vehicle no longer sends coordinates as text[]."""
    db = FakeDatabase(counts={"vehicles": 0, "zones": 1, "alerts": 1, "incidents": 1})
    store = PostgresStore(db)

    await store._seed_if_empty()

    params = _insert_params(db)
    coordinates = params[4]  # _VEHICLE_COLUMNS order: ... coordinates ...
    assert isinstance(coordinates, FakeJsonb)
    assert coordinates.obj == {"lat": 12.9719, "lng": 77.6412}
    assert params[0] == "TRK-2048"
    assert params[1] == "Heavy truck"


async def test_seed_inserts_every_vehicle_row():
    """Every seed vehicle is inserted exactly once."""
    db = FakeDatabase(counts={"vehicles": 0, "zones": 1, "alerts": 1, "incidents": 1})
    store = PostgresStore(db)

    await store._seed_if_empty()

    inserts = [sql for sql, _ in db.executed if sql.startswith("INSERT INTO vehicles")]
    assert len(inserts) == len(seed.VEHICLES) == 8


async def test_seed_zones_wraps_center_as_jsonb():
    db = FakeDatabase(counts={"vehicles": 1, "zones": 0, "alerts": 1, "incidents": 1})
    store = PostgresStore(db)

    await store._seed_if_empty()

    params = _insert_params(db)
    assert isinstance(params[4], FakeJsonb)  # center
    assert params[4].obj == {"lat": 13.0358, "lng": 77.597}
    assert params[0] == "Z-001"


async def test_seed_alerts_wraps_trigger_conditions_as_jsonb():
    db = FakeDatabase(counts={"vehicles": 1, "zones": 1, "alerts": 0, "incidents": 1})
    store = PostgresStore(db)

    await store._seed_if_empty()

    params = _insert_params(db)
    trigger_conditions = params[9]  # _ALERT_COLUMNS: index of trigger_conditions
    assert isinstance(trigger_conditions, FakeJsonb)
    assert trigger_conditions.obj == [
        "Speed below 2 km/h for 38 min",
        "Outside approved rest zone",
        "Ignition data unavailable",
    ]


async def test_seed_skips_populated_tables_entirely():
    """Seeding is additive: populated tables are never written to or reset."""
    db = FakeDatabase(counts={"vehicles": 8, "zones": 5, "alerts": 6, "incidents": 3})
    store = PostgresStore(db)

    await store._seed_if_empty()

    assert db.executed == []


async def test_seed_scalar_columns_are_not_wrapped():
    """Non-JSON seed columns keep their raw scalar values."""
    db = FakeDatabase(counts={"vehicles": 0, "zones": 1, "alerts": 1, "incidents": 1})
    store = PostgresStore(db)

    await store._seed_if_empty()

    params = _insert_params(db)
    assert not isinstance(params[0], FakeJsonb)  # id
    assert not isinstance(params[1], FakeJsonb)  # type
    assert not isinstance(params[3], FakeJsonb)  # location_name
    assert not isinstance(params[5], FakeJsonb)  # last_update
    assert not isinstance(params[8], FakeJsonb)  # speed_kph
    assert not isinstance(params[10], FakeJsonb)  # stale


# --------------------------------------------------------------------------
# PostgresStore — other insert/update paths (zones, alerts, incidents, routes)
# --------------------------------------------------------------------------


async def test_create_zone_wraps_center_and_boundary():
    """The POST /zones insert path adapts both JSONB columns."""
    db = FakeDatabase(
        fetch_all_rows={"ORDER BY id DESC LIMIT 1": [{"id": "Z-005"}]},
    )
    store = PostgresStore(db)

    await store.create_zone(
        {
            "name": "New zone",
            "category": "Delivery",
            "center": {"lat": 12.9, "lng": 77.6},
            "boundary": [{"lat": 12.9, "lng": 77.6}],
        }
    )

    params = _insert_params(db)
    assert isinstance(params[4], FakeJsonb)  # center
    assert isinstance(params[7], FakeJsonb)  # boundary
    assert params[4].obj == {"lat": 12.9, "lng": 77.6}


async def test_update_zone_adapts_center_parameter():
    """The PUT /zones/{id} update path adapts JSONB parameters too."""
    db = FakeDatabase(
        fetch_one_rows={"SELECT * FROM zones": {"id": "Z-001", "center": {"lat": 1.0, "lng": 2.0}}},
    )
    store = PostgresStore(db)

    await store.update_zone("Z-001", {"name": "Renamed", "center": {"lat": 3.0, "lng": 4.0}})

    update = next((sql, params) for sql, params in db.executed if sql.startswith("UPDATE zones"))
    assert isinstance(update[1][4], FakeJsonb)  # center position in _ZONE_COLUMNS minus id
    assert update[1][4].obj == {"lat": 3.0, "lng": 4.0}
    assert update[1][-1] == "Z-001"  # WHERE id stays last


async def test_patch_alert_adapts_json_and_leaves_text_columns():
    """PATCH /alerts/{id} adapts JSON columns without touching text ones."""
    db = FakeDatabase(
        fetch_one_rows={"SELECT * FROM alerts": {"id": "ALT-4281", "note": "ok"}},
    )
    store = PostgresStore(db)

    await store.patch_alert("ALT-4281", {"note": "handled", "triggerConditions": ["a", "b"]})

    update = next((sql, params) for sql, params in db.executed if sql.startswith("UPDATE alerts"))
    assert "handled" in update[1]
    assert any(isinstance(p, FakeJsonb) for p in update[1])


async def test_patch_alert_with_no_updates_executes_no_write():
    db = FakeDatabase(fetch_one_rows={"SELECT * FROM alerts": {"id": "ALT-4281"}})
    store = PostgresStore(db)

    await store.patch_alert("ALT-4281", {"note": None})

    assert not [sql for sql, _ in db.executed if sql.startswith("UPDATE")]


async def test_patch_alert_returns_none_for_unknown_id():
    db = FakeDatabase(fetch_one_rows={})
    store = PostgresStore(db)

    assert await store.patch_alert("ALT-9999", {"note": "x"}) is None
    assert db.executed == []


async def test_patch_incident_scalars_are_not_wrapped():
    db = FakeDatabase(fetch_one_rows={"SELECT * FROM incidents": {"id": "INC-0094"}})
    store = PostgresStore(db)

    await store.patch_incident("INC-0094", {"assignedTo": "A. Nair", "status": "Resolved"})

    update = next((sql, params) for sql, params in db.executed if sql.startswith("UPDATE incidents"))
    assert "A. Nair" in update[1]
    assert not any(isinstance(p, FakeJsonb) for p in update[1])


async def test_list_routes_decodes_json_path_columns():
    """Route paths survive the round trip as structured data."""
    rows = [
        {
            "id": "RT-001",
            "vehicle_id": "TRK-2048",
            "planned_path": [{"lat": 1.0, "lng": 2.0}],
            "actual_path": None,
        }
    ]
    db = FakeDatabase(fetch_all_rows={"FROM routes": rows})
    store = PostgresStore(db)

    result = await store.list_routes()

    assert result[0]["plannedPath"] == [{"lat": 1.0, "lng": 2.0}]
    assert result[0]["actualPath"] is None


async def test_list_vehicles_decodes_json_coordinates():
    rows = [{"id": "TRK-2048", "coordinates": {"lat": 1.0, "lng": 2.0}}]
    db = FakeDatabase(fetch_all_rows={"FROM vehicles": rows})
    store = PostgresStore(db)

    result = await store.list_vehicles()

    assert result[0]["coordinates"] == {"lat": 1.0, "lng": 2.0}


async def test_list_deliveries_has_no_json_columns():
    rows = [{"id": "DEL-1", "route_id": "RT-001", "status": "In transit", "eta": None}]
    db = FakeDatabase(fetch_all_rows={"FROM deliveries": rows})
    store = PostgresStore(db)

    result = await store.list_deliveries()

    assert result[0]["routeId"] == "RT-001"


# --------------------------------------------------------------------------
# Startup seeding with the real seed dataset (no database contacted)
# --------------------------------------------------------------------------


async def test_startup_seed_populates_all_tables_without_error():
    """Simulates the startup seed run: every table seeds without raising."""
    db = FakeDatabase(counts={"vehicles": 0, "zones": 0, "alerts": 0, "incidents": 0})
    store = PostgresStore(db)

    await store.init()  # init_schema + _seed_if_empty, off the event loop

    vehicle_inserts = [sql for sql, _ in db.executed if sql.startswith("INSERT INTO vehicles")]
    zone_inserts = [sql for sql, _ in db.executed if sql.startswith("INSERT INTO zones")]
    alert_inserts = [sql for sql, _ in db.executed if sql.startswith("INSERT INTO alerts")]
    incident_inserts = [sql for sql, _ in db.executed if sql.startswith("INSERT INTO incidents")]

    assert len(vehicle_inserts) == len(seed.VEHICLES)
    assert len(zone_inserts) == len(seed.ZONES)
    assert len(alert_inserts) == len(seed.ALERTS)
    assert len(incident_inserts) == len(seed.INCIDENTS)

    # Every JSONB parameter in the whole seed run is wrapped.
    for _, params in db.executed:
        for value in params:
            assert not isinstance(value, (dict, list, tuple)), "raw dict/list reached the driver"


async def test_seed_payloads_round_trip_as_structured_json():
    """Wrapped seed values serialise to valid JSON preserving structure."""
    db = FakeDatabase(counts={"vehicles": 0, "zones": 1, "alerts": 1, "incidents": 1})
    store = PostgresStore(db)

    await store._seed_if_empty()

    for _, params in db.executed:
        for value in params:
            if isinstance(value, FakeJsonb):
                # Jsonb(obj=...) serialises with the stdlib encoder.
                assert json.loads(json.dumps(value.obj)) == value.obj


async def test_concurrent_seed_calls_are_safe():
    """Two concurrent seeds do not corrupt parameters (thread-safe adaptation)."""
    db = FakeDatabase(counts={"vehicles": 0, "zones": 1, "alerts": 1, "incidents": 1})
    store = PostgresStore(db)

    await asyncio.gather(store._seed_if_empty(), store._seed_if_empty())

    assert len(db.executed) == len(seed.VEHICLES) * 2
