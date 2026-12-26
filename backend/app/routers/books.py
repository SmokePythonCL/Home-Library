from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth import get_current_user
from app.database import get_db
from app.models import Book, BookTag, Copy, Ebook, Location, User
from app.ratelimit import rate_limiter
from app.schemas import (
    BookAssistRequest,
    BookAssistResponse,
    BookCreate,
    BookOut,
    BookUpdate,
    CopyCreate,
    CopyOut,
    CopyUpdate,
    IsbnLookupResponse,
    LoanSummary,
    PhotoExtractResponse,
)
from app.services.book_serializer import load_book_full, serialize_book
from app.services.metadata import (
    cache_external_cover,
    download_and_save_cover,
    lookup_isbn_external,
    normalize_isbn,
    save_cover_bytes,
    search_metadata_by_text,
)
from app.services.catalog import BookFilters, query_books
from app.services.ebooks import delete_ebook_file
from app.services.book_assist import assist_book
from app.services.gemini import GeminiError, is_gemini_configured
from app.services.safe_fetch import UnsafeUrlError
from app.services.tagging import match_existing_tags
from app.services.vision import InvalidImageError, extract_book_from_photo
from app.uploads import MAX_IMAGE_MB, read_upload

router = APIRouter(prefix="/api/books", tags=["books"])


