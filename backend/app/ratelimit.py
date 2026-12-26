"""In-memory rate limiting and client identification (the app runs as one process)."""

from collections import deque
import ipaddress
import time

from fastapi import HTTPException, Request, status

ATTEMPT_LIMIT = 10
ATTEMPT_WINDOW = 15 * 60
_MAX_KEYS = 10_000
_PRUNE_INTERVAL = 30.0  # it walks every key: not on each request while under attack


class RateLimiter:
    """Sliding window of hits per key."""

    def __init__(self) -> None:
        self._hits: dict[str, tuple[float, deque[float]]] = {}
        self._next_prune = 0.0

    def _recent(self, key: str, window_seconds: float, now: float) -> deque[float]:
        hits = self._hits.get(key, (window_seconds, deque()))[1]
        while hits and now - hits[0] > window_seconds:
            hits.popleft()
        return hits

    def allow(self, key: str, limit: int, window_seconds: float) -> bool:
        """Count a hit, unless the key is already at the limit."""
        now = time.monotonic()
        hits = self._recent(key, window_seconds, now)
        if len(hits) >= limit:
            return False
        hits.append(now)
        self._hits[key] = (window_seconds, hits)
        if len(self._hits) > _MAX_KEYS and now >= self._next_prune:
            self._next_prune = now + _PRUNE_INTERVAL
            self._prune(now)
        return True

    def forget(self, key: str) -> None:
        self._hits.pop(key, None)

    def release(self, key: str) -> None:
        """Take back one hit."""
        if key in self._hits and self._hits[key][1]:
            self._hits[key][1].pop()

    def reset(self) -> None:
        self._hits.clear()

    def _prune(self, now: float) -> None:
        stale = [k for k, (window, hits) in self._hits.items() if not hits or now - hits[-1] > window]
        for key in stale:
            del self._hits[key]


rate_limiter = RateLimiter()


def require_attempt(key: str) -> None:
    """Count a credential attempt before checking it; 429 when there were too many.

    Counting first keeps parallel requests from all slipping past the limit. When the
    credential turns out to be right, `forget` the key, or `release` just this attempt if
    the key is shared with other people.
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
        # The last entry is the one added by the proxy; the others come from the visitor.
        forwarded = request.headers.get("cf-connecting-ip") or request.headers.get("x-forwarded-for", "")
        if ip := forwarded.split(",")[-1].strip():
            return ip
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
    """True when the request came from the internet, through the Cloudflare tunnel.

    Cloudflare always sets the header and visitors cannot remove it. The peer address says
    nothing here: uvicorn already replaced it with the visitor's. Someone on the LAN who
    forges the header only gets a captcha to solve.
    """
    return "cf-connecting-ip" in request.headers
