# LOGISCOPE  frontend

Responsive fleet operations control tower built with React, TypeScript and Vite. This repository contains the frontend and a stateless FastAPI backend (`backend/`). See `backend/README.md` for backend and Docker documentation.

## Architecture

- `src/main.tsx` composes React Router, TanStack Query, and the global notification provider; `src/App.tsx` contains route-aware page components and shared page primitives.
- `src/components/notifications` owns the central toast provider; `src/components/dialogs` contains the accessible destructive-action confirmation dialog.
- `src/types` defines optional telemetry and feature-capability models. UI sections hide metrics when a capability is unavailable.
- `src/mocks` contains deterministic, explicitly labelled demo data.
- `src/services/api` is the typed boundary for mock and future API data. Axios uses a 12-second timeout; query failures are deduplicated into the global toast system while mutation failures show inline error feedback and a toast.
- Map, chart, form and notification interfaces are composed from Leaflet, Recharts, React Hook Form/Zod, and Radix UI primitives styled in `src/app.css`.

## Run locally

```sh
npm ci
npm run dev
npm test
npm run build
npm run preview
```

The default is mock mode. Copy `.env.example` to `.env.local` to override settings. Set `VITE_DATA_MODE=api` and `VITE_API_BASE_URL` to use the future FastAPI service. API paths are kept in `src/services/api/client.ts`; align these with the deployed backend contract before switching modes. The frontend intentionally does not contain a database connection string or Neon credentials.

All map positions and operational records in mock mode are sample data, not live telemetry. The System Health page always distinguishes the disconnected demo pipeline from measured service health. No WebSocket URL is assumed; a future integration must provide an explicit endpoint.

## Render deployment

The repository-root `render.yaml` builds `frontend/` as a Render Static Site and rewrites deep links to `index.html` for React Router. Publish directory: `frontend/dist`. Start in mock mode. Configure the API URL as a public `VITE_API_BASE_URL` only after deploying the backend. Vite variables are bundled into the browser: never put credentials, Neon connection strings, or other secrets in `VITE_*` variables. Keep Neon access in the backend.

When `VITE_DATA_MODE=api`, active data queries refresh in the background every 30 seconds while the browser tab is visible. Mock mode does not poll or pretend its sample data is live. Existing page-level refresh actions remain available.

## Current feature capabilities

Fleet, geofence, alert, incident, map, analytics, system health and preference views are implemented with usable demo data. Routes/deliveries deliberately show an unavailable state until actual route data is supplied. Authentication is a demo entry point only; no credential is sent or persisted.

## Backend

The FastAPI service lives in `backend/`. It is stateless, environment-driven and exposes the REST API the frontend calls (`/vehicles`, `/zones`, `/alerts`, `/incidents`, `/routes`, `/deliveries`, `/health`), matching `frontend/src/types/models.ts`. Data is in-memory by default; set `DATABASE_URL` to persist to Postgres/Neon.

```sh
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
uvicorn app.main:app --reload --port 8000
curl http://localhost:8000/health
```

To use Neon, set `DATABASE_URL` (with `sslmode=require`) before starting; the schema is created automatically and seeded when empty. See `backend/README.md` for details.

**Docker is optional** — plain Python/`uvicorn` is the default for local development. To build and run the backend image (only if you want a container):

```sh
docker build -t logiscope-backend ./backend
docker run --env-file backend/.env -p 8000:8000 logiscope-backend
curl http://localhost:8000/health
docker rm -f logiscope-backend-run
```

Render deploys the backend as a Web Service (native Python runtime by default; Docker runtime optional). Full details, including how to select the Docker runtime and configure environment variables, are in `backend/README.md`. No separate Condense Docker image is built unless the Condense deployment documentation explicitly requires one.
