# Logiscope Backend — Walkthrough

Stateless FastAPI service for the Logiscope fleet-operations control tower.
This document explains how the service is structured, its REST API and data
layer, how to run it (with and without Docker), and the **build/run status** on
this machine.

---

## 0. JSONB parameter adaptation (recent fix)

**Symptom.** Startup seeding failed on Postgres/Neon:

```
column "coordinates" is of type jsonb but expression is of type text[]
```

**Cause.** psycopg 3 has no automatic adapter for a Python `dict`/`list`
bound to a `jsonb` column. Without a wrapper the value is dumped as a Postgres
array literal and rejected by the server.

**Fix.** `app/store.py` adapts every parameter for its destination column
before it reaches the driver:

| Helper | Purpose |
| --- | --- |
| `_JSONB_COLUMNS` | table -> JSONB column mapping derived from the DDL in `app/db.py` |
| `_JSON_COLUMNS` | table -> plain `json` column mapping (empty today, kept for future columns) |
| `_adapt_json_params(table, column, value)` | wraps `dict`/`list`/`tuple` in `psycopg.types.json.Jsonb` (`Json` for `json` columns) |
| `_adapt_params(table, columns, values)` | positional adaptation used by every INSERT |
| `_adapt_mapping(table, mapping)` | adaptation used by every UPDATE/PATCH |
| `_row_from_db(table, row)` | decodes legacy JSON-string rows and maps snake_case -> camelCase |

**Behaviour preserved.**

- Structured data stays **structured JSON in the database** — nothing is
  blindly cast to `str`.
- Scalars, timestamps, booleans and `None` are passed through untouched.
- Columns with no JSON mapping are left exactly as before, so ordinary
  parameters keep working.
- The schema is unchanged and no existing Neon data is deleted or reset.
  Seeding remains **additive**: a table is only written to when it is empty.
- Every write path is covered — vehicles, zones (create + update), alerts
  (patch), incidents (patch) and routes — so the same failure cannot recur for
  telemetry, alerts, incidents or raw payloads.

**Regression tests.** `tests/test_store_json.py` pins the fix with a fake
`Database` and a stubbed `Jsonb` wrapper (no live database required), covering
each JSONB column, scalar/NULL pass-through, the non-JSON column case, the
legacy JSON-string read path and a full simulated startup seed.

```bash
pip install -r requirements-dev.txt
python -m pytest tests/test_store_json.py -v
```

---

## 1. What this service is

- A **FastAPI** application (`app/main.py`) exposing the full REST API the
  frontend already calls — vehicles, zones, alerts, incidents, routes,
  deliveries and `/health`.
- **Stateless and environment-driven**: every runtime parameter comes from an
  environment variable (validated against `env_variables.json`). Nothing is
  hardcoded — no brokers, credentials, topics or ports in source.
- **Database-optional**: in-memory by default, or Postgres/Neon when
  `DATABASE_URL` is set.
- **Container-friendly** without *requiring* a container: it runs equally well
  on Render's native Python runtime, a plain `uvicorn` process, or Docker.

---

## 2. Project layout

```
backend/
├── app/
│   ├── __init__.py          package + __version__
│   ├── config.py            env-driven Settings, fail-fast validation
│   ├── logging_config.py    structured JSON logging
│   ├── db.py                Postgres/Neon layer (optional)
│   ├── store.py             data access: memory + Postgres backends
│   ├── seed.py              deterministic demo dataset
│   ├── errors.py            JSON error handlers ({message})
│   ├── dependencies.py      shared FastAPI dependencies
│   ├── kafka/               telemetry consumer + alert producer (optional)
│   ├── main.py              FastAPI app, lifespan, SIGTERM, /health
│   ├── schemas.py           Pydantic models mirroring frontend contract
│   └── routers/             vehicles, zones, alerts, incidents, routes
├── tests/
│   ├── test_main.py         health/config/shutdown tests
│   ├── test_api.py          REST API + store tests
│   ├── test_kafka.py        Kafka pipeline tests (broker mocked)
│   └── test_store_json.py   JSON/JSONB parameter adaptation regression tests
├── pytest.ini               pytest configuration
├── Dockerfile               multi-stage image (OPTIONAL)
├── .dockerignore
├── .env.example             copy to .env
├── env_variables.json       env schema for the Condense platform
├── requirements.txt         runtime dependencies
└── requirements-dev.txt     test/lint tooling
```

