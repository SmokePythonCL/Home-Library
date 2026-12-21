"""REST endpoints for digital books (upload, streaming, reading progress, Send-to-Kindle)."""

from __future__ import annotations

import asyncio
from datetime import date

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth import get_current_user
from app.config import settings
from app.database import get_db
from app.models import Book, BookTag, Ebook, EbookBookmark, EbookProgress, ReadingLog, User
from app.schemas import (
    ContinueReadingItem,
    EbookBookmarkCreate,
    EbookBookmarkOut,
    EbookImportResponse,
    EbookOut,
    EbookProgressOut,
    EbookProgressUpsert,
    SendKindleRequest,
    SendKindleResponse,
)
from app.services.book_serializer import load_book_full, serialize_book, serialize_ebook
from app.services.ebooks import (
    EbookDrmError,
    EbookParseError,
    compute_sha256,
    delete_ebook_file,
    mime_for_format,
    parse_ebook_bytes,
    resolve_ebook_path,
    save_ebook_bytes,
    save_parsed_cover,
    slugify_download_name,
)
from app.services.kindle import (
    KindleConfigError,
    KindleDeliveryError,
    send_ebook_to_kindle,
)
from app.services.oauth import rate_limiter
from app.services.tagging import match_existing_tags

router = APIRouter(prefix="/api", tags=["ebooks"])

_READ_CHUNK = 1024 * 1024  # 1 MB


async def _read_upload_bounded(file: UploadFile) -> bytes:
    max_bytes = settings.max_ebook_mb * 1024 * 1024
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await file.read(_READ_CHUNK)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail=f"El archivo supera el límite de {settings.max_ebook_mb} MB",
            )
        chunks.append(chunk)
    raw = b"".join(chunks)
    if not raw:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Archivo vacío")
    return raw


