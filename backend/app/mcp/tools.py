"""MCP tools for the home library.

Each tool validates its arguments with a Pydantic model (also used to publish
the JSON Schema) and delegates to the existing REST handlers, called with
explicit arguments, so business rules live in one place. Nothing here deletes
data.
"""

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import date
import json
import logging
from typing import Any, Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import ReadingLog, User
from app.routers import books, loans, locations, reading, stats, tags
from app.schemas import (
    BookCreate,
    BookOut,
    BookUpdate,
    CopyCreate,
    CopyUpdate,
    CheckoutCreate,
    LoanCreate,
    ReadingLogOut,
    ReadingLogUpsert,
)
from app.services.book_serializer import serialize_book
from app.services.catalog import BookFilters, query_books
from app.services.metadata import lookup_isbn_external, normalize_isbn

logger = logging.getLogger(__name__)

ReadingStatus = Literal["want_to_read", "reading", "read", "abandoned"]
Condition = Literal["nuevo", "bueno", "usado", "danado"]


class ToolArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")


def _book_summary(book: BookOut) -> dict[str, Any]:
    return {
        "id": book.id,
        "title": book.title,
        "subtitle": book.subtitle,
        "authors": book.authors,
        "published_year": book.published_year,
        "isbn13": book.isbn13,
        "copies": book.copy_count,
        "available": book.available_count,
        "has_ebook": book.has_ebook,
        "digital_formats": book.digital_formats,
        "locations": sorted({c.location_name for c in book.copies if c.location_name}),
        "tags": [t.name for t in book.tags],
        "my_reading_status": book.reading.status if book.reading else None,
    }


def _book_detail(book: BookOut) -> dict[str, Any]:
    data = book.model_dump(mode="json", exclude={"cover_path", "source", "updated_at"})
    data["tags"] = [t.name for t in book.tags]
    return data


async def _list_books(db: AsyncSession, user: User, filters: BookFilters) -> dict:
    found, total = await query_books(db, user.id, filters)
    return {"total": total, "books": [_book_summary(serialize_book(b, user.id)) for b in found]}


# --- Read tools -------------------------------------------------------------


class SearchBooksArgs(ToolArgs):
    query: str | None = Field(
        default=None,
        description="Texto libre; acepta fragmentos y sin tildes (título, autor, editorial, ISBN, etiqueta).",
    )
    author: str | None = Field(default=None, description="Filtrar por autor (fragmento).")
    location_id: int | None = Field(default=None, description="ID de estantería (ver list_locations).")
    tag_id: int | None = Field(default=None, description="ID de etiqueta (ver list_tags).")
    reading_status: ReadingStatus | None = Field(
        default=None, description="Estado de lectura del usuario conectado."
    )
    loaned_only: bool = Field(default=False, description="Solo libros con un ejemplar prestado.")
    format: Literal["physical", "digital"] | None = Field(
        default=None,
        description="Filtrar por formato: 'physical' (con ejemplares físicos) o 'digital' (con archivo digital).",
    )
    ebook_format: str | None = Field(
        default=None,
        description="Filtrar por extensión digital específica (epub, pdf, azw3, mobi, cbz, fb2).",
    )
    sort: Literal["recent", "title_asc", "author_asc", "year_desc"] = "recent"
    limit: int = Field(default=20, ge=1, le=50)
    offset: int = Field(default=0, ge=0)


async def search_books(args: SearchBooksArgs, db: AsyncSession, user: User) -> dict:
    filters = BookFilters(q=args.query, **args.model_dump(exclude={"query"}))
    return await _list_books(db, user, filters)


class BookIdArgs(ToolArgs):
    book_id: int


async def get_book(args: BookIdArgs, db: AsyncSession, user: User) -> dict:
    return _book_detail(await books.get_book(book_id=args.book_id, current_user=user, db=db))


class LookupIsbnArgs(ToolArgs):
    isbn: str = Field(description="ISBN-10 o ISBN-13, con o sin guiones.")


async def lookup_isbn(args: LookupIsbnArgs, db: AsyncSession, user: User) -> dict:
    res = await books.lookup_isbn(raw_isbn=args.isbn, current_user=user, db=db)
    return {
        "isbn13": res.isbn13,
        "isbn10": res.isbn10,
        "in_library": res.exists_locally,
        "existing_book": _book_summary(res.existing_book) if res.existing_book else None,
        "external_metadata": res.metadata.model_dump(mode="json", exclude={"cover_url"})
        if res.metadata
        else None,
    }


class NoArgs(ToolArgs):
    pass