---

## 2a. REST API

The service implements the exact contract the frontend calls in
`frontend/src/services/api/client.ts`, using camelCase field names from
`frontend/src/types/models.ts`.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Probe + frontend pipeline status |
| `GET` | `/vehicles` | List the fleet |
| `GET` | `/zones` | List geofence zones |
| `POST` | `/zones` | Create a zone (201) |
| `PUT` | `/zones/{id}` | Replace a zone |
| `DELETE` | `/zones/{id}` | Delete a zone (204) |
| `GET` | `/alerts` | List alerts |
| `POST` | `/alerts/{id}/acknowledge` | Acknowledge (204) |
| `POST` | `/alerts/{id}/resolve` | Resolve (204) |
| `PATCH` | `/alerts/{id}` | Update note / assignee |
| `GET` | `/incidents` | List incidents |
| `PATCH` | `/incidents/{id}` | Update assignee / notes / status |
| `GET` | `/routes` | List routes (empty until data exists) |
| `GET` | `/deliveries` | List deliveries (empty until data exists) |

Errors return `{"message": "...", "statusCode": N}` — the shape `client.ts`
reads from `error.response.data.message`. Swagger UI is at `/docs`.

---

## 2b. Data layer

Two interchangeable backends behind one `Store` interface (`app/store.py`):

- **`MemoryStore`** (default, when `DATABASE_URL` is unset) — thread-safe,
  seeded from `app/seed.py` with the same demo dataset the frontend uses.
- **`PostgresStore`** (when `DATABASE_URL` is set) — reads/writes Postgres/Neon
  via `app/db.py`. Schema is created idempotently on startup and seeded only
  when empty. Blocking psycopg calls run in a worker thread
  (`asyncio.to_thread`) so the event loop is never blocked.

Switching persistence is a configuration change, not a code change.

---

## 2c. Kafka pipeline (optional)

Off by default; runs only when `KAFKA_ENABLED=true`. The client library
(`confluent-kafka`) is imported lazily, so the service boots without it.

**Flow:** consume `KAFKA_INPUT_TOPIC` → apply rules (`handler.py`) → produce
alerts to `KAFKA_OUTPUT_TOPIC`; failures → `KAFKA_DLQ_TOPIC`.

**Delivery semantics:** **at-least-once** — manual offset commit *after*
processing (or DLQ), idempotent producer (`acks=all`), exponential-backoff
retries before dead-lettering.

| File | Role |
| --- | --- |
| `client.py` | env → `confluent_kafka` config (only place that maps settings) |
| `handler.py` | pure telemetry rules → alerts (no broker needed to test) |
| `producer.py` | `AlertProducer` — retry + backoff + DLQ |
| `consumer.py` | `TelemetryConsumer` — poll loop, manual commit, DLQ |
| `service.py` | `KafkaService` — lifecycle wired into the app lifespan |

**Local run (plaintext broker, credentials deferred):**

```bash
export KAFKA_ENABLED=true
export KAFKA_BROKER_URL=localhost:9092
export KAFKA_SECURITY_PROTOCOL=PLAINTEXT
uvicorn app.main:app --reload --port 8000
```

For SASL: set `KAFKA_SECURITY_PROTOCOL=SASL_PLAINTEXT` (or `SASL_SSL`) and the
`KAFKA_SASL_USERNAME`/`KAFKA_SASL_PASSWORD` pair. The service fails fast at
startup when SASL is selected but credentials are missing. `/health` reports
`kafka` as `ok` (running), `degraded` (enabled but not running) or
`not_configured` (disabled).

---

## 3. Runtime guarantees

These are enforced by the code, matching the platform requirements:

### 3.1 Startup — fail fast
`app/config.py` validates the full environment on startup. If configuration is
invalid (bad `LOG_LEVEL`, out-of-range port, or `KAFKA_ENABLED=true` without a
broker/topics/SASL credentials) the service raises `ConfigurationError` and
**refuses to start**, logging a clear message. It never serves traffic with a
broken configuration.