@router.get("", response_model=dict)
async def list_books(
    q: str | None = Query(default=None),
    location_id: int | None = Query(default=None),
    tag_id: int | None = Query(default=None),
    reading_status: str | None = Query(default=None),
    loaned_only: bool = Query(default=False),
    without_cover: bool = Query(default=False),
    format: str | None = Query(default=None, pattern="^(physical|digital)$"),
    ebook_format: str | None = Query(default=None),
    sort: str = Query(default="recent", pattern="^(recent|title_asc|author_asc|year_desc)$"),
    language: str | None = Query(default=None),
    author: str | None = Query(default=None),
    limit: int = Query(default=60, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    filters = BookFilters(
        q=q,
        location_id=location_id,
        tag_id=tag_id,
        reading_status=reading_status,
        loaned_only=loaned_only,
        without_cover=without_cover,
        format=format,  # type: ignore[arg-type]
        ebook_format=ebook_format,
        sort=sort,  # type: ignore[arg-type]
        language=language,
        author=author,
        limit=limit,
        offset=offset,
    )
    books, total = await query_books(db, current_user.id, filters)
    return {
        "items": [serialize_book(b, current_user.id) for b in books],
        "total": total,
    }


@router.get("/search-external")
async def search_external_books(
    q: str = Query(min_length=2),
    _user: User = Depends(get_current_user),
) -> list:
    return await search_metadata_by_text(query_text=q, limit=6)


@router.get("/search-covers")
async def search_book_covers(
    q: str = Query(min_length=2),
    _user: User = Depends(get_current_user),
) -> list[dict[str, str | list[str] | None]]:
    candidates = await search_metadata_by_text(query_text=q, limit=8)
    covers: list[dict[str, str | list[str] | None]] = []
    seen_urls: set[str] = set()
    for c in candidates:
        if c.cover_url and c.cover_url not in seen_urls:
            seen_urls.add(c.cover_url)
            covers.append(
                {
                    "title": c.title,
                    "authors": c.authors,
                    "cover_url": c.cover_url,
                }
            )
        if len(covers) >= 6:
            break
    return covers


@router.get("/lookup/{raw_isbn}", response_model=IsbnLookupResponse)
async def lookup_isbn(
    raw_isbn: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> IsbnLookupResponse:
    isbn13, isbn10 = normalize_isbn(raw_isbn)
    if not isbn13 and not isbn10:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El código ISBN no es válido",
        )

    stmt = (
        select(Book)
        .where(
            or_(
                *(
                    cond
                    for cond in (
                        Book.isbn13 == isbn13 if isbn13 else None,
                        Book.isbn10 == isbn10 if isbn10 else None,
                    )
                    if cond is not None
                )
            )
        )
        .options(
            selectinload(Book.copies).selectinload(Copy.location),
            selectinload(Book.copies).selectinload(Copy.loans),
            selectinload(Book.ebooks).selectinload(Ebook.progress_entries),
            selectinload(Book.book_tags).selectinload(BookTag.tag),
            selectinload(Book.reading_logs),
        )
    )
    existing = (await db.execute(stmt.limit(1))).scalars().first()
    if existing is not None:
        return IsbnLookupResponse(
            isbn13=isbn13,
            isbn10=isbn10,
            exists_locally=True,
            existing_book=serialize_book(existing, current_user.id),
            metadata=None,
            found_external=False,
        )

    external = await lookup_isbn_external(isbn13, isbn10) if isbn13 else None
    if external and external.cover_url:
        cached = await cache_external_cover(external.cover_url)
        external.cover_url = cached
    return IsbnLookupResponse(
        isbn13=isbn13,
        isbn10=isbn10,
        exists_locally=False,
        existing_book=None,
        metadata=external,
        found_external=external is not None,
    )


from pydantic import BaseModel

@router.post("/upload-cover")
async def upload_temp_cover(
    file: UploadFile = File(...),
    _user: User = Depends(get_current_user),
) -> dict[str, str]:
    raw = await read_upload(file, MAX_IMAGE_MB)
    cover_path = await save_cover_bytes(raw)
    if not cover_path:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Imagen no válida")
    return {"cover_path": cover_path}


class CoverUrlPayload(BaseModel):
    url: str


class BulkBookUpdatePayload(BaseModel):
    book_ids: list[int]
    location_id: int | None = None
    add_tag_id: int | None = None


@router.post("/bulk-update")
async def bulk_update_books(
    payload: BulkBookUpdatePayload,
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, int]:
    if not payload.book_ids:
        return {"updated": 0}

    if "location_id" in payload.model_fields_set:
        copies_res = await db.execute(
            select(Copy).where(Copy.book_id.in_(payload.book_ids))
        )
        for c in copies_res.scalars().all():
            c.location_id = payload.location_id

    if payload.add_tag_id is not None:
        existing_links = await db.execute(
            select(BookTag.book_id).where(
                (BookTag.book_id.in_(payload.book_ids))
                & (BookTag.tag_id == payload.add_tag_id)
            )
        )
        already = {row[0] for row in existing_links.fetchall()}
        for bid in set(payload.book_ids) - already:
            db.add(BookTag(book_id=bid, tag_id=payload.add_tag_id))

    await db.commit()
    return {"updated": len(set(payload.book_ids))}


@router.post("/upload-cover-url")
async def upload_temp_cover_from_url(
    payload: CoverUrlPayload,
    _user: User = Depends(get_current_user),
) -> dict[str, str]:
    url = payload.url.strip()
    if not (url.startswith("http://") or url.startswith("https://")):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="La URL debe comenzar con http:// o https://",
        )
    try:
        cover_path = await download_and_save_cover(url)
    except UnsafeUrlError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    if not cover_path:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No se pudo descargar una imagen válida desde esa URL",
        )
    return {"cover_path": cover_path}


@router.post("/extract-photo", response_model=PhotoExtractResponse)
async def extract_photo(
    file: UploadFile = File(...),
    back_file: UploadFile | None = File(default=None),
    isbn: str | None = Form(default=None),
    current_user: User = Depends(get_current_user),
) -> PhotoExtractResponse:
    if not rate_limiter.allow(f"extract-photo:{current_user.id}", limit=20, window_seconds=60):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Demasiadas fotos seguidas; espera un minuto",
        )
    raw = await read_upload(file, MAX_IMAGE_MB)
    back_raw = await read_upload(back_file, MAX_IMAGE_MB) if back_file is not None else None
    try:
        return await extract_book_from_photo(raw, back_raw, (isbn or "").strip() or None)
    except InvalidImageError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post("/assist", response_model=BookAssistResponse)
async def assist(
    payload: BookAssistRequest,
    current_user: User = Depends(get_current_user),
) -> BookAssistResponse:
    """Chat with Gemini about the record being edited; returns proposed changes, saves nothing."""
    if not is_gemini_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Configura GEMINI_API_KEY para usar el asistente",
        )
    if not rate_limiter.allow(f"assist:{current_user.id}", limit=20, window_seconds=60):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Demasiados mensajes; espera un minuto",
        )
    try:
        return await assist_book(payload)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except GeminiError as exc:
        # 503, not 502: Cloudflare may replace the body of a 502 with its own error page.
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)
        ) from exc


