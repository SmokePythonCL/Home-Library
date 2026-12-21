"""Catalog queries shared by the REST API and the MCP tools."""

from typing import Literal

from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models import Book, BookTag, Copy, Ebook, Loan, ReadingLog
from app.services.search import book_match_clause, book_relevance, contains_all


class BookFilters(BaseModel):
    q: str | None = None
    location_id: int | None = None
    tag_id: int | None = None
    reading_status: str | None = None
    loaned_only: bool = False
    without_cover: bool = False
    format: Literal["physical", "digital"] | None = None
    ebook_format: str | None = None
    sort: Literal["recent", "title_asc", "author_asc", "year_desc"] = "recent"
    language: str | None = None
    author: str | None = None
    limit: int = Field(default=60, ge=1, le=200)
    offset: int = Field(default=0, ge=0)


async def query_books(db: AsyncSession, user_id: int, f: BookFilters) -> tuple[list[Book], int]:
    """Return one page of books matching the filters plus the total count."""
    stmt = select(Book).options(
        selectinload(Book.copies).selectinload(Copy.location),
        selectinload(Book.copies).selectinload(Copy.loans),
        selectinload(Book.ebooks).selectinload(Ebook.progress_entries),
        selectinload(Book.book_tags).selectinload(BookTag.tag),
        selectinload(Book.reading_logs),
    )

    match_clause = book_match_clause(f.q) if f.q else None
    if match_clause is not None:
        stmt = stmt.where(match_clause)

    if f.location_id is not None:
        stmt = stmt.where(Book.copies.any(Copy.location_id == f.location_id))

    if f.tag_id is not None:
        stmt = stmt.where(Book.book_tags.any(BookTag.tag_id == f.tag_id))

    if f.reading_status:
        stmt = stmt.where(
            Book.reading_logs.any(
                (ReadingLog.user_id == user_id) & (ReadingLog.status == f.reading_status)
            )
        )

    if f.loaned_only:
        stmt = stmt.where(Book.copies.any(Copy.loans.any(Loan.returned_at.is_(None))))

    if f.without_cover:
        stmt = stmt.where(Book.cover_path.is_(None) | (Book.cover_path == ""))

    if f.format == "physical":
        stmt = stmt.where(Book.copies.any())
    elif f.format == "digital":
        stmt = stmt.where(Book.ebooks.any())

    if f.ebook_format:
        stmt = stmt.where(Book.ebooks.any(Ebook.format == f.ebook_format.strip().lower()))

    if f.language:
        stmt = stmt.where(Book.language == f.language.strip().lower())

    author_clause = contains_all(Book.authors_json, f.author) if f.author else None
    if author_clause is not None:
        stmt = stmt.where(author_clause)

    # Total count with same filters
    count_stmt = select(func.count()).select_from(stmt.subquery())
    total = await db.scalar(count_stmt) or 0

    if f.sort == "title_asc":
        stmt = stmt.order_by(Book.title.asc(), Book.id.desc())
    elif f.sort == "author_asc":
        stmt = stmt.order_by(Book.authors_json.asc(), Book.title.asc())
    elif f.sort == "year_desc":
        stmt = stmt.order_by(Book.published_year.desc().nulls_last(), Book.title.asc())
    elif match_clause is not None:
        stmt = stmt.order_by(book_relevance(f.q or ""), Book.title.asc())
    else:
        stmt = stmt.order_by(Book.created_at.desc(), Book.id.desc())

    stmt = stmt.limit(f.limit).offset(f.offset)
    books = (await db.execute(stmt)).scalars().all()
    return list(books), total