### 3.2 Shutdown — graceful on SIGTERM
`app/main.py` installs `SIGTERM`/`SIGINT` handlers that flip a shutdown flag so
handlers stop accepting new work, marks `/health` as `degraded` so load
balancers drain the instance, and releases resources in the FastAPI `lifespan`
shutdown phase. Teardown order: **stop Kafka first** (consumer loop signalled
to stop, producer flushed within the grace period), then close the data store
(DB pool), then exit within `SHUTDOWN_GRACE_PERIOD_SECONDS`. The Dockerfile
uses `exec` form so `uvicorn` is PID 1 and receives the signal directly.

### 3.3 Concurrency
Async ASGI handlers; the Kafka consumer runs as a background asyncio task and
its blocking `confluent_kafka` calls run in worker threads via
`asyncio.to_thread`, so the event loop is never blocked. The memory store
guards all mutation with a lock; the only other shared state
(`_SHUTTING_DOWN`, `_STARTED_AT`) is a module-level flag/timestamp written once.

### 3.4 Observability
Structured JSON logs to stdout (`app/logging_config.py`) so container log
collectors can parse them. `/health` reports per-dependency status so probes can
distinguish "service up, dependency down" from "service down".

---

## 4. Run locally WITHOUT Docker (default)

Docker is **not** required for ordinary local Python development:

```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

Check the probe:

```bash
curl http://localhost:8000/health
```

Run the tests:

```bash
pytest tests -v
```

---

## 5. Docker testing (optional)

> **Optional.** Docker is not required to run this service — use the plain
> `uvicorn` flow in section 4. These steps exist only for local container
> parity or the Docker runtime on Render.

The image is a two-stage `python:3.12-slim` build that installs wheels in a
builder stage, runs as a non-root user (`appuser`, uid 10001), and ships a
`HEALTHCHECK` against `/health`.

### 1. Build the image

```bash
docker build -t logiscope-backend ./backend
```

### 2. Run the container locally

```bash
docker run --env-file backend/.env -p 8000:8000 logiscope-backend
```

### 3. Pass environment variables securely at runtime

Prefer `--env-file` over `-e` so secrets never land in shell history:

```bash
docker run --env-file backend/.env -p 8000:8000 logiscope-backend
```

For a one-off secret that should not be written to disk:

```bash
docker run --env-file backend/.env \
  -e DATABASE_URL="$DATABASE_URL" \
  -p 8000:8000 logiscope-backend
```

Never bake secrets into the image with `ENV`/`ARG` — anything in the image is
readable by anyone who can pull it.

### 4. Check the health endpoint

```bash
curl -fsS http://localhost:8000/health
```

Expected healthy response:

```json
{
  "status": "ok",
  "version": "0.1.0",
  "environment": "development",
  "uptimeSeconds": 1.234,
  "services": [
    { "name": "database", "status": "not_configured", "detail": "DATABASE_URL not set; running without persistence" },
    { "name": "kafka", "status": "not_configured", "detail": "KAFKA_ENABLED=false" }
  ]
}
```

The container's built-in healthcheck reports the same status:

```bash
docker inspect --format '{{.State.Health.Status}}' <container-id>
```

### 5. Stop and remove the container

```bash
docker rm -f logiscope-backend-run

