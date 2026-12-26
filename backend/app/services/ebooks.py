"""Multi-format digital book parsing, storage, validation, and Kindle EPUB fixing.

Supported formats: epub, pdf, azw3, mobi, cbz, fb2.
"""

from __future__ import annotations

import base64
from dataclasses import dataclass, field
import hashlib
import html
from io import BytesIO
from pathlib import Path, PurePosixPath
import re
import struct
import uuid
import xml.etree.ElementTree as ET
import zipfile

from app.config import settings
from app.services.metadata import (
    _extract_year,
    normalize_isbn,
    save_cover_bytes,
    translate_categories_es,
)

SUPPORTED_FORMATS: dict[str, dict[str, object]] = {
    "epub": {"mime": "application/epub+zip", "kindle": True, "label": "EPUB"},
    "pdf": {"mime": "application/pdf", "kindle": True, "label": "PDF"},
    "azw3": {"mime": "application/vnd.amazon.ebook", "kindle": False, "label": "AZW3"},
    "mobi": {"mime": "application/x-mobipocket-ebook", "kindle": False, "label": "MOBI"},
    "cbz": {"mime": "application/vnd.comicbook+zip", "kindle": False, "label": "CBZ"},
    "fb2": {"mime": "application/x-fictionbook+xml", "kindle": False, "label": "FB2"},
}

KINDLE_FORMATS = {fmt for fmt, meta in SUPPORTED_FORMATS.items() if meta["kindle"]}

MAX_ZIP_ENTRIES = 5000
MAX_COVER_SIDE = 2000  # pixels, when rendering the first page of a PDF
MAX_ZIP_UNCOMPRESSED_BYTES = 500 * 1024 * 1024  # 500 MB zip-bomb guard

_IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp"}
_FONT_OBFUSCATION_ALGS = {
    "http://www.idpf.org/2008/embedding",
    "http://ns.adobe.com/pdf/enc#RC",
}
_SAFE_STORAGE_RE = re.compile(r"^[0-9a-f]{32}\.(epub|pdf|azw3|mobi|cbz|fb2)$")
_TAG_RE = re.compile(r"<[^>]+>")
_ISBN_SCAN_RE = re.compile(r"(?:97[89][-\s]?(?:\d[-\s]?){10}|\b(?:\d[-\s]?){9}[\dXx]\b)")


class EbookParseError(ValueError):
    """Raised when an uploaded ebook file is invalid or unsupported."""


class EbookDrmError(EbookParseError):
    """Raised when an ebook is DRM-protected or password-encrypted."""


@dataclass
class ParsedEbook:
    format: str
    title: str
    subtitle: str | None = None
    authors: list[str] = field(default_factory=list)
    publisher: str | None = None
    published_year: int | None = None
    page_count: int | None = None
    language: str | None = None
    description: str | None = None
    isbn13: str | None = None
    isbn10: str | None = None
    categories: list[str] = field(default_factory=list)
    cover_bytes: bytes | None = None


def mime_for_format(fmt: str) -> str:
    meta = SUPPORTED_FORMATS.get(fmt.lower())
    return str(meta["mime"]) if meta else "application/octet-stream"


def clean_filename_title(filename: str) -> str:
    stem = Path(filename or "Libro digital").stem
    cleaned = re.sub(r"[_\.]+", " ", stem)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned[:500] or "Libro digital"


def slugify_download_name(title: str, fmt: str) -> str:
    ascii_title = (
        title.encode("ascii", errors="ignore").decode("ascii")
        if title
        else "libro"
    )
    slug = re.sub(r"[^A-Za-z0-9\-_ ]+", "", ascii_title).strip()
    slug = re.sub(r"\s+", "_", slug)[:80] or "libro"
    return f"{slug}.{fmt}"


def _clean_html_text(raw: str | None) -> str | None:
    if not raw:
        return None
    text = _TAG_RE.sub(" ", raw)
    text = html.unescape(text)
    text = re.sub(r"\s+", " ", text).strip()
    return text or None


def _normalize_lang(raw: str | None) -> str | None:
    if not raw:
        return None
    code = raw.strip().lower().replace("_", "-")
    if not code:
        return None
    primary = code.split("-")[0]
    iso3_map = {"spa": "es", "eng": "en", "fra": "fr", "fre": "fr", "por": "pt", "deu": "de", "ger": "de", "ita": "it"}
    return iso3_map.get(primary, primary[:10])


