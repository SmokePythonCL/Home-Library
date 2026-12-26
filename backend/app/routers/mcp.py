"""Stateless MCP server over Streamable HTTP (JSON responses only), OAuth-protected."""

from typing import Any

from fastapi import APIRouter, Depends, Request, Response
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.mcp.tools import TOOLS, call_tool
from app.models import User
from app.ratelimit import client_network, rate_limiter
from app.services.oauth import (
    bearer_token,
    cors_headers,
    public_origin,
    user_for_access_token,
)

router = APIRouter(tags=["mcp"])

MCP_CORS = cors_headers("GET, POST, OPTIONS")
SUPPORTED_PROTOCOL_VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
FALLBACK_PROTOCOL_VERSION = "2025-06-18"
INSTRUCTIONS = (
    "Biblioteca física de un hogar. Usa search_books para encontrar libros (acepta fragmentos y "
    "sin tildes) y get_book para ver ejemplares e IDs antes de prestar o mover. Los préstamos y "
    "la lectura quedan a nombre del usuario que autorizó esta conexión. No hay herramientas de borrado."
)


def _unauthorized(request: Request) -> JSONResponse:
    origin = public_origin(request)
    return JSONResponse(
        {"error": "unauthorized", "error_description": "Se requiere un token OAuth válido"},
        status_code=401,
        headers={
            **MCP_CORS,
            "WWW-Authenticate": (
                f'Bearer resource_metadata="{origin}/.well-known/oauth-protected-resource"'
            ),
        },
    )


def _error(rpc_id: Any, code: int, message: str) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": rpc_id, "error": {"code": code, "message": message}}


async def _handle(message: Any, db: AsyncSession, user: User) -> dict[str, Any] | None:
    if not isinstance(message, dict):
        return _error(None, -32600, "Invalid Request")
    rpc_id = message.get("id") if isinstance(message.get("id"), (str, int)) else None
    method = message.get("method")
    if message.get("jsonrpc") != "2.0" or not isinstance(method, str):
        return _error(rpc_id, -32600, "Invalid JSON-RPC 2.0 request")
    if "id" not in message or method.startswith("notifications/"):
        return None  # notification: no response

    params = message.get("params") if isinstance(message.get("params"), dict) else {}

    if method == "initialize":
        requested = params.get("protocolVersion")
        version = requested if requested in SUPPORTED_PROTOCOL_VERSIONS else FALLBACK_PROTOCOL_VERSION
        return {
            "jsonrpc": "2.0",
            "id": rpc_id,
            "result": {
                "protocolVersion": version,
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": "home-library", "title": settings.app_name, "version": "1.0.0"},
                "instructions": INSTRUCTIONS,
            },
        }
    if method == "ping":
        return {"jsonrpc": "2.0", "id": rpc_id, "result": {}}
    if method == "tools/list":
        return {
            "jsonrpc": "2.0",
            "id": rpc_id,
            "result": {"tools": [t.definition() for t in TOOLS.values()]},
        }
    if method == "tools/call":
        name = params.get("name")
        if not isinstance(name, str) or not name:
            return _error(rpc_id, -32602, "Missing tool name")
        arguments = params.get("arguments") if isinstance(params.get("arguments"), dict) else {}
        result = await call_tool(name, arguments, db, user)
        return {"jsonrpc": "2.0", "id": rpc_id, "result": result}
    return _error(rpc_id, -32601, f"Method not found: {method}")


@router.options("/api/mcp", include_in_schema=False)
async def mcp_preflight() -> Response:
    return Response(status_code=204, headers=MCP_CORS)


@router.get("/api/mcp", include_in_schema=False)
async def mcp_get(request: Request, db: AsyncSession = Depends(get_db)) -> Response:
    token = bearer_token(request)
    if not token or await user_for_access_token(db, token) is None:
        return _unauthorized(request)
    # No server-initiated stream: this server only answers POSTed JSON-RPC.
    return JSONResponse(
        {"error": "Use POST para MCP Streamable HTTP"},
        status_code=405,
        headers={**MCP_CORS, "Allow": "POST, OPTIONS"},
    )


@router.post("/api/mcp")
async def mcp_post(request: Request, db: AsyncSession = Depends(get_db)) -> Response:
    token = bearer_token(request)
    user = await user_for_access_token(db, token) if token else None
    if user is None:
        return _unauthorized(request)
    if not rate_limiter.allow(f"mcp:{user.id}:{client_network(request)}", 120, 60):
        return JSONResponse({"error": "Demasiadas solicitudes"}, status_code=429, headers=MCP_CORS)

    try:
        body = await request.json()
    except ValueError:
        return JSONResponse(_error(None, -32700, "Parse error"), status_code=400, headers=MCP_CORS)

    if isinstance(body, list):
        if not body:
            return JSONResponse(_error(None, -32600, "Empty batch"), headers=MCP_CORS)
        responses = [r for r in [await _handle(m, db, user) for m in body] if r is not None]
        payload: Any = responses or None
    else:
        payload = await _handle(body, db, user)

    if payload is None:
        return Response(status_code=202, headers=MCP_CORS)
    return JSONResponse(payload, headers=MCP_CORS)
