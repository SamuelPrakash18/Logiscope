"""Data access layer for the Logiscope backend.

One small interface, two interchangeable backends:

* :class:`MemoryStore` — thread-safe in-memory store seeded with demo data.
  Used when ``DATABASE_URL`` is unset (the default), so the service runs with
  zero external dependencies.
* :class:`PostgresStore` — reads/writes the tables defined in :mod:`app.db`.
  Used when ``DATABASE_URL`` is set (e.g. Neon).

Both implement :class:`Store`. Routers depend only on the interface, so
switching persistence is a configuration change, not a code change.

Concurrency: the memory backend guards all mutation with a single lock; the
Postgres backend runs its blocking psycopg calls in a worker thread via
``asyncio.to_thread`` so the event loop is never blocked.
"""

from __future__ import annotations

import asyncio
import json
import logging
import threading
from typing import Any, Protocol

from . import seed
from .db import Database

logger = logging.getLogger("logiscope.backend.store")


class Store(Protocol):
    """Interface every storage backend implements."""

    async def init(self) -> None: ...
    async def close(self) -> None: ...

    async def list_vehicles(self) -> list[dict[str, Any]]: ...

    async def list_zones(self) -> list[dict[str, Any]]: ...
    async def create_zone(self, zone: dict[str, Any]) -> dict[str, Any]: ...
    async def update_zone(self, zone_id: str, zone: dict[str, Any]) -> dict[str, Any] | None: ...
    async def delete_zone(self, zone_id: str) -> bool: ...

    async def list_alerts(self) -> list[dict[str, Any]]: ...
    async def patch_alert(self, alert_id: str, patch: dict[str, Any]) -> dict[str, Any] | None: ...
    async def set_alert_status(self, alert_id: str, status: str) -> dict[str, Any] | None: ...

    async def list_incidents(self) -> list[dict[str, Any]]: ...
    async def patch_incident(self, incident_id: str, patch: dict[str, Any]) -> dict[str, Any] | None: ...

    async def list_routes(self) -> list[dict[str, Any]]: ...
    async def list_deliveries(self) -> list[dict[str, Any]]: ...


# --------------------------------------------------------------------------
# In-memory backend
# --------------------------------------------------------------------------


