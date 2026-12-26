"""Cloudflare Turnstile on logins that arrive from the internet.

Only requests through the Cloudflare tunnel need it. On the LAN the login works
without it, so losing the internet connection never locks anyone out.
"""

import logging
from urllib.parse import urlsplit

import httpx
from fastapi import Request

from app.config import settings
from app.ratelimit import client_ip, is_public_request

logger = logging.getLogger(__name__)

VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"
ACTION = "login"


def site_key_for(request: Request) -> str | None:
    """The widget's key when this request must solve it, else None."""
    enabled = settings.turnstile_site_key and settings.turnstile_secret
    return settings.turnstile_site_key if enabled and is_public_request(request) else None


async def _siteverify(token: str, ip: str) -> dict:
    async with httpx.AsyncClient(timeout=10) as client:
        resp = await client.post(
            VERIFY_URL,
            data={"secret": settings.turnstile_secret, "response": token, "remoteip": ip},
        )
    resp.raise_for_status()
    return resp.json()


async def passes(request: Request, token: str | None) -> bool:
    """True when no captcha is due or the token is good; any doubt is a refusal."""
    if site_key_for(request) is None:
        return True
    if not token or len(token) > 2048:
        return False
    try:
        result = await _siteverify(token, client_ip(request))
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("Turnstile no pudo verificar el captcha: %s", exc)
        return False
    expected_host = urlsplit(settings.public_url.strip()).hostname
    ok = (
        result.get("success") is True
        and result.get("action") == ACTION
        and (not expected_host or result.get("hostname") == expected_host)
    )
    if not ok:
        logger.info(
            "Captcha rechazado: errores=%s acción=%s host=%s",
            result.get("error-codes"), result.get("action"), result.get("hostname"),
        )
    return ok