@router.post("", response_model=BookOut, status_code=status.HTTP_201_CREATED)
async def create_book(
    payload: BookCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> BookOut:
    isbn13, isbn10 = (None, None)
    if payload.isbn13 or payload.isbn10:
        isbn13, isbn10 = normalize_isbn(payload.isbn13 or payload.isbn10)
        if not isbn13 and payload.isbn13:
            isbn13 = payload.isbn13.strip()
        if not isbn10 and payload.isbn10:
            isbn10 = payload.isbn10.strip()

    if isbn13:
        existing = await db.scalar(select(Book).where(Book.isbn13 == isbn13))
        if existing:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Ya existe un libro con ISBN {isbn13}",
            )

    cover_path = payload.cover_path
    if not cover_path and payload.cover_url:
        if payload.cover_url.startswith("/covers/"):
            cover_path = payload.cover_url
        else:
            cover_path = await cache_external_cover(payload.cover_url)

    book = Book(
        isbn13=isbn13,
        isbn10=isbn10,
        title=payload.title.strip(),
        subtitle=payload.subtitle.strip() if payload.subtitle else None,
        publisher=payload.publisher.strip() if payload.publisher else None,
        published_year=payload.published_year,
        page_count=payload.page_count,
        language=payload.language.strip().lower() if payload.language else None,
        description=payload.description.strip() if payload.description else None,
        cover_path=cover_path,
        source=payload.source,
        created_by=current_user.id,
    )
    book.authors = payload.authors
    book.categories = payload.categories
    db.add(book)
    await db.flush()

    tag_ids_to_link = set(payload.tag_ids)
    if payload.auto_tags and payload.categories:
        tag_ids_to_link |= await match_existing_tags(db, payload.categories)

    for tid in tag_ids_to_link:
        db.add(BookTag(book_id=book.id, tag_id=tid))

    if payload.create_physical_copy:
        initial_copy = Copy(
            book_id=book.id,
            location_id=payload.location_id,
            copy_number=1,
            condition=payload.condition,
            owner_name=payload.owner_name,
            notes=payload.copy_notes,
        )
        db.add(initial_copy)
    await db.commit()

    full = await load_book_full(db, book.id)
    assert full is not None
    return serialize_book(full, current_user.id)


