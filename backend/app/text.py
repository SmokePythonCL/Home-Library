"""Dependency-free text helpers shared by search, OCR and Gemini (no app imports)."""

import json
import unicodedata


def normalize(value: str | None) -> str:
    if not value:
        return ""
    decomposed = unicodedata.normalize("NFKD", str(value))
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return stripped.casefold()


def parse_json_list(raw: str | None) -> list[str]:
    try:
        data = json.loads(raw or "[]")
    except ValueError:
        return []
    return [str(x) for x in data] if isinstance(data, list) else []


LOWER_WORDS = {
    "a", "al", "con", "de", "del", "e", "el", "en", "la", "las", "los",
    "o", "para", "por", "sin", "sobre", "u", "un", "una", "unas", "unos", "y",
    "and", "for", "in", "of", "on", "the", "to",
}


def smart_title_case(text: str | None) -> str | None:
    if not text:
        return None
    words = text.strip().split()
    if not words:
        return None
    out: list[str] = []
    for i, w in enumerate(words):
        low = w.lower()
        if i > 0 and low in LOWER_WORDS:
            out.append(low)
        else:
            out.append(low[:1].upper() + low[1:])
    return " ".join(out)
