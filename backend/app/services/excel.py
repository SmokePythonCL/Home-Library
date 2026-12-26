import asyncio
import csv
from io import BytesIO, StringIO
import json
import re
from typing import Any
import unicodedata
import zipfile

import openpyxl
from openpyxl.styles import Font, PatternFill
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models import Book, BookTag, Copy, Loan, Location, ReadingLog, Tag
from app.services.metadata import cache_external_cover, lookup_isbn_external, normalize_isbn

MAX_UNCOMPRESSED_BYTES = 200 * 1024 * 1024  # zip-bomb guard

TARGET_FIELDS = [
    "title",
    "subtitle",
    "authors",
    "isbn",
    "publisher",
    "published_year",
    "page_count",
    "language",
    "description",
    "location",
    "tags",
    "condition",
    "owner_name",
    "notes",
]

FIELD_SYNONYMS: dict[str, list[str]] = {
    "title": ["titulo", "title", "nombre", "libro", "book"],
    "subtitle": ["subtitulo", "subtitle"],
    "authors": ["autor", "autores", "author", "authors", "escritor"],
    "isbn": ["isbn", "isbn13", "isbn10", "codigo", "barcode"],
    "publisher": ["editorial", "publisher", "sello"],
    "published_year": ["ano", "year", "publicacion", "published_year", "edicion"],
    "page_count": ["paginas", "pages", "page_count", "pags"],
    "language": ["idioma", "language", "lang"],
    "description": ["descripcion", "sinopsis", "resumen", "description"],
    "location": ["ubicacion", "estanteria", "estante", "sala", "location", "shelf"],
    "tags": ["etiquetas", "etiqueta", "tags", "tag", "genero", "categoria", "categorias"],
    "condition": ["estado", "condicion", "condition"],
    "owner_name": ["dueno", "propietario", "owner", "owner_name"],
    "notes": ["notas", "observaciones", "notes", "comentarios"],
}


def _strip_accents(text: str) -> str:
    nfkd = unicodedata.normalize("NFKD", text)
    return "".join(c for c in nfkd if not unicodedata.combining(c))


