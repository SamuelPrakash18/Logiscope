"""Shared FastAPI dependencies.

The store is attached to ``app.state`` during the lifespan startup and exposed
here so routers can depend on it without importing the concrete backend.
"""

from __future__ import annotations

from fastapi import Request

from .store import Store


def get_store(request: Request) -> Store:
    """Return the active store bound to the running application."""
    store = getattr(request.app.state, "store", None)
    if store is None:  # pragma: no cover - only if lifespan did not run
        raise RuntimeError("store is not initialised; the application lifespan has not started")
    return store
