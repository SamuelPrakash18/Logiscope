"""Route and delivery endpoints.

Read-only. Both lists are empty until real route data is supplied, which is
exactly the state the frontend expects (it shows an "unavailable" state for
routes/deliveries in mock mode too).
"""

from __future__ import annotations

from fastapi import APIRouter, Depends

from ..dependencies import get_store
from ..schemas import Delivery, RouteRecord
from ..store import Store

router = APIRouter(tags=["routes"])


@router.get("/routes", response_model=list[RouteRecord])
async def list_routes(store: Store = Depends(get_store)) -> list[RouteRecord]:
    """Return planned/active routes."""
    rows = await store.list_routes()
    return [RouteRecord.model_validate(row) for row in rows]


@router.get("/deliveries", response_model=list[Delivery])
async def list_deliveries(store: Store = Depends(get_store)) -> list[Delivery]:
    """Return delivery records."""
    rows = await store.list_deliveries()
    return [Delivery.model_validate(row) for row in rows]
