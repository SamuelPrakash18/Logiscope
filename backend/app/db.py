"""Postgres/Neon persistence layer (optional).

The service runs with or without a database:

* ``DATABASE_URL`` unset  -> :mod:`app.store` keeps everything in memory.
* ``DATABASE_URL`` set    -> this module owns a small connection pool and the
  schema, and :mod:`app.store` reads/writes through it.

Design notes
------------
* **Neon-compatible.** Neon requires TLS; the connection string normally
  carries ``sslmode=require``. We never hardcode credentials — the whole DSN
  comes from ``DATABASE_URL``.
* **Idempotent schema.** ``init_schema`` uses ``CREATE TABLE IF NOT EXISTS``
  so it is safe to run on every boot.
* **No local disk state.** All persistence lives in Postgres; nothing is
  written to the container filesystem, so a restart loses nothing.
* **Blocking driver.** ``psycopg`` is synchronous; callers run these functions
  via ``asyncio.to_thread`` (see :mod:`app.store`) so the event loop is never
  blocked.
* **JSON columns.** Variable-shape fields (coordinates, boundaries, trigger
  conditions, paths) are stored as ``jsonb`` and round-trip through the
  Pydantic schemas unchanged. psycopg 3 needs structured values wrapped in
  ``psycopg.types.json.Jsonb`` (or ``Json``) before they are bound to those
  columns — :mod:`app.store` does that in one place, see ``_adapt_params``.
"""

from __future__ import annotations

import logging
from contextlib import contextmanager
from typing import Any, Iterator

logger = logging.getLogger("logiscope.backend.db")

# psycopg is imported lazily so the service boots without it installed when the
# database is not configured (keeps the "database is optional" guarantee).
try:  # pragma: no cover - import guard
    from psycopg.rows import dict_row
    from psycopg_pool import ConnectionPool
except Exception:  # pragma: no cover - optional dependency
    dict_row = None  # type: ignore[assignment]
    ConnectionPool = None  # type: ignore[assignment]


_SCHEMA_STATEMENTS = (
    """
    CREATE TABLE IF NOT EXISTS vehicles (
        id                  TEXT PRIMARY KEY,
        type                TEXT,
        status              TEXT NOT NULL,
        location_name       TEXT,
        coordinates         JSONB,
        last_update         TEXT,
        current_zone        TEXT,
        active_alerts       INTEGER NOT NULL DEFAULT 0,
        speed_kph           DOUBLE PRECISION,
        gps_accuracy_meters DOUBLE PRECISION,
        stale               BOOLEAN,
        heading             DOUBLE PRECISION
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS zones (
        id              TEXT PRIMARY KEY,
        name            TEXT NOT NULL,
        description     TEXT,
        category        TEXT NOT NULL,
        center          JSONB NOT NULL,
        geometry        TEXT,
        radius_meters   DOUBLE PRECISION,
        boundary        JSONB,
        severity        TEXT,
        operating_hours TEXT
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS alerts (
        id                 TEXT PRIMARY KEY,
        title              TEXT NOT NULL,
        vehicle_id         TEXT NOT NULL,
        category           TEXT NOT NULL,
        severity           TEXT NOT NULL,
        location           TEXT,
        generated_at       TEXT NOT NULL,
        status             TEXT NOT NULL,
        explanation        TEXT NOT NULL,
        trigger_conditions JSONB NOT NULL DEFAULT '[]'::jsonb,
        recommended_action TEXT,
        risk_score         DOUBLE PRECISION,
        note               TEXT,
        assigned_to        TEXT
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS incidents (
        id                TEXT PRIMARY KEY,
        vehicle_id        TEXT NOT NULL,
        type              TEXT NOT NULL,
        severity          TEXT NOT NULL,
        created_at        TEXT NOT NULL,
        correlated_events INTEGER NOT NULL DEFAULT 0,
        assigned_to       TEXT,
        status            TEXT NOT NULL,
        summary           TEXT NOT NULL,
        notes             TEXT
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS routes (
        id               TEXT PRIMARY KEY,
        vehicle_id       TEXT NOT NULL,
        origin           TEXT NOT NULL,
        destination      TEXT NOT NULL,
        status           TEXT NOT NULL,
        eta              TEXT,
        deviation_meters DOUBLE PRECISION,
        planned_path     JSONB,
        actual_path      JSONB
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS deliveries (
        id       TEXT PRIMARY KEY,
        route_id TEXT NOT NULL,
        status   TEXT NOT NULL,
        eta      TEXT
    )
    """,
)


class Database:
    """Thin wrapper around a psycopg connection pool."""

    def __init__(self, dsn: str, *, min_size: int = 1, max_size: int = 5) -> None:
        if ConnectionPool is None:  # pragma: no cover - guarded by config
            raise RuntimeError(
                "DATABASE_URL is set but the database driver is unavailable. "
                "Install it with: pip install 'psycopg[binary]' psycopg-pool"
            )
        self._dsn = dsn
        self._pool = ConnectionPool(
            conninfo=dsn,
            min_size=min_size,
            max_size=max_size,
            open=True,
            kwargs={"row_factory": dict_row},
        )

    # -- lifecycle ---------------------------------------------------------

    def init_schema(self) -> None:
        """Create tables if they do not exist. Safe to call on every boot."""
        with self.connection() as conn:
            with conn.cursor() as cur:
                for statement in _SCHEMA_STATEMENTS:
                    cur.execute(statement)
            conn.commit()
        logger.info("database schema ensured")

    def close(self) -> None:
        """Close the pool. Called on application shutdown."""
        try:
            self._pool.close()
        except Exception:  # pragma: no cover - best-effort close
            logger.warning("error closing database pool", exc_info=True)

    # -- helpers -----------------------------------------------------------

    @contextmanager
    def connection(self) -> Iterator[Any]:
        """Yield a pooled connection, returning it to the pool on exit."""
        with self._pool.connection() as conn:
            yield conn

    def fetch_all(self, sql: str, params: tuple[Any, ...] = ()) -> list[dict[str, Any]]:
        with self.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(sql, params)
                return list(cur.fetchall())

    def fetch_one(self, sql: str, params: tuple[Any, ...] = ()) -> dict[str, Any] | None:
        with self.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(sql, params)
                return cur.fetchone()

    def execute(self, sql: str, params: tuple[Any, ...] = ()) -> None:
        with self.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(sql, params)
            conn.commit()

    def count(self, table: str) -> int:
        """Return the row count of a table (table name is validated)."""
        if table not in {
            "vehicles",
            "zones",
            "alerts",
            "incidents",
            "routes",
            "deliveries",
        }:
            raise ValueError(f"unknown table: {table!r}")
        row = self.fetch_one(f"SELECT COUNT(*) AS n FROM {table}")
        return int(row["n"]) if row else 0
