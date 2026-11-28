# Logiscope Backend

Stateless FastAPI service for the Logiscope fleet-operations control tower.
It exposes the REST API the frontend already calls — vehicles, zones, alerts,
incidents, routes, deliveries and `/health` — matching the contract in
`frontend/src/types/models.ts`.

Data is served from an in-memory store by default (seeded with the same demo
dataset the frontend uses in mock mode). Set `DATABASE_URL` to persist to
**Postgres/Neon** instead — no code change required.

**Docker is optional.** The service runs equally well on Render's native
Python runtime, in a plain `uvicorn` process, or inside a container. Docker is
a *convenience* for local parity and for teams that prefer the Docker runtime
on Render — it is not required for local Python development. The `Dockerfile`
and `docker` commands below are there *just in case*; you can ignore them
entirely.

---

## Contents

- [Project layout](#project-layout)
- [API endpoints](#api-endpoints)
- [Run locally without Docker](#run-locally-without-docker)
- [Configuration](#configuration)
- [Database (Neon/Postgres)](#database-neonpostgres)
- [Kafka pipeline (optional)](#kafka-pipeline-optional)
- [Docker testing (optional)](#docker-testing-optional)
- [Render deployment](#render-deployment)
- [Condense notes](#condense-notes)
- [Graceful shutdown](#graceful-shutdown)

---

## Project layout

```
backend/
├── app/
│   ├── __init__.py          package + version
│   ├── config.py            env-driven Settings, fail-fast validation
│   ├── logging_config.py    structured JSON logging
│   ├── db.py                Postgres/Neon layer (optional)
│   ├── store.py             data access: memory + Postgres backends
│   ├── seed.py              deterministic demo dataset
│   ├── errors.py            JSON error handlers ({message})
│   ├── dependencies.py      shared FastAPI dependencies
│   ├── kafka/               telemetry consumer + alert producer (optional)
│   │   ├── client.py        env -> confluent_kafka config
│   │   ├── handler.py       telemetry rules -> alerts
│   │   ├── producer.py      retry + backoff + DLQ
│   │   ├── consumer.py      poll loop, manual offsets, DLQ
│   │   └── service.py       pipeline lifecycle
│   ├── main.py              FastAPI app, lifespan, SIGTERM, /health
│   ├── schemas.py           Pydantic models mirroring the frontend contract
│   └── routers/             vehicles, zones, alerts, incidents, routes
├── tests/                   pytest suite
├── pytest.ini               pytest configuration
├── Dockerfile               multi-stage image (optional)
├── .dockerignore
├── .env.example             copy to .env
├── env_variables.json       env schema for the Condense platform
├── requirements.txt         runtime dependencies
└── requirements-dev.txt     test/lint tooling
```

---

## API endpoints

All endpoints use the frontend's camelCase contract. Errors return
`{"message": "...", "statusCode": N}` — the shape `client.ts` reads.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Liveness/readiness probe + pipeline status |
| `GET` | `/vehicles` | List the fleet |
| `GET` | `/zones` | List geofence zones |
| `POST` | `/zones` | Create a zone (201, server-assigned id) |
| `PUT` | `/zones/{id}` | Replace a zone |
| `DELETE` | `/zones/{id}` | Delete a zone (204) |
| `GET` | `/alerts` | List alerts |
| `POST` | `/alerts/{id}/acknowledge` | Mark an alert acknowledged (204) |
| `POST` | `/alerts/{id}/resolve` | Mark an alert resolved (204) |
| `PATCH` | `/alerts/{id}` | Update note / assignee |
| `GET` | `/incidents` | List incidents |
| `PATCH` | `/incidents/{id}` | Update assignee / notes / status |
| `GET` | `/routes` | List routes (empty until route data exists) |
| `GET` | `/deliveries` | List deliveries (empty until data exists) |

Interactive docs are served at `/docs` (Swagger UI) and `/redoc`.

---

## Run locally without Docker

Docker is **not** required for ordinary local development:

```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

Then check the probe:

```bash
curl http://localhost:8000/health
```

Run the tests:

```bash
pytest tests -v
```

---

## Configuration

All runtime configuration is injected through environment variables — nothing
is hardcoded. See [`env_variables.json`](./env_variables.json) for the full
schema and [`.env.example`](./.env.example) for a ready-to-copy template.

```bash
cp .env.example .env
```

Key variables:

| Variable | Purpose | Default |
| --- | --- | --- |
| `HTTP_SERVER_HOST` | Bind address | `0.0.0.0` |
| `HTTP_SERVER_PORT` | Listen port | `8000` |
| `LOG_LEVEL` | Log verbosity | `INFO` |
| `ENVIRONMENT` | Environment name | `development` |
| `CORS_ALLOWED_ORIGINS` | Allowed browser origins (comma-separated or `*`) | `*` |
| `DATABASE_URL` | Postgres/Neon connection string (secret) | _(unset)_ |
| `DB_POOL_MIN_SIZE` | Minimum DB pool connections | `1` |
| `DB_POOL_MAX_SIZE` | Maximum DB pool connections | `5` |
| `DB_SEED_ON_EMPTY` | Seed demo data into an empty database | `true` |
| `KAFKA_ENABLED` | Turn on the Kafka pipeline | `false` |
| `KAFKA_BROKER_URL` | Broker address | _(unset)_ |
| `KAFKA_INPUT_TOPIC` | Telemetry input topic | `logiscope.telemetry.in` |
| `KAFKA_OUTPUT_TOPIC` | Alerts output topic | `logiscope.alerts.out` |
| `KAFKA_DLQ_TOPIC` | Dead-letter topic | `logiscope.telemetry.dlq` |
| `SHUTDOWN_GRACE_PERIOD_SECONDS` | Graceful shutdown window | `10.0` |

**Fail-fast:** the service validates configuration at startup. If
`KAFKA_ENABLED=true` but a broker URL, topic or SASL credential is missing, it
refuses to start and logs a clear error. When Kafka and the database are
unconfigured the service still starts and `/health` reports them as
`not_configured`.

Never commit `.env` or real secrets. `.env` is gitignored; `.env.example`
is not.

---

## Database (Neon/Postgres)

The service is **database-optional**:

- **`DATABASE_URL` unset** (default) → an in-memory store seeded with demo
  data. Zero external dependencies; ideal for local development and demos.
- **`DATABASE_URL` set** → the Postgres/Neon store. Tables are created on
  startup (`CREATE TABLE IF NOT EXISTS`, idempotent) and the demo dataset is
  seeded only when a table is empty (`DB_SEED_ON_EMPTY=true`).

Switching backends is a configuration change, not a code change — routers
depend only on a small store interface.

### Using Neon

1. Create a project/database at [neon.tech](https://neon.tech) and copy the
   connection string (it includes `sslmode=require`, which Neon needs).
2. Set `DATABASE_URL` to that string:

   ```bash
   export DATABASE_URL="postgresql://<user>:<password>@<host>/<db>?sslmode=require"
   ```

3. Start the service. On first boot it creates the schema and seeds the demo
   rows:

   ```bash
   uvicorn app.main:app --reload --port 8000
   curl http://localhost:8000/health   # database: ok, detail: store=PostgresStore
   ```

**Security:** `DATABASE_URL` is a secret. Keep it in your platform's secret
store (Render → Environment Variables marked secret, or the Condense platform's
secret injection). Never commit it or put it in a `VITE_*` frontend variable.

**Schema:** `vehicles`, `zones`, `alerts`, `incidents`, `routes`, `deliveries`.
Variable-shape fields (coordinates, boundaries, trigger conditions, paths) use
`jsonb`. All timestamps are stored as ISO-8601 text, matching the frontend
contract.

---

## Kafka pipeline (optional)

The telemetry → alert pipeline is **off by default** and only runs when
`KAFKA_ENABLED=true`. When disabled the service boots with no Kafka dependency
(the client library is imported lazily).

**Flow:** consume `KAFKA_INPUT_TOPIC` (telemetry) → apply rules in
`app/kafka/handler.py` → produce alerts to `KAFKA_OUTPUT_TOPIC`. Failed
messages are routed to `KAFKA_DLQ_TOPIC`.

**Delivery semantics:** **at-least-once**. Offsets are committed manually
*after* a message is processed (or dead-lettered), so a crash between
processing and commit redelivers rather than drops. The producer is idempotent
(`acks=all`) and retries with exponential backoff before dead-lettering.

**Components** (`app/kafka/`):

| File | Role |
| --- | --- |
| `client.py` | Builds `confluent_kafka` config from `Settings` (single place env → client options) |
| `handler.py` | Pure telemetry rules → alerts (unit-testable, no broker) |
| `producer.py` | `AlertProducer`: retry + exponential backoff + DLQ |
| `consumer.py` | `TelemetryConsumer`: poll loop, manual commit, DLQ |
| `service.py` | `KafkaService`: lifecycle wired into the app lifespan |

**Enabling it locally** (against a plaintext broker; credentials deferred):

```bash
export KAFKA_ENABLED=true
export KAFKA_BROKER_URL=localhost:9092
export KAFKA_SECURITY_PROTOCOL=PLAINTEXT   # no SASL creds needed
uvicorn app.main:app --reload --port 8000
```

For a SASL broker, set `KAFKA_SECURITY_PROTOCOL=SASL_PLAINTEXT` (or `SASL_SSL`)
plus `KAFKA_SASL_USERNAME` / `KAFKA_SASL_PASSWORD`. When SASL is selected the
service **fails fast** at startup if the credentials are missing — the
credentials themselves are supplied by your secret store at runtime.

`/health` reports the live pipeline state: `kafka` is `ok` while the consumer
is running, `degraded` if enabled but not running, `not_configured` when
disabled.

---

## Docker testing (optional)

> **Optional.** Docker is not required to run this service — use the plain
> `uvicorn` flow above. These instructions exist only for teams that prefer a
> container locally or the Docker runtime on Render.

The image is defined in [`Dockerfile`](./Dockerfile). It is a two-stage build
(`python:3.12-slim`) that installs wheels in a builder stage, runs as a
non-root user (`appuser`, uid 10001), and ships a `HEALTHCHECK` against
`/health`.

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
# .env is gitignored; keep it out of the image (see .dockerignore).
docker run --env-file backend/.env -p 8000:8000 logiscope-backend
```

For a one-off secret that should not be written to disk, pass it inline
(without echoing it) or use your platform's secret store:

```bash
docker run --env-file backend/.env \
  -e DATABASE_URL="$DATABASE_URL" \
  -p 8000:8000 logiscope-backend
```

Do **not** bake secrets into the image with `ENV`/`ARG` — anything in the
image is readable by anyone who can pull it.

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
# Stop (sends SIGTERM, triggering graceful shutdown) and remove in one step:
docker rm -f logiscope-backend-run

# Or run detached with a name first:
#   docker run -d --name logiscope-backend-run --env-file backend/.env -p 8000:8000 logiscope-backend
docker stop logiscope-backend-run && docker rm logiscope-backend-run
```

Remove the image when finished:

```bash
docker rmi logiscope-backend
```

> **Build/run status:** see [`walkthrough.md`](./walkthrough.md) for the
> build/run result recorded on this machine. In the current session the build
> and run could **not** be executed (no Docker CLI/daemon and no PyPI network
> access); the walkthrough documents the exact commands to run and the honest
> status table to update once a suitable environment is available.

---

## Render deployment

`render.yaml` at the repository root declares the frontend. The backend can be
added as a **Render Web Service** using either runtime:

### Option A — Native Python runtime (default, no Docker)

- **Root directory:** `backend`
- **Build command:** `pip install -r requirements.txt`
- **Start command:** `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
- **Health check path:** `/health`

This is the simplest option and needs no Docker.

### Option B — Docker runtime

If you prefer to ship the image, select the Docker runtime for the Web Service:

1. Create a **Web Service** and point it at this repository.
2. Set **Root directory** to `backend` (or set **Dockerfile path** to
   `backend/Dockerfile` if the root stays at the repo root).
3. Under **Language / Runtime**, choose **Docker**. Render builds the
   `Dockerfile` automatically and ignores the native build/start commands.
4. Render injects `PORT`; the image already binds `$HTTP_SERVER_HOST` and
   `$HTTP_SERVER_PORT`, so set `HTTP_SERVER_PORT` to the same value as `PORT`
   if you override it (Render defaults to `10000`).

### Environment variables on Render

Add these under **Environment → Environment Variables** (mark secrets as
secret so they are not shown in the dashboard):

- `ENVIRONMENT=production`
- `LOG_LEVEL=INFO`
- `HTTP_SERVER_PORT` — match Render's `PORT` if you override it
- `DATABASE_URL` — your Neon/Postgres connection string (secret)
- Kafka block (`KAFKA_ENABLED=true` plus broker, topics and SASL credentials)
  only if the pipeline is enabled

Render injects `PORT` automatically. The image reads `HTTP_SERVER_PORT`; when
deploying on Render's Docker runtime set `HTTP_SERVER_PORT` to match, or keep
the default `8000` and let Render route to it.

---

## Condense notes

- **Docker is not assumed to be required for Condense custom applications.**
  Do not add a Condense-specific Dockerfile or image unless the Condense
  deployment documentation explicitly requires one. This repository ships a
  single backend image intended for local use and Render; there is no separate
  Condense image.
- The service is stateless and container-friendly: all configuration comes
  from environment variables (validated against `env_variables.json`), no state
  is written to local disk, and it shuts down gracefully on `SIGTERM`.

---

## Graceful shutdown

On `SIGTERM`/`SIGINT` the service:

1. Stops accepting new work (the signal handler flips a flag; Uvicorn stops
   accepting connections).
2. Marks `/health` as `degraded` so load balancers drain it.
3. Releases resources in the FastAPI `lifespan` shutdown phase (Kafka
   consumer/producer and DB pool as those integrations land).
4. Exits within `SHUTDOWN_GRACE_PERIOD_SECONDS`.

The Dockerfile uses exec form (`exec uvicorn ...`) so Uvicorn receives the
signal directly as PID 1 rather than a wrapping shell.
