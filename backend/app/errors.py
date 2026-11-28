"""API error types and FastAPI exception handlers.

The frontend's axios wrapper reads ``error.response.data.message`` (see
``frontend/src/services/api/client.ts``), so every error response this service
produces uses a ``{"message": ...}`` body.
"""

from __future__ import annotations

import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger("logiscope.backend.errors")


class NotFoundError(Exception):
    """Raised when a requested resource does not exist (mapped to 404)."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


def _message_body(message: str, status_code: int) -> dict[str, object]:
    return {"message": message, "statusCode": status_code}


def register_exception_handlers(app: FastAPI) -> None:
    """Attach handlers that emit the frontend's expected error shape."""

    @app.exception_handler(NotFoundError)
    async def _not_found(_request: Request, exc: NotFoundError) -> JSONResponse:
        return JSONResponse(status_code=404, content=_message_body(exc.message, 404))

    @app.exception_handler(StarletteHTTPException)
    async def _http_exception(_request: Request, exc: StarletteHTTPException) -> JSONResponse:
        detail = exc.detail if isinstance(exc.detail, str) else "Request failed"
        return JSONResponse(status_code=exc.status_code, content=_message_body(detail, exc.status_code))

    @app.exception_handler(RequestValidationError)
    async def _validation_error(_request: Request, exc: RequestValidationError) -> JSONResponse:
        # Surface the first field error in a human-readable message.
        errors = exc.errors()
        if errors:
            first = errors[0]
            location = ".".join(str(part) for part in first.get("loc", ()) if part != "body")
            detail = f"{location}: {first.get('msg', 'invalid value')}" if location else first.get("msg", "invalid request")
        else:
            detail = "Invalid request payload"
        return JSONResponse(status_code=422, content=_message_body(detail, 422))

    @app.exception_handler(Exception)
    async def _unhandled(_request: Request, exc: Exception) -> JSONResponse:
        logger.error("unhandled error", extra={"error": str(exc)}, exc_info=True)
        return JSONResponse(
            status_code=500,
            content=_message_body("Internal server error", 500),
        )
