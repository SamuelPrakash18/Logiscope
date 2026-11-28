"""Vehicle endpoints.

The fleet is read-only for now: vehicles are produced by telemetry, not by the
control tower. See ``frontend/src/services/api/client.ts`` — ``fleetApi.vehicles``
calls ``GET /vehicles``.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends

from ..dependencies import get_store
from ..schemas import Vehicle
from ..store import Store

router = APIRouter(prefix="/vehicles", tags=["vehicles"])


@router.get("", response_model=list[Vehicle])
async def list_vehicles(store: Store = Depends(get_store)) -> list[Vehicle]:
    """Return every vehicle in the fleet."""
    rows = await store.list_vehicles()
    return [Vehicle.model_validate(row) for row in rows]
