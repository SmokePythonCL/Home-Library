import asyncio
from io import BytesIO
import re
import uuid

import httpx
from PIL import Image

from app.config import settings
from app.schemas import MetadataCandidate

HTTP_TIMEOUT = 5.0


def clean_isbn(raw: str | None) -> str:
    if not raw:
        return ""
    return re.sub(r"[^0-9Xx]", "", raw).upper()


def is_valid_isbn10(code: str) -> bool:
    if len(code) != 10:
        return False
    total = 0
    for i, ch in enumerate(code):
        if i == 9 and ch == "X":
            val = 10
        elif ch.isdigit():
            val = int(ch)
        else:
            return False
        total += val * (10 - i)
    return total % 11 == 0


def is_valid_isbn13(code: str) -> bool:
    if len(code) != 13 or not code.isdigit():
        return False
    total = sum(int(ch) * (1 if i % 2 == 0 else 3) for i, ch in enumerate(code))
    return total % 10 == 0


def isbn10_to_13(isbn10: str) -> str:
    core = "978" + isbn10[:9]
    total = sum(int(ch) * (1 if i % 2 == 0 else 3) for i, ch in enumerate(core))
    check = (10 - (total % 10)) % 10
    return core + str(check)


def isbn13_to_10(isbn13: str) -> str | None:
    if not isbn13.startswith("978") or len(isbn13) != 13:
        return None
    core = isbn13[3:12]
    total = sum(int(ch) * (10 - i) for i, ch in enumerate(core))
    rem = 11 - (total % 11)
    if rem == 10:
        check = "X"
    elif rem == 11:
        check = "0"
    else:
        check = str(rem)
    return core + check


def normalize_isbn(raw: str | None) -> tuple[str | None, str | None]:
    """Validate and normalize an ISBN-10 or ISBN-13 into (isbn13, isbn10)."""
    code = clean_isbn(raw)
    if len(code) == 13 and is_valid_isbn13(code):
        return code, isbn13_to_10(code)
    if len(code) == 10 and is_valid_isbn10(code):
        return isbn10_to_13(code), code
    return None, None


def _extract_year(raw: str | int | None) -> int | None:
    if raw is None:
        return None
    if isinstance(raw, int):
        return raw if 1000 <= raw <= 2100 else None
    match = re.search(r"\b(1[4-9]\d{2}|20\d{2})\b", str(raw))
    return int(match.group(1)) if match else None


def _upgrade_google_cover(url: str | None) -> str | None:
    if not url:
        return None
    url = url.replace("http://", "https://")
    url = url.replace("&edge=curl", "")
    return url


async def fetch_google_books(isbn13: str, client: httpx.AsyncClient) -> MetadataCandidate | None:
    params: dict[str, str] = {"q": f"isbn:{isbn13}", "maxResults": "3"}
    if settings.google_books_api_key:
        params["key"] = settings.google_books_api_key
    try:
        resp = await client.get(
            "https://www.googleapis.com/books/v1/volumes",
            params=params,
            timeout=HTTP_TIMEOUT,
        )
        if resp.status_code != 200:
            return None
        data = resp.json()
        items = data.get("items") or []
        if not items:
            return None

        # Prefer Spanish item if multiple exist
        chosen = items[0]
        for item in items:
            vi = item.get("volumeInfo", {})
            if vi.get("language") == "es":
                chosen = item
                break

        vi = chosen.get("volumeInfo", {})
        image_links = vi.get("imageLinks") or {}
        cover = (
            image_links.get("extraLarge")
            or image_links.get("large")
            or image_links.get("medium")
            or image_links.get("thumbnail")
            or image_links.get("smallThumbnail")
        )

        isbn10 = isbn13_to_10(isbn13)
        for ident in vi.get("industryIdentifiers") or []:
            if ident.get("type") == "ISBN_10":
                isbn10 = clean_isbn(ident.get("identifier")) or isbn10

        return MetadataCandidate(
            isbn13=isbn13,
            isbn10=isbn10,
            title=vi.get("title"),
            subtitle=vi.get("subtitle"),
            authors=[str(a) for a in (vi.get("authors") or [])],
            publisher=vi.get("publisher"),
            published_year=_extract_year(vi.get("publishedDate")),
            page_count=vi.get("pageCount"),
            language=vi.get("language"),
            description=vi.get("description"),
            categories=[str(c) for c in (vi.get("categories") or [])],
            cover_url=_upgrade_google_cover(cover),
            providers=["google_books"],
        )
    except Exception:
        return None


