"""OAuth 2.1 helpers for the MCP endpoint (PKCE S256, opaque hashed tokens)."""

import base64
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import re
import secrets
import time
from urllib.parse import urlparse

from fastapi import Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models import OAuthToken, User

ACCESS_TOKEN_TTL = timedelta(hours=1)
REFRESH_TOKEN_TTL = timedelta(days=30)
# Rotation slides the refresh window, but a grant never outlives this from its first authorization.
GRANT_MAX_LIFETIME = timedelta(days=90)
CODE_TTL = timedelta(minutes=2)
SCOPE = "mcp"

CORS_HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id",
    "Access-Control-Expose-Headers": "WWW-Authenticate",
    "Cache-Control": "no-store",
}


def cors_headers(methods: str = "GET, POST, OPTIONS") -> dict[str, str]:
    return {**CORS_HEADERS, "Access-Control-Allow-Methods": methods}


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def public_origin(request: Request) -> str:
    configured = settings.public_url.strip()
    if configured:
        parsed = urlparse(configured)
        if parsed.scheme and parsed.netloc:
            return f"{parsed.scheme}://{parsed.netloc}"
    proto = request.headers.get("x-forwarded-proto", request.url.scheme).split(",")[0].strip()
    host = (
        request.headers.get("x-forwarded-host", "").split(",")[0].strip()
        or request.headers.get("host", "").strip()
        or request.url.netloc
    )
    return f"{proto}://{host}"


def resource_url(request: Request) -> str:
    return f"{public_origin(request)}/api/mcp"


def generate_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def safe_equal(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode("utf-8"), b.encode("utf-8"))


_VERIFIER_RE = re.compile(r"^[A-Za-z0-9\-._~]{43,128}$")
_CHALLENGE_RE = re.compile(r"^[A-Za-z0-9\-_]{43,128}$")


def is_valid_code_challenge(challenge: str) -> bool:
    return bool(_CHALLENGE_RE.fullmatch(challenge or ""))


def verify_pkce_s256(verifier: str, challenge: str) -> bool:
    if not _VERIFIER_RE.fullmatch(verifier or "") or not is_valid_code_challenge(challenge):
        return False
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    computed = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    return safe_equal(computed, challenge)


def is_valid_redirect_uri(uri: str) -> bool:
    try:
        parsed = urlparse(uri)
    except ValueError:
        return False
    # Userinfo lets "https://claude.ai@evil.example/cb" pass for claude.ai on the consent page.
    if parsed.fragment or not parsed.hostname or parsed.username or parsed.password:
        return False
    if parsed.scheme == "https":
        return True
    return parsed.scheme == "http" and parsed.hostname in {"localhost", "127.0.0.1", "::1"}


class RateLimiter:
    """Sliding-window limiter kept in memory (single-process deployment)."""

    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def allow(self, key: str, limit: int, window_seconds: float) -> bool:
        now = time.monotonic()
        hits = self._hits[key]
        while hits and now - hits[0] > window_seconds:
            hits.popleft()
        if len(hits) >= limit:
            return False
        hits.append(now)
        if len(self._hits) > 10_000:
            self._prune(now, window_seconds)
        return True

    def _prune(self, now: float, window_seconds: float) -> None:
        stale = [k for k, h in self._hits.items() if not h or now - h[-1] > window_seconds]
        for key in stale:
            del self._hits[key]


rate_limiter = RateLimiter()


_LOOPBACK = {"127.0.0.1", "::1", "localhost"}


def client_ip(request: Request) -> str:
    """Client IP for rate limiting.

    Forwarding headers are only trusted from a loopback peer (cloudflared on the
    same host); a LAN client talking to the port directly cannot spoof them.
    """
    peer = request.client.host if request.client else "local"
    if peer in _LOOPBACK:
        forwarded = request.headers.get("cf-connecting-ip") or request.headers.get("x-forwarded-for", "")
        return forwarded.split(",")[0].strip() or peer
    return peer


def bearer_token(request: Request) -> str | None:
    header = request.headers.get("authorization", "")
    if not header.lower().startswith("bearer "):
        return None
    token = header[7:].strip()
    return token or None


async def user_for_access_token(db: AsyncSession, token: str) -> User | None:
    now = utcnow()
    row = (
        await db.execute(
            select(OAuthToken, User)
            .join(User, User.id == OAuthToken.user_id)
            .where(OAuthToken.access_token_hash == hash_token(token))
            .where(OAuthToken.revoked_at.is_(None))
            .where(OAuthToken.expires_at > now)
        )
    ).first()
    if row is None:
        return None
    oauth_token, user = row
    if oauth_token.last_used_at is None or now - oauth_token.last_used_at > timedelta(minutes=5):
        oauth_token.last_used_at = now
        await db.commit()
    return user
