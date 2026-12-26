"""OPDS 1.2 catalog endpoints (HTTP Basic Auth + session cookie) for KOReader and e-reader apps."""

from __future__ import annotations

import base64
from collections import Counter
import re
from urllib.parse import quote

from fastapi import APIRouter, Cookie, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import FileResponse
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth import get_current_user, session_user
from app.config import settings
from app.database import get_db
from app.models import Book, BookTag, Ebook, OpdsDevice, Tag, User
from app.ratelimit import ATTEMPT_LIMIT, ATTEMPT_WINDOW, client_network, rate_limiter
from app.schemas import OpdsDeviceCreate, OpdsDeviceCreated, OpdsDeviceOut
from app.services import opds_devices
from app.services.ebooks import (
    SUPPORTED_FORMATS,
    mime_for_format,
    resolve_ebook_path,
    slugify_download_name,
)
from app.services.opds import (
    ACQ_MIME,
    NAV_MIME,
    OPENSEARCH_MIME,
    build_acquisition_feed,
    build_navigation_feed,
    build_opensearch_xml,
    build_root_feed,
)
from app.services.search import book_match_clause, contains_all

router = APIRouter(prefix="/opds", tags=["opds"])
devices_router = APIRouter(prefix="/api/opds/devices", tags=["opds"])

PAGE_SIZE = 50
_SAFE_COVER_RE = re.compile(r"^/covers/([0-9a-f]{32}\.webp)$")


def _unauthorized() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Autenticación requerida para OPDS",
        headers={"WWW-Authenticate": 'Basic realm="Home-Library OPDS"'},
    )


async def get_opds_user(
    request: Request,
    db: AsyncSession = Depends(get_db),
    hl_session: str | None = Cookie(default=None, alias=settings.cookie_name),
) -> User:
    # 1. Reuse browser session cookie if present
    user = await session_user(db, hl_session)
    if user is not None:
        return user

    # 2. HTTP Basic with a device password (KOReader / Moon+ / PocketBook). The account's own
    # password is refused: it would bypass the captcha and the second factor of the login.
    auth_header = request.headers.get("authorization", "")
    if not auth_header.lower().startswith("basic "):
        raise _unauthorized()

    key = f"opds:{client_network(request)}"
    if rate_limiter.blocked(key, ATTEMPT_LIMIT, ATTEMPT_WINDOW):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Demasiados intentos fallidos",
            headers={"Retry-After": str(ATTEMPT_WINDOW)},
        )
    try:
        username, password = base64.b64decode(auth_header[6:].strip()).decode("utf-8").split(":", 1)
    except ValueError:
        username = password = ""
    user = await opds_devices.user_for_device(db, username, password)
    if user is None:
        # Counted after checking, unlike the login: readers fetch many covers in parallel, and
        # an 80-bit random password leaves nothing to win by racing the limit.
        rate_limiter.allow(key, ATTEMPT_LIMIT, ATTEMPT_WINDOW)
        raise _unauthorized()
    return user


def _digital_books_stmt():
    return (
        select(Book)
        .where(Book.ebooks.any())
        .options(
            selectinload(Book.ebooks),
            selectinload(Book.book_tags).selectinload(BookTag.tag),
        )
    )


def _xml_response(content: bytes, media_type: str) -> Response:
    return Response(content=content, media_type=media_type)