async def list_locations_tool(_args: NoArgs, db: AsyncSession, user: User) -> list[dict]:
    rows = await locations.list_locations(_user=user, db=db)
    return [r.model_dump(mode="json") for r in rows]


async def list_tags_tool(_args: NoArgs, db: AsyncSession, user: User) -> list[dict]:
    rows = await tags.list_tags(_user=user, db=db)
    return [r.model_dump(mode="json", exclude={"color"}) for r in rows]


async def get_stats(_args: NoArgs, db: AsyncSession, user: User) -> dict:
    return await stats.get_stats(current_user=user, db=db)


class ListLoansArgs(ToolArgs):
    active_only: bool = Field(default=True, description="Solo préstamos sin devolver.")
    overdue_only: bool = Field(default=False, description="Solo préstamos vencidos.")
    mine_only: bool = Field(default=False, description="Solo los libros que retiró el usuario conectado.")


async def list_loans_tool(args: ListLoansArgs, db: AsyncSession, user: User) -> list[dict]:
    rows = await loans.list_loans(
        active_only=args.active_only or args.overdue_only,
        mine=args.mine_only,
        current_user=user,
        db=db,
    )
    if args.overdue_only:
        rows = [r for r in rows if r.is_overdue]
    return [r.model_dump(mode="json", exclude={"book_cover_path"}) for r in rows]


class ReadingListArgs(ToolArgs):
    status: ReadingStatus = Field(description="Estado de lectura a listar para el usuario conectado.")
    limit: int = Field(default=50, ge=1, le=100)


async def get_reading_list(args: ReadingListArgs, db: AsyncSession, user: User) -> dict:
    return await _list_books(db, user, BookFilters(reading_status=args.status, limit=args.limit))


# --- Write tools ------------------------------------------------------------


class CreateBookArgs(ToolArgs):
    isbn: str | None = Field(default=None, description="ISBN del libro, si lo tiene.")
    from_isbn: bool = Field(
        default=True,
        description="Si hay ISBN, completar los datos faltantes desde los catálogos externos.",
    )
    title: str | None = Field(default=None, description="Obligatorio si no se encuentra por ISBN.")
    subtitle: str | None = None
    authors: list[str] | None = None
    publisher: str | None = None
    published_year: int | None = None
    page_count: int | None = None
    language: str | None = Field(default=None, description="Código ISO 639-1, ej. 'es'.")
    description: str | None = None
    categories: list[str] | None = None
    tag_ids: list[int] = Field(default_factory=list)
    location_id: int | None = Field(default=None, description="Estantería del primer ejemplar.")
    condition: Condition = "bueno"
    owner_name: str | None = None


async def create_book(args: CreateBookArgs, db: AsyncSession, user: User) -> dict:
    fields = args.model_dump(
        exclude={"isbn", "from_isbn", "tag_ids", "location_id", "condition", "owner_name"},
        exclude_none=True,
    )
    isbn13, isbn10 = normalize_isbn(args.isbn)
    source = "manual"
    cover_url = None
    if args.isbn and args.from_isbn and isbn13:
        external = await lookup_isbn_external(isbn13, isbn10)
        if external:
            source = "isbn"
            cover_url = external.cover_url
            base = external.model_dump(
                include={
                    "title", "subtitle", "authors", "publisher", "published_year",
                    "page_count", "language", "description", "categories",
                },
                exclude_none=True,
            )
            fields = {**base, **fields}
    if not fields.get("title"):
        raise HTTPException(
            status_code=400,
            detail="No se encontró el ISBN en los catálogos; indica al menos el título.",
        )
    payload = BookCreate(
        **fields,
        isbn13=isbn13 or (args.isbn.strip() if args.isbn else None),
        isbn10=isbn10,
        cover_url=cover_url,
        source=source,
        tag_ids=args.tag_ids,
        location_id=args.location_id,
        condition=args.condition,
        owner_name=args.owner_name,
    )
    created = await books.create_book(payload=payload, current_user=user, db=db)
    return _book_detail(created)


class UpdateBookArgs(ToolArgs):
    book_id: int
    title: str | None = None
    subtitle: str | None = None
    authors: list[str] | None = None
    isbn13: str | None = None
    publisher: str | None = None
    published_year: int | None = None
    page_count: int | None = None
    language: str | None = None
    description: str | None = None
    categories: list[str] | None = None
    tag_ids: list[int] | None = Field(
        default=None, description="Reemplaza todas las etiquetas del libro por esta lista."
    )


