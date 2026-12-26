"""Downloads from arbitrary URLs and limits on what can be uploaded."""

import asyncio
from io import BytesIO
import socket
import zipfile

import httpx
import openpyxl
from PIL import Image
import pypdf
import pytest

from app import uploads
from app.services import ebooks, excel, metadata, safe_fetch
from app.services.safe_fetch import UnsafeUrlError, fetch_public_url

PUBLIC = "93.184.216.34"


@pytest.fixture()
def dns(monkeypatch):
    """Fake resolver: tests fill in host -> addresses."""
    table = {"covers.example": [PUBLIC]}

    async def getaddrinfo(_self, host, port, **_kwargs):
        if host not in table:
            raise socket.gaierror
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, port)) for ip in table[host]]

    monkeypatch.setattr(asyncio.base_events.BaseEventLoop, "getaddrinfo", getaddrinfo)
    return table


class _Body(httpx.AsyncByteStream):
    def __init__(self, data: bytes) -> None:
        self.data = data

    async def __aiter__(self):
        yield self.data


def _ok(data: bytes = b"img") -> httpx.Response:
    return httpx.Response(200, stream=_Body(data))


def _fetch(url, handler=lambda _request: _ok(), max_bytes=100):
    return asyncio.run(fetch_public_url(url, max_bytes, transport=httpx.MockTransport(handler)))


@pytest.mark.parametrize(
    "ip",
    ["127.0.0.1", "192.168.100.109", "10.0.0.5", "100.68.42.14", "169.254.169.254", "0.0.0.0", "::1", "fe80::1",
     "fd00::1", "::ffff:192.168.1.1", "224.0.0.1", "64:ff9b::c0a8:101", "::127.0.0.1", "fec0::1", "2002:c0a8:101::1"],
)
def test_private_destinations_are_refused(dns, ip):
    dns["evil.example"] = [ip]
    with pytest.raises(UnsafeUrlError):
        _fetch("https://evil.example/a.jpg")
    # One public address does not make up for a private one.
    dns["evil.example"] = [PUBLIC, ip]
    with pytest.raises(UnsafeUrlError):
        _fetch("https://evil.example/a.jpg")


@pytest.mark.parametrize("url", ["ftp://covers.example/a", "https://covers.example:8080/a", "file:///etc/passwd", "https:///a",
     "https://covers.example:0/a"])
def test_only_web_urls_on_their_usual_port(dns, url):
    with pytest.raises(UnsafeUrlError):
        _fetch(url)


def test_connects_to_the_checked_address_with_the_original_name(dns):
    seen = []

    def handler(request):
        seen.append((request.url.host, request.headers["host"], request.extensions["sni_hostname"]))
        return _ok()

    assert _fetch("https://covers.example/a.jpg", handler) == b"img"
    assert seen == [(PUBLIC, "covers.example", "covers.example")]


def test_redirects_are_checked_too(dns):
    dns["router.example"] = ["192.168.1.1"]

    def to_router(_request):
        return httpx.Response(302, headers={"location": "http://router.example/admin"})

    with pytest.raises(UnsafeUrlError):
        _fetch("https://covers.example/a.jpg", to_router)

    def relative(request):
        if request.url.path == "/a.jpg":
            return httpx.Response(301, headers={"location": "/b.jpg"})
        assert request.headers["host"] == "covers.example"
        return _ok(b"moved")

    assert _fetch("https://covers.example/a.jpg", relative) == b"moved"
    assert _fetch("https://covers.example/a.jpg", lambda _r: httpx.Response(302, headers={"location": "/a.jpg"})) is None


@pytest.mark.parametrize("error", [httpx.ConnectError, httpx.ConnectTimeout])
def test_falls_back_to_the_next_address(dns, error):
    dns["covers.example"] = ["2606:4700::1", PUBLIC]

    def handler(request):
        if request.url.host != PUBLIC:
            raise error("sin IPv6")
        return _ok()

    assert _fetch("https://covers.example/a.jpg", handler) == b"img"


def test_broken_international_domains_give_nothing(dns):
    assert _fetch("https://xn--zzzzzzz9.com/a") is None


def test_big_or_failed_downloads_give_nothing(dns):
    assert _fetch("https://covers.example/a", lambda _r: _ok(b"x" * 101)) is None
    assert _fetch("https://covers.example/a", lambda _r: httpx.Response(404)) is None


def _login(client):
    client.post("/api/auth/setup", json={"username": "admin", "display_name": "A", "password": "password123"})


