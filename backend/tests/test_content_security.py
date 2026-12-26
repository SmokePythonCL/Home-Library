"""Downloads from arbitrary URLs and limits on what can be uploaded."""

import asyncio
from io import BytesIO
import socket
import zipfile

import httpx
from PIL import Image
import pytest

from app import uploads
from app.services import excel, metadata, safe_fetch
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


def _fetch(url, handler=lambda _request: httpx.Response(200, content=b"img"), max_bytes=100):
    return asyncio.run(fetch_public_url(url, max_bytes, transport=httpx.MockTransport(handler)))


@pytest.mark.parametrize(
    "ip",
    ["127.0.0.1", "192.168.100.109", "10.0.0.5", "100.68.42.14", "169.254.169.254", "0.0.0.0", "::1", "fe80::1",
     "fd00::1", "::ffff:192.168.1.1", "224.0.0.1"],
)
def test_private_destinations_are_refused(dns, ip):
    dns["evil.example"] = [ip]
    with pytest.raises(UnsafeUrlError):
        _fetch("https://evil.example/a.jpg")
    # One public address does not make up for a private one.
    dns["evil.example"] = [PUBLIC, ip]
    with pytest.raises(UnsafeUrlError):
        _fetch("https://evil.example/a.jpg")


@pytest.mark.parametrize("url", ["ftp://covers.example/a", "https://covers.example:8080/a", "file:///etc/passwd", "https:///a"])
def test_only_web_urls_on_their_usual_port(dns, url):
    with pytest.raises(UnsafeUrlError):
        _fetch(url)


def test_connects_to_the_checked_address_with_the_original_name(dns):
    seen = []

    def handler(request):
        seen.append((request.url.host, request.headers["host"], request.extensions["sni_hostname"]))
        return httpx.Response(200, content=b"img")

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
        return httpx.Response(200, content=b"moved")

    assert _fetch("https://covers.example/a.jpg", relative) == b"moved"
    assert _fetch("https://covers.example/a.jpg", lambda _r: httpx.Response(302, headers={"location": "/a.jpg"})) is None


def test_big_or_failed_downloads_give_nothing(dns):
    assert _fetch("https://covers.example/a", lambda _r: httpx.Response(200, content=b"x" * 101)) is None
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
    assert uploads.MAX_IMAGE_MB == 15


def test_images_with_too_many_pixels_are_rejected(client, monkeypatch):
    _login(client)
    monkeypatch.setattr(metadata, "MAX_IMAGE_PIXELS", 1000)
    files = {"file": ("a.png", _png(), "image/png")}
    assert client.post("/api/books/upload-cover", files=files).status_code == 400
    assert client.post("/api/books/extract-photo", files=files).status_code == 400


def test_bad_spreadsheets_are_rejected(client, monkeypatch):
    _login(client)
    bad = {"file": ("a.xlsx", b"no es un zip")}
    assert client.post("/api/import/preview", files=bad).status_code == 400
    monkeypatch.setattr(excel, "MAX_UNCOMPRESSED_BYTES", 10)
    out = BytesIO()
    with zipfile.ZipFile(out, "w") as zf:
        zf.writestr("xl/workbook.xml", "x" * 100)
    res = client.post("/api/import/preview", files={"file": ("a.xlsx", out.getvalue())})
    assert res.status_code == 400 and "descomprimirla" in res.json()["detail"]


def test_photo_reading_is_rate_limited(client):
    _login(client)
    files = {"file": ("a.png", b"no es imagen", "image/png")}
    codes = [client.post("/api/books/extract-photo", files=files).status_code for _ in range(21)]
    assert codes == [400] * 20 + [429]


def test_real_fetch_refuses_loopback():
    with pytest.raises(UnsafeUrlError):
        asyncio.run(safe_fetch.fetch_public_url("http://localhost/", 10))
