from collections import Counter

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth import get_current_user
from app.database import get_db
from app.models import Book, BookTag, Copy, Loan, Location, Tag, User
from app.services.search import (
    MIN_QUERY_LENGTH,
    book_match_clause,
    book_relevance,
    contains_all,
    normalize,
    query_tokens,
)

router = APIRouter(prefix="/api/search", tags=["search"])


def _empty() -> dict:
    return {"books": [], "authors": [], "locations": [], "tags": [], "loans": []}


@router.get("")
async def global_search(
    q: str = Query(default=""),
    limit: int = Query(default=8, ge=1, le=30),
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    raw = q.strip()
    tokens = query_tokens(raw)
    if len(raw) < MIN_QUERY_LENGTH or not tokens:
        return _empty()

    match = book_match_clause(raw)
    books_total = await db.scalar(select(func.count()).select_from(Book).where(match)) or 0
    books = (
        await db.execute(
            select(Book)
            .where(match)
            .options(selectinload(Book.copies).selectinload(Copy.location))
            .order_by(book_relevance(raw), Book.title.asc())
            .limit(limit)
        )
    ).scalars().all()

    author_rows = (
        await db.execute(select(Book.authors_json).where(contains_all(Book.authors_json, raw)))
    ).scalars().all()
    author_counts: Counter[str] = Counter()
    display_name: dict[str, str] = {}
    for authors_json in author_rows:
        probe = Book(authors_json=authors_json)
        for name in probe.authors:
            norm = normalize(name)
            if all(t in norm for t in tokens):
                author_counts[norm] += 1
                display_name.setdefault(norm, name)

    location_match = or_(
        *(
            clause
            for clause in (
                contains_all(Location.name, raw),
                contains_all(Location.room, raw),
                contains_all(Location.shelf, raw),
            )
            if clause is not None
        )
    )
    location_rows = (
        await db.execute(
            select(Location, func.count(func.distinct(Copy.book_id)))
            .outerjoin(Copy, Copy.location_id == Location.id)
            .where(location_match)
            .group_by(Location.id)
            .order_by(Location.name.asc())
            .limit(limit)
        )
    ).all()

    tag_rows = (
        await db.execute(
            select(Tag, func.count(BookTag.book_id))
            .outerjoin(BookTag, BookTag.tag_id == Tag.id)
            .where(contains_all(Tag.name, raw))
            .group_by(Tag.id)
            .order_by(Tag.name.asc())
            .limit(limit)
        )
    ).all()

    loan_rows = (
        await db.execute(
            select(Loan, Book.id, Book.title)
            .join(Copy, Copy.id == Loan.copy_id)
            .join(Book, Book.id == Copy.book_id)
            .where(Loan.returned_at.is_(None))
            .where(contains_all(Loan.borrower_name, raw))
            .order_by(Loan.due_date.asc().nulls_last())
            .limit(limit)
        )
    ).all()

    return {
        "books_total": books_total,
        "books": [
            {
                "id": b.id,
                "title": b.title,
                "subtitle": b.subtitle,
                "authors": b.authors,
                "published_year": b.published_year,
                "cover_path": b.cover_path,
                "locations": sorted({c.location.name for c in b.copies if c.location}),
            }
            for b in books
        ],
        "authors": [
            {"name": display_name[norm], "book_count": count}
            for norm, count in author_counts.most_common(limit)
        ],
        "locations": [
            {"id": loc.id, "name": loc.name, "room": loc.room, "book_count": count}
            for loc, count in location_rows
        ],
        "tags": [
            {"id": tag.id, "name": tag.name, "color": tag.color, "book_count": count}
            for tag, count in tag_rows
        ],
        "loans": [
            {
                "id": loan.id,
                "borrower_name": loan.borrower_name,
                "due_date": loan.due_date.isoformat() if loan.due_date else None,
                "book_id": book_id,
                "book_title": title,
            }
            for loan, book_id, title in loan_rows
        ],
    }