async def fetch_open_library(isbn13: str, client: httpx.AsyncClient) -> MetadataCandidate | None:
    bibkey = f"ISBN:{isbn13}"
    try:
        resp = await client.get(
            "https://openlibrary.org/api/books",
            params={"bibkeys": bibkey, "jscmd": "data", "format": "json"},
            timeout=HTTP_TIMEOUT,
        )
        if resp.status_code != 200:
            return None
        data = resp.json()
        entry = data.get(bibkey)
        if not entry:
            return None

        authors = [a.get("name") for a in (entry.get("authors") or []) if a.get("name")]
        publishers = [p.get("name") for p in (entry.get("publishers") or []) if p.get("name")]
        subjects = [s.get("name") for s in (entry.get("subjects") or [])[:5] if s.get("name")]
        cover_obj = entry.get("cover") or {}
        cover_url = (
            cover_obj.get("large")
            or cover_obj.get("medium")
            or cover_obj.get("small")
        )

        description = None
        if isinstance(entry.get("notes"), str):
            description = entry.get("notes")
        elif isinstance(entry.get("excerpts"), list) and entry["excerpts"]:
            description = entry["excerpts"][0].get("text")

        return MetadataCandidate(
            isbn13=isbn13,
            isbn10=isbn13_to_10(isbn13),
            title=entry.get("title"),
            subtitle=entry.get("subtitle"),
            authors=authors,
            publisher=publishers[0] if publishers else None,
            published_year=_extract_year(entry.get("publish_date")),
            page_count=entry.get("number_of_pages"),
            language=None,
            description=description,
            categories=subjects,
            cover_url=cover_url,
            providers=["open_library"],
        )
    except Exception:
        return None


def merge_metadata(candidates: list[MetadataCandidate]) -> MetadataCandidate | None:
    valid = [c for c in candidates if c is not None and c.title]
    if not valid:
        return None

    # Sort so Google Books / Spanish / richer entries take priority
    def score(c: MetadataCandidate) -> tuple[int, int, int]:
        lang_score = 2 if c.language == "es" else 0
        desc_score = 1 if c.description else 0
        fields = sum(
            1
            for v in [c.title, c.authors, c.publisher, c.published_year, c.page_count, c.cover_url]
            if v
        )
        return (lang_score, desc_score, fields)

    ordered = sorted(valid, key=score, reverse=True)
    primary = ordered[0]

    merged = MetadataCandidate(
        isbn13=primary.isbn13,
        isbn10=primary.isbn10,
        title=primary.title,
        subtitle=primary.subtitle,
        authors=list(primary.authors),
        publisher=primary.publisher,
        published_year=primary.published_year,
        page_count=primary.page_count,
        language=primary.language,
        description=primary.description,
        categories=list(primary.categories),
        cover_url=primary.cover_url,
        providers=[],
    )

    seen_providers: list[str] = []
    for c in ordered:
        for p in c.providers:
            if p not in seen_providers:
                seen_providers.append(p)
        if not merged.isbn13 and c.isbn13:
            merged.isbn13 = c.isbn13
        if not merged.isbn10 and c.isbn10:
            merged.isbn10 = c.isbn10
        if not merged.subtitle and c.subtitle:
            merged.subtitle = c.subtitle
        if not merged.authors and c.authors:
            merged.authors = list(c.authors)
        if not merged.publisher and c.publisher:
            merged.publisher = c.publisher
        if not merged.published_year and c.published_year:
            merged.published_year = c.published_year
        if not merged.page_count and c.page_count:
            merged.page_count = c.page_count
        if not merged.language and c.language:
            merged.language = c.language
        if (not merged.description or (c.description and len(c.description) > len(merged.description))) and c.description:
            merged.description = c.description
        if not merged.categories and c.categories:
            merged.categories = list(c.categories)
        if not merged.cover_url and c.cover_url:
            merged.cover_url = c.cover_url

    merged.providers = seen_providers
    return merged


