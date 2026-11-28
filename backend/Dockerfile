# syntax=docker/dockerfile:1
#
# Logiscope backend — OPTIONAL container image.
#
# Docker is NOT required to run this service. The primary, supported path is a
# plain Python process (Render's native Python runtime or `uvicorn` locally).
# This image exists only as a convenience for local parity and for teams that
# prefer the Docker runtime on Render. Ignore it entirely if you don't need it.
#
# Multi-stage build keeps the runtime image free of compilers and caches.
# Final image runs as a non-root user and listens on $HTTP_SERVER_PORT.

# ---- Stage 1: build wheels -------------------------------------------------
FROM python:3.12-slim AS builder

ENV PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /build

# Build tooling only; never copied into the runtime image.
RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt ./
RUN pip wheel --wheel-dir /wheels -r requirements.txt

# ---- Stage 2: runtime ------------------------------------------------------
FROM python:3.12-slim AS runtime

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1 \
    HTTP_SERVER_HOST=0.0.0.0 \
    HTTP_SERVER_PORT=8000

WORKDIR /app

# Install the pre-built wheels (no compiler needed at runtime).
COPY --from=builder /wheels /wheels
COPY requirements.txt ./
RUN pip install --no-index --find-links=/wheels -r requirements.txt \
    && rm -rf /wheels

# Application code.
COPY app ./app

# Non-root user. Owns nothing it should not; the service keeps no local state.
RUN useradd --create-home --uid 10001 appuser \
    && chown -R appuser:appuser /app
USER appuser

EXPOSE 8000

# Healthcheck hits the same endpoint Render/condense probes use.
# Uses Python (always present) rather than curl, keeping the image minimal.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD python -c "import os,urllib.request; urllib.request.urlopen(f\"http://127.0.0.1:{os.environ.get('HTTP_SERVER_PORT','8000')}/health\").read()" || exit 1

# Exec form so SIGTERM reaches uvicorn directly (PID 1) for graceful shutdown.
CMD ["sh", "-c", "exec uvicorn app.main:app --host \"$HTTP_SERVER_HOST\" --port \"$HTTP_SERVER_PORT\" --no-access-log"]
