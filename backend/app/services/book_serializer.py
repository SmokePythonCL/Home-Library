from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models import Book, BookTag, Copy, Ebook
from app.schemas import (
    KINDLE_SUPPORTED_FORMATS,
    BookOut,
    CopyOut,
    EbookOut,
    EbookProgressOut,
    LoanSummary,
    ReadingLogOut,
    TagOut,
)


def serialize_ebook(ebook: Ebook, current_user_id: int) -> EbookOut:
    user_prog = next(
        (p for p in ebook.progress_entries if p.user_id == current_user_id),
        None,
    )
    return EbookOut(
        id=ebook.id,
        book_id=ebook.book_id,
        format=ebook.format,
        original_filename=ebook.original_filename,
        file_size=ebook.file_size,
        kindle_supported=ebook.format in KINDLE_SUPPORTED_FORMATS,
        created_at=ebook.created_at,
        progress=EbookProgressOut.model_validate(user_prog) if user_prog else None,
    )


def serialize_book(book: Book, current_user_id: int) -> BookOut:
    copies_out: list[CopyOut] = []
    available_count = 0
    for c in book.copies:
        active_loan = next((l for l in c.loans if l.returned_at is None), None)
        if active_loan is None:
            available_count += 1
        copies_out.append(
            CopyOut(
                id=c.id,
                book_id=c.book_id,
                location_id=c.location_id,
                location_name=c.location.name if c.location else None,
                copy_number=c.copy_number,
                condition=c.condition,
                owner_name=c.owner_name,
                notes=c.notes,
                active_loan=LoanSummary.model_validate(active_loan) if active_loan else None,
            )
        )

    ebooks_out = [serialize_ebook(eb, current_user_id) for eb in book.ebooks]
    digital_formats = list(dict.fromkeys(eb.format for eb in book.ebooks))

    tags_out = [
        TagOut(id=bt.tag.id, name=bt.tag.name, color=bt.tag.color)
        for bt in book.book_tags
        if bt.tag is not None
    ]

    user_log = next((r for r in book.reading_logs if r.user_id == current_user_id), None)

    return BookOut(
        id=book.id,
        isbn13=book.isbn13,
        isbn10=book.isbn10,
        title=book.title,
        subtitle=book.subtitle,
        authors=book.authors,
        publisher=book.publisher,
        published_year=book.published_year,
        page_count=book.page_count,
        language=book.language,
        description=book.description,
        categories=book.categories,
        cover_path=book.cover_path,
        source=book.source,
        created_at=book.created_at,
        updated_at=book.updated_at,
        copies=copies_out,
        ebooks=ebooks_out,
        tags=tags_out,
        reading=ReadingLogOut.model_validate(user_log) if user_log else None,
        copy_count=len(copies_out),
        available_count=available_count,
        has_ebook=len(ebooks_out) > 0,
        digital_formats=digital_formats,
    )


async def load_book_full(db: AsyncSession, book_id: int) -> Book | None:
    stmt = (
        select(Book)
        .where(Book.id == book_id)
        .options(
            selectinload(Book.copies).selectinload(Copy.location),
            selectinload(Book.copies).selectinload(Copy.loans),
            selectinload(Book.ebooks).selectinload(Ebook.progress_entries),
            selectinload(Book.book_tags).selectinload(BookTag.tag),
            selectinload(Book.reading_logs),
        )
        # Refresh relationships already cached in the session (e.g. right after tag/copy edits).
        .execution_options(populate_existing=True)
    )
    return (await db.execute(stmt)).scalar_one_or_none()