async def lookup_isbn_external(isbn13: str, isbn10: str | None = None) -> MetadataCandidate | None:
    async with httpx.AsyncClient(follow_redirects=True) as client:
        gb, ol = await asyncio.gather(
            fetch_google_books(isbn13, client),
            fetch_open_library(isbn13, client),
        )
        merged = merge_metadata([gb, ol])
        if merged is None and isbn10:
            gb10, ol10 = await asyncio.gather(
                fetch_google_books(isbn10, client),
                fetch_open_library(isbn10, client),
            )
            merged = merge_metadata([gb10, ol10])
            if merged:
                merged.isbn13 = isbn13
                merged.isbn10 = isbn10
    return merged


async def search_metadata_by_text(
    title: str | None = None,
    authors: list[str] | None = None,
    query_text: str | None = None,
    limit: int = 5,
) -> list[MetadataCandidate]:
    if query_text and query_text.strip():
        query = query_text.strip()
    else:
        query_parts: list[str] = []
        if title:
            query_parts.append(f'intitle:"{title.strip()}"')
        if authors:
            query_parts.append(f'inauthor:"{authors[0].strip()}"')
        if not query_parts:
            return []
        query = " ".join(query_parts)
    params: dict[str, str] = {"q": query, "maxResults": str(limit)}
    if settings.google_books_api_key:
        params["key"] = settings.google_books_api_key

    results: list[MetadataCandidate] = []
    async with httpx.AsyncClient(follow_redirects=True) as client:
        try:
            resp = await client.get(
                "https://www.googleapis.com/books/v1/volumes",
                params=params,
                timeout=HTTP_TIMEOUT,
            )
            if resp.status_code == 200:
                for item in (resp.json().get("items") or [])[:limit]:
                    vi = item.get("volumeInfo") or {}
                    isbn13 = None
                    isbn10 = None
                    for ident in vi.get("industryIdentifiers") or []:
                        if ident.get("type") == "ISBN_13":
                            isbn13 = clean_isbn(ident.get("identifier"))
                        elif ident.get("type") == "ISBN_10":
                            isbn10 = clean_isbn(ident.get("identifier"))
                    if not isbn13 and isbn10 and is_valid_isbn10(isbn10):
                        isbn13 = isbn10_to_13(isbn10)
                    links = vi.get("imageLinks") or {}
                    cover = links.get("thumbnail") or links.get("smallThumbnail")
                    results.append(
                        MetadataCandidate(
                            isbn13=isbn13,
                            isbn10=isbn10,
                            title=vi.get("title"),
                            subtitle=vi.get("subtitle"),
                            authors=[str(a) for a in (vi.get("authors") or [])],
                            publisher=vi.get("publisher"),
                            published_year=_extract_year(vi.get("publishedDate")),
                            page_count=vi.get("pageCount"),
                            language=vi.get("language"),
                            description=vi.get("description"),
                            categories=[str(c) for c in (vi.get("categories") or [])],
                            cover_url=_upgrade_google_cover(cover),
                            providers=["google_books"],
                        )
                    )
        except Exception:
            pass
    return results


def save_cover_bytes(raw_bytes: bytes) -> str | None:
    """Validate, resize (max height 800px), convert to WebP, and save to covers_dir."""
    settings.ensure_dirs()
    try:
        with Image.open(BytesIO(raw_bytes)) as img:
            w, h = img.size
            # Reject 1x1 or tiny placeholder images
            if w < 20 or h < 20:
                return None
            if img.mode not in ("RGB", "RGBA"):
                img = img.convert("RGB")
            max_h = 800
            if h > max_h:
                ratio = max_h / float(h)
                new_w = max(1, int(w * ratio))
                img = img.resize((new_w, max_h), Image.Resampling.LANCZOS)
            filename = f"{uuid.uuid4().hex}.webp"
            dest = settings.covers_dir / filename
            img.save(dest, format="WEBP", quality=85, method=4)
            return f"/covers/{filename}"
    except Exception:
        return None


async def download_and_save_cover(cover_url: str | None) -> str | None:
    if not cover_url:
        return None
    try:
        async with httpx.AsyncClient(follow_redirects=True) as client:
            resp = await client.get(cover_url, timeout=HTTP_TIMEOUT)
            if resp.status_code != 200:
                return None
            return save_cover_bytes(resp.content)
    except Exception:
        return None