def _extract_isbn_from_text(text: str | None) -> tuple[str | None, str | None]:
    if not text:
        return None, None
    for match in _ISBN_SCAN_RE.finditer(text):
        i13, i10 = normalize_isbn(match.group(0))
        if i13 or i10:
            return i13, i10
    return None, None


def _check_zip_safety(zf: zipfile.ZipFile) -> None:
    infos = zf.infolist()
    if len(infos) > MAX_ZIP_ENTRIES:
        raise EbookParseError("El archivo comprimido contiene demasiadas entradas")
    total_size = sum(max(0, info.file_size) for info in infos)
    if total_size > MAX_ZIP_UNCOMPRESSED_BYTES:
        raise EbookParseError("El contenido descomprimido excede el límite permitido")


def _safe_zip_join(base_dir: str, href: str) -> str:
    clean_href = href.split("#", 1)[0].split("?", 1)[0]
    if base_dir:
        joined = PurePosixPath(base_dir) / clean_href
    else:
        joined = PurePosixPath(clean_href)
    parts: list[str] = []
    for part in joined.parts:
        if part in ("", "."):
            continue
        if part == "..":
            if parts:
                parts.pop()
        else:
            parts.append(part)
    return "/".join(parts)


def detect_format(filename: str, raw: bytes) -> str:
    ext = Path(filename or "").suffix.lower().lstrip(".")
    if ext == "kf8":
        ext = "azw3"
    if ext not in SUPPORTED_FORMATS:
        raise EbookParseError(
            "Formato no soportado. Formatos permitidos: EPUB, PDF, AZW3, MOBI, CBZ y FB2."
        )
    if ext == "pdf" and not raw.lstrip()[:5].startswith(b"%PDF-"):
        raise EbookParseError("El archivo no parece ser un PDF válido")
    if ext in ("epub", "cbz") and not raw.startswith(b"PK"):
        raise EbookParseError(f"El archivo no parece ser un {ext.upper()} válido")
    if ext in ("mobi", "azw3") and (len(raw) < 78 or raw[60:68] != b"BOOKMOBI"):
        raise EbookParseError(f"El archivo no parece ser un {ext.upper()} válido")
    if ext == "fb2" and b"<FictionBook" not in raw[:4096]:
        raise EbookParseError("El archivo no parece ser un FB2 válido")
    return ext


def _local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1].lower()