def _norm_key(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", _strip_accents(text.lower())).strip()


def suggest_mapping(headers: list[str]) -> dict[str, str]:
    mapping: dict[str, str] = {}
    used_targets: set[str] = set()
    for header in headers:
        norm = _norm_key(header)
        matched_target = ""
        for target, synonyms in FIELD_SYNONYMS.items():
            if target in used_targets:
                continue
            if norm in synonyms or any(syn in norm.split() for syn in synonyms):
                matched_target = target
                used_targets.add(target)
                break
        mapping[header] = matched_target
    return mapping


class InvalidSpreadsheetError(ValueError):
    """The file cannot be read as a spreadsheet."""


def _open_workbook(raw_bytes: bytes) -> openpyxl.Workbook:
    try:
        with zipfile.ZipFile(BytesIO(raw_bytes)) as zf:
            if sum(info.file_size for info in zf.infolist()) > MAX_UNCOMPRESSED_BYTES:
                raise InvalidSpreadsheetError("La planilla es demasiado grande al descomprimirla")
        return openpyxl.load_workbook(BytesIO(raw_bytes), read_only=True, data_only=True)
    except (zipfile.BadZipFile, KeyError) as exc:
        raise InvalidSpreadsheetError("El archivo no es un .xlsx válido") from exc


def parse_tabular_file(filename: str, raw_bytes: bytes) -> tuple[list[str], list[dict[str, Any]]]:
    lower = filename.lower()
    if lower.endswith(".csv"):
        text = raw_bytes.decode("utf-8-sig", errors="replace")
        sample = text[:2048]
        try:
            dialect = csv.Sniffer().sniff(sample, delimiters=",;\t|")
        except csv.Error:
            dialect = csv.excel
        reader = csv.reader(StringIO(text), dialect)
        rows = list(reader)
        if not rows:
            return [], []
        headers = [str(h).strip() or f"Columna {i + 1}" for i, h in enumerate(rows[0])]
        data_rows: list[dict[str, Any]] = []
        for row in rows[1:]:
            if not any(str(cell).strip() for cell in row):
                continue
            record = {
                headers[i]: (str(row[i]).strip() if i < len(row) else "")
                for i in range(len(headers))
            }
            data_rows.append(record)
        return headers, data_rows

    # Default to .xlsx
    wb = _open_workbook(raw_bytes)
    ws = wb.active
    if ws is None:
        return [], []
    all_rows = list(ws.iter_rows(values_only=True))
    wb.close()
    if not all_rows:
        return [], []
    headers = [str(h).strip() if h is not None else f"Columna {i + 1}" for i, h in enumerate(all_rows[0])]
    data_rows = []
    for row in all_rows[1:]:
        if not any(cell is not None and str(cell).strip() != "" for cell in row):
            continue
        record = {
            headers[i]: (str(row[i]).strip() if i < len(row) and row[i] is not None else "")
            for i in range(len(headers))
        }
        data_rows.append(record)
    return headers, data_rows


def _parse_int(val: Any) -> int | None:
    if val is None or val == "":
        return None
    m = re.search(r"\d+", str(val))
    return int(m.group(0)) if m else None


def _norm_condition(val: str | None) -> str:
    if not val:
        return "bueno"
    v = _strip_accents(val.lower().strip())
    if v in ("nuevo", "new", "excelente"):
        return "nuevo"
    if v in ("usado", "used", "regular", "aceptable"):
        return "usado"
    if v in ("danado", "malo", "damaged", "roto"):
        return "danado"
    return "bueno"


async def commit_import(
    db: AsyncSession,
    filename: str,
    raw_bytes: bytes,
    column_mapping: dict[str, str],
    user_id: int,
    enrich_isbn: bool = False,
    default_location_id: int | None = None,
) -> dict[str, Any]:
    headers, rows = await asyncio.to_thread(parse_tabular_file, filename, raw_bytes)
    if not rows:
        return {"imported_books": 0, "added_copies": 0, "skipped": 0, "errors": []}

    # Invert mapping: target_field -> source_header
    target_to_header: dict[str, str] = {
        target: header for header, target in column_mapping.items() if target
    }

    # Preload locations and tags
    loc_res = await db.execute(select(Location))
    locations_by_name = {loc.name.lower(): loc for loc in loc_res.scalars().all()}

    tag_res = await db.execute(select(Tag))
    tags_by_name = {t.name.lower(): t for t in tag_res.scalars().all()}

    # Preload existing books for deduplication
    book_res = await db.execute(select(Book).options(selectinload(Book.copies)))
    existing_books = book_res.scalars().all()
    books_by_isbn13 = {b.isbn13: b for b in existing_books if b.isbn13}
    copy_counts: dict[int, int] = {
        b.id: max((c.copy_number for c in b.copies), default=0) for b in existing_books
    }
    books_by_title_author: dict[tuple[str, str], Book] = {}
    for b in existing_books:
        first_author = _norm_key(b.authors[0]) if b.authors else ""
        books_by_title_author[(_norm_key(b.title), first_author)] = b

    imported_books = 0
    added_copies = 0
    skipped = 0
    errors: list[str] = []

    for idx, row in enumerate(rows, start=2):
        def val(field: str) -> str:
            h = target_to_header.get(field)
            return str(row.get(h, "")).strip() if h else ""

        raw_isbn = val("isbn")
        isbn13, isbn10 = normalize_isbn(raw_isbn) if raw_isbn else (None, None)
        title = val("title")
        authors_raw = val("authors")
        authors = [a.strip() for a in re.split(r"[;|,](?![^()]*\))", authors_raw) if a.strip()] if authors_raw else []
        # If splitting on comma split "Apellido, Nombre" awkwardly? Only split on ; or | if single author;
        # actually keep simple: split on ; or |, or comma if multiple
        if ";" in authors_raw or "|" in authors_raw:
            authors = [a.strip() for a in re.split(r"[;|]", authors_raw) if a.strip()]
        elif authors_raw:
            authors = [authors_raw.strip()]

        if not title and not isbn13:
            skipped += 1
            continue

        # Optional ISBN enrichment before saving
        ext_meta = None
        if enrich_isbn and isbn13 and isbn13 not in books_by_isbn13:
            ext_meta = await lookup_isbn_external(isbn13)
            if ext_meta and not title:
                title = ext_meta.title or ""

        if not title:
            title = f"Libro ISBN {isbn13}" if isbn13 else "Sin título"

        # Check duplicate
        existing: Book | None = None
        if isbn13 and isbn13 in books_by_isbn13:
            existing = books_by_isbn13[isbn13]
        else:
            key = (_norm_key(title), _norm_key(authors[0]) if authors else "")
            if key in books_by_title_author:
                existing = books_by_title_author[key]

        # Resolve location
        loc_id = default_location_id
        loc_name = val("location")
        if loc_name:
            loc_obj = locations_by_name.get(loc_name.lower())
            if loc_obj is None:
                loc_obj = Location(name=loc_name)
                db.add(loc_obj)
                await db.flush()
                locations_by_name[loc_name.lower()] = loc_obj
            loc_id = loc_obj.id

        if existing is not None:
            # Add another copy
            next_num = copy_counts.get(existing.id, 0) + 1
            copy_counts[existing.id] = next_num
            copy = Copy(
                book_id=existing.id,
                location_id=loc_id,
                copy_number=next_num,
                condition=_norm_condition(val("condition")),
                owner_name=val("owner_name") or None,
                notes=val("notes") or None,
            )
            db.add(copy)
            added_copies += 1
            continue

        cover_path = None
        if ext_meta and ext_meta.cover_url:
            cover_path = await cache_external_cover(ext_meta.cover_url)

        book = Book(
            isbn13=isbn13 or (ext_meta.isbn13 if ext_meta else None),
            isbn10=isbn10 or (ext_meta.isbn10 if ext_meta else None),
            title=title,
            subtitle=val("subtitle") or (ext_meta.subtitle if ext_meta else None),
            publisher=val("publisher") or (ext_meta.publisher if ext_meta else None),
            published_year=_parse_int(val("published_year")) or (ext_meta.published_year if ext_meta else None),
            page_count=_parse_int(val("page_count")) or (ext_meta.page_count if ext_meta else None),
            language=val("language") or (ext_meta.language if ext_meta else None),
            description=val("description") or (ext_meta.description if ext_meta else None),
            cover_path=cover_path,
            source="excel",
            created_by=user_id,
        )
        book.authors = authors or (ext_meta.authors if ext_meta else [])
        book.categories = ext_meta.categories if ext_meta else []
        db.add(book)
        await db.flush()

        # Tags
        tags_raw = val("tags")
        if tags_raw:
            for tname in [t.strip() for t in re.split(r"[,;|]", tags_raw) if t.strip()]:
                tag_obj = tags_by_name.get(tname.lower())
                if tag_obj is None:
                    tag_obj = Tag(name=tname)
                    db.add(tag_obj)
                    await db.flush()
                    tags_by_name[tname.lower()] = tag_obj
                db.add(BookTag(book_id=book.id, tag_id=tag_obj.id))

        # Initial copy
        copy = Copy(
            book_id=book.id,
            location_id=loc_id,
            copy_number=1,
            condition=_norm_condition(val("condition")),
            owner_name=val("owner_name") or None,
            notes=val("notes") or None,
        )
        db.add(copy)
        copy_counts[book.id] = 1

        if book.isbn13:
            books_by_isbn13[book.isbn13] = book
        key = (_norm_key(book.title), _norm_key(book.authors[0]) if book.authors else "")
        books_by_title_author[key] = book

        imported_books += 1
        added_copies += 1

    await db.commit()
    return {
        "imported_books": imported_books,
        "added_copies": added_copies,
        "skipped": skipped,
        "errors": errors,
    }


async def export_catalog(db: AsyncSession, fmt: str, user_id: int) -> tuple[bytes, str, str]:
    stmt = (
        select(Book)
        .options(
            selectinload(Book.copies).selectinload(Copy.location),
            selectinload(Book.copies).selectinload(Copy.loans),
            selectinload(Book.book_tags).selectinload(BookTag.tag),
            selectinload(Book.reading_logs),
        )
        .order_by(Book.title.asc())
    )
    books = (await db.execute(stmt)).scalars().all()

    rows: list[dict[str, Any]] = []
    for b in books:
        tags_str = ", ".join(bt.tag.name for bt in b.book_tags if bt.tag)
        user_log = next((r for r in b.reading_logs if r.user_id == user_id), None)
        if not b.copies:
            rows.append(
                {
                    "ID Libro": b.id,
                    "ISBN-13": b.isbn13 or "",
                    "ISBN-10": b.isbn10 or "",
                    "Título": b.title,
                    "Subtítulo": b.subtitle or "",
                    "Autores": "; ".join(b.authors),
                    "Editorial": b.publisher or "",
                    "Año": b.published_year or "",
                    "Páginas": b.page_count or "",
                    "Idioma": b.language or "",
                    "Etiquetas": tags_str,
                    "Ejemplar #": "",
                    "Ubicación": "",
                    "Estado físico": "",
                    "Propietario": "",
                    "Prestado a": "",
                    "Estado lectura": user_log.status if user_log else "",
                    "Calificación": user_log.rating if user_log and user_log.rating else "",
                }
            )
        else:
            for c in b.copies:
                active_loan = next((l for l in c.loans if l.returned_at is None), None)
                rows.append(
                    {
                        "ID Libro": b.id,
                        "ISBN-13": b.isbn13 or "",
                        "ISBN-10": b.isbn10 or "",
                        "Título": b.title,
                        "Subtítulo": b.subtitle or "",
                        "Autores": "; ".join(b.authors),
                        "Editorial": b.publisher or "",
                        "Año": b.published_year or "",
                        "Páginas": b.page_count or "",
                        "Idioma": b.language or "",
                        "Etiquetas": tags_str,
                        "Ejemplar #": c.copy_number,
                        "Ubicación": c.location.name if c.location else "",
                        "Estado físico": c.condition,
                        "Propietario": c.owner_name or "",
                        "Prestado a": active_loan.borrower_name if active_loan else "",
                        "Estado lectura": user_log.status if user_log else "",
                        "Calificación": user_log.rating if user_log and user_log.rating else "",
                    }
                )

    if fmt == "json":
        payload = json.dumps(rows, ensure_ascii=False, indent=2).encode("utf-8")
        return payload, "application/json", "biblioteca.json"

    headers = list(rows[0].keys()) if rows else [
        "ID Libro", "ISBN-13", "ISBN-10", "Título", "Subtítulo", "Autores",
        "Editorial", "Año", "Páginas", "Idioma", "Etiquetas", "Ejemplar #",
        "Ubicación", "Estado físico", "Propietario", "Prestado a",
        "Estado lectura", "Calificación",
    ]

    if fmt == "csv":
        sio = StringIO()
        writer = csv.DictWriter(sio, fieldnames=headers)
        writer.writeheader()
        writer.writerows(rows)
        return sio.getvalue().encode("utf-8-sig"), "text/csv; charset=utf-8", "biblioteca.csv"

    # Default: xlsx
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Biblioteca"
    ws.append(headers)
    header_fill = PatternFill(start_color="B4533C", end_color="B4533C", fill_type="solid")
    header_font = Font(bold=True, color="FFFFFF")
    for cell in ws[1]:
        cell.fill = header_fill
        cell.font = header_font
    for r in rows:
        ws.append([r[h] for h in headers])
    buf = BytesIO()
    wb.save(buf)
    return (
        buf.getvalue(),
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "biblioteca.xlsx",
    )
