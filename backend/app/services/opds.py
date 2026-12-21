"""OPDS 1.2 Atom XML feed builders for KOReader and compatible e-reader apps."""

from __future__ import annotations

from datetime import datetime, timezone
from urllib.parse import quote
import xml.etree.ElementTree as ET

from app.config import settings
from app.models import Book
from app.services.ebooks import SUPPORTED_FORMATS, mime_for_format

ATOM_NS = "http://www.w3.org/2005/Atom"
DC_NS = "http://purl.org/dc/terms/"
OPDS_NS = "http://opds-spec.org/2010/catalog"

NAV_MIME = "application/atom+xml;profile=opds-catalog;kind=navigation"
ACQ_MIME = "application/atom+xml;profile=opds-catalog;kind=acquisition"
OPENSEARCH_MIME = "application/opensearchdescription+xml"

ET.register_namespace("", ATOM_NS)
ET.register_namespace("dcterms", DC_NS)
ET.register_namespace("opds", OPDS_NS)


def _iso_now(dt: datetime | None = None) -> str:
    val = dt or datetime.now(timezone.utc)
    if val.tzinfo is None:
        val = val.replace(tzinfo=timezone.utc)
    return val.isoformat()


def _tag(ns: str, name: str) -> str:
    return f"{{{ns}}}{name}"


def _base_feed(feed_id: str, title: str, self_href: str, kind: str) -> ET.Element:
    feed = ET.Element(_tag(ATOM_NS, "feed"))
    ET.SubElement(feed, _tag(ATOM_NS, "id")).text = feed_id
    ET.SubElement(feed, _tag(ATOM_NS, "title")).text = title
    ET.SubElement(feed, _tag(ATOM_NS, "updated")).text = _iso_now()

    author = ET.SubElement(feed, _tag(ATOM_NS, "author"))
    ET.SubElement(author, _tag(ATOM_NS, "name")).text = settings.app_name

    ET.SubElement(
        feed,
        _tag(ATOM_NS, "link"),
        rel="self",
        href=self_href,
        type=NAV_MIME if kind == "navigation" else ACQ_MIME,
    )
    ET.SubElement(
        feed,
        _tag(ATOM_NS, "link"),
        rel="start",
        href="/opds",
        type=NAV_MIME,
    )
    ET.SubElement(
        feed,
        _tag(ATOM_NS, "link"),
        rel="search",
        href="/opds/opensearch.xml",
        type=OPENSEARCH_MIME,
        title="Buscar en la biblioteca",
    )
    return feed


def _serialize_xml(root: ET.Element) -> bytes:
    return ET.tostring(root, encoding="utf-8", xml_declaration=True)


def build_opensearch_xml() -> bytes:
    root = ET.Element(
        "OpenSearchDescription",
        xmlns="http://a9.com/-/spec/opensearch/1.1/",
    )
    ET.SubElement(root, "ShortName").text = settings.app_name
    ET.SubElement(root, "Description").text = "Buscar libros digitales en la biblioteca"
    ET.SubElement(
        root,
        "Url",
        type=ACQ_MIME,
        template="/opds/search?q={searchTerms}",
    )
    return _serialize_xml(root)


def build_navigation_feed(
    feed_id: str,
    title: str,
    self_href: str,
    items: list[tuple[str, str, str, str, str]],
) -> bytes:
    """items: list of (entry_id, title, summary, href, target_mime)."""
    feed = _base_feed(feed_id, title, self_href, kind="navigation")
    now = _iso_now()
    for entry_id, item_title, summary, href, target_mime in items:
        entry = ET.SubElement(feed, _tag(ATOM_NS, "entry"))
        ET.SubElement(entry, _tag(ATOM_NS, "id")).text = entry_id
        ET.SubElement(entry, _tag(ATOM_NS, "title")).text = item_title
        ET.SubElement(entry, _tag(ATOM_NS, "updated")).text = now
        ET.SubElement(entry, _tag(ATOM_NS, "content"), type="text").text = summary
        ET.SubElement(entry, _tag(ATOM_NS, "link"), rel="subsection", href=href, type=target_mime)
    return _serialize_xml(feed)