def _parse_epub(raw: bytes, filename: str) -> ParsedEbook:
    try:
        zf = zipfile.ZipFile(BytesIO(raw))
    except zipfile.BadZipFile as exc:
        raise EbookParseError("El archivo EPUB está dañado") from exc

    with zf:
        _check_zip_safety(zf)
        names = set(zf.namelist())

        # Check DRM in META-INF/encryption.xml
        if "META-INF/encryption.xml" in names:
            try:
                enc_root = ET.fromstring(zf.read("META-INF/encryption.xml"))
                for elem in enc_root.iter():
                    if _local_name(elem.tag) == "encryptionmethod":
                        alg = (elem.attrib.get("Algorithm") or "").strip()
                        if alg and alg not in _FONT_OBFUSCATION_ALGS:
                            raise EbookDrmError(
                                "Este EPUB tiene protección DRM y no puede leerse ni enviarse a Kindle"
                            )
            except EbookDrmError:
                raise
            except ET.ParseError:
                pass

        if "META-INF/container.xml" not in names:
            raise EbookParseError("El EPUB no contiene META-INF/container.xml")

        try:
            container = ET.fromstring(zf.read("META-INF/container.xml"))
        except ET.ParseError as exc:
            raise EbookParseError("container.xml inválido en el EPUB") from exc

        opf_path: str | None = None
        for elem in container.iter():
            if _local_name(elem.tag) == "rootfile" and elem.attrib.get("full-path"):
                opf_path = _safe_zip_join("", elem.attrib["full-path"])
                break

        if not opf_path or opf_path not in names:
            raise EbookParseError("No se encontró el archivo OPF dentro del EPUB")

        try:
            opf_root = ET.fromstring(zf.read(opf_path))
        except ET.ParseError as exc:
            raise EbookParseError("El manifiesto OPF del EPUB es inválido") from exc

        opf_dir = str(PurePosixPath(opf_path).parent)
        if opf_dir == ".":
            opf_dir = ""

        titles: list[str] = []
        authors: list[str] = []
        publishers: list[str] = []
        dates: list[str] = []
        languages: list[str] = []
        descriptions: list[str] = []
        subjects: list[str] = []
        identifiers: list[str] = []
        cover_meta_id: str | None = None

        metadata_el = next((e for e in opf_root if _local_name(e.tag) == "metadata"), None)
        if metadata_el is not None:
            for elem in metadata_el:
                lname = _local_name(elem.tag)
                val = (elem.text or "").strip()
                if lname == "title" and val:
                    titles.append(val)
                elif lname == "creator" and val:
                    authors.append(val)
                elif lname == "publisher" and val:
                    publishers.append(val)
                elif lname == "date" and val:
                    dates.append(val)
                elif lname == "language" and val:
                    languages.append(val)
                elif lname == "description" and val:
                    descriptions.append(val)
                elif lname == "subject" and val:
                    subjects.append(val)
                elif lname == "identifier" and val:
                    identifiers.append(val)
                elif lname == "meta" and elem.attrib.get("name") == "cover" and elem.attrib.get("content"):
                    cover_meta_id = elem.attrib["content"].strip()

        isbn13: str | None = None
        isbn10: str | None = None
        for ident in identifiers:
            i13, i10 = _extract_isbn_from_text(ident)
            if i13 or i10:
                isbn13, isbn10 = i13, i10
                break

        # Locate cover image in manifest
        cover_href: str | None = None
        fallback_cover_href: str | None = None
        manifest_el = next((e for e in opf_root if _local_name(e.tag) == "manifest"), None)
        if manifest_el is not None:
            for item in manifest_el:
                if _local_name(item.tag) != "item":
                    continue
                item_id = item.attrib.get("id", "")
                href = item.attrib.get("href", "")
                mtype = (item.attrib.get("media-type") or "").lower()
                props = (item.attrib.get("properties") or "").split()
                if not href:
                    continue
                if "cover-image" in props:
                    cover_href = href
                    break
                if cover_meta_id and item_id == cover_meta_id and mtype.startswith("image/"):
                    cover_href = href
                elif (
                    not fallback_cover_href
                    and mtype.startswith("image/")
                    and ("cover" in item_id.lower() or "cover" in href.lower())
                ):
                    fallback_cover_href = href

        cover_bytes: bytes | None = None
        chosen_cover = cover_href or fallback_cover_href
        if chosen_cover:
            zip_cover_path = _safe_zip_join(opf_dir, chosen_cover)
            if zip_cover_path in names:
                cover_bytes = zf.read(zip_cover_path)

        title = titles[0] if titles else clean_filename_title(filename)
        subtitle = titles[1] if len(titles) > 1 else None

        return ParsedEbook(
            format="epub",
            title=title[:500],
            subtitle=subtitle[:500] if subtitle else None,
            authors=list(dict.fromkeys(authors))[:10],
            publisher=publishers[0][:255] if publishers else None,
            published_year=_extract_year(dates[0]) if dates else None,
            language=_normalize_lang(languages[0]) if languages else None,
            description=_clean_html_text(descriptions[0]) if descriptions else None,
            isbn13=isbn13,
            isbn10=isbn10,
            categories=translate_categories_es(subjects)[:8],
            cover_bytes=cover_bytes,
        )


