"""Conversational editing of a book record with Gemini.

Stateless: the client sends the current draft and the whole (short) conversation each turn.
The model answers with a reply and a set of proposed field changes; nothing is saved here.
"""

import json
import logging
import re
from typing import Any

from PIL import Image

from app.config import settings
from app.schemas import BookAssistRequest, BookAssistResponse, BookDraft
from app.services.gemini import interact, jpeg_b64, last_gemini_error_reason
from app.services.metadata import normalize_isbn

logger = logging.getLogger(__name__)

_COVER_PATH = re.compile(r"^/covers/([0-9a-f]{32}\.webp)$")

_PROMPT = (
    "Eres el asistente de catalogación de una biblioteca doméstica en Chile. Ayudas a corregir "
    "y completar la ficha de un libro conversando con su dueño. Recibes la ficha actual (JSON), "
    "la portada si existe y la conversación. Responde siempre en español, breve y concreto.\n"
    "- En `reply` explica qué cambiarías y por qué, o responde la pregunta.\n"
    "- En `changes` incluye solo los campos que propones modificar, con su valor final completo "
    "(por ejemplo, la lista entera de autores). Omite los campos que no cambian.\n"
    "- Nunca inventes datos: si no conoces algo con certeza para esta edición, dilo en `reply` y "
    "no lo incluyas en `changes`. Lo que leas en la portada sí es fiable.\n"
    "- language es un código ISO 639-1; categories son 1 a 3 géneros en español; "
    "description es una sinopsis en español de máx. 600 caracteres.\n"
    "- Solo puedes modificar estos campos: {fields}."
)

_CHANGES_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "subtitle": {"type": "string"},
        "authors": {"type": "array", "items": {"type": "string"}},
        "publisher": {"type": "string"},
        "published_year": {"type": "integer"},
        "page_count": {"type": "integer"},
        "language": {"type": "string"},
        "description": {"type": "string"},
        "isbn13": {"type": "string"},
        "categories": {"type": "array", "items": {"type": "string"}},
    },
}

_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {"reply": {"type": "string"}, "changes": _CHANGES_SCHEMA},
    "required": ["reply"],
}


class AssistUnavailable(Exception):
    """Gemini failed or returned something unusable."""

    def __init__(self, overloaded: bool = False):
        super().__init__("overloaded" if overloaded else "unavailable")
        self.overloaded = overloaded


def _load_cover(cover_path: str | None) -> Image.Image | None:
    """Open a stored cover by its public path; anything else is ignored (no path traversal)."""
    match = _COVER_PATH.match(cover_path or "")
    if not match:
        return None
    path = settings.covers_dir / match.group(1)
    if not path.is_file():
        return None
    try:
        with Image.open(path) as img:
            img = img.convert("RGB")
            img.thumbnail((1280, 1280))
            return img
    except OSError:
        return None


def _clean_text(value: Any, max_len: int) -> str | None:
    if not isinstance(value, str):
        return None
    value = value.strip()
    return value[:max_len] if value else None


def _clean_list(value: Any, max_items: int) -> list[str] | None:
    if isinstance(value, str):
        value = [value]
    if not isinstance(value, list):
        return None
    items = [v.strip()[:200] for v in value if isinstance(v, str) and v.strip()]
    return items[:max_items]


def _clean_int(value: Any, low: int, high: int) -> int | None:
    if isinstance(value, bool) or not isinstance(value, int):
        return None
    return value if low <= value <= high else None


def sanitize_changes(
    raw: Any, allowed: set[str], draft: BookDraft
) -> dict[str, str | int | list[str]]:
    """Keep only allowed, well-formed fields whose value differs from the current draft."""
    if not isinstance(raw, dict):
        return {}
    cleaners = {
        "title": lambda v: _clean_text(v, 500),
        "subtitle": lambda v: _clean_text(v, 500),
        "publisher": lambda v: _clean_text(v, 300),
        "description": lambda v: _clean_text(v, 5000),
        "authors": lambda v: _clean_list(v, 20),
        "categories": lambda v: _clean_list(v, 3),
        "published_year": lambda v: _clean_int(v, 1450, 2100),
        "page_count": lambda v: _clean_int(v, 1, 20000),
        "language": lambda v: (_clean_text(v, 5) or "").lower() or None,
        "isbn13": lambda v: normalize_isbn(v if isinstance(v, str) else None)[0],
    }
    current = draft.model_dump()
    changes: dict[str, str | int | list[str]] = {}
    for field, value in raw.items():
        if field not in allowed or field not in cleaners:
            continue
        cleaned = cleaners[field](value)
        if cleaned is None or cleaned == current.get(field):
            continue
        changes[field] = cleaned
    return changes


def _transcript(req: BookAssistRequest) -> str:
    lines = [
        "Ficha actual:",
        json.dumps(req.draft.model_dump(include=set(req.fields)), ensure_ascii=False),
        "",
        "Conversación:",
    ]
    for msg in req.messages:
        who = "Usuario" if msg.role == "user" else "Asistente"
        lines.append(f"{who}: {msg.text}")
    return "\n".join(lines)


async def assist_book(req: BookAssistRequest) -> BookAssistResponse:
    if req.messages[-1].role != "user":
        raise ValueError("El último mensaje debe ser del usuario")

    content: list[dict[str, str]] = [
        {"type": "text", "text": _PROMPT.format(fields=", ".join(req.fields))},
        {"type": "text", "text": _transcript(req)},
    ]
    cover = _load_cover(req.cover_path)
    if cover is not None:
        content.append({"type": "image", "data": jpeg_b64(cover), "mime_type": "image/jpeg"})

    text = await interact(content, _SCHEMA)
    if text is None:
        raise AssistUnavailable(overloaded=last_gemini_error_reason() == "overloaded")
    try:
        data = json.loads(text)
    except ValueError as exc:
        logger.warning("Asistente Gemini devolvió JSON inválido: %s", text[:200])
        raise AssistUnavailable() from exc
    if not isinstance(data, dict):
        logger.warning("Asistente Gemini devolvió tipo inesperado: %s", type(data).__name__)
        raise AssistUnavailable()

    reply = _clean_text(data.get("reply"), 4000) or "No tengo cambios que proponer."
    changes = sanitize_changes(data.get("changes"), set(req.fields), req.draft)
    return BookAssistResponse(reply=reply, changes=changes)