def build_root_feed(total_digital: int, format_counts: dict[str, int]) -> bytes:
    items = [
        (
            "urn:home-library:opds:all",
            "Todos los libros digitales",
            f"{total_digital} libro(s) disponibles para descargar",
            "/opds/all",
            ACQ_MIME,
        ),
        (
            "urn:home-library:opds:recent",
            "Agregados recientemente",
            "Últimos libros digitales añadidos",
            "/opds/recent",
            ACQ_MIME,
        ),
        (
            "urn:home-library:opds:tags",
            "Por etiqueta",
            "Explorar libros digitales por género o etiqueta",
            "/opds/tags",
            NAV_MIME,
        ),
        (
            "urn:home-library:opds:authors",
            "Por autor",
            "Explorar libros digitales por autor",
            "/opds/authors",
            NAV_MIME,
        ),
    ]
    for fmt, count in sorted(format_counts.items()):
        if count > 0 and fmt in SUPPORTED_FORMATS:
            label = str(SUPPORTED_FORMATS[fmt]["label"])
            items.append(
                (
                    f"urn:home-library:opds:format:{fmt}",
                    f"Formato {label}",
                    f"{count} archivo(s) en formato {label}",
                    f"/opds/format/{quote(fmt)}",
                    ACQ_MIME,
                )
            )
    return build_navigation_feed(
        "urn:home-library:opds:root",
        f"{settings.app_name} — OPDS",
        "/opds",
        items,
    )


def build_acquisition_feed(
    feed_id: str,
    title: str,
    self_href: str,
    books: list[Book],
    *,
    page: int = 1,
    has_next: bool = False,
    next_href: str | None = None,
    prev_href: str | None = None,
) -> bytes:
    feed = _base_feed(feed_id, title, self_href, kind="acquisition")

    if prev_href and page > 1:
        ET.SubElement(feed, _tag(ATOM_NS, "link"), rel="previous", href=prev_href, type=ACQ_MIME)
    if has_next and next_href:
        ET.SubElement(feed, _tag(ATOM_NS, "link"), rel="next", href=next_href, type=ACQ_MIME)

    for book in books:
        if not book.ebooks:
            continue
        entry = ET.SubElement(feed, _tag(ATOM_NS, "entry"))
        ET.SubElement(entry, _tag(ATOM_NS, "id")).text = f"urn:home-library:book:{book.id}"
        ET.SubElement(entry, _tag(ATOM_NS, "title")).text = (
            f"{book.title}: {book.subtitle}" if book.subtitle else book.title
        )
        ET.SubElement(entry, _tag(ATOM_NS, "updated")).text = _iso_now(
            book.updated_at or book.created_at
        )

        for a in book.authors:
            author_el = ET.SubElement(entry, _tag(ATOM_NS, "author"))
            ET.SubElement(author_el, _tag(ATOM_NS, "name")).text = a

        if book.language:
            ET.SubElement(entry, _tag(DC_NS, "language")).text = book.language
        if book.publisher:
            ET.SubElement(entry, _tag(DC_NS, "publisher")).text = book.publisher
        if book.published_year:
            ET.SubElement(entry, _tag(DC_NS, "issued")).text = str(book.published_year)
        if book.isbn13:
            ET.SubElement(entry, _tag(DC_NS, "identifier")).text = f"urn:isbn:{book.isbn13}"

        if book.description:
            ET.SubElement(entry, _tag(ATOM_NS, "summary"), type="text").text = book.description

        for bt in book.book_tags:
            if bt.tag is not None:
                ET.SubElement(
                    entry,
                    _tag(ATOM_NS, "category"),
                    term=bt.tag.name,
                    label=bt.tag.name,
                )

        if book.cover_path:
            cover_href = f"/opds/cover/{book.id}"
            ET.SubElement(
                entry,
                _tag(ATOM_NS, "link"),
                rel="http://opds-spec.org/image",
                href=cover_href,
                type="image/webp",
            )
            ET.SubElement(
                entry,
                _tag(ATOM_NS, "link"),
                rel="http://opds-spec.org/image/thumbnail",
                href=cover_href,
                type="image/webp",
            )

        for eb in book.ebooks:
            ET.SubElement(
                entry,
                _tag(ATOM_NS, "link"),
                rel="http://opds-spec.org/acquisition",
                href=f"/opds/download/{eb.id}",
                type=mime_for_format(eb.format),
                title=f"Descargar {eb.format.upper()}",
            )

    return _serialize_xml(feed)