def _parse_pdf(raw: bytes, filename: str) -> ParsedEbook:
    from pypdf import PdfReader

    try:
        reader = PdfReader(BytesIO(raw))
    except Exception as exc:
        raise EbookParseError("El archivo PDF está dañado o no se puede leer") from exc

    if reader.is_encrypted:
        try:
            # Some PDFs have empty user password (permissions-only encryption)
            if not reader.decrypt(""):
                raise EbookDrmError("Este PDF está protegido con contraseña")
        except EbookDrmError:
            raise
        except Exception as exc:
            raise EbookDrmError("Este PDF está protegido con contraseña") from exc

    meta = reader.metadata or {}
    raw_title = str(meta.get("/Title") or "").strip()
    raw_author = str(meta.get("/Author") or "").strip()
    raw_subject = str(meta.get("/Subject") or "").strip()
    raw_date = str(meta.get("/CreationDate") or meta.get("/ModDate") or "").strip()

    authors = (
        [a.strip() for a in re.split(r"[;,]", raw_author) if a.strip()][:10]
        if raw_author
        else []
    )
    page_count = len(reader.pages) or None

    # Scan metadata & first 3 pages for an ISBN
    isbn13, isbn10 = _extract_isbn_from_text(f"{raw_title} {raw_subject}")
    if not isbn13:
        for page in reader.pages[:3]:
            try:
                i13, i10 = _extract_isbn_from_text(page.extract_text() or "")
                if i13 or i10:
                    isbn13, isbn10 = i13, i10
                    break
            except Exception:
                continue

    # Render page 1 to JPEG bytes for cover extraction via pypdfium2
    cover_bytes: bytes | None = None
    try:
        import pypdfium2 as pdfium

        pdf_doc = pdfium.PdfDocument(raw)
        if len(pdf_doc) > 0:
            page = pdf_doc[0]
            # A tiny PDF can declare a page of any size: bound the bitmap, not the scale.
            longest = max(page.get_size())
            bitmap = page.render(scale=min(1.5, MAX_COVER_SIDE / longest))
            pil_img = bitmap.to_pil()
            buf = BytesIO()
            pil_img.convert("RGB").save(buf, format="JPEG", quality=85)
            cover_bytes = buf.getvalue()
            page.close()
        pdf_doc.close()
    except Exception:
        cover_bytes = None

    title = raw_title if (raw_title and len(raw_title) >= 2) else clean_filename_title(filename)

    return ParsedEbook(
        format="pdf",
        title=title[:500],
        authors=authors,
        published_year=_extract_year(raw_date),
        page_count=page_count,
        description=raw_subject[:2000] if raw_subject else None,
        isbn13=isbn13,
        isbn10=isbn10,
        cover_bytes=cover_bytes,
    )


def _natural_sort_key(text: str) -> list[object]:
    return [int(tok) if tok.isdigit() else tok.lower() for tok in re.split(r"(\d+)", text)]


def _parse_cbz(raw: bytes, filename: str) -> ParsedEbook:
    try:
        zf = zipfile.ZipFile(BytesIO(raw))
    except zipfile.BadZipFile as exc:
        raise EbookParseError("El archivo CBZ está dañado") from exc

    with zf:
        _check_zip_safety(zf)
        images = sorted(
            [
                name
                for name in zf.namelist()
                if not name.endswith("/")
                and not PurePosixPath(name).name.startswith(".")
                and "__MACOSX" not in name
                and PurePosixPath(name).suffix.lower() in _IMAGE_EXTS
            ],
            key=_natural_sort_key,
        )
        if not images:
            raise EbookParseError("El archivo CBZ no contiene imágenes")
        cover_bytes = zf.read(images[0])

    return ParsedEbook(
        format="cbz",
        title=clean_filename_title(filename),
        page_count=len(images),
        categories=["Cómic y manga"],
        cover_bytes=cover_bytes,
    )


def _parse_fb2(raw: bytes, filename: str) -> ParsedEbook:
    try:
        root = ET.fromstring(raw)
    except ET.ParseError as exc:
        raise EbookParseError("El archivo FB2 no es un XML válido") from exc

    title_info = next((e for e in root.iter() if _local_name(e.tag) == "title-info"), None)
    title: str | None = None
    authors: list[str] = []
    description: str | None = None
    language: str | None = None
    published_year: int | None = None
    cover_id: str | None = None

    if title_info is not None:
        for child in title_info:
            lname = _local_name(child.tag)
            if lname == "book-title" and child.text:
                title = child.text.strip()
            elif lname == "author":
                parts = [
                    (c.text or "").strip()
                    for c in child
                    if _local_name(c.tag) in ("first-name", "middle-name", "last-name") and (c.text or "").strip()
                ]
                if parts:
                    authors.append(" ".join(parts))
            elif lname == "annotation":
                text = " ".join(t.strip() for t in child.itertext() if t.strip())
                if text:
                    description = text
            elif lname == "lang" and child.text:
                language = _normalize_lang(child.text)
            elif lname == "date" and child.text:
                published_year = _extract_year(child.text)
            elif lname == "coverpage":
                for img in child.iter():
                    if _local_name(img.tag) == "image":
                        for k, v in img.attrib.items():
                            if k.endswith("href") and v:
                                cover_id = v.lstrip("#")
                                break

    cover_bytes: bytes | None = None
    if cover_id:
        for elem in root.iter():
            if _local_name(elem.tag) == "binary" and elem.attrib.get("id") == cover_id and elem.text:
                try:
                    cover_bytes = base64.b64decode(elem.text)
                except Exception:
                    cover_bytes = None
                break

    return ParsedEbook(
        format="fb2",
        title=(title or clean_filename_title(filename))[:500],
        authors=list(dict.fromkeys(authors))[:10],
        published_year=published_year,
        language=language,
        description=description[:5000] if description else None,
        cover_bytes=cover_bytes,
    )


