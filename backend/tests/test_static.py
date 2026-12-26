"""The PWA catch-all route must never serve files outside the static directory."""

from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from app.main import app as real_app
from app.main import mount_spa

SECRET = "top-secret"


@pytest.fixture()
def spa(tmp_path: Path):
    root = tmp_path / "static"
    (root / "assets").mkdir(parents=True)
    (root / "index.html").write_text("<html>spa</html>")
    (root / "sw.js").write_text("// sw")
    (root / "icon.svg").write_text("<svg/>")
    (tmp_path / "library.db").write_text(SECRET)
    # Shares the "static" prefix: a plain string comparison would let it through.
    (tmp_path / "static-private").mkdir()
    (tmp_path / "static-private" / "key").write_text(SECRET)
    (root / "link").symlink_to(tmp_path / "library.db")
    app = FastAPI()
    mount_spa(app, root)
    with TestClient(app) as client:
        yield client, tmp_path


def test_paths_outside_static_fall_back_to_the_spa(spa):
    client, tmp = spa
    attempts = [
        f"/{tmp}/library.db",
        f"/%2f{str(tmp).lstrip('/').replace('/', '%2f')}%2flibrary.db",
        "/..%2flibrary.db",
        "/%2e%2e/library.db",
        "/..%2fstatic-private%2fkey",
        "/link",
        "/library.db%00",
        "/" + "a" * 5000,
    ]
    for path in attempts:
        res = client.get(f"http://testserver{path}")
        assert SECRET not in res.text, path
        assert res.text == "<html>spa</html>", path
    # /assets is a StaticFiles mount with its own check.
    assert client.get("http://testserver/assets%2f..%2f..%2flibrary.db").status_code == 404


def test_static_files_and_client_routes_still_work(spa):
    client, _ = spa
    assert client.get("/icon.svg").text == "<svg/>"
    assert "no-store" in client.get("/sw.js").headers["cache-control"]
    for path in ("/", "/scan", "/books/12", "/index.html"):
        res = client.get(path)
        assert res.text == "<html>spa</html>"
        assert "no-store" in res.headers["cache-control"]
    assert client.get("/api/nope").status_code == 404


def test_security_headers(client):
    page = client.get("/api/health", headers={"x-forwarded-proto": "https"}).headers
    assert page["x-frame-options"] == "DENY"
    assert page["x-content-type-options"] == "nosniff"
    assert "max-age" in page["strict-transport-security"]
    csp = dict(part.split(" ", 1) for part in page["content-security-policy"].split("; "))
    assert csp["frame-ancestors"] == "'none'"
    # Either of these would let an EPUB run scripts with the reader's session.
    assert "blob:" not in csp["script-src"] and "unsafe-inline" not in csp["script-src"]
    assert "strict-transport-security" not in client.get("/api/health").headers


def test_api_schema_is_not_public():
    paths = {getattr(route, "path", None) for route in real_app.routes}
    assert not paths & {"/docs", "/redoc", "/openapi.json", "/docs/oauth2-redirect"}
