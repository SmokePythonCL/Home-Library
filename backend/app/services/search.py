"""Partial, accent-insensitive search over the catalog.

SQLite has no built-in unaccent, so `hl_norm` is registered as a deterministic
SQL function on every connection (see `database.py`). Matching is substring
based (`LIKE '%token%'`), which is fast enough for a home library and finds
fragments inside words ("critura" -> "Escritura").
"""

import re
import unicodedata

from sqlalchemy import ColumnElement, and_, case, exists, func, literal, or_, select, text
from sqlalchemy.sql.elements import ClauseElement

from app.models import Book, BookTag, Tag

MIN_QUERY_LENGTH = 2


def normalize(value: str | None) -> str:
    if not value:
        return ""
    decomposed = unicodedata.normalize("NFKD", str(value))
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return stripped.casefold()


def query_tokens(raw: str | None) -> list[str]:
    return [t for t in re.findall(r"\w+", normalize(raw), flags=re.UNICODE) if t]


def isbn_fragment(raw: str | None) -> str | None:
    """Return the digits of a query that looks like (part of) an ISBN."""
    if not raw:
        return None
    compact = re.sub(r"[\s\-]", "", raw.strip())
    if len(compact) >= 4 and re.fullmatch(r"\d+[Xx]?", compact):
        return compact.upper()
    return None


def escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _contains(column: ColumnElement, token: str) -> ColumnElement[bool]:
    return func.hl_norm(column).like(f"%{escape_like(token)}%", escape="\\")


def _book_haystack() -> ColumnElement[str]:
    return (
        func.coalesce(Book.title, "")
        + literal(" ")
        + func.coalesce(Book.subtitle, "")
        + literal(" ")
        + func.coalesce(Book.authors_json, "")
        + literal(" ")
        + func.coalesce(Book.publisher, "")
        + literal(" ")
        + func.coalesce(Book.isbn13, "")
        + literal(" ")
        + func.coalesce(Book.isbn10, "")
    )


def book_match_clause(raw: str) -> ClauseElement | None:
    """WHERE clause matching books whose fields (or tag names) contain every token."""
    tokens = query_tokens(raw)
    if not tokens:
        return None

    haystack = _book_haystack()
    per_token = []
    for token in tokens:
        tag_hit = exists(
            select(BookTag.book_id)
            .join(Tag, Tag.id == BookTag.tag_id)
            .where(BookTag.book_id == Book.id)
            .where(_contains(Tag.name, token))
        )
        per_token.append(or_(_contains(haystack, token), tag_hit))

    clause = and_(*per_token)

    digits = isbn_fragment(raw)
    if digits:
        clause = or_(
            clause,
            Book.isbn13.like(f"%{digits}%"),
            Book.isbn10.like(f"%{digits}%"),
        )

    # Keep FTS5 for descriptions, so synopsis words still find the book.
    fts_expr = " ".join(f'"{t}"*' for t in tokens)
    in_description = Book.id.in_(
        select(text("rowid")).select_from(text("books_fts")).where(
            text("books_fts MATCH :fts_q").bindparams(fts_q=f"description : ({fts_expr})")
        )
    )
    return or_(clause, in_description)


def book_relevance(raw: str) -> ColumnElement[int]:
    """Lower is better: title prefix, title contains, author contains, rest."""
    phrase = escape_like(" ".join(query_tokens(raw)))
    title = func.hl_norm(Book.title)
    return case(
        (title.like(f"{phrase}%", escape="\\"), 0),
        (title.like(f"%{phrase}%", escape="\\"), 1),
        (func.hl_norm(Book.authors_json).like(f"%{phrase}%", escape="\\"), 2),
        else_=3,
    )


def contains_all(column: ColumnElement, raw: str) -> ClauseElement | None:
    tokens = query_tokens(raw)
    if not tokens:
        return None
    return and_(*(_contains(column, t) for t in tokens))
