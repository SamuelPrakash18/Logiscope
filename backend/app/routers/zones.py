"""Zone (geofence) endpoints.

Full CRUD, matching ``fleetApi.zones/createZone/updateZone/deleteZone`` in
``frontend/src/services/api/client.ts``.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Response, status

from ..dependencies import get_store
from ..errors import NotFoundError
from ..schemas import Zone, ZoneCreate
from ..store import Store

router = APIRouter(prefix="/zones", tags=["zones"])


@router.get("", response_model=list[Zone])
async def list_zones(store: Store = Depends(get_store)) -> list[Zone]:
    """Return every configured geofence zone."""
    rows = await store.list_zones()
    return [Zone.model_validate(row) for row in rows]


@router.post("", response_model=Zone, status_code=status.HTTP_201_CREATED)
async def create_zone(payload: ZoneCreate, store: Store = Depends(get_store)) -> Zone:
    """Create a new zone and return it with its server-assigned id."""
    created = await store.create_zone(payload.model_dump(by_alias=True, exclude_none=True))
    return Zone.model_validate(created)


@router.put("/{zone_id}", response_model=Zone)
async def update_zone(zone_id: str, payload: ZoneCreate, store: Store = Depends(get_store)) -> Zone:
    """Replace an existing zone."""
    updated = await store.update_zone(zone_id, payload.model_dump(by_alias=True, exclude_none=True))
    if updated is None:
        raise NotFoundError(f"Zone {zone_id} was not found.")
    return Zone.model_validate(updated)


@router.delete("/{zone_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_zone(zone_id: str, store: Store = Depends(get_store)) -> Response:
    """Delete a zone."""
    deleted = await store.delete_zone(zone_id)
    if not deleted:
        raise NotFoundError(f"Zone {zone_id} was not found.")
    return Response(status_code=status.HTTP_204_NO_CONTENT)