# Or, if started detached with a name:
#   docker run -d --name logiscope-backend-run --env-file backend/.env -p 8000:8000 logiscope-backend
docker stop logiscope-backend-run && docker rm logiscope-backend-run
```

Remove the image when finished:

```bash
docker rmi logiscope-backend
```

---

## 6. Docker build/run status on this machine

**Result: NOT VERIFIED here — the tooling is unavailable in this environment.**

| Check | Result | Reason |
| --- | --- | --- |
| `docker build` | ⚠️ Not run | `docker: command not found` — no Docker CLI/daemon in this environment |
| `docker run` | ⚠️ Not run | depends on the image above |
| `/health` over Docker | ⚠️ Not run | depends on the container above |
| `pip install -r requirements-dev.txt` | ⚠️ Not run | PyPI unreachable (`ReadTimeoutError` to `pypi.org`) |
| `pytest tests -v` | ⚠️ Not run | depends on the install above |
The Dockerfile and README instructions are complete and follow standard
multi-stage/slim-image practice, but they were **not** executed in this session
because neither Docker nor network access to PyPI is available here. Run the
commands in sections 4 and 5 on a machine with Docker installed and network
access, and update this table with the actual output.

> This status is reported honestly rather than claiming a build that did not
> happen. The application code, Dockerfile and configuration are complete; only
> the execution step is pending a suitable environment.

---

## 7. Deployment compatibility

### Render Web Service

`render.yaml` at the repo root declares the frontend and the backend. The
backend can be added as a **Web Service** using either runtime:

**Option A — Native Python runtime (default, no Docker)**

- Root directory: `backend`
- Build command: `pip install -r requirements.txt`
- Start command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
- Health check path: `/health`

**Option B — Docker runtime**

1. Create a Web Service pointing at this repository.
2. Set **Root directory** to `backend` (or **Dockerfile path** to
   `backend/Dockerfile` if the root stays at the repo root).
3. Under **Language / Runtime**, choose **Docker**. Render builds the
   `Dockerfile` automatically and ignores native build/start commands.
4. Render injects `PORT`; set `HTTP_SERVER_PORT` to match if you override it
   (Render defaults to `10000`).

**Environment variables on Render** (mark secrets as secret):

- `ENVIRONMENT=production`
- `LOG_LEVEL=INFO`
- `HTTP_SERVER_PORT` — match Render's `PORT` if overridden
- `DATABASE_URL` — Neon/Postgres connection string (secret)
- Kafka block (`KAFKA_ENABLED=true` + broker, topics, SASL credentials) only if
  the pipeline is enabled

### Condense

- **Docker is not assumed to be required for Condense custom applications.**
- **No separate Condense Docker image is built.** The single backend image here
  is for local use and Render only. A Condense-specific image is added only if
  the Condense deployment documentation explicitly requires one.

---

## 8. Configuration reference

All runtime configuration is injected via environment variables. Full schema:
[`env_variables.json`](./env_variables.json). Template: [`.env.example`](./.env.example).

```bash
cp .env.example .env
```

| Variable | Purpose | Default |
| --- | --- | --- |
| `HTTP_SERVER_HOST` | Bind address | `0.0.0.0` |
| `HTTP_SERVER_PORT` | Listen port | `8000` |
| `LOG_LEVEL` | Log verbosity | `INFO` |
| `ENVIRONMENT` | Environment name | `development` |
| `CORS_ALLOWED_ORIGINS` | Allowed browser origins | `*` |
| `DATABASE_URL` | Postgres/Neon connection string (secret) | _(unset)_ |
| `DB_POOL_MIN_SIZE` | Minimum DB pool connections | `1` |
| `DB_POOL_MAX_SIZE` | Maximum DB pool connections | `5` |
| `DB_SEED_ON_EMPTY` | Seed demo data into empty DB | `true` |
| `KAFKA_ENABLED` | Turn on the Kafka pipeline | `false` |
| `KAFKA_BROKER_URL` | Broker address | _(unset)_ |
| `KAFKA_INPUT_TOPIC` | Telemetry input topic | `logiscope.telemetry.in` |
| `KAFKA_OUTPUT_TOPIC` | Alerts output topic | `logiscope.alerts.out` |
| `KAFKA_DLQ_TOPIC` | Dead-letter topic | `logiscope.telemetry.dlq` |
| `SHUTDOWN_GRACE_PERIOD_SECONDS` | Graceful shutdown window | `10.0` |

Never commit `.env` or real secrets. `.env` is gitignored; `.env.example` is not.

---

## 9. Tests

Two suites, both without contacting any external dependency:

**`tests/test_main.py`** — service health, configuration and shutdown:

- `/health` happy path and per-dependency reporting (DB/Kafka configured vs not).
- camelCase response contract.
- Fail-fast config errors (Kafka without broker, SASL without credentials,
  invalid log level, out-of-range port).
- Defaults and normalisation (lowercase log level).
- Graceful shutdown (SIGTERM flips the flag, `/health` reports `degraded`).
- Uptime monotonicity.

**`tests/test_api.py`** — the REST API against the in-memory store:

- Vehicles: seeded fleet, camelCase contract.
- Zones: list, create (201 + id), update, delete (204), 404 on missing/repeat,
  422 on invalid payload.
- Alerts: list, acknowledge, resolve, 404 on missing, patch note/assignee.
- Incidents: list, patch status/assignee/notes, 404 on missing, 422 on bad status.
- Routes/deliveries: empty lists.
- Health: frontend fields present; `not_configured` + in-memory store detail.
- `MemoryStore` CRUD lifecycle and alert/incident patching (async).
- Postgres row-mapping helpers (`_camel_to_snake`, `_snake_to_camel`, `_row_to_api`).

**`tests/test_kafka.py`** — the Kafka pipeline with the broker mocked
(`confluent_kafka` injected into `sys.modules`, never imported for real):

- Client config: plaintext vs SASL, consumer auto-commit disabled.
- Handler rules: prolonged stop, GPS quality, stale telemetry, clean event,
  missing vehicleId.
- Producer: successful publish, retry-then-DLQ, publish-before-start.
- Consumer: process + publish, dead-letter invalid JSON, dead-letter missing id.
- Service: no-op when disabled, start/stop lifecycle with fakes.

Run with:

```bash
pytest tests -v
```

---

## 10. Database (Neon/Postgres)

The service runs with or without a database:

- **Unset `DATABASE_URL`** → `MemoryStore`, seeded with demo data. No external
  dependencies.
- **Set `DATABASE_URL`** → `PostgresStore`. On startup the schema is created
  (`CREATE TABLE IF NOT EXISTS`, idempotent) and seeded only when a table is
  empty (`DB_SEED_ON_EMPTY=true`).

To use Neon:

```bash
export DATABASE_URL="postgresql://<user>:<password>@<host>/<db>?sslmode=require"
uvicorn app.main:app --reload --port 8000
curl http://localhost:8000/health   # database: ok, detail: store=PostgresStore
```

Neon requires TLS — keep `sslmode=require` in the DSN. `DATABASE_URL` is a
secret: store it in your platform's secret manager (Render secret env var or
the Condense secret injection). Never commit it or expose it via a `VITE_*`
variable.

Tables: `vehicles`, `zones`, `alerts`, `incidents`, `routes`, `deliveries`.
Variable-shape fields use `jsonb`; timestamps are ISO-8601 text.

---

## 11. Fix — Render startup failure (HTTP 204 response body)

### Symptom

Render's deploy crashed at import time with:

```
AssertionError: Status code 204 must not have a response body
```

### Root cause

`@router.post("/{alert_id}/acknowledge", status_code=status.HTTP_204_NO_CONTENT)`
declared a 204 status but the handler returned `None`, so FastAPI inferred a
JSON response body — illegal for `204 No Content`. FastAPI validates this at
app-build time, so the whole service failed to start.

### Fix (`app/routers/alerts.py`)

- Imported `Response` from `fastapi`.
- `acknowledge_alert` and `resolve_alert` now declare
  `response_class=Response` on the decorator and
  `return Response(status_code=status.HTTP_204_NO_CONTENT)`.
- Return annotation changed `-> None` → `-> Response`.
- Database update and `NotFoundError` business logic unchanged.

### Other 204 endpoints

- `app/routers/zones.py` `delete_zone` already used the correct `Response`
  pattern — no change needed.
- A repo-wide search for `HTTP_204_NO_CONTENT` found no other affected routes.

### Regression tests (`tests/test_api.py`)

- `test_acknowledge_alert_returns_bodyless_204`
- `test_resolve_alert_returns_bodyless_204`
- `test_all_204_routes_declare_no_response_body`

Each asserts `status_code == 204` and `content == b""`, catching this class of
startup crash in CI before deploy.

### Verify locally / in CI

```bash
cd backend
pip install -r requirements.txt -r requirements-dev.txt
python -c "from app.main import create_app; create_app(); print('startup OK')"
pytest tests/test_api.py -v
```

> Note: the live import check could not run in the editing sandbox because PyPI
> is unreachable there; static analysis (`get_errors`) was clean.

### Commit

`fix(alerts): make 204 endpoints return a bodyless Response` — pushed to `main`
(`761d2e7`) to trigger the Render deploy.
