"""OAuth 2.1 authorization server for the MCP endpoint.

Discovery (RFC 8414 / RFC 9728), dynamic client registration (RFC 7591),
authorization code + PKCE S256 and refresh token rotation. The consent page is
the SPA route /oauth/authorize, which uses the regular session cookie.
"""

import base64
from datetime import timedelta
import json
from typing import Literal
from urllib.parse import unquote, urlencode, urlparse

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import delete, exists, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth import get_current_user
from app.database import get_db
from app.models import OAuthClient, OAuthCode, OAuthToken, User
from app.ratelimit import client_network, rate_limiter
from app.services.oauth import (
    ACCESS_TOKEN_TTL,
    CODE_TTL,
    GRANT_MAX_LIFETIME,
    REFRESH_TOKEN_TTL,
    SCOPE,
    cors_headers,
    generate_token,
    is_valid_code_challenge,
    is_valid_redirect_uri,
    public_origin,
    resource_url,
    safe_equal,
    verify_pkce_s256,
)
from app.tokens import hash_token, utcnow

router = APIRouter(tags=["oauth"])

DISCOVERY_CORS = cors_headers("GET, OPTIONS")
POST_CORS = cors_headers("POST, OPTIONS")


def _oauth_error(error: str, description: str, status_code: int = 400) -> JSONResponse:
    return JSONResponse(
        {"error": error, "error_description": description},
        status_code=status_code,
        headers=POST_CORS,
    )


# --- Discovery -------------------------------------------------------------


@router.options("/.well-known/oauth-authorization-server", include_in_schema=False)
@router.options("/.well-known/oauth-protected-resource", include_in_schema=False)
@router.options("/.well-known/oauth-protected-resource/api/mcp", include_in_schema=False)
async def discovery_preflight() -> Response:
    return Response(status_code=204, headers=DISCOVERY_CORS)


@router.get("/.well-known/oauth-authorization-server")
async def authorization_server_metadata(request: Request) -> JSONResponse:
    origin = public_origin(request)
    return JSONResponse(
        {
            "issuer": origin,
            "authorization_endpoint": f"{origin}/oauth/authorize",
            "token_endpoint": f"{origin}/api/oauth/token",
            "registration_endpoint": f"{origin}/api/oauth/register",
            "response_types_supported": ["code"],
            "grant_types_supported": ["authorization_code", "refresh_token"],
            "code_challenge_methods_supported": ["S256"],
            "token_endpoint_auth_methods_supported": [
                "none",
                "client_secret_post",
                "client_secret_basic",
            ],
            "scopes_supported": [SCOPE],
        },
        headers=DISCOVERY_CORS,
    )


@router.get("/.well-known/oauth-protected-resource")
@router.get("/.well-known/oauth-protected-resource/api/mcp")
async def protected_resource_metadata(request: Request) -> JSONResponse:
    return JSONResponse(
        {
            "resource": resource_url(request),
            "authorization_servers": [public_origin(request)],
            "bearer_methods_supported": ["header"],
            "scopes_supported": [SCOPE],
            "resource_name": "Librería Digital",
        },
        headers=DISCOVERY_CORS,
    )


# --- Dynamic client registration ------------------------------------------


class ClientRegistration(BaseModel):
    client_name: str = Field(default="Cliente MCP", min_length=1, max_length=160)
    redirect_uris: list[str] = Field(min_length=1, max_length=10)
    token_endpoint_auth_method: Literal["none", "client_secret_post", "client_secret_basic"] = "none"


@router.options("/api/oauth/register", include_in_schema=False)
@router.options("/api/oauth/token", include_in_schema=False)
async def post_preflight() -> Response:
    return Response(status_code=204, headers=POST_CORS)


