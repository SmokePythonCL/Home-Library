import asyncio
import base64
from io import BytesIO
import json
import re
import threading
from typing import Any

import httpx
import numpy as np
from PIL import Image, ImageOps

from app.config import settings
from app.text import smart_title_case
from app.services.gemini import GeminiError, is_gemini_configured, run_gemini
from app.schemas import MetadataCandidate, PhotoExtractResponse
from app.services.metadata import (
    lookup_isbn_external,
    normalize_isbn,
    open_image,
    save_cover_bytes,
    search_metadata_by_text,
)

_ocr_engine: Any = None
_ocr_lock = threading.Lock()


class InvalidImageError(ValueError):
    """The uploaded photo cannot be read."""


def get_ocr_engine() -> Any:
    global _ocr_engine
    if _ocr_engine is None:
        from rapidocr_onnxruntime import RapidOCR

        _ocr_engine = RapidOCR()
    return _ocr_engine


def is_vlm_configured() -> bool:
    return bool(settings.local_vlm_base_url.strip())


def _prepare_image(raw_bytes: bytes, max_dim: int = 1600) -> Image.Image:
    img = open_image(raw_bytes)
    img = ImageOps.exif_transpose(img)
    if img.mode != "RGB":
        img = img.convert("RGB")
    w, h = img.size
    if max(w, h) > max_dim:
        ratio = max_dim / float(max(w, h))
        img = img.resize((max(1, int(w * ratio)), max(1, int(h * ratio))), Image.Resampling.LANCZOS)
    return img


def _extract_isbn_from_text(text: str) -> tuple[str | None, str | None]:
    # Match ISBN-13 (978/979) or ISBN-10 patterns with optional dashes/spaces
    candidates = re.findall(r"(?:97[89][-\s]?(?:\d[-\s]?){10}|(?:\d[-\s]?){9}[\dXx])", text)
    for cand in candidates:
        isbn13, isbn10 = normalize_isbn(cand)
        if isbn13 or isbn10:
            return isbn13, isbn10
    return None, None


def _heuristic_from_ocr_blocks(blocks: list[tuple[list[list[float]], str, float]]) -> tuple[MetadataCandidate, str]:
    """Infer title, author, publisher, and ISBN from RapidOCR bounding boxes."""
    cleaned: list[dict[str, Any]] = []
    raw_lines: list[str] = []

    for item in blocks:
        if len(item) < 3:
            continue
        box, text, score = item[0], str(item[1]).strip(), float(item[2])
        if not text or score < 0.40:
            continue
        raw_lines.append(text)
        ys = [pt[1] for pt in box]
        xs = [pt[0] for pt in box]
        height = max(ys) - min(ys)
        y_center = sum(ys) / len(ys)
        x_left = min(xs)
        cleaned.append(
            {
                "text": text,
                "height": height,
                "y": y_center,
                "x": x_left,
                "score": score,
            }
        )

    raw_text = "\n".join(raw_lines)
    isbn13, isbn10 = _extract_isbn_from_text(raw_text)

    if not cleaned:
        return MetadataCandidate(isbn13=isbn13, isbn10=isbn10), raw_text

    # Filter out ISBN lines from title/author candidates
    non_isbn = [
        b
        for b in cleaned
        if not re.search(r"\bISBN\b", b["text"], re.IGNORECASE)
        and not re.fullmatch(r"[\d\-\sXx]{10,17}", b["text"])
    ]
    if not non_isbn:
        non_isbn = cleaned

    max_height = max(b["height"] for b in non_isbn)
    # Lines with height >= 68% of max_height are strong title candidates
    title_blocks = [b for b in non_isbn if b["height"] >= max_height * 0.68 and len(b["text"]) >= 2]
    title_blocks.sort(key=lambda b: b["y"])
    title = " ".join(b["text"] for b in title_blocks).strip() if title_blocks else non_isbn[0]["text"]

    # Remaining blocks sorted by height descending for author/publisher
    title_set = {id(b) for b in title_blocks}
    others = [b for b in non_isbn if id(b) not in title_set and len(b["text"]) >= 3]
    others.sort(key=lambda b: (-b["height"], b["y"]))

    publisher_cues = re.compile(
        r"\b(editorial|ediciones|edici[oó]n|press|books|penguin|planeta|anagrama|alfaguara|tusquets|seix\s+barral|random\s+house|santillana|alianza)\b",
        re.IGNORECASE,
    )

    authors: list[str] = []
    publisher: str | None = None

    for b in others:
        txt = b["text"]
        if publisher is None and publisher_cues.search(txt):
            publisher = txt
            continue
        if not authors and len(txt.split()) <= 5 and not any(ch.isdigit() for ch in txt):
            authors.append(txt)
        elif publisher is None and b["y"] > (max(x["y"] for x in non_isbn) * 0.65):
            publisher = txt

    year_match = re.search(r"\b(19\d{2}|20[0-2]\d)\b", raw_text)
    published_year = int(year_match.group(1)) if year_match else None

    return (
        MetadataCandidate(
            isbn13=isbn13,
            isbn10=isbn10,
            title=smart_title_case(title) if title else None,
            authors=[a for a in (smart_title_case(x) for x in authors) if a],
            publisher=smart_title_case(publisher) if publisher else None,
            published_year=published_year,
            providers=["rapidocr"],
        ),
        raw_text,
    )


def run_rapidocr(raw_bytes: bytes) -> tuple[MetadataCandidate, str]:
    np_img = np.array(_prepare_image(raw_bytes))
    with _ocr_lock:  # one at a time: it loads the models once and uses every core
        result, _ = get_ocr_engine()(np_img)
    blocks = result or []
    return _heuristic_from_ocr_blocks(blocks)