def _parse_mobi_or_azw3(raw: bytes, filename: str, fmt: str) -> ParsedEbook:
    """Lightweight pure-Python PalmDOC/MOBI/AZW3 header + EXTH metadata extractor."""
    if len(raw) < 78 or raw[60:68] != b"BOOKMOBI":
        raise EbookParseError(f"Cabecera {fmt.upper()} inválida")

    num_records = struct.unpack(">H", raw[76:78])[0]
    if num_records < 1 or 78 + num_records * 8 > len(raw):
        raise EbookParseError(f"Tabla de registros {fmt.upper()} inválida")

    offsets = [
        struct.unpack(">I", raw[78 + i * 8 : 82 + i * 8])[0]
        for i in range(num_records)
    ]
    rec0_start = offsets[0]
    rec0_end = offsets[1] if num_records > 1 else len(raw)
    rec0 = raw[rec0_start:rec0_end]

    if len(rec0) < 132 or rec0[16:20] != b"MOBI":
        return ParsedEbook(format=fmt, title=clean_filename_title(filename))

    # Check encryption type (bytes 12..14 of PalmDOC header: 0 = none)
    encryption_type = struct.unpack(">H", rec0[12:14])[0]
    if encryption_type != 0:
        raise EbookDrmError(f"Este archivo {fmt.upper()} tiene protección DRM")

    mobi_header_len = struct.unpack(">I", rec0[20:24])[0]
    encoding_code = struct.unpack(">I", rec0[28:32])[0]
    encoding = "utf-8" if encoding_code == 65001 else "cp1252"

    full_name_offset = struct.unpack(">I", rec0[84:88])[0]
    full_name_len = struct.unpack(">I", rec0[88:92])[0]
    title = ""
    if full_name_offset + full_name_len <= len(rec0):
        title = rec0[full_name_offset : full_name_offset + full_name_len].decode(
            encoding, errors="replace"
        ).strip()

    first_image_index = struct.unpack(">I", rec0[108:112])[0] if len(rec0) >= 112 else 0xFFFFFFFF
    exth_flags = struct.unpack(">I", rec0[128:132])[0]

    authors: list[str] = []
    publisher: str | None = None
    description: str | None = None
    isbn13: str | None = None
    isbn10: str | None = None
    published_year: int | None = None
    language: str | None = None
    cover_offset: int | None = None

    if exth_flags & 0x40:
        exth_pos = 16 + mobi_header_len
        if exth_pos + 12 <= len(rec0) and rec0[exth_pos : exth_pos + 4] == b"EXTH":
            rec_count = struct.unpack(">I", rec0[exth_pos + 8 : exth_pos + 12])[0]
            pos = exth_pos + 12
            for _ in range(min(rec_count, 500)):
                if pos + 8 > len(rec0):
                    break
                rec_type, rec_len = struct.unpack(">II", rec0[pos : pos + 8])
                if rec_len < 8 or pos + rec_len > len(rec0):
                    break
                val_bytes = rec0[pos + 8 : pos + rec_len]
                pos += rec_len
                if rec_type == 100:
                    val = val_bytes.decode(encoding, errors="replace").strip()
                    if val:
                        authors.append(val)
                elif rec_type == 101 and not publisher:
                    publisher = val_bytes.decode(encoding, errors="replace").strip() or None
                elif rec_type == 103 and not description:
                    description = _clean_html_text(val_bytes.decode(encoding, errors="replace"))
                elif rec_type == 104 and not isbn13:
                    isbn13, isbn10 = _extract_isbn_from_text(
                        val_bytes.decode(encoding, errors="replace")
                    )
                elif rec_type == 106 and not published_year:
                    published_year = _extract_year(val_bytes.decode(encoding, errors="replace"))
                elif rec_type == 201 and len(val_bytes) == 4:
                    cover_offset = struct.unpack(">I", val_bytes)[0]
                elif rec_type == 503:
                    updated = val_bytes.decode(encoding, errors="replace").strip()
                    if updated:
                        title = updated
                elif rec_type == 524 and not language:
                    language = _normalize_lang(val_bytes.decode(encoding, errors="replace"))

    cover_bytes: bytes | None = None
    if cover_offset is not None and first_image_index != 0xFFFFFFFF:
        img_rec = first_image_index + cover_offset
        if 0 <= img_rec < num_records:
            start = offsets[img_rec]
            end = offsets[img_rec + 1] if img_rec + 1 < num_records else len(raw)
            if start < end <= len(raw):
                cover_bytes = raw[start:end]

    return ParsedEbook(
        format=fmt,
        title=(title or clean_filename_title(filename))[:500],
        authors=list(dict.fromkeys(authors))[:10],
        publisher=publisher[:255] if publisher else None,
        published_year=published_year,
        language=language,
        description=description[:5000] if description else None,
        isbn13=isbn13,
        isbn10=isbn10,
        cover_bytes=cover_bytes,
    )