@router.get("")
@router.get("/")
async def opds_root(
    _user: User = Depends(get_opds_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    total_digital = await db.scalar(select(func.count(func.distinct(Ebook.book_id)))) or 0
    fmt_rows = (
        await db.execute(select(Ebook.format, func.count(Ebook.id)).group_by(Ebook.format))
    ).all()
    format_counts = {str(fmt): int(cnt) for fmt, cnt in fmt_rows}
    return _xml_response(build_root_feed(total_digital, format_counts), NAV_MIME)


@router.get("/opensearch.xml")
async def opds_opensearch(_user: User = Depends(get_opds_user)) -> Response:
    return _xml_response(build_opensearch_xml(), OPENSEARCH_MIME)


@router.get("/all")
async def opds_all(
    page: int = Query(default=1, ge=1),
    _user: User = Depends(get_opds_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    offset = (page - 1) * PAGE_SIZE
    stmt = (
        _digital_books_stmt()
        .order_by(Book.title.asc(), Book.id.desc())
        .limit(PAGE_SIZE + 1)
        .offset(offset)
    )
    rows = list((await db.execute(stmt)).scalars().all())
    has_next = len(rows) > PAGE_SIZE
    books = rows[:PAGE_SIZE]
    xml = build_acquisition_feed(
        "urn:home-library:opds:all",
        "Todos los libros digitales",
        f"/opds/all?page={page}",
        books,
        page=page,
        has_next=has_next,
        next_href=f"/opds/all?page={page + 1}",
        prev_href=f"/opds/all?page={page - 1}",
    )
    return _xml_response(xml, ACQ_MIME)


@router.get("/recent")
async def opds_recent(
    _user: User = Depends(get_opds_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    latest_subq = (
        select(Ebook.book_id, func.max(Ebook.created_at).label("last_added"))
        .group_by(Ebook.book_id)
        .subquery()
    )
    stmt = (
        select(Book)
        .join(latest_subq, latest_subq.c.book_id == Book.id)
        .options(
            selectinload(Book.ebooks),
            selectinload(Book.book_tags).selectinload(BookTag.tag),
        )
        .order_by(latest_subq.c.last_added.desc(), Book.id.desc())
        .limit(PAGE_SIZE)
    )
    books = list((await db.execute(stmt)).scalars().all())
    xml = build_acquisition_feed(
        "urn:home-library:opds:recent",
        "Agregados recientemente",
        "/opds/recent",
        books,
    )
    return _xml_response(xml, ACQ_MIME)


@router.get("/format/{fmt}")
async def opds_by_format(
    fmt: str,
    page: int = Query(default=1, ge=1),
    _user: User = Depends(get_opds_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    clean_fmt = fmt.strip().lower()
    if clean_fmt not in SUPPORTED_FORMATS:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Formato no soportado")
    offset = (page - 1) * PAGE_SIZE
    stmt = (
        _digital_books_stmt()
        .where(Book.ebooks.any(Ebook.format == clean_fmt))
        .order_by(Book.title.asc(), Book.id.desc())
        .limit(PAGE_SIZE + 1)
        .offset(offset)
    )
    rows = list((await db.execute(stmt)).scalars().all())
    has_next = len(rows) > PAGE_SIZE
    books = rows[:PAGE_SIZE]
    label = str(SUPPORTED_FORMATS[clean_fmt]["label"])
    xml = build_acquisition_feed(
        f"urn:home-library:opds:format:{clean_fmt}",
        f"Libros en {label}",
        f"/opds/format/{quote(clean_fmt)}?page={page}",
        books,
        page=page,
        has_next=has_next,
        next_href=f"/opds/format/{quote(clean_fmt)}?page={page + 1}",
        prev_href=f"/opds/format/{quote(clean_fmt)}?page={page - 1}",
    )
    return _xml_response(xml, ACQ_MIME)


@router.get("/tags")
async def opds_tags(
    _user: User = Depends(get_opds_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    rows = (
        await db.execute(
            select(Tag.id, Tag.name, func.count(func.distinct(Book.id)))
            .join(BookTag, BookTag.tag_id == Tag.id)
            .join(Book, Book.id == BookTag.book_id)
            .join(Ebook, Ebook.book_id == Book.id)
            .group_by(Tag.id)
            .order_by(Tag.name.asc())
        )
    ).all()
    items = [
        (
            f"urn:home-library:opds:tag:{tid}",
            name,
            f"{cnt} libro(s) digitales",
            f"/opds/tags/{tid}",
            ACQ_MIME,
        )
        for tid, name, cnt in rows
    ]
    return _xml_response(
        build_navigation_feed("urn:home-library:opds:tags", "Por etiqueta", "/opds/tags", items),
        NAV_MIME,
    )


@router.get("/tags/{tag_id}")
async def opds_by_tag(
    tag_id: int,
    _user: User = Depends(get_opds_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    tag = await db.get(Tag, tag_id)
    if tag is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Etiqueta no encontrada")
    stmt = (
        _digital_books_stmt()
        .where(Book.book_tags.any(BookTag.tag_id == tag_id))
        .order_by(Book.title.asc(), Book.id.desc())
        .limit(PAGE_SIZE)
    )
    books = list((await db.execute(stmt)).scalars().all())
    xml = build_acquisition_feed(
        f"urn:home-library:opds:tag:{tag_id}",
        f"Etiqueta: {tag.name}",
        f"/opds/tags/{tag_id}",
        books,
    )
    return _xml_response(xml, ACQ_MIME)


@router.get("/authors")
async def opds_authors(
    _user: User = Depends(get_opds_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    books = (await db.execute(select(Book).where(Book.ebooks.any()))).scalars().all()
    counts: Counter[str] = Counter()
    for b in books:
        for a in b.authors:
            if a.strip():
                counts[a.strip()] += 1
    items = [
        (
            f"urn:home-library:opds:author:{quote(author)}",
            author,
            f"{cnt} libro(s) digitales",
            f"/opds/authors/{quote(author)}",
            ACQ_MIME,
        )
        for author, cnt in sorted(counts.items(), key=lambda x: x[0].lower())
    ]
    return _xml_response(
        build_navigation_feed("urn:home-library:opds:authors", "Por autor", "/opds/authors", items),
        NAV_MIME,
    )


@router.get("/authors/{author}")
async def opds_by_author(
    author: str,
    _user: User = Depends(get_opds_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    clause = contains_all(Book.authors_json, author)
    stmt = _digital_books_stmt()
    if clause is not None:
        stmt = stmt.where(clause)
    stmt = stmt.order_by(Book.title.asc(), Book.id.desc()).limit(PAGE_SIZE)
    books = list((await db.execute(stmt)).scalars().all())
    xml = build_acquisition_feed(
        f"urn:home-library:opds:author:{quote(author)}",
        f"Autor: {author}",
        f"/opds/authors/{quote(author)}",
        books,
    )
    return _xml_response(xml, ACQ_MIME)


@router.get("/search")
async def opds_search(
    q: str = Query(default=""),
    _user: User = Depends(get_opds_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    stmt = _digital_books_stmt()
    clause = book_match_clause(q) if q.strip() else None
    if clause is not None:
        stmt = stmt.where(clause)
    stmt = stmt.order_by(Book.title.asc(), Book.id.desc()).limit(PAGE_SIZE)
    books = list((await db.execute(stmt)).scalars().all())
    xml = build_acquisition_feed(
        f"urn:home-library:opds:search:{quote(q)}",
        f"Búsqueda: {q}" if q.strip() else "Búsqueda",
        f"/opds/search?q={quote(q)}",
        books,
    )
    return _xml_response(xml, ACQ_MIME)


@router.get("/download/{ebook_id}")
async def opds_download(
    ebook_id: int,
    _user: User = Depends(get_opds_user),
    db: AsyncSession = Depends(get_db),
) -> FileResponse:
    stmt = select(Ebook).where(Ebook.id == ebook_id).options(selectinload(Ebook.book))
    ebook = (await db.execute(stmt)).scalar_one_or_none()
    if ebook is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archivo no encontrado")
    path = resolve_ebook_path(ebook.storage_filename)
    if path is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archivo no encontrado en disco")
    download_name = slugify_download_name(ebook.book.title if ebook.book else "libro", ebook.format)
    return FileResponse(
        path=path,
        media_type=mime_for_format(ebook.format),
        filename=download_name,
        headers={"X-Content-Type-Options": "nosniff"},
    )


@router.get("/cover/{book_id}")
async def opds_cover(
    book_id: int,
    _user: User = Depends(get_opds_user),
    db: AsyncSession = Depends(get_db),
) -> FileResponse:
    book = await db.get(Book, book_id)
    if book is None or not book.cover_path:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Portada no encontrada")
    match = _SAFE_COVER_RE.match(book.cover_path.strip())
    if not match:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Portada inválida")
    cover_file = settings.covers_dir / match.group(1)
    if not cover_file.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Portada no encontrada")
    return FileResponse(
        path=cover_file,
        media_type="image/webp",
        headers={"Cache-Control": "private, max-age=86400"},
    )


# --- Devices management (Settings page) -----------------------------------


@devices_router.get("", response_model=list[OpdsDeviceOut])
async def list_opds_devices(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[OpdsDevice]:
    return await opds_devices.list_devices(db, current_user.id)


@devices_router.post("", response_model=OpdsDeviceCreated, status_code=status.HTTP_201_CREATED)
async def create_opds_device(
    payload: OpdsDeviceCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> OpdsDeviceCreated:
    name = payload.name.strip()
    if not name:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Escribe un nombre para el dispositivo")
    try:
        device, password = await opds_devices.create_device(db, current_user.id, name)
    except ValueError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc
    return OpdsDeviceCreated(**OpdsDeviceOut.model_validate(device).model_dump(), password=password)


@devices_router.delete("/{device_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_opds_device(
    device_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    device = await db.get(OpdsDevice, device_id)
    if device is None or device.user_id != current_user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Dispositivo no encontrado")
    await db.delete(device)
    await db.commit()