async def update_book(args: UpdateBookArgs, db: AsyncSession, user: User) -> dict:
    payload = BookUpdate(**args.model_dump(exclude={"book_id"}, exclude_none=True))
    updated = await books.update_book(book_id=args.book_id, payload=payload, current_user=user, db=db)
    return _book_detail(updated)


class AddCopyArgs(ToolArgs):
    book_id: int
    location_id: int | None = None
    condition: Condition = "bueno"
    owner_name: str | None = None
    notes: str | None = None


async def add_copy(args: AddCopyArgs, db: AsyncSession, user: User) -> dict:
    payload = CopyCreate(**args.model_dump(exclude={"book_id"}))
    copy = await books.add_copy(book_id=args.book_id, payload=payload, _user=user, db=db)
    return copy.model_dump(mode="json")


class UpdateCopyArgs(ToolArgs):
    book_id: int
    copy_id: int
    location_id: int | None = Field(default=None, description="null mueve el ejemplar a 'sin ubicación'.")
    condition: Condition | None = None
    owner_name: str | None = None
    notes: str | None = None


async def update_copy(args: UpdateCopyArgs, db: AsyncSession, user: User) -> dict:
    # Only forward fields the client actually sent, so omitted ones stay unchanged.
    sent = args.model_dump(include=args.model_fields_set - {"book_id", "copy_id"})
    payload = CopyUpdate(**sent)
    copy = await books.update_copy(
        book_id=args.book_id, copy_id=args.copy_id, payload=payload, _user=user, db=db
    )
    return copy.model_dump(mode="json")


class CreateLoanArgs(ToolArgs):
    copy_id: int = Field(description="ID del ejemplar (ver get_book → copies).")
    borrower_name: str = Field(min_length=1, max_length=150)
    borrower_contact: str | None = None
    due_date: date | None = None
    notes: str | None = None


async def create_loan(args: CreateLoanArgs, db: AsyncSession, user: User) -> dict:
    loan = await loans.create_loan(payload=LoanCreate(**args.model_dump()), current_user=user, db=db)
    return loan.model_dump(mode="json", exclude={"book_cover_path"})


class CheckoutArgs(ToolArgs):
    copy_id: int = Field(description="ID del ejemplar (ver get_book → copies).")
    due_date: date | None = None


async def checkout_book(args: CheckoutArgs, db: AsyncSession, user: User) -> dict:
    payload = CheckoutCreate(**args.model_dump())
    loan = await loans.checkout(payload=payload, current_user=user, db=db)
    return loan.model_dump(mode="json", exclude={"book_cover_path"})


class ReturnLoanArgs(ToolArgs):
    loan_id: int


async def return_loan(args: ReturnLoanArgs, db: AsyncSession, user: User) -> dict:
    loan = await loans.return_loan(loan_id=args.loan_id, _user=user, db=db)
    return loan.model_dump(mode="json", exclude={"book_cover_path"})


class SetReadingStatusArgs(ToolArgs):
    book_id: int
    status: ReadingStatus
    rating: int | None = Field(default=None, ge=1, le=5)
    notes: str | None = None
    started_at: date | None = None
    finished_at: date | None = None


async def set_reading_status(args: SetReadingStatusArgs, db: AsyncSession, user: User) -> dict:
    current = (
        await db.execute(
            select(ReadingLog).where(
                (ReadingLog.book_id == args.book_id) & (ReadingLog.user_id == user.id)
            )
        )
    ).scalar_one_or_none()
    # The REST endpoint replaces the whole log; keep fields the client did not send.
    merged = {
        "rating": current.rating if current else None,
        "notes": current.notes if current else None,
        "started_at": current.started_at if current else None,
        "finished_at": current.finished_at if current else None,
    }
    merged.update(args.model_dump(include=args.model_fields_set - {"book_id"}))
    if args.status == "reading" and not merged["started_at"]:
        merged["started_at"] = date.today()
    if args.status == "read" and not merged["finished_at"]:
        merged["finished_at"] = date.today()
    log = await reading.upsert_reading_log(
        book_id=args.book_id, payload=ReadingLogUpsert(**merged), current_user=user, db=db
    )
    return ReadingLogOut.model_validate(log).model_dump(mode="json", exclude={"id", "user_id"})


# --- Registry ---------------------------------------------------------------


