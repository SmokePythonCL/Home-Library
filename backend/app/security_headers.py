"""Security headers for every response. Plain ASGI, so file downloads are not buffered."""

from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

TURNSTILE_ORIGIN = "https://challenges.cloudflare.com"

# The reader renders each book chapter in a same-origin blob: iframe, which inherits this policy:
# script-src without blob: or 'unsafe-inline' is what keeps an EPUB from running code.
CSP = "; ".join(
    (
        "default-src 'self'",
        f"script-src 'self' {TURNSTILE_ORIGIN}",
        f"frame-src blob: {TURNSTILE_ORIGIN}",
        "style-src 'self' 'unsafe-inline' blob: https://fonts.googleapis.com",
        "font-src 'self' blob: data: https://fonts.gstatic.com",
        # https: covers proposed by external catalogs are shown before being saved.
        "img-src 'self' data: blob: https:",
        "media-src 'self' data: blob:",
        "connect-src 'self' blob:",
        "worker-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
    )
)


class SecurityHeadersMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        forwarded_proto = Headers(scope=scope).get("x-forwarded-proto", "").split(",")[0].strip()
        https = scope.get("scheme") == "https" or forwarded_proto == "https"

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers.setdefault("X-Content-Type-Options", "nosniff")
                headers.setdefault("X-Frame-Options", "DENY")
                headers.setdefault("Referrer-Policy", "same-origin")
                headers.setdefault(
                    "Permissions-Policy", "camera=(self), microphone=(), geolocation=(), payment=(), usb=()"
                )
                headers.setdefault("Content-Security-Policy", CSP)
                if https:
                    headers.setdefault("Strict-Transport-Security", "max-age=31536000")
            await send(message)

        await self.app(scope, receive, send_with_headers)