@router.post("/api/oauth/register")
async def register_client(request: Request, db: AsyncSession = Depends(get_db)) -> JSONResponse:
    if not rate_limiter.allow(f"oauth-register:{client_network(request)}", 20, 60):
        return _oauth_error("invalid_request", "Demasiadas solicitudes", 429)
    try:
        payload = ClientRegistration.model_validate(await request.json())
    except (ValueError, ValidationError):
        return _oauth_error("invalid_client_metadata", "Metadatos de cliente inválidos")

    uris = [u.strip() for u in payload.redirect_uris]
    if not all(is_valid_redirect_uri(u) for u in uris):
        return _oauth_error(
            "invalid_redirect_uri", "redirect_uri debe ser https o http://localhost sin fragmento"
        )

    # Housekeeping: drop registrations that never completed an authorization within a day.
    stale_before = utcnow() - timedelta(days=1)
    await db.execute(
        delete(OAuthClient).where(
            OAuthClient.created_at < stale_before,
            ~exists().where(OAuthToken.client_id == OAuthClient.client_id),
            ~exists().where(OAuthCode.client_id == OAuthClient.client_id),
        )
    )

    client_id = f"mcp_{generate_token(18)}"
    secret = None if payload.token_endpoint_auth_method == "none" else generate_token(32)
    db.add(
        OAuthClient(
            client_id=client_id,
            client_name=payload.client_name.strip(),
            redirect_uris_json=json.dumps(uris),
            client_secret_hash=hash_token(secret) if secret else None,
            token_endpoint_auth_method=payload.token_endpoint_auth_method,
        )
    )
    await db.commit()

    body = {
        "client_id": client_id,
        "client_id_issued_at": int(utcnow().timestamp()),
        "client_name": payload.client_name.strip(),
        "redirect_uris": uris,
        "token_endpoint_auth_method": payload.token_endpoint_auth_method,
        "grant_types": ["authorization_code", "refresh_token"],
        "response_types": ["code"],
    }
    if secret:
        body |= {"client_secret": secret, "client_secret_expires_at": 0}
    return JSONResponse(body, status_code=201, headers=POST_CORS)


# --- Authorization (consent page backend) ---------------------------------


async def _load_client_for_redirect(db: AsyncSession, client_id: str, redirect_uri: str) -> OAuthClient:
    client = await db.get(OAuthClient, client_id) if client_id else None
    if client is None:
        raise HTTPException(status_code=400, detail="Cliente OAuth desconocido")
    if redirect_uri not in client.redirect_uris:
        raise HTTPException(status_code=400, detail="redirect_uri no registrado para este cliente")
    return client