@router.post("/ebooks/import", response_model=EbookImportResponse, status_code=status.HTTP_201_CREATED)
async def import_ebook(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> EbookImportResponse:
    """Upload a digital book: creates a digital-only Book or attaches to an existing Book by ISBN."""
    raw = await _read_upload_bounded(file)
    filename = (file.filename or "libro.epub").strip()

    sha256 = compute_sha256(raw)
    existing_eb = (
        await db.execute(select(Ebook).where(Ebook.sha256 == sha256).limit(1))
    ).scalar_one_or_none()
    if existing_eb is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Este archivo digital ya existe en la biblioteca (libro #{existing_eb.book_id})",
        )

    try:
        parsed = await asyncio.to_thread(parse_ebook_bytes, raw, filename)
    except EbookDrmError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    except EbookParseError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    # Check if a Book with the same ISBN already exists in the catalog
    target_book: Book | None = None
    if parsed.isbn13:
        target_book = (
            await db.execute(select(Book).where(Book.isbn13 == parsed.isbn13).limit(1))
        ).scalar_one_or_none()
    if target_book is None and parsed.isbn10:
        target_book = (
            await db.execute(select(Book).where(Book.isbn10 == parsed.isbn10).limit(1))
        ).scalar_one_or_none()

    cover_path = await asyncio.to_thread(save_parsed_cover, parsed)
    storage_filename, _ = await asyncio.to_thread(save_ebook_bytes, raw, parsed.format)

    try:
        if target_book is not None:
            action = "attached_existing"
            if not target_book.cover_path and cover_path:
                target_book.cover_path = cover_path
            if not target_book.description and parsed.description:
                target_book.description = parsed.description
            if not target_book.publisher and parsed.publisher:
                target_book.publisher = parsed.publisher
            if not target_book.published_year and parsed.published_year:
                target_book.published_year = parsed.published_year
            if not target_book.page_count and parsed.page_count:
                target_book.page_count = parsed.page_count
            if not target_book.language and parsed.language:
                target_book.language = parsed.language
        else:
            action = "created"
            target_book = Book(
                isbn13=parsed.isbn13,
                isbn10=parsed.isbn10,
                title=parsed.title,
                subtitle=parsed.subtitle,
                publisher=parsed.publisher,
                published_year=parsed.published_year,
                page_count=parsed.page_count,
                language=parsed.language,
                description=parsed.description,
                cover_path=cover_path,
                source="ebook",
                created_by=current_user.id,
            )
            target_book.authors = parsed.authors
            target_book.categories = parsed.categories
            db.add(target_book)
            await db.flush()

            if parsed.categories:
                matched_tags = await match_existing_tags(db, parsed.categories)
                for tid in matched_tags:
                    db.add(BookTag(book_id=target_book.id, tag_id=tid))

        ebook = Ebook(
            book_id=target_book.id,
            format=parsed.format,
            storage_filename=storage_filename,
            original_filename=filename[:255],
            file_size=len(raw),
            sha256=sha256,
            uploaded_by=current_user.id,
        )
        db.add(ebook)
        await db.commit()
    except Exception:
        delete_ebook_file(storage_filename)
        raise

    full = await load_book_full(db, target_book.id)
    assert full is not None
    book_out = serialize_book(full, current_user.id)
    ebook_out = next((e for e in book_out.ebooks if e.id == ebook.id), None)
    assert ebook_out is not None
    return EbookImportResponse(action=action, book=book_out, ebook=ebook_out)


@router.post("/books/{book_id}/ebooks", response_model=EbookOut, status_code=status.HTTP_201_CREATED)
async def attach_ebook_to_book(
    book_id: int,
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> EbookOut:
    book = await db.get(Book, book_id)
    if book is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Libro no encontrado")

    raw = await _read_upload_bounded(file)
    filename = (file.filename or "libro.epub").strip()
    sha256 = compute_sha256(raw)

    existing_eb = (
        await db.execute(select(Ebook).where(Ebook.sha256 == sha256).limit(1))
    ).scalar_one_or_none()
    if existing_eb is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Este archivo digital ya existe en la biblioteca (libro #{existing_eb.book_id})",
        )

    try:
        parsed = await asyncio.to_thread(parse_ebook_bytes, raw, filename)
    except EbookDrmError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    except EbookParseError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    storage_filename, _ = await asyncio.to_thread(save_ebook_bytes, raw, parsed.format)
    try:
        if not book.cover_path:
            cover_path = await asyncio.to_thread(save_parsed_cover, parsed)
            if cover_path:
                book.cover_path = cover_path

        ebook = Ebook(
            book_id=book_id,
            format=parsed.format,
            storage_filename=storage_filename,
            original_filename=filename[:255],
            file_size=len(raw),
            sha256=sha256,
            uploaded_by=current_user.id,
        )
        db.add(ebook)
        await db.commit()
    except Exception:
        delete_ebook_file(storage_filename)
        raise

    loaded = (
        await db.execute(
            select(Ebook)
            .where(Ebook.id == ebook.id)
            .options(selectinload(Ebook.progress_entries))
        )
    ).scalar_one()
    return serialize_ebook(loaded, current_user.id)


@router.get("/ebooks/continue-reading", response_model=list[ContinueReadingItem])
async def continue_reading(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[ContinueReadingItem]:
    """Return digital books currently in progress (1%..99%) for the current user."""
    stmt = (
        select(EbookProgress)
        .where(
            (EbookProgress.user_id == current_user.id)
            & (EbookProgress.progress > 0.005)
            & (EbookProgress.progress < 0.995)
        )
        .options(selectinload(EbookProgress.ebook).selectinload(Ebook.book))
        .order_by(EbookProgress.updated_at.desc())
        .limit(8)
    )
    rows = (await db.execute(stmt)).scalars().all()
    items: list[ContinueReadingItem] = []
    seen_books: set[int] = set()
    for prog in rows:
        eb = prog.ebook
        if eb is None or eb.book is None or eb.book_id in seen_books:
            continue
        seen_books.add(eb.book_id)
        items.append(
            ContinueReadingItem(
                ebook_id=eb.id,
                book_id=eb.book_id,
                title=eb.book.title,
                authors=eb.book.authors,
                cover_path=eb.book.cover_path,
                format=eb.format,
                progress=prog.progress,
                chapter_title=prog.chapter_title,
                updated_at=prog.updated_at,
            )
        )
    return items


@router.get("/ebooks/{ebook_id}", response_model=dict)
async def get_ebook_detail(
    ebook_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    stmt = (
        select(Ebook)
        .where(Ebook.id == ebook_id)
        .options(selectinload(Ebook.progress_entries), selectinload(Ebook.book))
    )
    ebook = (await db.execute(stmt)).scalar_one_or_none()
    if ebook is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archivo digital no encontrado")
    return {
        "ebook": serialize_ebook(ebook, current_user.id),
        "book": {
            "id": ebook.book.id,
            "title": ebook.book.title,
            "subtitle": ebook.book.subtitle,
            "authors": ebook.book.authors,
            "cover_path": ebook.book.cover_path,
        },
    }


@router.get("/ebooks/{ebook_id}/file")
async def download_ebook_file(
    ebook_id: int,
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> FileResponse:
    stmt = select(Ebook).where(Ebook.id == ebook_id).options(selectinload(Ebook.book))
    ebook = (await db.execute(stmt)).scalar_one_or_none()
    if ebook is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archivo digital no encontrado")

    path = resolve_ebook_path(ebook.storage_filename)
    if path is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archivo no encontrado en disco")

    download_name = slugify_download_name(ebook.book.title if ebook.book else "libro", ebook.format)
    return FileResponse(
        path=path,
        media_type=mime_for_format(ebook.format),
        filename=download_name,
        headers={
            "ETag": f'"{ebook.sha256}"',
            "Cache-Control": "private, max-age=3600",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.delete("/ebooks/{ebook_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_ebook(
    ebook_id: int,
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    ebook = await db.get(Ebook, ebook_id)
    if ebook is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archivo digital no encontrado")
    storage_filename = ebook.storage_filename
    await db.delete(ebook)
    await db.commit()
    delete_ebook_file(storage_filename)


@router.get("/ebooks/{ebook_id}/progress", response_model=EbookProgressOut)
async def get_ebook_progress(
    ebook_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> EbookProgressOut:
    ebook = await db.get(Ebook, ebook_id)
    if ebook is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archivo digital no encontrado")
    prog = (
        await db.execute(
            select(EbookProgress).where(
                (EbookProgress.ebook_id == ebook_id) & (EbookProgress.user_id == current_user.id)
            )
        )
    ).scalar_one_or_none()
    if prog is None:
        return EbookProgressOut(cfi=None, progress=0.0, chapter_title=None, updated_at=None)
    return EbookProgressOut.model_validate(prog)


@router.put("/ebooks/{ebook_id}/progress", response_model=EbookProgressOut)
async def save_ebook_progress(
    ebook_id: int,
    payload: EbookProgressUpsert,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> EbookProgressOut:
    ebook = await db.get(Ebook, ebook_id)
    if ebook is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archivo digital no encontrado")

    prog = (
        await db.execute(
            select(EbookProgress).where(
                (EbookProgress.ebook_id == ebook_id) & (EbookProgress.user_id == current_user.id)
            )
        )
    ).scalar_one_or_none()

    if prog is None:
        prog = EbookProgress(
            user_id=current_user.id,
            ebook_id=ebook_id,
            cfi=payload.cfi,
            progress=payload.progress,
            chapter_title=payload.chapter_title,
        )
        db.add(prog)
    else:
        prog.cfi = payload.cfi
        prog.progress = payload.progress
        prog.chapter_title = payload.chapter_title

    # Automatically transition ReadingLog to "reading" once the user begins reading
    if payload.progress > 0.01:
        rlog = (
            await db.execute(
                select(ReadingLog).where(
                    (ReadingLog.book_id == ebook.book_id) & (ReadingLog.user_id == current_user.id)
                )
            )
        ).scalar_one_or_none()
        if rlog is None:
            db.add(
                ReadingLog(
                    user_id=current_user.id,
                    book_id=ebook.book_id,
                    status="reading",
                    started_at=date.today(),
                )
            )
        elif rlog.status == "want_to_read":
            rlog.status = "reading"
            if rlog.started_at is None:
                rlog.started_at = date.today()

    await db.commit()
    await db.refresh(prog)
    return EbookProgressOut.model_validate(prog)


@router.get("/ebooks/{ebook_id}/bookmarks", response_model=list[EbookBookmarkOut])
async def list_ebook_bookmarks(
    ebook_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[EbookBookmarkOut]:
    ebook = await db.get(Ebook, ebook_id)
    if ebook is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archivo digital no encontrado")
    rows = (
        await db.execute(
            select(EbookBookmark)
            .where((EbookBookmark.ebook_id == ebook_id) & (EbookBookmark.user_id == current_user.id))
            .order_by(EbookBookmark.created_at.desc(), EbookBookmark.id.desc())
        )
    ).scalars().all()
    return [EbookBookmarkOut.model_validate(b) for b in rows]


@router.post(
    "/ebooks/{ebook_id}/bookmarks",
    response_model=EbookBookmarkOut,
    status_code=status.HTTP_201_CREATED,
)
async def create_ebook_bookmark(
    ebook_id: int,
    payload: EbookBookmarkCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> EbookBookmarkOut:
    ebook = await db.get(Ebook, ebook_id)
    if ebook is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archivo digital no encontrado")
    bm = EbookBookmark(
        user_id=current_user.id,
        ebook_id=ebook_id,
        cfi=payload.cfi.strip(),
        label=payload.label.strip() or "Marcador",
        progress=payload.progress,
    )
    db.add(bm)
    await db.commit()
    await db.refresh(bm)
    return EbookBookmarkOut.model_validate(bm)


@router.delete("/ebooks/{ebook_id}/bookmarks/{bookmark_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_ebook_bookmark(
    ebook_id: int,
    bookmark_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    bm = (
        await db.execute(
            select(EbookBookmark).where(
                (EbookBookmark.id == bookmark_id)
                & (EbookBookmark.ebook_id == ebook_id)
                & (EbookBookmark.user_id == current_user.id)
            )
        )
    ).scalar_one_or_none()
    if bm is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Marcador no encontrado")
    await db.delete(bm)
    await db.commit()


@router.post("/ebooks/{ebook_id}/send-kindle", response_model=SendKindleResponse)
async def send_to_kindle(
    ebook_id: int,
    payload: SendKindleRequest | None = None,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> SendKindleResponse:
    if not rate_limiter.allow(f"kindle:{current_user.id}", limit=10, window_seconds=3600):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Límite de envíos a Kindle alcanzado (máx. 10 por hora)",
        )

    stmt = select(Ebook).where(Ebook.id == ebook_id).options(selectinload(Ebook.book))
    ebook = (await db.execute(stmt)).scalar_one_or_none()
    if ebook is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archivo digital no encontrado")

    target_email = ((payload.target_email if payload else None) or current_user.kindle_email or "").strip()
    if not target_email:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Configura tu correo @kindle.com en Ajustes antes de enviar",
        )

    path = resolve_ebook_path(ebook.storage_filename)
    if path is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archivo no encontrado en disco")

    try:
        filename = await send_ebook_to_kindle(
            ebook_path=path,
            fmt=ebook.format,
            title=ebook.book.title if ebook.book else ebook.original_filename,
            language=ebook.book.language if ebook.book else None,
            target_email=target_email,
        )
    except KindleConfigError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except KindleDeliveryError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc

    return SendKindleResponse(ok=True, sent_to=target_email, filename=filename)