def parse_ebook_bytes(raw: bytes, filename: str) -> ParsedEbook:
    fmt = detect_format(filename, raw)
    if fmt == "epub":
        return _parse_epub(raw, filename)
    if fmt == "pdf":
        return _parse_pdf(raw, filename)
    if fmt == "cbz":
        return _parse_cbz(raw, filename)
    if fmt == "fb2":
        return _parse_fb2(raw, filename)
    return _parse_mobi_or_azw3(raw, filename, fmt)


def compute_sha256(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def save_ebook_bytes(raw: bytes, fmt: str) -> tuple[str, str]:
    settings.ensure_dirs()
    storage_filename = f"{uuid.uuid4().hex}.{fmt}"
    dest = settings.ebooks_dir / storage_filename
    dest.write_bytes(raw)
    return storage_filename, compute_sha256(raw)


def resolve_ebook_path(storage_filename: str) -> Path | None:
    if not _SAFE_STORAGE_RE.match(storage_filename or ""):
        return None
    path = settings.ebooks_dir / storage_filename
    return path if path.is_file() else None


def delete_ebook_file(storage_filename: str) -> None:
    path = resolve_ebook_path(storage_filename)
    if path is not None:
        try:
            path.unlink()
        except OSError:
            pass


async def save_parsed_cover(parsed: ParsedEbook) -> str | None:
    if not parsed.cover_bytes:
        return None
    return await save_cover_bytes(parsed.cover_bytes)


def prepare_epub_for_kindle(path: Path, fallback_language: str | None = None) -> bytes:
    """Return an in-memory EPUB sanitized for Amazon Send-to-Kindle.

    Amazon's converter frequently garbles Spanish accents (á, é, í, ó, ú, ñ) when
    XHTML files omit an explicit UTF-8 XML declaration or when dc:language is empty.
    The stored file on disk is never modified.
    """
    raw = path.read_bytes()
    lang = _normalize_lang(fallback_language) or "es"
    out = BytesIO()

    with zipfile.ZipFile(BytesIO(raw), "r") as src, zipfile.ZipFile(out, "w") as dst:
        # 1. Always write mimetype first and uncompressed per EPUB spec
        if "mimetype" in src.namelist():
            dst.writestr("mimetype", b"application/epub+zip", compress_type=zipfile.ZIP_STORED)

        for info in src.infolist():
            if info.filename == "mimetype":
                continue
            data = src.read(info.filename)
            lower_name = info.filename.lower()

            if lower_name.endswith((".xhtml", ".html", ".htm")):
                stripped = data.lstrip(b"\xef\xbb\xbf \t\r\n")
                if not stripped.startswith(b"<?xml"):
                    data = b'<?xml version="1.0" encoding="utf-8"?>\n' + data.lstrip(b"\xef\xbb\xbf")
            elif lower_name.endswith(".opf"):
                text = data.decode("utf-8", errors="replace")
                if not re.search(r"<[^>]*:?language\b[^>]*>[^<\s]+<", text, re.IGNORECASE):
                    text = re.sub(
                        r"(</[^>]*:?metadata>)",
                        f"<dc:language>{lang}</dc:language>\\1",
                        text,
                        count=1,
                        flags=re.IGNORECASE,
                    )
                    data = text.encode("utf-8")

            dst.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED)

    return out.getvalue()