@router.get("/api/oauth/authorize/validate")
async def validate_authorization_request(
    client_id: str = "",
    redirect_uri: str = "",
    response_type: str = "",
    code_challenge: str = "",
    code_challenge_method: str = "",
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    client = await _load_client_for_redirect(db, client_id, redirect_uri)
    if response_type != "code":
        raise HTTPException(status_code=400, detail="response_type debe ser 'code'")
    if code_challenge_method != "S256" or not is_valid_code_challenge(code_challenge):
        raise HTTPException(status_code=400, detail="Se requiere PKCE con S256")
    parsed = urlparse(redirect_uri)
    return {
        "client_name": client.client_name,
        # hostname (not netloc) so ports/userinfo cannot dress up the destination
        "redirect_host": parsed.hostname,
        "redirect_is_loopback": parsed.hostname in {"localhost", "127.0.0.1", "::1"},
        "scope": SCOPE,
    }


class AuthorizationDecision(BaseModel):
    client_id: str
    redirect_uri: str
    code_challenge: str = ""
    code_challenge_method: str = ""
    state: str | None = None
    scope: str | None = None
    resource: str | None = None
    decision: Literal["allow", "deny"]


@router.post("/api/oauth/authorize")
async def authorize(
    payload: AuthorizationDecision,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    """Issue an authorization code for the logged-in user.

    JSON-only on purpose: a cross-site form post cannot send application/json
    without a CORS preflight, which this endpoint does not answer.
    """
    await _load_client_for_redirect(db, payload.client_id, payload.redirect_uri)

    def redirect(params: dict[str, str]) -> dict[str, str]:
        if payload.state:
            params["state"] = payload.state
        sep = "&" if urlparse(payload.redirect_uri).query else "?"
        return {"redirect_to": f"{payload.redirect_uri}{sep}{urlencode(params)}"}

    if payload.decision != "allow":
        return redirect({"error": "access_denied"})
    if payload.code_challenge_method != "S256" or not is_valid_code_challenge(payload.code_challenge):
        return redirect({"error": "invalid_request", "error_description": "PKCE S256 requerido"})

    # Housekeeping: codes are single-use and short-lived, nothing reads expired ones.
    await db.execute(delete(OAuthCode).where(OAuthCode.expires_at < utcnow() - timedelta(days=1)))

    code = generate_token(32)
    db.add(
        OAuthCode(
            code_hash=hash_token(code),
            client_id=payload.client_id,
            user_id=current_user.id,
            redirect_uri=payload.redirect_uri,
            code_challenge=payload.code_challenge,
            scope=SCOPE,
            resource=(payload.resource or "").strip(),
            expires_at=utcnow() + CODE_TTL,
        )
    )
    await db.commit()
    return redirect({"code": code})


# --- Token endpoint ---------------------------------------------------------


def _client_credentials(request: Request, params: dict[str, str]) -> tuple[str, str]:
    header = request.headers.get("authorization", "")
    if header.lower().startswith("basic "):
        try:
            decoded = base64.b64decode(header[6:].strip()).decode("utf-8")
            cid, _, secret = decoded.partition(":")
            return unquote(cid), unquote(secret)
        except (ValueError, UnicodeDecodeError):
            pass
    return params.get("client_id", "").strip(), params.get("client_secret", "")


def _token_response(access: str, refresh: str) -> JSONResponse:
    return JSONResponse(
        {
            "access_token": access,
            "token_type": "Bearer",
            "expires_in": int(ACCESS_TOKEN_TTL.total_seconds()),
            "refresh_token": refresh,
            "scope": SCOPE,
        },
        headers=POST_CORS,
    )


@router.post("/api/oauth/token")
async def token(request: Request, db: AsyncSession = Depends(get_db)) -> JSONResponse:
    if not rate_limiter.allow(f"oauth-token:{client_network(request)}", 30, 60):
        return _oauth_error("invalid_request", "Demasiadas solicitudes", 429)

    try:
        if request.headers.get("content-type", "").startswith("application/json"):
            raw = await request.json()
            params = {k: v for k, v in raw.items() if isinstance(v, str)} if isinstance(raw, dict) else {}
        else:
            form = await request.form()
            params = {k: v for k, v in form.items() if isinstance(v, str)}
    except ValueError:
        return _oauth_error("invalid_request", "Cuerpo inválido")

    client_id, client_secret = _client_credentials(request, params)
    client = await db.get(OAuthClient, client_id) if client_id else None
    if client is None:
        return _oauth_error("invalid_client", "client_id desconocido", 401)
    if client.client_secret_hash and not (
        client_secret and safe_equal(hash_token(client_secret), client.client_secret_hash)
    ):
        return _oauth_error("invalid_client", "client_secret inválido", 401)

    now = utcnow()
    grant_type = params.get("grant_type", "").strip()

    if grant_type == "authorization_code":
        code = params.get("code", "").strip()
        redirect_uri = params.get("redirect_uri", "").strip()
        verifier = params.get("code_verifier", "").strip()
        if not code or not redirect_uri or not verifier:
            return _oauth_error("invalid_request", "Faltan code, redirect_uri o code_verifier")

        code_hash = hash_token(code)
        auth_code = await db.get(OAuthCode, code_hash)
        if auth_code is None or auth_code.client_id != client_id:
            return _oauth_error("invalid_grant", "Código de autorización inválido o expirado")
        if auth_code.used_at is not None:
            # Replayed code: revoke whatever it already minted (RFC 6749 §4.1.2).
            await db.execute(
                update(OAuthToken)
                .where(OAuthToken.auth_code_hash == code_hash, OAuthToken.revoked_at.is_(None))
                .values(revoked_at=now)
            )
            await db.commit()
            return _oauth_error("invalid_grant", "Código de autorización inválido o expirado")
        if auth_code.expires_at <= now or auth_code.redirect_uri != redirect_uri:
            return _oauth_error("invalid_grant", "Código de autorización inválido o expirado")

        # Claim the code atomically; a concurrent request with the same code loses here.
        # It is burned before PKCE so a wrong verifier also consumes it.
        claimed = await db.execute(
            update(OAuthCode)
            .where(OAuthCode.code_hash == code_hash, OAuthCode.used_at.is_(None))
            .values(used_at=now)
        )
        if claimed.rowcount != 1 or not verify_pkce_s256(verifier, auth_code.code_challenge):
            await db.commit()
            return _oauth_error("invalid_grant", "Código inválido o verificación PKCE fallida")

        access, refresh = generate_token(32), generate_token(32)
        db.add(
            OAuthToken(
                client_id=client_id,
                user_id=auth_code.user_id,
                access_token_hash=hash_token(access),
                refresh_token_hash=hash_token(refresh),
                auth_code_hash=code_hash,
                scope=auth_code.scope,
                resource=auth_code.resource,
                expires_at=now + ACCESS_TOKEN_TTL,
                refresh_expires_at=now + REFRESH_TOKEN_TTL,
            )
        )
        await db.commit()
        return _token_response(access, refresh)

    if grant_type == "refresh_token":
        refresh_token = params.get("refresh_token", "").strip()
        if not refresh_token:
            return _oauth_error("invalid_request", "Falta refresh_token")
        presented = hash_token(refresh_token)
        reused = (
            await db.execute(select(OAuthToken).where(OAuthToken.previous_refresh_hash == presented))
        ).scalar_one_or_none()
        if reused is not None:
            # An already-rotated refresh token came back: someone else holds the chain.
            if reused.revoked_at is None:
                reused.revoked_at = now
                await db.commit()
            return _oauth_error("invalid_grant", "refresh_token reutilizado; acceso revocado")

        existing = (
            await db.execute(select(OAuthToken).where(OAuthToken.refresh_token_hash == presented))
        ).scalar_one_or_none()
        if (
            existing is None
            or existing.client_id != client_id
            or existing.revoked_at is not None
            or existing.refresh_expires_at <= now
        ):
            return _oauth_error("invalid_grant", "refresh_token inválido o expirado")

        access, refresh = generate_token(32), generate_token(32)
        grant_deadline = (existing.created_at or now) + GRANT_MAX_LIFETIME
        rotated = await db.execute(
            update(OAuthToken)
            .where(OAuthToken.id == existing.id, OAuthToken.refresh_token_hash == presented)
            .values(
                access_token_hash=hash_token(access),
                refresh_token_hash=hash_token(refresh),
                previous_refresh_hash=presented,
                expires_at=now + ACCESS_TOKEN_TTL,
                refresh_expires_at=min(now + REFRESH_TOKEN_TTL, grant_deadline),
            )
        )
        await db.commit()
        if rotated.rowcount != 1:
            return _oauth_error("invalid_grant", "refresh_token ya utilizado")
        return _token_response(access, refresh)

    return _oauth_error("unsupported_grant_type", "grant_type no soportado")


# --- Connections management (Settings page) --------------------------------


@router.get("/api/oauth/connections")
async def list_connections(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[dict]:
    stmt = (
        select(OAuthToken, User.display_name)
        .join(User, User.id == OAuthToken.user_id)
        .options(selectinload(OAuthToken.client))
        .where(OAuthToken.revoked_at.is_(None))
        .where(OAuthToken.refresh_expires_at > utcnow())
        .order_by(OAuthToken.created_at.desc())
    )
    if current_user.role != "admin":
        stmt = stmt.where(OAuthToken.user_id == current_user.id)
    rows = (await db.execute(stmt)).all()
    return [
        {
            "id": tok.id,
            "client_name": tok.client.client_name,
            "user_name": user_name,
            "is_mine": tok.user_id == current_user.id,
            "created_at": tok.created_at.isoformat() if tok.created_at else None,
            "last_used_at": tok.last_used_at.isoformat() if tok.last_used_at else None,
        }
        for tok, user_name in rows
    ]


@router.delete("/api/oauth/connections/{token_id}", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_connection(
    token_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    tok = await db.get(OAuthToken, token_id)
    if tok is None or (current_user.role != "admin" and tok.user_id != current_user.id):
        raise HTTPException(status_code=404, detail="Conexión no encontrada")
    if tok.revoked_at is None:
        tok.revoked_at = utcnow()
        await db.commit()
