"""Incident endpoints.

Read and partial-update — matching ``fleetApi.incidents/updateIncident``.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends

from ..dependencies import get_store
from ..errors import NotFoundError
from ..schemas import Incident, IncidentPatch
from ..store import Store

router = APIRouter(prefix="/incidents", tags=["incidents"])


@router.get("", response_model=list[Incident])
async def list_incidents(store: Store = Depends(get_store)) -> list[Incident]:
    """Return every incident, newest first."""
    rows = await store.list_incidents()
    return [Incident.model_validate(row) for row in rows]


@router.patch("/{incident_id}", response_model=Incident)
async def update_incident(
    incident_id: str,
    payload: IncidentPatch,
    store: Store = Depends(get_store),
) -> Incident:
    """Update an incident's assignee, notes and/or status."""
    updated = await store.patch_incident(
        incident_id, payload.model_dump(by_alias=True, exclude_none=True)
    )
    if updated is None:
        raise NotFoundError(f"Incident {incident_id} was not found.")
    return Incident.model_validate(updated)
