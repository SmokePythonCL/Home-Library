import asyncio
import base64
from io import BytesIO
import sqlite3
from unittest.mock import MagicMock, patch
import xml.etree.ElementTree as ET
import zipfile

from PIL import Image
from pypdf import PdfWriter

from app.config import settings
from app.database import init_db, reset_engine


def _setup_admin(client, username="admin", password="password123"):
    resp = client.post(
        "/api/auth/setup",
        json={"username": username, "display_name": "Admin", "password": password},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def _make_cover_png(color=(180, 83, 60)) -> bytes:
    buf = BytesIO()
    Image.new("RGB", (120, 180), color=color).save(buf, format="PNG")
    return buf.getvalue()


def _make_sample_epub(
    title: str = "Cien años de soledad",
    author: str = "Gabriel García Márquez",
    isbn: str | None = "9780307474728",
    language: str | None = "es",
    with_drm: bool = False,
    omit_xml_decl: bool = False,
) -> bytes:
    buf = BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("mimetype", b"application/epub+zip", compress_type=zipfile.ZIP_STORED)
        zf.writestr(
            "META-INF/container.xml",
            """<?xml version="1.0"?>
            <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
              <rootfiles>
                <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
              </rootfiles>
            </container>""",
        )
        if with_drm:
            zf.writestr(
                "META-INF/encryption.xml",
                """<?xml version="1.0"?>
                <encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"
                            xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
                  <enc:EncryptedData>
                    <enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/>
                  </enc:EncryptedData>
                </encryption>""",
            )
        isbn_tag = f"<dc:identifier>urn:isbn:{isbn}</dc:identifier>" if isbn else ""
        lang_tag = f"<dc:language>{language}</dc:language>" if language else ""
        zf.writestr(
            "OEBPS/content.opf",
            f"""<?xml version="1.0" encoding="utf-8"?>
            <package xmlns="http://www.idpf.org/2007/opf" version="3.0">
              <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
                <dc:title>{title}</dc:title>
                <dc:creator>{author}</dc:creator>
                <dc:publisher>Sudamericana</dc:publisher>
                <dc:date>1967-05-30</dc:date>
                {lang_tag}
                {isbn_tag}
                <dc:description>&lt;p&gt;Historia de Macondo.&lt;/p&gt;</dc:description>
                <dc:subject>Fiction</dc:subject>
              </metadata>
              <manifest>
                <item id="cover" href="cover.png" media-type="image/png" properties="cover-image"/>
                <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
              </manifest>
              <spine><itemref idref="ch1"/></spine>
            </package>""",
        )
        zf.writestr("OEBPS/cover.png", _make_cover_png())
        ch_html = (
            "<html><body><p>Muchos años después...</p></body></html>"
            if omit_xml_decl
            else '<?xml version="1.0" encoding="utf-8"?><html><body><p>Muchos años después...</p></body></html>'
        )
        zf.writestr("OEBPS/ch1.xhtml", ch_html.encode("utf-8"))
    return buf.getvalue()


def _make_sample_pdf(title: str = "Manual de Python", author: str = "Ada Lovelace", pages: int = 2) -> bytes:
    writer = PdfWriter()
    for _ in range(pages):
        writer.add_blank_page(width=200, height=300)
    writer.add_metadata({"/Title": title, "/Author": author, "/Subject": "Guía técnica"})
    buf = BytesIO()
    writer.write(buf)
    return buf.getvalue()


def _make_sample_cbz() -> bytes:
    buf = BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("01.png", _make_cover_png((60, 110, 90)))
        zf.writestr("02.png", _make_cover_png((90, 60, 110)))
    return buf.getvalue()


def _make_sample_fb2() -> bytes:
    cover_b64 = base64.b64encode(_make_cover_png()).decode("ascii")
    return f"""<?xml version="1.0" encoding="utf-8"?>
    <FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"
                 xmlns:l="http://www.w3.org/1999/xlink">
      <description>
        <title-info>
          <author><first-name>Jorge Luis</first-name><last-name>Borges</last-name></author>
          <book-title>Ficciones</book-title>
          <annotation><p>Relatos fantásticos.</p></annotation>
          <date>1944</date>
          <coverpage><image l:href="#cover.png"/></coverpage>
          <lang>es</lang>
        </title-info>
      </description>
      <binary id="cover.png" content-type="image/png">{cover_b64}</binary>
    </FictionBook>""".encode("utf-8")


def test_import_epub_creates_digital_book_and_deduplicates(client):
    _setup_admin(client)
    epub_bytes = _make_sample_epub()

    res = client.post(
        "/api/ebooks/import",
        files={"file": ("cien-anos.epub", epub_bytes, "application/epub+zip")},
    )
    assert res.status_code == 201, res.text
    data = res.json()
    assert data["action"] == "created"
    book = data["book"]
    assert book["title"] == "Cien años de soledad"
    assert book["authors"] == ["Gabriel García Márquez"]
    assert book["published_year"] == 1967
    assert book["isbn13"] == "9780307474728"
    assert book["copy_count"] == 0
    assert book["has_ebook"] is True
    assert book["digital_formats"] == ["epub"]
    assert book["cover_path"] is not None

    ebook_id = data["ebook"]["id"]
    assert data["ebook"]["kindle_supported"] is True

    # Exact duplicate upload rejected with 409
    dup = client.post(
        "/api/ebooks/import",
        files={"file": ("cien-anos.epub", epub_bytes, "application/epub+zip")},
    )
    assert dup.status_code == 409

    # Download works when authenticated
    dl = client.get(f"/api/ebooks/{ebook_id}/file")
    assert dl.status_code == 200
    assert dl.headers["content-type"].startswith("application/epub+zip")
    assert dl.content == epub_bytes


def test_import_rejects_drm_epub(client):
    _setup_admin(client)
    drm_epub = _make_sample_epub(with_drm=True)
    res = client.post(
        "/api/ebooks/import",
        files={"file": ("drm.epub", drm_epub, "application/epub+zip")},
    )
    assert res.status_code == 422
    assert "DRM" in res.json()["detail"]


def test_import_attaches_to_existing_physical_book_by_isbn_and_filters(client):
    _setup_admin(client)

    # Create physical book with ISBN
    phys = client.post(
        "/api/books",
        json={"title": "Cien años (Físico)", "isbn13": "9780307474728", "authors": ["G. G. Márquez"]},
    )
    assert phys.status_code == 201
    phys_id = phys.json()["id"]

    # Create another purely physical book
    only_phys = client.post("/api/books", json={"title": "Rayuela", "authors": ["Julio Cortázar"]})
    assert only_phys.status_code == 201

    # Import EPUB with same ISBN -> attaches to existing physical book
    res = client.post(
        "/api/ebooks/import",
        files={"file": ("cien.epub", _make_sample_epub(isbn="9780307474728"), "application/epub+zip")},
    )
    assert res.status_code == 201
    assert res.json()["action"] == "attached_existing"
    assert res.json()["book"]["id"] == phys_id
    assert res.json()["book"]["copy_count"] == 1
    assert res.json()["book"]["has_ebook"] is True

    # Import PDF as purely digital book
    pdf_res = client.post(
        "/api/ebooks/import",
        files={"file": ("manual.pdf", _make_sample_pdf(), "application/pdf")},
    )
    assert pdf_res.status_code == 201
    pdf_book = pdf_res.json()["book"]
    assert pdf_book["title"] == "Manual de Python"
    assert pdf_book["page_count"] == 2
    assert pdf_book["copy_count"] == 0
    assert pdf_book["digital_formats"] == ["pdf"]

    # Import CBZ and FB2 as well
    cbz_res = client.post(
        "/api/ebooks/import",
        files={"file": ("akira_01.cbz", _make_sample_cbz(), "application/vnd.comicbook+zip")},
    )
    assert cbz_res.status_code == 201
    assert cbz_res.json()["book"]["page_count"] == 2
    assert cbz_res.json()["book"]["digital_formats"] == ["cbz"]
    assert cbz_res.json()["ebook"]["kindle_supported"] is False

    fb2_res = client.post(
        "/api/ebooks/import",
        files={"file": ("ficciones.fb2", _make_sample_fb2(), "application/x-fictionbook+xml")},
    )
    assert fb2_res.status_code == 201
    assert fb2_res.json()["book"]["title"] == "Ficciones"
    assert fb2_res.json()["book"]["authors"] == ["Jorge Luis Borges"]

    # Catalog format filters
    all_books = client.get("/api/books").json()
    assert all_books["total"] == 5

    only_physical = client.get("/api/books?format=physical").json()
    assert only_physical["total"] == 2  # Rayuela + hybrid Cien años

    only_digital = client.get("/api/books?format=digital").json()
    assert only_digital["total"] == 4  # hybrid Cien años + PDF + CBZ + FB2

    only_pdf = client.get("/api/books?format=digital&ebook_format=pdf").json()
    assert only_pdf["total"] == 1
    assert only_pdf["items"][0]["title"] == "Manual de Python"

    # Stats includes total_ebooks
    stats = client.get("/api/stats").json()
    assert stats["total_ebooks"] == 4


def test_progress_sync_updates_reading_log_and_delete_cleans_file(client):
    _setup_admin(client)
    res = client.post(
        "/api/ebooks/import",
        files={"file": ("book.epub", _make_sample_epub(isbn=None), "application/epub+zip")},
    )
    assert res.status_code == 201
    book_id = res.json()["book"]["id"]
    ebook_id = res.json()["ebook"]["id"]

    # Save progress -> auto-transitions ReadingLog to "reading"
    prog = client.put(
        f"/api/ebooks/{ebook_id}/progress",
        json={"cfi": "epubcfi(/6/2!/4/2)", "progress": 0.35, "chapter_title": "Capítulo 1"},
    )
    assert prog.status_code == 200
    assert prog.json()["progress"] == 0.35

    book = client.get(f"/api/books/{book_id}").json()
    assert book["reading"]["status"] == "reading"
    assert book["ebooks"][0]["progress"]["cfi"] == "epubcfi(/6/2!/4/2)"

    # Verify file exists on disk, then delete book and confirm cleanup
    ebook_files = list(settings.ebooks_dir.glob("*.epub"))
    assert len(ebook_files) == 1

    del_res = client.delete(f"/api/books/{book_id}")
    assert del_res.status_code == 204
    assert list(settings.ebooks_dir.glob("*.epub")) == []


def test_send_to_kindle_smtp_and_utf8_fix(client):
    _setup_admin(client)
    epub_res = client.post(
        "/api/ebooks/import",
        files={
            "file": (
                "sin-xml.epub",
                _make_sample_epub(isbn=None, language=None, omit_xml_decl=True),
                "application/epub+zip",
            )
        },
    )
    assert epub_res.status_code == 201
    epub_id = epub_res.json()["ebook"]["id"]

    cbz_res = client.post(
        "/api/ebooks/import",
        files={"file": ("comic.cbz", _make_sample_cbz(), "application/vnd.comicbook+zip")},
    )
    cbz_id = cbz_res.json()["ebook"]["id"]

    # Without kindle_email configured -> 400
    assert client.post(f"/api/ebooks/{epub_id}/send-kindle").status_code == 400

    # Save kindle_email on user profile
    me = client.patch("/api/auth/me", json={"kindle_email": "kran@kindle.com"})
    assert me.status_code == 200
    assert me.json()["kindle_email"] == "kran@kindle.com"

    # Without SMTP configured -> 503
    settings.smtp_host = ""
    assert client.post(f"/api/ebooks/{epub_id}/send-kindle").status_code == 503

    # Configure SMTP and mock smtplib.SMTP
    settings.smtp_host = "smtp.example.com"
    settings.smtp_port = 587
    settings.smtp_user = "sender@example.com"
    settings.smtp_password = "app-password"
    settings.smtp_from = "sender@example.com"

    sent_messages = []

    class DummySMTP:
        def __init__(self, *args, **kwargs):
            pass
        def __enter__(self):
            return self
        def __exit__(self, *args):
            pass
        def ehlo(self):
            pass
        def starttls(self):
            pass
        def login(self, user, pw):
            pass
        def send_message(self, msg):
            sent_messages.append(msg)

    try:
        with patch("app.services.kindle.smtplib.SMTP", DummySMTP):
            # CBZ is rejected for Kindle
            bad_fmt = client.post(f"/api/ebooks/{cbz_id}/send-kindle")
            assert bad_fmt.status_code == 400

            # EPUB succeeds and gets UTF-8 XML declaration injected
            ok = client.post(f"/api/ebooks/{epub_id}/send-kindle")
            assert ok.status_code == 200, ok.text
            assert ok.json()["sent_to"] == "kran@kindle.com"
            assert len(sent_messages) == 1
            attachments = list(sent_messages[0].iter_attachments())
            assert len(attachments) == 1
            fixed_bytes = attachments[0].get_payload(decode=True)
            with zipfile.ZipFile(BytesIO(fixed_bytes), "r") as zf:
                ch1 = zf.read("OEBPS/ch1.xhtml")
                assert ch1.startswith(b'<?xml version="1.0" encoding="utf-8"?>')
                opf = zf.read("OEBPS/content.opf").decode("utf-8")
                assert "<dc:language>es</dc:language>" in opf
    finally:
        settings.smtp_host = ""
        settings.smtp_user = ""
        settings.smtp_password = ""
        settings.smtp_from = ""


def test_opds_feeds_basic_auth_and_downloads(client):
    _setup_admin(client, username="lector", password="secret-password")

    epub_res = client.post(
        "/api/ebooks/import",
        files={"file": ("soledad.epub", _make_sample_epub(), "application/epub+zip")},
    )
    assert epub_res.status_code == 201
    book_id = epub_res.json()["book"]["id"]
    ebook_id = epub_res.json()["ebook"]["id"]

    password = client.post("/api/opds/devices", json={"name": "KOReader"}).json()["password"]

    # Logout browser session so we test pure HTTP Basic Auth like KOReader
    client.post("/api/auth/logout")

    unauth = client.get("/opds")
    assert unauth.status_code == 401
    assert "Basic" in unauth.headers.get("www-authenticate", "")

    auth_hdr = {
        "Authorization": "Basic " + base64.b64encode(f"lector:{password}".encode()).decode("ascii")
    }

    root = client.get("/opds", headers=auth_hdr)
    assert root.status_code == 200
    assert "application/atom+xml" in root.headers["content-type"]
    root_xml = ET.fromstring(root.content)
    assert any("Todos los libros digitales" in (e.text or "") for e in root_xml.iter())

    feed = client.get("/opds/all", headers=auth_hdr)
    assert feed.status_code == 200
    assert f"/opds/download/{ebook_id}" in feed.text
    assert f"/opds/cover/{book_id}" in feed.text

    search = client.get("/opds/search?q=soledad", headers=auth_hdr)
    assert search.status_code == 200
    assert "Cien años de soledad" in search.text

    dl = client.get(f"/opds/download/{ebook_id}", headers=auth_hdr)
    assert dl.status_code == 200
    assert dl.headers["content-type"].startswith("application/epub+zip")

    cover = client.get(f"/opds/cover/{book_id}", headers=auth_hdr)
    assert cover.status_code == 200
    assert cover.headers["content-type"] == "image/webp"


def test_idempotent_migration_adds_kindle_email_column(tmp_path):
    settings.data_dir = tmp_path / "legacy_data"
    settings.ensure_dirs()

    # Simulate legacy DB with users table missing kindle_email
    conn = sqlite3.connect(str(settings.db_path))
    conn.execute(
        """
        CREATE TABLE users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username VARCHAR(64) NOT NULL UNIQUE,
            display_name VARCHAR(120) NOT NULL,
            password_hash VARCHAR(255) NOT NULL,
            role VARCHAR(20) NOT NULL DEFAULT 'member',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
        """
    )
    conn.commit()
    conn.close()

    asyncio.run(reset_engine())
    asyncio.run(init_db())

    conn = sqlite3.connect(str(settings.db_path))
    cols = {row[1] for row in conn.execute("PRAGMA table_info(users)").fetchall()}
    conn.close()
    assert "kindle_email" in cols
    asyncio.run(reset_engine())


def test_bookmarks_and_continue_reading(client):
    _setup_admin(client)
    res = client.post(
        "/api/ebooks/import",
        files={"file": ("soledad.epub", _make_sample_epub(isbn=None), "application/epub+zip")},
    )
    assert res.status_code == 201
    ebook_id = res.json()["ebook"]["id"]

    # Initially empty
    assert client.get("/api/ebooks/continue-reading").json() == []
    assert client.get(f"/api/ebooks/{ebook_id}/bookmarks").json() == []

    # Save progress -> shows up in continue-reading
    client.put(
        f"/api/ebooks/{ebook_id}/progress",
        json={"cfi": "epubcfi(/6/2!/4/2)", "progress": 0.42, "chapter_title": "Cap 2"},
    )
    cont = client.get("/api/ebooks/continue-reading").json()
    assert len(cont) == 1
    assert cont[0]["ebook_id"] == ebook_id
    assert cont[0]["chapter_title"] == "Cap 2"

    # Create, list, and delete bookmark
    created = client.post(
        f"/api/ebooks/{ebook_id}/bookmarks",
        json={"cfi": "epubcfi(/6/2!/4/4)", "label": "Pasaje favorito", "progress": 0.42},
    )
    assert created.status_code == 201
    bm_id = created.json()["id"]

    bms = client.get(f"/api/ebooks/{ebook_id}/bookmarks").json()
    assert len(bms) == 1
    assert bms[0]["label"] == "Pasaje favorito"

    # Another user cannot see or delete admin's bookmark
    client.post(
        "/api/users",
        json={"username": "member1", "display_name": "Member", "password": "password123", "role": "member"},
    )
    client.post("/api/auth/logout")
    client.post("/api/auth/login", json={"username": "member1", "password": "password123"})
    assert client.get(f"/api/ebooks/{ebook_id}/bookmarks").json() == []
    assert client.delete(f"/api/ebooks/{ebook_id}/bookmarks/{bm_id}").status_code == 404

    # Admin can delete own bookmark
    client.post("/api/auth/logout")
    client.post("/api/auth/login", json={"username": "admin", "password": "password123"})
    assert client.delete(f"/api/ebooks/{ebook_id}/bookmarks/{bm_id}").status_code == 204
    assert client.get(f"/api/ebooks/{ebook_id}/bookmarks").json() == []