@dataclass(frozen=True)
class Tool:
    name: str
    description: str
    args_model: type[ToolArgs]
    handler: Callable[[Any, AsyncSession, User], Awaitable[Any]]
    read_only: bool
    open_world: bool = False

    def definition(self) -> dict[str, Any]:
        schema = self.args_model.model_json_schema()
        schema.pop("title", None)
        schema.setdefault("properties", {})
        return {
            "name": self.name,
            "description": self.description,
            "inputSchema": schema,
            "annotations": {
                "readOnlyHint": self.read_only,
                "destructiveHint": False,
                "idempotentHint": self.read_only,
                "openWorldHint": self.open_world,
            },
        }


TOOLS: dict[str, Tool] = {
    t.name: t
    for t in [
        Tool("search_books", "Busca libros del catálogo por texto parcial y filtros. Devuelve resúmenes con ID, ubicación, etiquetas y estado de lectura.", SearchBooksArgs, search_books, True),
        Tool("get_book", "Ficha completa de un libro: ejemplares (con ID y préstamo activo), etiquetas, sinopsis y lectura del usuario.", BookIdArgs, get_book, True),
        Tool("lookup_isbn", "Indica si un ISBN ya está en la biblioteca y, si no, qué datos devuelven los catálogos externos. No crea nada.", LookupIsbnArgs, lookup_isbn, True, open_world=True),
        Tool("list_locations", "Lista las estanterías/ubicaciones con su ID y cantidad de ejemplares.", NoArgs, list_locations_tool, True),
        Tool("list_tags", "Lista las etiquetas con su ID y cantidad de libros.", NoArgs, list_tags_tool, True),
        Tool("get_stats", "Estadísticas del catálogo: totales, préstamos, lectura del año, idiomas y autores frecuentes.", NoArgs, get_stats, True),
        Tool("list_loans", "Lista préstamos (por defecto activos) con prestatario, fecha de vencimiento y si están vencidos.", ListLoansArgs, list_loans_tool, True),
        Tool("get_reading_list", "Libros del usuario conectado en un estado de lectura (por leer, leyendo, leídos, abandonados).", ReadingListArgs, get_reading_list, True),
        Tool("create_book", "Agrega un libro nuevo con un primer ejemplar. Con ISBN completa los datos desde catálogos externos; si el ISBN ya existe falla y conviene usar add_copy.", CreateBookArgs, create_book, False, open_world=True),
        Tool("update_book", "Corrige datos de la ficha de un libro. Solo cambia los campos enviados.", UpdateBookArgs, update_book, False),
        Tool("add_copy", "Agrega otro ejemplar físico de un libro existente.", AddCopyArgs, add_copy, False),
        Tool("update_copy", "Mueve un ejemplar de estantería o cambia su estado/propietario/notas.", UpdateCopyArgs, update_copy, False),
        Tool("create_loan", "Registra el préstamo de un ejemplar a otra persona. Si lo toma el propio usuario conectado, usa checkout_book.", CreateLoanArgs, create_loan, False),
        Tool("checkout_book", "Retira un ejemplar a nombre del usuario conectado. Se devuelve con return_loan.", CheckoutArgs, checkout_book, False),
        Tool("return_loan", "Marca un préstamo como devuelto hoy.", ReturnLoanArgs, return_loan, False),
        Tool("set_reading_status", "Actualiza el estado de lectura, calificación o notas del usuario conectado para un libro. Los campos omitidos se conservan.", SetReadingStatusArgs, set_reading_status, False),
    ]
}


def _text_result(data: Any, is_error: bool = False) -> dict[str, Any]:
    text = data if isinstance(data, str) else json.dumps(data, ensure_ascii=False, default=str)
    result: dict[str, Any] = {"content": [{"type": "text", "text": text}]}
    if is_error:
        result["isError"] = True
    return result


async def call_tool(name: str, arguments: dict[str, Any], db: AsyncSession, user: User) -> dict[str, Any]:
    tool = TOOLS.get(name)
    if tool is None:
        return _text_result(f"Herramienta desconocida: {name}", is_error=True)
    try:
        args = tool.args_model.model_validate(arguments or {})
        return _text_result(await tool.handler(args, db, user))
    except ValidationError as exc:
        issues = "; ".join(
            f"{'.'.join(str(p) for p in e['loc']) or 'argumentos'}: {e['msg']}" for e in exc.errors()
        )
        return _text_result(f"Argumentos inválidos: {issues}", is_error=True)
    except HTTPException as exc:
        await db.rollback()
        return _text_result(str(exc.detail), is_error=True)
    except Exception:
        # Keep one failing tool from turning the whole JSON-RPC batch into a 500.
        await db.rollback()
        logger.exception("MCP tool %s failed", name)
        return _text_result("Error interno al ejecutar la herramienta", is_error=True)