def _jpeg_base64(raw_bytes: bytes) -> str:
    buf = BytesIO()
    _prepare_image(raw_bytes, max_dim=1280).save(buf, format="JPEG", quality=85)
    return base64.b64encode(buf.getvalue()).decode("ascii")


async def run_vlm(raw_bytes: bytes) -> tuple[MetadataCandidate, str] | None:
    if not is_vlm_configured():
        return None

    b64 = await asyncio.to_thread(_jpeg_base64, raw_bytes)

    base_url = settings.local_vlm_base_url.rstrip("/")
    endpoint = f"{base_url}/v1/chat/completions"
    headers = {"Content-Type": "application/json"}
    if settings.local_vlm_api_key:
        headers["Authorization"] = f"Bearer {settings.local_vlm_api_key}"

    prompt = (
        "Extrae los metadatos de este libro en formato JSON estricto con las claves: "
        "title (string o null), subtitle (string o null), authors (lista de strings), "
        "publisher (string o null), published_year (entero o null), isbn (string o null), "
        "language (código ISO 2 letras o null), description (string breve o null). "
        "Responde únicamente con el objeto JSON válido."
    )

    payload = {
        "model": settings.local_vlm_model or "default",
        "messages": [
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": prompt},
                    {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}"}},
                ],
            }
        ],
        "temperature": 0.1,
        "max_tokens": 500,
    }

    try:
        async with httpx.AsyncClient() as client:
            resp = await client.post(endpoint, json=payload, headers=headers, timeout=20.0)
            if resp.status_code != 200:
                return None
            content = resp.json()["choices"][0]["message"]["content"]
            # Strip markdown code fences if present
            json_match = re.search(r"\{[\s\S]*\}", content)
            if not json_match:
                return None
            parsed = json.loads(json_match.group(0))
            isbn13, isbn10 = normalize_isbn(parsed.get("isbn"))
            authors = parsed.get("authors") or []
            if isinstance(authors, str):
                authors = [authors]
            return (
                MetadataCandidate(
                    isbn13=isbn13,
                    isbn10=isbn10,
                    title=parsed.get("title"),
                    subtitle=parsed.get("subtitle"),
                    authors=[str(a) for a in authors if a],
                    publisher=parsed.get("publisher"),
                    published_year=parsed.get("published_year"),
                    language=parsed.get("language"),
                    description=parsed.get("description"),
                    providers=["local_vlm"],
                ),
                content,
            )
    except Exception:
        return None


async def _run_gemini_engine(
    raw_bytes: bytes, back_bytes: bytes | None, isbn_hint: str | None
) -> tuple[MetadataCandidate, str] | None:
    images = [await asyncio.to_thread(_prepare_image, raw_bytes, 1280)]
    if back_bytes:
        try:
            images.append(await asyncio.to_thread(_prepare_image, back_bytes, 1280))
        except (OSError, ValueError):
            pass  # an unreadable back cover should not cost the front cover reading
    return await run_gemini(images, isbn_hint)


async def _run_vlm_engine(raw_bytes: bytes, _back: bytes | None, _hint: str | None):
    return await run_vlm(raw_bytes)


async def _run_rapidocr_engine(raw_bytes: bytes, _back: bytes | None, _hint: str | None):
    return await asyncio.to_thread(run_rapidocr, raw_bytes)


# Tried in order; the first configured engine that returns a result wins. RapidOCR always works offline.
ENGINES = (
    ("gemini", is_gemini_configured, _run_gemini_engine),
    ("vlm", is_vlm_configured, _run_vlm_engine),
    ("rapidocr", lambda: True, _run_rapidocr_engine),
)


def active_engine() -> str:
    return next(name for name, configured, _ in ENGINES if configured())


async def extract_book_from_photo(
    raw_bytes: bytes,
    back_bytes: bytes | None = None,
    isbn_hint: str | None = None,
) -> PhotoExtractResponse:
    """Extract metadata from a cover photo: Gemini -> local VLM -> RapidOCR (offline)."""
    uploaded_cover_path = await save_cover_bytes(raw_bytes)
    if uploaded_cover_path is None:
        raise InvalidImageError("No se pudo leer la imagen; prueba con otra foto")

    result: tuple[MetadataCandidate, str] | None = None
    warning: str | None = None
    engine_used = "rapidocr"
    for engine_used, configured, run in ENGINES:
        if configured():
            try:
                result = await run(raw_bytes, back_bytes, isbn_hint)
            except GeminiError as exc:
                warning = str(exc)
            if result is not None:
                break
    assert result is not None  # RapidOCR always returns a result
    extracted, raw_text = result

    hint13, hint10 = normalize_isbn(isbn_hint)
    if (hint13 or hint10) and not (extracted.isbn13 or extracted.isbn10):
        extracted.isbn13, extracted.isbn10 = hint13, hint10

    suggestions: list[MetadataCandidate] = []
    if extracted.isbn13:
        ext = await lookup_isbn_external(extracted.isbn13, extracted.isbn10)
        if ext:
            suggestions.append(ext)
    if not suggestions and (extracted.title or extracted.authors):
        suggestions = await search_metadata_by_text(
            title=extracted.title,
            authors=extracted.authors,
            limit=5,
        )

    return PhotoExtractResponse(
        engine=engine_used,  # type: ignore[arg-type]
        extracted=extracted,
        raw_text=raw_text,
        warning=warning,
        uploaded_cover_path=uploaded_cover_path,
        suggestions=suggestions,
    )
