"""Security headers for every response. Plain ASGI, so file downloads are not buffered.

The content policy (script-src and the rest) lives in the page itself, see frontend/csp.ts. The
service worker keeps serving index.html with the headers it had when it was cached, so a policy
sent only here would not reach the installed app.
"""

from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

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
                headers.setdefault("Content-Security-Policy", "frame-ancestors 'none'")
                if https:
                    headers.setdefault("Strict-Transport-Security", "max-age=31536000")
            await send(message)

        await self.app(scope, receive, send_with_headers)
