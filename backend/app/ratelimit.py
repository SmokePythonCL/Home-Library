"""In-memory rate limiting and client identification (the app runs as one process)."""

from collections import deque
import ipaddress
import time

from fastapi import HTTPException, Request, status

ATTEMPT_LIMIT = 10
ATTEMPT_WINDOW = 15 * 60
_MAX_KEYS = 10_000


class RateLimiter:
    """Sliding window of hits per key."""

    def __init__(self) -> None:
        self._hits: dict[str, tuple[float, deque[float]]] = {}

    def _recent(self, key: str, window_seconds: float, now: float) -> deque[float]:
        hits = self._hits.get(key, (window_seconds, deque()))[1]
        while hits and now - hits[0] > window_seconds:
            hits.popleft()
        return hits

    def blocked(self, key: str, limit: int, window_seconds: float) -> bool:
        """Whether the key is over the limit, without counting a hit."""
        return len(self._recent(key, window_seconds, time.monotonic())) >= limit

    def allow(self, key: str, limit: int, window_seconds: float) -> bool:
        """Count a hit, unless the key is already at the limit."""
        now = time.monotonic()
        hits = self._recent(key, window_seconds, now)
        if len(hits) >= limit:
            return False
        hits.append(now)
        self._hits[key] = (window_seconds, hits)
        if len(self._hits) > _MAX_KEYS:
            self._prune(now)
        return True

    def forget(self, key: str) -> None:
        self._hits.pop(key, None)

    def reset(self) -> None:
        self._hits.clear()

    def _prune(self, now: float) -> None:
        stale = [k for k, (window, hits) in self._hits.items() if not hits or now - hits[-1] > window]
        for key in stale:
            del self._hits[key]


rate_limiter = RateLimiter()


def require_attempt(key: str) -> None:
    """Count a credential attempt before checking it; 429 when there were too many.

    Counting first keeps parallel requests from all slipping past the limit. Call
    `rate_limiter.forget(key)` when the credential turns out to be right.
    """
    if not rate_limiter.allow(key, ATTEMPT_LIMIT, ATTEMPT_WINDOW):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Demasiados intentos fallidos. Intenta de nuevo en unos minutos.",
            headers={"Retry-After": str(ATTEMPT_WINDOW)},
        )


def _from_loopback(request: Request) -> bool:
    peer = request.client.host if request.client else ""
    try:
        return ipaddress.ip_address(peer).is_loopback
    except ValueError:
        return False


def client_ip(request: Request) -> str:
    """Forwarding headers are only trusted from a loopback peer (cloudflared on the same
    host); a LAN client talking to the port directly cannot spoof them."""
    if _from_loopback(request):
        forwarded = request.headers.get("cf-connecting-ip") or request.headers.get("x-forwarded-for", "")
        if forwarded.split(",")[0].strip():
            return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "local"


def client_network(request: Request) -> str:
    """Rate-limit key: a home IPv6 connection owns a whole /64, so count it as one."""
    ip = client_ip(request)
    try:
        if ipaddress.ip_address(ip).version == 6:
            return str(ipaddress.ip_network(f"{ip}/64", strict=False))
    except ValueError:
        pass
    return ip


def is_public_request(request: Request) -> bool:
    """True when the request came from the internet, through the Cloudflare tunnel."""
    return _from_loopback(request) and "cf-connecting-ip" in request.headers
