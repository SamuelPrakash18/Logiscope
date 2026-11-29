"""Alert endpoints.

Read, acknowledge, resolve and partial-update — matching
``fleetApi.alerts/acknowledgeAlert/resolveAlert/updateAlert``.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Response, status

from ..dependencies import get_store
from ..errors import NotFoundError
from ..schemas import Alert, AlertPatch
from ..store import Store

router = APIRouter(prefix="/alerts", tags=["alerts"])


@router.get("", response_model=list[Alert])
async def list_alerts(store: Store = Depends(get_store)) -> list[Alert]:
    """Return every alert, newest first."""
    rows = await store.list_alerts()
    return [Alert.model_validate(row) for row in rows]


@router.post(
    "/{alert_id}/acknowledge",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
)
async def acknowledge_alert(alert_id: str, store: Store = Depends(get_store)) -> Response:
    """Mark an alert as acknowledged."""
    updated = await store.set_alert_status(alert_id, "Acknowledged")
    if updated is None:
        raise NotFoundError(f"Alert {alert_id} was not found.")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/{alert_id}/resolve",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
)
async def resolve_alert(alert_id: str, store: Store = Depends(get_store)) -> Response:
    """Mark an alert as resolved."""
    updated = await store.set_alert_status(alert_id, "Resolved")
    if updated is None:
        raise NotFoundError(f"Alert {alert_id} was not found.")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.patch("/{alert_id}", response_model=Alert)
async def update_alert(alert_id: str, payload: AlertPatch, store: Store = Depends(get_store)) -> Alert:
    """Update an alert's note and/or assignee."""
    updated = await store.patch_alert(alert_id, payload.model_dump(by_alias=True, exclude_none=True))
    if updated is None:
        raise NotFoundError(f"Alert {alert_id} was not found.")
    return Alert.model_validate(updated)
