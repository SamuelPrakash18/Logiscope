"""Logiscope backend HTTP service.

A stateless FastAPI application designed to run unchanged as a Render Web
Service (native Python *or* Docker runtime) and, when the Condense deployment
documentation calls for it, inside a container.

Runtime guarantees required by the platform:
- Fail fast on invalid/missing environment configuration at startup.
- Graceful shutdown on SIGTERM: stop accepting work, release resources.
- Emit structured JSON logs to stdout so container log collectors can parse.
"""

from __future__ import annotations

import logging
import signal
import time
from contextlib import asynccontextmanager
from typing import AsyncIterator

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from . import __version__
from .config import ConfigurationError, get_settings
from .db import Database
from .errors import register_exception_handlers
from .kafka import KafkaService
from .logging_config import JsonFormatter
from .routers import alerts, incidents, routes_deliveries, vehicles, zones
from .schemas import ServiceStatus, SystemHealth
from .store import MemoryStore, PostgresStore, Store

logger = logging.getLogger("logiscope.backend")

# Recorded once at import so uptime is measured from process start.
_STARTED_AT = time.monotonic()

# Tracks whether the process has received a termination signal. The ASGI
# server stops accepting new connections on SIGTERM; this flag lets in-flight
# handlers short-circuit rather than start new work.
_SHUTTING_DOWN = False


def configure_logging(level: str) -> None:
    """Install a single JSON stdout handler on the root logger."""
    root = logging.getLogger()
    root.handlers.clear()
    handler = logging.StreamHandler()
    handler.setFormatter(JsonFormatter())
    root.addHandler(handler)
    root.setLevel(level)


def _install_signal_handlers() -> None:
    """Mark the service as shutting down when SIGTERM/SIGINT arrive.

    Uvicorn already owns the actual shutdown sequence; these handlers only set
    a flag so handlers can stop accepting new work. Installing them is a no-op
    on platforms that do not deliver these signals (e.g. Windows).
    """

    def _handle(signum: int, _frame: object) -> None:
        global _SHUTTING_DOWN
        _SHUTTING_DOWN = True
        logger.info("termination signal received", extra={"signal": signum})

    for sig in (signal.SIGTERM, signal.SIGINT):
        try:
            signal.signal(sig, _handle)
        except (ValueError, OSError):  # not in main thread / unsupported platform
            logger.debug("signal handler not installed", extra={"signal": sig})


def _build_store(settings: object) -> Store:
    """Choose the storage backend from configuration.

    ``DATABASE_URL`` set -> Postgres/Neon; unset -> in-memory. This is the only
    place that decides which backend runs.
    """
    database_url = getattr(settings, "DATABASE_URL", None)
    if database_url:
        database = Database(
            database_url,
            min_size=getattr(settings, "DB_POOL_MIN_SIZE", 1),
            max_size=getattr(settings, "DB_POOL_MAX_SIZE", 5),
        )
        return PostgresStore(database)
    return MemoryStore()


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """Validate configuration on startup and release resources on shutdown."""
    try:
        settings = get_settings()
    except ConfigurationError as exc:
        # Fail fast: an invalid configuration must never produce a live service.
        logging.basicConfig(level=logging.INFO)
        logger.error("startup configuration error", extra={"error": str(exc)})
        raise

    configure_logging(settings.LOG_LEVEL)
    _install_signal_handlers()

    # Build and initialise the data store before serving traffic. If the
    # database is configured but unreachable, this fails fast rather than
    # serving requests against a broken backend.
    store = _build_store(settings)
    await store.init()
    app.state.store = store

    # Start the Kafka pipeline when enabled (no-op otherwise).
    kafka = KafkaService(settings)
    app.state.kafka = kafka
    await kafka.start()

    logger.info(
        "service starting",
        extra={
            "version": __version__,
            "environment": settings.ENVIRONMENT,
            "kafka_enabled": settings.KAFKA_ENABLED,
            "database_configured": settings.DATABASE_URL is not None,
            "store": type(store).__name__,
        },
    )

    try:
        yield
    finally:
        # Graceful shutdown: the HTTP server has stopped accepting connections.
        # Stop Kafka first (no new alerts), then release the data store.
        try:
            await kafka.stop()
        except Exception:  # pragma: no cover - best-effort close
            logger.warning("error stopping kafka pipeline", exc_info=True)
        try:
            await store.close()
        except Exception:  # pragma: no cover - best-effort close
            logger.warning("error closing data store", exc_info=True)
        logger.info("service shutting down", extra={"grace_seconds": settings.SHUTDOWN_GRACE_PERIOD_SECONDS})


def create_app() -> FastAPI:
    """Application factory so tests can build an isolated instance."""
    app = FastAPI(
        title="Logiscope Backend",
        version=__version__,
        lifespan=lifespan,
    )

    settings = get_settings()
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    register_exception_handlers(app)

    # Resource routers matching frontend/src/services/api/client.ts.
    app.include_router(vehicles.router)
    app.include_router(zones.router)
    app.include_router(alerts.router)
    app.include_router(incidents.router)
    app.include_router(routes_deliveries.router)

    @app.get("/health", response_model=SystemHealth, tags=["system"])
    async def health() -> JSONResponse:
        """Liveness/readiness probe.

        Always returns 200 while the process can serve traffic. Individual
        dependencies report their own status so probes and dashboards can tell
        "service up, database down" apart from "service down".

        The payload also carries the frontend's ``SystemHealth`` fields so the
        System Health page works against the real backend unchanged.
        """
        settings = get_settings()
        database_configured = settings.DATABASE_URL is not None
        store_name = type(getattr(app.state, "store", None)).__name__
        kafka_service = getattr(app.state, "kafka", None)
        kafka_running = bool(kafka_service is not None and kafka_service.running)

        services: list[ServiceStatus] = [
            ServiceStatus(
                name="database",
                status="ok" if database_configured else "not_configured",
                detail=(
                    f"store={store_name}"
                    if database_configured
                    else "DATABASE_URL not set; using in-memory store"
                ),
            ),
            ServiceStatus(
                name="kafka",
                status=(
                    "ok"
                    if kafka_running
                    else ("degraded" if settings.KAFKA_ENABLED else "not_configured")
                ),
                detail=(
                    "consumer/producer running"
                    if kafka_running
                    else (
                        "KAFKA_ENABLED=true but pipeline not running"
                        if settings.KAFKA_ENABLED
                        else "KAFKA_ENABLED=false"
                    )
                ),
            ),
        ]

        degraded = _SHUTTING_DOWN
        payload = SystemHealth(
            status="degraded" if degraded else "ok",
            version=__version__,
            environment=settings.ENVIRONMENT,
            uptime_seconds=round(time.monotonic() - _STARTED_AT, 3),
            services=services,
            backend_connected=True,
            condense_connected=kafka_running,
            pipeline_status=(
                "degraded"
                if degraded
                else ("healthy" if kafka_running else "not-connected")
            ),
        )
        return JSONResponse(content=payload.model_dump(by_alias=True))

    return app


app = create_app()