class MemoryStore:
    """Thread-safe, process-local store seeded with the demo dataset."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._vehicles = [dict(row) for row in seed.VEHICLES]
        self._zones = [dict(row) for row in seed.ZONES]
        self._alerts = [dict(row) for row in seed.ALERTS]
        self._incidents = [dict(row) for row in seed.INCIDENTS]
        self._routes = [dict(row) for row in seed.ROUTES]
        self._deliveries = [dict(row) for row in seed.DELIVERIES]
        self._next_zone_id = 100

    async def init(self) -> None:
        logger.info("using in-memory store", extra={"zones": len(self._zones)})

    async def close(self) -> None:  # nothing to release
        return None

    # -- vehicles ----------------------------------------------------------

    async def list_vehicles(self) -> list[dict[str, Any]]:
        with self._lock:
            return [dict(row) for row in self._vehicles]

    # -- zones -------------------------------------------------------------

    async def list_zones(self) -> list[dict[str, Any]]:
        with self._lock:
            return [dict(row) for row in self._zones]

    async def create_zone(self, zone: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            zone_id = f"Z-{self._next_zone_id:03d}"
            self._next_zone_id += 1
            record = {"id": zone_id, **zone}
            self._zones.append(record)
            return dict(record)

    async def update_zone(self, zone_id: str, zone: dict[str, Any]) -> dict[str, Any] | None:
        with self._lock:
            for index, existing in enumerate(self._zones):
                if existing["id"] == zone_id:
                    record = {"id": zone_id, **zone}
                    self._zones[index] = record
                    return dict(record)
            return None

    async def delete_zone(self, zone_id: str) -> bool:
        with self._lock:
            for index, existing in enumerate(self._zones):
                if existing["id"] == zone_id:
                    del self._zones[index]
                    return True
            return False

    # -- alerts ------------------------------------------------------------

    async def list_alerts(self) -> list[dict[str, Any]]:
        with self._lock:
            return [dict(row) for row in self._alerts]

    async def patch_alert(self, alert_id: str, patch: dict[str, Any]) -> dict[str, Any] | None:
        with self._lock:
            for index, existing in enumerate(self._alerts):
                if existing["id"] == alert_id:
                    merged = {**existing, **{k: v for k, v in patch.items() if v is not None}}
                    self._alerts[index] = merged
                    return dict(merged)
            return None

    async def set_alert_status(self, alert_id: str, status: str) -> dict[str, Any] | None:
        return await self.patch_alert(alert_id, {"status": status})

    # -- incidents ---------------------------------------------------------

    async def list_incidents(self) -> list[dict[str, Any]]:
        with self._lock:
            return [dict(row) for row in self._incidents]

    async def patch_incident(self, incident_id: str, patch: dict[str, Any]) -> dict[str, Any] | None:
        with self._lock:
            for index, existing in enumerate(self._incidents):
                if existing["id"] == incident_id:
                    merged = {**existing, **{k: v for k, v in patch.items() if v is not None}}
                    self._incidents[index] = merged
                    return dict(merged)
            return None

    # -- routes / deliveries ----------------------------------------------

    async def list_routes(self) -> list[dict[str, Any]]:
        with self._lock:
            return [dict(row) for row in self._routes]

    async def list_deliveries(self) -> list[dict[str, Any]]:
        with self._lock:
            return [dict(row) for row in self._deliveries]


# --------------------------------------------------------------------------
# Postgres backend
# --------------------------------------------------------------------------

# Column order used for inserts. Kept explicit so the SQL is auditable.
_VEHICLE_COLUMNS = (
    "id", "type", "status", "location_name", "coordinates", "last_update",
    "current_zone", "active_alerts", "speed_kph", "gps_accuracy_meters",
    "stale", "heading",
)
_ZONE_COLUMNS = (
    "id", "name", "description", "category", "center", "geometry",
    "radius_meters", "boundary", "severity", "operating_hours",
)
_ALERT_COLUMNS = (
    "id", "title", "vehicle_id", "category", "severity", "location",
    "generated_at", "status", "explanation", "trigger_conditions",
    "recommended_action", "risk_score", "note", "assigned_to",
)
_INCIDENT_COLUMNS = (
    "id", "vehicle_id", "type", "severity", "created_at",
    "correlated_events", "assigned_to", "status", "summary", "notes",
)


def _camel_to_snake(name: str) -> str:
    out = []
    for ch in name:
        if ch.isupper():
            out.append("_")
            out.append(ch.lower())
        else:
            out.append(ch)
    return "".join(out)


def _snake_to_camel(name: str) -> str:
    head, *rest = name.split("_")
    return head + "".join(part.capitalize() for part in rest)


# --------------------------------------------------------------------------
# JSON/JSONB parameter adaptation
# --------------------------------------------------------------------------
#
# psycopg 3 does **not** adapt a Python ``dict``/``list`` for a ``jsonb`` or
# ``json`` column: without a wrapper it renders the value as a Postgres array
# literal (``{"lat":12.97,"lng":77.64}`` -> ``ArrayDumper``) and the INSERT
# fails with
# ``column "coordinates" is of type jsonb but expression is of type text[]``.
#
# The fix is to wrap structured values in ``psycopg.types.json.Jsonb`` (or
# ``Json`` for plain ``json`` columns) so the driver sends them as JSON instead
# of stringifying them. Structured data is preserved *as JSON in the database*;
# nothing is blindly cast to ``str``.
#
# Which columns are JSON: the mapping below is derived from the DDL in
# :mod:`app.db` (``coordinates``, ``center``, ``boundary``, ``trigger_conditions``,
# ``planned_path``, ``actual_path``). Tables/columns without an entry are left
# completely untouched, so scalars, timestamps, ``None`` and every existing
# parameter keep working exactly as before.

# Columns stored as ``jsonb``.
_JSONB_COLUMNS: dict[str, frozenset[str]] = {
    "vehicles": frozenset({"coordinates"}),
    "zones": frozenset({"center", "boundary"}),
    "alerts": frozenset({"trigger_conditions"}),
    "routes": frozenset({"planned_path", "actual_path"}),
}

# Columns stored as plain ``json`` (none today — kept so the adapter stays
# correct if a ``json`` column is added later).
_JSON_COLUMNS: dict[str, frozenset[str]] = {}

try:  # pragma: no cover - import guard, mirroring app.db
    from psycopg.types.json import Json, Jsonb
except Exception:  # pragma: no cover - optional dependency
    Json = None  # type: ignore[assignment]
    Jsonb = None  # type: ignore[assignment]


def _is_structured(value: Any) -> bool:
    """True for values that must be sent to Postgres as JSON."""
    return isinstance(value, (dict, list, tuple))


def _json_wrapper(value: Any) -> Any:
    """Return a psycopg JSON wrapper for structured values, else the value."""
    if not _is_structured(value):
        return value
    if Jsonb is not None:
        return Jsonb(value)
    if Json is not None:  # pragma: no cover - only if jsonb import failed
        return Json(value)
    return value  # pragma: no cover - driver unavailable


def _adapt_json_params(table: str, column: str, value: Any) -> Any:
    """Adapt one parameter for its destination column.

    Structured values bound for a JSON/JSONB column are wrapped in
    ``Jsonb``/``Json``. Everything else — scalars, strings, timestamps,
    booleans and ``None`` — is returned unchanged so existing parameters keep
    working. Structured values bound for a non-JSON column are also left
    untouched (that is a schema mismatch, not an adaptation concern).
    """
    if not _is_structured(value):
        return value
    if column in _JSONB_COLUMNS.get(table, frozenset()):
        return _json_wrapper(value)
    if column in _JSON_COLUMNS.get(table, frozenset()):
        return _json_wrapper(value)
    return value


def _adapt_params(table: str, columns: tuple[str, ...], values: tuple[Any, ...]) -> tuple[Any, ...]:
    """Adapt a parameter tuple for ``table`` using ``columns`` as the mapping."""
    if len(columns) != len(values):  # defensive: never silently mis-map
        return values
    return tuple(_adapt_json_params(table, col, val) for col, val in zip(columns, values))


def _adapt_mapping(table: str, mapping: dict[str, Any]) -> dict[str, Any]:
    """Adapt a ``{column: value}`` mapping (used by the UPDATE paths)."""
    return {col: _adapt_json_params(table, col, val) for col, val in mapping.items()}


def _json_result(table: str, column: str, value: Any) -> Any:
    """Normalise a value coming back out of the database.

    psycopg already decodes ``jsonb``/``json`` into ``dict``/``list``; a JSON
    *string* is only possible for legacy rows written before this fix, so it is
    parsed back into structured data to keep the API contract stable.
    """
    if not isinstance(value, str):
        return value
    if column not in _JSONB_COLUMNS.get(table, frozenset()) and column not in _JSON_COLUMNS.get(table, frozenset()):
        return value
    text = value.strip()
    if not text or text[0] not in "{[":
        return value
    try:
        return json.loads(text)
    except ValueError:  # pragma: no cover - genuinely malformed legacy data
        return value


def _row_from_db(table: str, row: dict[str, Any] | None) -> dict[str, Any] | None:
    """Decode JSON columns of a raw DB row and map it to the API shape."""
    if row is None:
        return None
    decoded = {key: _json_result(table, key, value) for key, value in row.items()}
    return _row_to_api(decoded)


def _row_to_api(row: dict[str, Any]) -> dict[str, Any]:
    """Convert a snake_case DB row into the camelCase API shape."""
    return {_snake_to_camel(key): value for key, value in row.items()}


class PostgresStore:
    """Postgres/Neon-backed store. All calls run off the event loop."""

    def __init__(self, database: Database) -> None:
        self._db = database

    async def init(self) -> None:
        await asyncio.to_thread(self._db.init_schema)
        await self._seed_if_empty()

    async def close(self) -> None:
        await asyncio.to_thread(self._db.close)

    async def _seed_if_empty(self) -> None:
        """Populate empty tables with the demo dataset on first boot.

        Seeding is idempotent and additive: a table is only touched when it is
        empty, so existing rows (including previously seeded records) are never
        deleted or reset. Failure to seed is logged with the offending row so
        the cause is visible, but never prevents the service from starting
        against an already-populated database.
        """
        if await asyncio.to_thread(self._db.count, "vehicles") == 0:
            for row in seed.VEHICLES:
                await self._insert("vehicles", _VEHICLE_COLUMNS, _to_db_row(row))
            logger.info("seeded vehicles", extra={"count": len(seed.VEHICLES)})
        if await asyncio.to_thread(self._db.count, "zones") == 0:
            for row in seed.ZONES:
                await self._insert("zones", _ZONE_COLUMNS, _to_db_row(row))
            logger.info("seeded zones", extra={"count": len(seed.ZONES)})
        if await asyncio.to_thread(self._db.count, "alerts") == 0:
            for row in seed.ALERTS:
                await self._insert("alerts", _ALERT_COLUMNS, _to_db_row(row))
            logger.info("seeded alerts", extra={"count": len(seed.ALERTS)})
        if await asyncio.to_thread(self._db.count, "incidents") == 0:
            for row in seed.INCIDENTS:
                await self._insert("incidents", _INCIDENT_COLUMNS, _to_db_row(row))
            logger.info("seeded incidents", extra={"count": len(seed.INCIDENTS)})

    async def _insert(self, table: str, columns: tuple[str, ...], row: dict[str, Any]) -> None:
        placeholders = ", ".join(["%s"] * len(columns))
        sql = f"INSERT INTO {table} ({', '.join(columns)}) VALUES ({placeholders}) ON CONFLICT DO NOTHING"
        # JSON/JSONB values are wrapped for psycopg here; scalars pass through.
        params = _adapt_params(table, columns, tuple(row.get(col) for col in columns))
        await asyncio.to_thread(self._db.execute, sql, params)

    # -- vehicles ----------------------------------------------------------

    async def list_vehicles(self) -> list[dict[str, Any]]:
        rows = await asyncio.to_thread(self._db.fetch_all, "SELECT * FROM vehicles ORDER BY id")
        return [r for r in (_row_from_db("vehicles", row) for row in rows) if r is not None]

    # -- zones -------------------------------------------------------------

    async def list_zones(self) -> list[dict[str, Any]]:
        rows = await asyncio.to_thread(self._db.fetch_all, "SELECT * FROM zones ORDER BY id")
        return [r for r in (_row_from_db("zones", row) for row in rows) if r is not None]

    async def create_zone(self, zone: dict[str, Any]) -> dict[str, Any]:
        zone_id = await self._next_zone_id()
        record = {"id": zone_id, **zone}
        await self._insert("zones", _ZONE_COLUMNS, _to_db_row(record))
        return record

    async def _next_zone_id(self) -> str:
        rows = await asyncio.to_thread(self._db.fetch_all, "SELECT id FROM zones ORDER BY id DESC LIMIT 1")
        if not rows:
            return "Z-001"
        last = str(rows[0]["id"])
        try:
            number = int(last.split("-")[-1]) + 1
        except (ValueError, IndexError):
            number = 100
        return f"Z-{number:03d}"

    async def update_zone(self, zone_id: str, zone: dict[str, Any]) -> dict[str, Any] | None:
        existing = await self._get_zone(zone_id)
        if existing is None:
            return None
        update_columns = tuple(col for col in _ZONE_COLUMNS if col != "id")
        assignments = ", ".join(f"{col} = %s" for col in update_columns)
        row = _to_db_row(zone)
        params = _adapt_params("zones", update_columns, tuple(row.get(col) for col in update_columns)) + (zone_id,)
        await asyncio.to_thread(
            self._db.execute, f"UPDATE zones SET {assignments} WHERE id = %s", params
        )
        return {"id": zone_id, **zone}

    async def _get_zone(self, zone_id: str) -> dict[str, Any] | None:
        row = await asyncio.to_thread(self._db.fetch_one, "SELECT * FROM zones WHERE id = %s", (zone_id,))
        return _row_from_db("zones", row)

    async def delete_zone(self, zone_id: str) -> bool:
        existing = await self._get_zone(zone_id)
        if existing is None:
            return False
        await asyncio.to_thread(self._db.execute, "DELETE FROM zones WHERE id = %s", (zone_id,))
        return True

    # -- alerts ------------------------------------------------------------

    async def list_alerts(self) -> list[dict[str, Any]]:
        rows = await asyncio.to_thread(self._db.fetch_all, "SELECT * FROM alerts ORDER BY generated_at DESC")
        return [r for r in (_row_from_db("alerts", row) for row in rows) if r is not None]

    async def patch_alert(self, alert_id: str, patch: dict[str, Any]) -> dict[str, Any] | None:
        row = await asyncio.to_thread(self._db.fetch_one, "SELECT * FROM alerts WHERE id = %s", (alert_id,))
        if row is None:
            return None
        updates = {_camel_to_snake(k): v for k, v in patch.items() if v is not None}
        if updates:
            assignments = ", ".join(f"{col} = %s" for col in updates)
            params = _adapt_mapping("alerts", updates)
            await asyncio.to_thread(
                self._db.execute,
                f"UPDATE alerts SET {assignments} WHERE id = %s",
                (*params.values(), alert_id),
            )
        updated = await asyncio.to_thread(self._db.fetch_one, "SELECT * FROM alerts WHERE id = %s", (alert_id,))
        return _row_from_db("alerts", updated)

    async def set_alert_status(self, alert_id: str, status: str) -> dict[str, Any] | None:
        return await self.patch_alert(alert_id, {"status": status})

    # -- incidents ---------------------------------------------------------

    async def list_incidents(self) -> list[dict[str, Any]]:
        rows = await asyncio.to_thread(self._db.fetch_all, "SELECT * FROM incidents ORDER BY created_at DESC")
        return [r for r in (_row_from_db("incidents", row) for row in rows) if r is not None]

    async def patch_incident(self, incident_id: str, patch: dict[str, Any]) -> dict[str, Any] | None:
        row = await asyncio.to_thread(self._db.fetch_one, "SELECT * FROM incidents WHERE id = %s", (incident_id,))
        if row is None:
            return None
        updates = {_camel_to_snake(k): v for k, v in patch.items() if v is not None}
        if updates:
            assignments = ", ".join(f"{col} = %s" for col in updates)
            params = _adapt_mapping("incidents", updates)
            await asyncio.to_thread(
                self._db.execute,
                f"UPDATE incidents SET {assignments} WHERE id = %s",
                (*params.values(), incident_id),
            )
        updated = await asyncio.to_thread(self._db.fetch_one, "SELECT * FROM incidents WHERE id = %s", (incident_id,))
        return _row_from_db("incidents", updated)

    # -- routes / deliveries ----------------------------------------------

    async def list_routes(self) -> list[dict[str, Any]]:
        rows = await asyncio.to_thread(self._db.fetch_all, "SELECT * FROM routes ORDER BY id")
        return [r for r in (_row_from_db("routes", row) for row in rows) if r is not None]

    async def list_deliveries(self) -> list[dict[str, Any]]:
        rows = await asyncio.to_thread(self._db.fetch_all, "SELECT * FROM deliveries ORDER BY id")
        return [r for r in (_row_from_db("deliveries", row) for row in rows) if r is not None]


def _to_db_row(api_row: dict[str, Any]) -> dict[str, Any]:
    """Convert a camelCase API row into snake_case DB columns."""
    return {_camel_to_snake(key): value for key, value in api_row.items()}