def _png(size=(40, 60)) -> bytes:
    out = BytesIO()
    Image.new("RGB", size).save(out, "PNG")
    return out.getvalue()


def test_cover_url_to_the_home_network_is_rejected(client):
    _login(client)
    res = client.post("/api/books/upload-cover-url", json={"url": "http://192.168.1.1/logo.png"})
    assert res.status_code == 400 and "red privada" in res.json()["detail"]


def test_oversized_uploads_are_rejected(client, monkeypatch):
    _login(client)
    monkeypatch.setattr("app.routers.books.MAX_IMAGE_MB", 0)
    monkeypatch.setattr("app.routers.import_export.MAX_SPREADSHEET_MB", 0)
    files = {"file": ("a.png", _png(), "image/png")}
    assert client.post("/api/books/upload-cover", files=files).status_code == 413
    assert client.post("/api/books/extract-photo", files=files).status_code == 413
    assert client.post("/api/import/preview", files={"file": ("a.csv", b"t\nx")}).status_code == 413
    assert uploads.MAX_IMAGE_MB == 25


def test_images_with_too_many_pixels_are_rejected(client, monkeypatch):
    _login(client)
    monkeypatch.setattr(metadata, "MAX_IMAGE_PIXELS", 1000)
    files = {"file": ("a.png", _png(), "image/png")}
    assert client.post("/api/books/upload-cover", files=files).status_code == 400
    assert client.post("/api/books/extract-photo", files=files).status_code == 400


def test_unusual_image_formats_are_rejected(client):
    _login(client)
    out = BytesIO()
    Image.new("RGB", (40, 60)).save(out, "PCX")
    assert client.post("/api/books/upload-cover", files={"file": ("a.png", out.getvalue())}).status_code == 400
    for fmt in ("JPEG", "PNG", "WEBP", "GIF", "AVIF"):
        out = BytesIO()
        Image.new("RGB", (40, 60)).save(out, fmt)
        res = client.post("/api/books/upload-cover", files={"file": ("a", out.getvalue())})
        assert res.status_code == 200, fmt


def test_bad_spreadsheets_are_rejected(client, monkeypatch):
    _login(client)
    bad = {"file": ("a.xlsx", b"no es un zip")}
    assert client.post("/api/import/preview", files=bad).status_code == 400
    broken_csv = {"file": ("a.csv", b'a,b\n"' + b"x" * 200_000 + b'",1')}
    assert client.post("/api/import/preview", files=broken_csv).status_code == 400
    monkeypatch.setattr(excel, "MAX_UNCOMPRESSED_BYTES", 10)
    out = BytesIO()
    with zipfile.ZipFile(out, "w") as zf:
        zf.writestr("xl/workbook.xml", "x" * 100)
    res = client.post("/api/import/preview", files={"file": ("a.xlsx", out.getvalue())})
    assert res.status_code == 400 and "descomprimirla" in res.json()["detail"]


def test_sparse_spreadsheets_do_not_blow_up(monkeypatch):
    wb = openpyxl.Workbook()
    wb.active.append(["Título", None, "Autor"])
    for i in range(2, 2000):
        wb.active.cell(row=i, column=16384, value="x")
    wb.active.append(["Libro", None, "Alguien"])
    out = BytesIO()
    wb.save(out)
    headers, rows = excel.parse_tabular_file("a.xlsx", out.getvalue())
    assert headers == ["Título", "Columna 2", "Autor"]
    assert rows == [{"Título": "Libro", "Columna 2": "", "Autor": "Alguien"}]
    monkeypatch.setattr(excel, "MAX_ROWS", 100)
    with pytest.raises(excel.InvalidSpreadsheetError):
        excel.parse_tabular_file("a.xlsx", out.getvalue())


def test_huge_pdf_pages_are_rendered_small():
    out = BytesIO()
    writer = pypdf.PdfWriter()
    writer.add_blank_page(width=14000, height=14000)
    writer.write(out)
    cover = ebooks.parse_ebook_bytes(out.getvalue(), "a.pdf").cover_bytes
    assert max(Image.open(BytesIO(cover)).size) <= 2001


def test_photo_reading_is_rate_limited(client):
    _login(client)
    files = {"file": ("a.png", b"no es imagen", "image/png")}
    codes = [client.post("/api/books/extract-photo", files=files).status_code for _ in range(21)]
    assert codes == [400] * 20 + [429]


def test_real_fetch_refuses_loopback():
    with pytest.raises(UnsafeUrlError):
        asyncio.run(safe_fetch.fetch_public_url("http://localhost/", 10))
