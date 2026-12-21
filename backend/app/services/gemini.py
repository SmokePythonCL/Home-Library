"""Book metadata extraction from cover photos with the Gemini Interactions API."""

import asyncio
import base64
from contextvars import ContextVar
from io import BytesIO
import json
import logging
from typing import Any

import httpx
from PIL import Image

from app.config import settings
from app.schemas import MetadataCandidate
from app.services.metadata import normalize_isbn
from app.text import smart_title_case

logger = logging.getLogger(__name__)

INTERACTIONS_URL = "https://generativelanguage.googleapis.com/v1beta/interactions"
API_REVISION = "2026-05-20"
RETRYABLE_STATUSES = {429, 500, 502, 503, 504}
RETRY_DELAYS = (1.2, 2.5)

_last_error_reason: ContextVar[str | None] = ContextVar("gemini_last_error_reason", default=None)


def last_gemini_error_reason() -> str | None:
    """Return 'overloaded' if the most recent failed call hit 503/429, else None."""
    return _last_error_reason.get()

_PROMPT = (
    "Eres un catalogador de una biblioteca doméstica en Chile. Recibes la portada de un libro "
    "y, opcionalmente, su contraportada. Extrae solo lo que se lee en las imágenes o lo que "
    "conoces con certeza de esa edición; omite el campo cuando no lo sepas, nunca inventes. "
    "Escribe el título y los autores como aparecen (sin todo en mayúsculas), "
    "language como código ISO 639-1, description como sinopsis breve en español (máx. 400 "
    "caracteres, puede venir de la contraportada) y categories como 1 a 3 géneros en español."
)

_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "subtitle": {"type": "string"},
        "authors": {"type": "array", "items": {"type": "string"}},
        "publisher": {"type": "string"},
        "published_year": {"type": "integer"},
        "isbn": {"type": "string"},
        "language": {"type": "string"},
        "description": {"type": "string"},
        "categories": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["title"],
}


def is_gemini_configured() -> bool:
    return bool(settings.gemini_api_key.strip())


def jpeg_b64(img: Image.Image) -> str:
    buf = BytesIO()
    img.save(buf, format="JPEG", quality=85)
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _output_text(payload: dict[str, Any]) -> str | None:
    if isinstance(payload.get("output_text"), str):
        return payload["output_text"]
    steps = payload.get("steps")
    for step in reversed(steps if isinstance(steps, list) else []):
        if not isinstance(step, dict) or step.get("type") != "model_output":
            continue
        content = step.get("content")
        texts = [
            str(c.get("text", ""))
            for c in (content if isinstance(content, list) else [])
            if isinstance(c, dict) and c.get("type") == "text"
        ]
        if texts:
            return "".join(texts)
    return None


