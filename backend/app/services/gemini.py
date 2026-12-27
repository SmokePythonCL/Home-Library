"""Book metadata extraction from cover photos with the Gemini Interactions API."""

import asyncio
import base64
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

# Cloudflare drops requests after 100 s; leave room for the rest of the handler.
TOTAL_BUDGET_SECONDS = 85.0
# Kept for the fallback model: a saturated primary must not use up the whole budget.
FALLBACK_RESERVE_SECONDS = 30.0
DEFAULT_MODEL = "gemini-helium"


class GeminiError(Exception):
    """Gemini failed. The message is safe to show to the user."""

    def __init__(self, message: str, *, retryable: bool = True, use_fallback: bool = True):
        super().__init__(message)
        self.retryable = retryable
        self.use_fallback = use_fallback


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
) -> tuple[MetadataCandidate, str]:
    """Return extracted metadata and the raw model JSON. Raises GeminiError if it fails."""
    prompt = _PROMPT
    hint13, hint10 = normalize_isbn(isbn_hint)
    if hint13 or hint10:
        prompt += f" El ISBN escaneado del código de barras es {hint13 or hint10}; úsalo como pista."

    content: list[dict[str, str]] = [{"type": "text", "text": prompt}]
    for img in images[:2]:
        content.append({"type": "image", "data": jpeg_b64(img), "mime_type": "image/jpeg"})

    text = await interact(content, _SCHEMA)
    try:
        return parse_gemini_json(text, isbn_hint), text
    except ValueError as exc:
        logger.warning("Gemini devolvió JSON inválido: %s", type(exc).__name__)
        raise GeminiError("Gemini devolvió una respuesta que no se pudo interpretar") from exc


def _error_message(resp: httpx.Response) -> str:
    """Google's own error message, without echoing the rest of the body."""
    try:
        payload = resp.json()
        # Key and quota errors come wrapped in a list; model errors do not.
        message = (payload[0] if isinstance(payload, list) else payload)["error"]["message"]
    except (ValueError, KeyError, IndexError, TypeError):
        message = None
    return _clean_str(message) or "sin detalle"


async def _post_interaction(
    client: httpx.AsyncClient,
    model: str,
    content: list[dict[str, str]],
    schema: dict[str, Any],
    headers: dict[str, str],
    timeout: float,
) -> str:
    """Send one interaction call for `model` and return its text, or raise GeminiError."""
    body = {
        "model": model,
        "input": content,
        "response_format": {"type": "text", "mime_type": "application/json", "schema": schema},
        "generation_config": {"thinking_level": "low"},
    }
    try:
        async with asyncio.timeout(timeout):
            resp = await client.post(INTERACTIONS_URL, json=body, headers=headers)
    except (TimeoutError, httpx.TimeoutException) as exc:
        raise GeminiError(f"{model} no respondió en {timeout:.0f} s", retryable=False) from exc
    except httpx.HTTPError as exc:
        raise GeminiError(f"{model}: error de conexión ({type(exc).__name__})") from exc

    if resp.status_code != 200:
        raise GeminiError(
            f"{model} respondió {resp.status_code}: {_error_message(resp)[:300]}",
            retryable=resp.status_code in RETRYABLE_STATUSES,
            use_fallback=resp.status_code in RETRYABLE_STATUSES,
        )

    try:
        payload = resp.json()
    except ValueError:
        payload = None
    text = _output_text(payload) if isinstance(payload, dict) else None
    if not text:
        raise GeminiError(f"{model} devolvió una respuesta vacía", retryable=False)
    return text


async def interact(
    content: list[dict[str, str]], schema: dict[str, Any], timeout: float | None = None
) -> str:
    """Run one stateless interaction, retrying quick failures and then the fallback model.

    A timeout goes straight to the fallback: waiting again for a saturated model only makes
    the request outlive the tunnel. Raises GeminiError with what each model answered.
    """
    headers = {
        "x-goog-api-key": settings.gemini_api_key.strip(),
        "Api-Revision": API_REVISION,
        "Content-Type": "application/json",
    }
    primary = settings.gemini_model.strip() or DEFAULT_MODEL
    fallback = settings.gemini_fallback_model.strip()
    per_call = timeout or settings.gemini_timeout_seconds
    loop = asyncio.get_running_loop()
    deadline = loop.time() + TOTAL_BUDGET_SECONDS

    has_fallback = bool(fallback) and fallback != primary
    reserve = FALLBACK_RESERVE_SECONDS if has_fallback else 0.0

    async with httpx.AsyncClient(timeout=per_call) as client:

        async def call(model: str, reserve: float = 0.0) -> str:
            remaining = max(deadline - reserve - loop.time(), 1.0)
            try:
                return await _post_interaction(
                    client, model, content, schema, headers, min(per_call, remaining)
                )
            except GeminiError as exc:
                logger.warning("Falló Gemini: %s", exc)
                raise

        for delay in (*RETRY_DELAYS, None):
            try:
                return await call(primary, reserve)
            except GeminiError as exc:
                error = exc
            if delay is None or not error.retryable:
                break
            # Another try with no time left would only eat into the fallback's reserve.
            if loop.time() + delay >= deadline - reserve:
                break
            await asyncio.sleep(delay)

        if not error.use_fallback or not has_fallback:
            raise error
        try:
            return await call(fallback)
        except GeminiError as exc:
            raise GeminiError(f"{error}\n{exc}") from exc