@router.get("/{book_id}", response_model=BookOut)
async def get_book(
    book_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> BookOut:
    book = await load_book_full(db, book_id)
    if book is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Libro no encontrado")
    return serialize_book(book, current_user.id)


@router.patch("/{book_id}", response_model=BookOut)
async def update_book(
    book_id: int,
    payload: BookUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> BookOut:
    book = await load_book_full(db, book_id)
    if book is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Libro no encontrado")

    if payload.title is not None:
        book.title = payload.title.strip()
    if payload.subtitle is not None:
        book.subtitle = payload.subtitle.strip() or None
    if payload.isbn13 is not None or payload.isbn10 is not None:
        raw = payload.isbn13 or payload.isbn10
        if raw:
            n13, n10 = normalize_isbn(raw)
            book.isbn13 = n13 or (payload.isbn13.strip() if payload.isbn13 else None)
            book.isbn10 = n10 or (payload.isbn10.strip() if payload.isbn10 else None)
    if payload.authors is not None:
        book.authors = payload.authors
    if payload.publisher is not None:
        book.publisher = payload.publisher.strip() or None
    if payload.published_year is not None:
        book.published_year = payload.published_year
    if payload.page_count is not None:
        book.page_count = payload.page_count
    if payload.language is not None:
        book.language = payload.language.strip().lower() or None
    if payload.description is not None:
        book.description = payload.description.strip() or None
    if payload.categories is not None:
        book.categories = payload.categories
    if "cover_path" in payload.model_fields_set:
        book.cover_path = payload.cover_path
    if payload.tag_ids is not None:
        await db.execute(
            BookTag.__table__.delete().where(BookTag.book_id == book.id)
        )
        for tid in set(payload.tag_ids):
            db.add(BookTag(book_id=book.id, tag_id=tid))

    await db.commit()
    refreshed = await load_book_full(db, book_id)
    assert refreshed is not None
    return serialize_book(refreshed, current_user.id)


@router.delete("/{book_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_book(
    book_id: int,
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    book = (
        await db.execute(
            select(Book).where(Book.id == book_id).options(selectinload(Book.ebooks))
        )
    ).scalar_one_or_none()
    if book is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Libro no encontrado")
    ebook_files = [eb.storage_filename for eb in book.ebooks]
    await db.delete(book)
    await db.commit()
    for fname in ebook_files:
        delete_ebook_file(fname)


@router.post("/{book_id}/cover", response_model=BookOut)
async def upload_cover(
    book_id: int,
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> BookOut:
    book = await db.get(Book, book_id)
    if book is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Libro no encontrado")
    raw = await read_upload(file, MAX_IMAGE_MB)
    cover_path = await save_cover_bytes(raw)
    if not cover_path:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Imagen no válida")
    book.cover_path = cover_path
    await db.commit()
    full = await load_book_full(db, book_id)
    assert full is not None
    return serialize_book(full, current_user.id)


@router.post("/{book_id}/copies", response_model=CopyOut, status_code=status.HTTP_201_CREATED)
async def add_copy(
    book_id: int,
    payload: CopyCreate,
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> CopyOut:
    book = await load_book_full(db, book_id)
    if book is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Libro no encontrado")

    next_num = max((c.copy_number for c in book.copies), default=0) + 1
    copy = Copy(
        book_id=book_id,
        location_id=payload.location_id,
        copy_number=next_num,
        condition=payload.condition,
        owner_name=payload.owner_name,
        notes=payload.notes,
    )
    db.add(copy)
    await db.commit()
    await db.refresh(copy)
    loc_name = None
    if copy.location_id:
        loc = await db.get(Location, copy.location_id)
        loc_name = loc.name if loc else None
    return CopyOut(
        id=copy.id,
        book_id=copy.book_id,
        location_id=copy.location_id,
        location_name=loc_name,
        copy_number=copy.copy_number,
        condition=copy.condition,
        owner_name=copy.owner_name,
        notes=copy.notes,
        active_loan=None,
    )


@router.patch("/{book_id}/copies/{copy_id}", response_model=CopyOut)
async def update_copy(
    book_id: int,
    copy_id: int,
    payload: CopyUpdate,
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> CopyOut:
    stmt = (
        select(Copy)
        .where((Copy.id == copy_id) & (Copy.book_id == book_id))
        .options(selectinload(Copy.location), selectinload(Copy.loans))
    )
    copy = (await db.execute(stmt)).scalar_one_or_none()
    if copy is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ejemplar no encontrado")

    if "location_id" in payload.model_fields_set:
        copy.location_id = payload.location_id
    if payload.condition is not None:
        copy.condition = payload.condition
    if payload.owner_name is not None:
        copy.owner_name = payload.owner_name
    if payload.notes is not None:
        copy.notes = payload.notes

    await db.commit()
    # populate_existing reloads relationships cached on the identity map (e.g. the old location).
    copy = (await db.execute(stmt.execution_options(populate_existing=True))).scalar_one()
    active_loan = next((l for l in copy.loans if l.returned_at is None), None)
    return CopyOut(
        id=copy.id,
        book_id=copy.book_id,
        location_id=copy.location_id,
        location_name=copy.location.name if copy.location else None,
        copy_number=copy.copy_number,
        condition=copy.condition,
        owner_name=copy.owner_name,
        notes=copy.notes,
        active_loan=LoanSummary.model_validate(active_loan) if active_loan else None,
    )


@router.delete("/{book_id}/copies/{copy_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_copy(
    book_id: int,
    copy_id: int,
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    copy = await db.scalar(select(Copy).where((Copy.id == copy_id) & (Copy.book_id == book_id)))
    if copy is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ejemplar no encontrado")
    await db.delete(copy)
    await db.commit()