def _clean_str(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    value = value.strip()
    return value or None


def _fix_shouting(text: str | None) -> str | None:
    if text and text.isupper():
        return smart_title_case(text)
    return text


def parse_gemini_json(raw_text: str, isbn_hint: str | None = None) -> MetadataCandidate:
    data = json.loads(raw_text)
    if not isinstance(data, dict):
        raise ValueError("Gemini no devolvió un objeto JSON")

    hint13, hint10 = normalize_isbn(isbn_hint)
    model13, model10 = normalize_isbn(_clean_str(data.get("isbn")))
    isbn13, isbn10 = (hint13, hint10) if (hint13 or hint10) else (model13, model10)

    authors = data.get("authors") or []
    if isinstance(authors, str):
        authors = [authors]
    categories = data.get("categories") or []
    if isinstance(categories, str):
        categories = [categories]

    year = data.get("published_year")
    if not isinstance(year, int) or not (1450 <= year <= 2100):
        year = None

    language = _clean_str(data.get("language"))
    return MetadataCandidate(
        isbn13=isbn13,
        isbn10=isbn10,
        title=_fix_shouting(_clean_str(data.get("title"))),
        subtitle=_clean_str(data.get("subtitle")),
        authors=[a for a in (_fix_shouting(_clean_str(x)) for x in authors) if a],
        publisher=_clean_str(data.get("publisher")),
        published_year=year,
        language=language.lower()[:5] if language else None,
        description=_clean_str(data.get("description")),
        categories=[c for c in (_clean_str(x) for x in categories) if c][:3],
        providers=["gemini"],
    )


async def run_gemini(
    images: list[Image.Image], isbn_hint: str | None = None
) -> tuple[MetadataCandidate, str] | None:
    """Return extracted metadata and the raw model JSON, or None if unavailable/failed."""
    if not images:
        return None

    prompt = _PROMPT
    hint13, hint10 = normalize_isbn(isbn_hint)
    if hint13 or hint10:
        prompt += f" El ISBN escaneado del código de barras es {hint13 or hint10}; úsalo como pista."

    content: list[dict[str, str]] = [{"type": "text", "text": prompt}]
    for img in images[:2]:
        content.append({"type": "image", "data": jpeg_b64(img), "mime_type": "image/jpeg"})

    text = await interact(content, _SCHEMA)
    if text is None:
        return None
    try:
        return parse_gemini_json(text, isbn_hint), text
    except ValueError as exc:
        logger.warning("Gemini devolvió JSON inválido: %s", type(exc).__name__)
        return None


async def _post_interaction(
    client: httpx.AsyncClient,
    model: str,
    content: list[dict[str, str]],
    schema: dict[str, Any],
    headers: dict[str, str],
) -> tuple[str | None, int | None]:
    """Send one interaction call for `model`. Returns (output_text, http_status_or_none)."""
    body = {
        "model": model,
        "input": content,
        "response_format": {"type": "text", "mime_type": "application/json", "schema": schema},
        "generation_config": {"thinking_level": "low"},
    }
    try:
        resp = await client.post(INTERACTIONS_URL, json=body, headers=headers)
    except httpx.HTTPError as exc:
        logger.warning("Falló la llamada a Gemini (%s): %s", model, type(exc).__name__)
        return None, None

    if resp.status_code != 200:
        # Body may echo request details; log status and a short excerpt only, never the key.
        logger.warning("Gemini (%s) respondió %s: %s", model, resp.status_code, resp.text[:300])
        return None, resp.status_code

    try:
        payload = resp.json()
    except ValueError as exc:
        logger.warning("Gemini (%s) devolvió cuerpo no JSON: %s", model, type(exc).__name__)
        return None, 200

    text = _output_text(payload) if isinstance(payload, dict) else None
    if not text:
        logger.warning("Gemini (%s) no devolvió texto", model)
    return text, 200


async def interact(
    content: list[dict[str, str]], schema: dict[str, Any], timeout: float | None = None
) -> str | None:
    """Run one stateless interaction with retries on 503/429 and optional fallback model."""
    _last_error_reason.set(None)
    headers = {
        "x-goog-api-key": settings.gemini_api_key.strip(),
        "Api-Revision": API_REVISION,
        "Content-Type": "application/json",
    }
    primary = settings.gemini_model.strip() or "gemini-3.8-flash"
    fallback = settings.gemini_fallback_model.strip()

    last_status: int | None = None
    async with httpx.AsyncClient(timeout=timeout or settings.gemini_timeout_seconds) as client:
        for attempt in range(len(RETRY_DELAYS) + 1):
            text, status_code = await _post_interaction(client, primary, content, schema, headers)
            if text is not None:
                return text
            last_status = status_code
            # Retry only on transient HTTP errors (503/429/5xx) or network errors (status_code None)
            if status_code is not None and status_code not in RETRYABLE_STATUSES:
                break
            if attempt < len(RETRY_DELAYS):
                await asyncio.sleep(RETRY_DELAYS[attempt])

        # Try fallback model once if primary was overloaded/unavailable
        if (
            fallback
            and fallback != primary
            and (last_status is None or last_status in RETRYABLE_STATUSES)
        ):
            logger.warning(
                "Gemini (%s) no disponible (status=%s); probando fallback %s",
                primary,
                last_status,
                fallback,
            )
            text, fb_status = await _post_interaction(client, fallback, content, schema, headers)
            if text is not None:
                return text
            last_status = fb_status

    if last_status in (429, 503):
        _last_error_reason.set("overloaded")
    return None
