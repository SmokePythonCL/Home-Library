import asyncio
from io import BytesIO
from unittest.mock import AsyncMock, patch

import openpyxl
from PIL import Image, ImageDraw

from app.schemas import MetadataCandidate
from app.services.metadata import merge_metadata, normalize_isbn


def _setup_admin(client, username="admin", password="password123"):
    res = client.get("/api/auth/setup-status")
    assert res.status_code == 200
    assert res.json()["needs_setup"] is True

    res = client.post(
        "/api/auth/setup",
        json={"username": username, "display_name": "Administrador", "password": password},
    )
    assert res.status_code == 201
    assert res.json()["role"] == "admin"

    res = client.get("/api/auth/setup-status")
    assert res.json()["needs_setup"] is False


def test_auth_setup_login_and_rbac(client):
    _setup_admin(client)

    # Second setup attempt must fail
    res = client.post(
        "/api/auth/setup",
        json={"username": "other", "display_name": "Other", "password": "password123"},
    )
    assert res.status_code == 409

    # Create a member user as admin
    res = client.post(
        "/api/users",
        json={
            "username": "lector",
            "display_name": "Lector Familia",
            "password": "password123",
            "role": "member",
        },
    )
    assert res.status_code == 201

    # Logout and login as member
    client.post("/api/auth/logout")
    res = client.get("/api/auth/me")
    assert res.status_code == 401

    res = client.post("/api/auth/login", json={"username": "lector", "password": "password123"})
    assert res.status_code == 200
    assert res.json()["role"] == "member"

    # Member cannot list or create users
    assert client.get("/api/users").status_code == 403
    assert (
        client.post(
            "/api/users",
            json={
                "username": "x",
                "display_name": "X",
                "password": "password123",
                "role": "member",
            },
        ).status_code
        == 403
    )


def test_isbn_normalization_and_merge():
    isbn13, isbn10 = normalize_isbn("978-84-376-0494-7")
    assert isbn13 == "9788437604947"
    assert isbn10 == "843760494X"

    isbn13_b, isbn10_b = normalize_isbn("84-376-0494-X")
    assert isbn13_b == "9788437604947"
    assert isbn10_b == "843760494X"

    assert normalize_isbn("1234567890") == (None, None)

    c1 = MetadataCandidate(
        isbn13="9788437604947",
        title="Cien años de soledad",
        authors=["Gabriel García Márquez"],
        language="es",
        providers=["google_books"],
    )
    c2 = MetadataCandidate(
        isbn13="9788437604947",
        title="Cien anos de soledad",
        publisher="Cátedra",
        published_year=1984,
        page_count=496,
        description="Edición crítica de la obra maestra.",
        cover_url="https://example.com/cover.jpg",
        providers=["open_library"],
    )
    merged = merge_metadata([c1, c2])
    assert merged is not None
    assert merged.title == "Cien años de soledad"
    assert merged.publisher == "Cátedra"
    assert merged.page_count == 496
    assert merged.cover_url == "https://example.com/cover.jpg"
    assert set(merged.providers) == {"google_books", "open_library"}


def test_books_fts5_copies_and_filters(client):
    _setup_admin(client)

    loc = client.post("/api/locations", json={"name": "Living - Estante A", "room": "Living"}).json()
    tag = client.post("/api/tags", json={"name": "Ficción", "color": "#B4533C"}).json()

    b1 = client.post(
        "/api/books",
        json={
            "isbn13": "9788437604947",
            "title": "Crónica de una muerte anunciada",
            "authors": ["Gabriel García Márquez"],
            "language": "es",
            "location_id": loc["id"],
            "tag_ids": [tag["id"]],
            "source": "manual",
        },
    )
    assert b1.status_code == 201
    book_id = b1.json()["id"]
    assert b1.json()["copy_count"] == 1

    # Add second copy
    c2 = client.post(
        f"/api/books/{book_id}/copies",
        json={"location_id": loc["id"], "condition": "nuevo", "owner_name": "Casa"},
    )
    assert c2.status_code == 201
    assert c2.json()["copy_number"] == 2

    # FTS5 search without accent should match "Crónica" and "García"
    res = client.get("/api/books", params={"q": "cronica garcia"})
    assert res.status_code == 200
    assert res.json()["total"] == 1
    assert res.json()["items"][0]["id"] == book_id

    # Reading log + filter
    rl = client.put(
        f"/api/books/{book_id}/reading",
        json={"status": "read", "rating": 5, "notes": "Excelente"},
    )
    assert rl.status_code == 200
    res_f = client.get(
        "/api/books",
        params={"location_id": loc["id"], "tag_id": tag["id"], "reading_status": "read"},
    )
    assert res_f.json()["total"] == 1


def test_isbn_lookup_mocked_external_and_local_duplicate(client):
    _setup_admin(client)

    fake_meta = MetadataCandidate(
        isbn13="9788420471839",
        isbn10="8420471836",
        title="Rayuela",
        authors=["Julio Cortázar"],
        publisher="Alfaguara",
        published_year=2013,
        language="es",
        providers=["google_books"],
    )

    with patch("app.routers.books.lookup_isbn_external", new=AsyncMock(return_value=fake_meta)):
        res = client.get("/api/books/lookup/978-84-204-7183-9")
        assert res.status_code == 200
        body = res.json()
        assert body["exists_locally"] is False
        assert body["found_external"] is True
        assert body["metadata"]["title"] == "Rayuela"

    # Save book locally
    created = client.post(
        "/api/books",
        json={
            "isbn13": "9788420471839",
            "title": "Rayuela",
            "authors": ["Julio Cortázar"],
            "source": "isbn",
        },
    )
    assert created.status_code == 201

    # Lookup again -> must detect local duplicate without calling external
    res2 = client.get("/api/books/lookup/9788420471839")
    assert res2.status_code == 200
    assert res2.json()["exists_locally"] is True
    assert res2.json()["existing_book"]["title"] == "Rayuela"


def test_loans_lifecycle_and_double_loan_prevention(client):
    _setup_admin(client)
    book = client.post(
        "/api/books",
        json={"title": "El Aleph", "authors": ["Jorge Luis Borges"], "source": "manual"},
    ).json()
    copy_id = book["copies"][0]["id"]

    # Create loan
    loan = client.post(
        "/api/loans",
        json={"copy_id": copy_id, "borrower_name": "Sofía", "borrower_contact": "+56912345678"},
    )
    assert loan.status_code == 201
    loan_id = loan.json()["id"]

    # Prevent double loan on same copy
    dup = client.post(
        "/api/loans",
        json={"copy_id": copy_id, "borrower_name": "Otro"},
    )
    assert dup.status_code == 409

    # Filter loaned books
    loaned = client.get("/api/books", params={"loaned_only": "true"}).json()
    assert loaned["total"] == 1

    # Return loan
    ret = client.post(f"/api/loans/{loan_id}/return")
    assert ret.status_code == 200
    assert ret.json()["returned_at"] is not None

    # Now available again
    loaned_after = client.get("/api/books", params={"loaned_only": "true"}).json()
    assert loaned_after["total"] == 0


def test_rapidocr_photo_extraction(client):
    _setup_admin(client)

    # Generate synthetic book cover image
    img = Image.new("RGB", (600, 900), color=(248, 244, 236))
    draw = ImageDraw.Draw(img)
    draw.text((60, 140), "PEDRO PARAMO", fill=(25, 25, 25))
    draw.text((60, 260), "JUAN RULFO", fill=(60, 60, 60))
    draw.text((60, 760), "EDITORIAL RM", fill=(80, 80, 80))

    buf = BytesIO()
    img.save(buf, format="PNG")
    buf.seek(0)

    with patch("app.services.vision.search_metadata_by_text", new=AsyncMock(return_value=[])):
        res = client.post(
            "/api/books/extract-photo",
            files={"file": ("cover.png", buf.getvalue(), "image/png")},
        )
    assert res.status_code == 200
    data = res.json()
    assert data["engine"] == "rapidocr"
    assert data["uploaded_cover_path"] is not None
    assert data["uploaded_cover_path"].startswith("/covers/")


def test_excel_import_and_export(client):
    _setup_admin(client)

    # Create sample .xlsx
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(["Título", "Autor", "ISBN", "Ubicación", "Etiquetas"])
    ws.append(["Ficciones", "Jorge Luis Borges", "9788426405715", "Estudio", "Cuentos"])
    ws.append(["Ficciones", "Jorge Luis Borges", "9788426405715", "Living", "Cuentos"])
    ws.append(["La casa de los espíritus", "Isabel Allende", "", "Living", "Novela"])
    buf = BytesIO()
    wb.save(buf)
    xlsx_bytes = buf.getvalue()

    # Preview
    prev = client.post(
        "/api/import/preview",
        files={"file": ("libros.xlsx", xlsx_bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert prev.status_code == 200
    prev_data = prev.json()
    assert prev_data["total_rows"] == 3
    mapping = prev_data["suggested_mapping"]
    assert mapping["Título"] == "title"
    assert mapping["ISBN"] == "isbn"

    # Commit
    import json

    commit = client.post(
        "/api/import/commit",
        files={"file": ("libros.xlsx", xlsx_bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        data={"mapping_json": json.dumps(mapping), "enrich_isbn": "false"},
    )
    assert commit.status_code == 200
    c_data = commit.json()
    # Ficciones appears twice -> 1 book + 2 copies; La casa de los espíritus -> 1 book + 1 copy
    assert c_data["imported_books"] == 2
    assert c_data["added_copies"] == 3

    # Export xlsx, csv, json
    for fmt in ("xlsx", "csv", "json"):
        exp = client.get("/api/export", params={"format": fmt})
        assert exp.status_code == 200
        assert len(exp.content) > 10


def test_catalog_sort_without_cover_stats_and_replacing_backup(client):
    import zipfile
    from app.config import settings

    _setup_admin(client)

    client.post("/api/books", json={"title": "Zorro", "authors": ["Isabel Allende"], "source": "manual"})
    b2 = client.post("/api/books", json={"title": "Aura", "authors": ["Carlos Fuentes"], "source": "manual"}).json()
    client.put(f"/api/books/{b2['id']}/reading", json={"status": "read", "rating": 5})

    # Sort title_asc & without_cover
    res = client.get("/api/books", params={"sort": "title_asc", "without_cover": "true"})
    assert res.status_code == 200
    items = res.json()["items"]
    assert [i["title"] for i in items] == ["Aura", "Zorro"]

    # Stats reading summary
    st = client.get("/api/stats").json()
    assert st["without_cover"] == 2
    assert st["reading_counts"]["read"] == 1
    assert st["avg_rating"] == 5.0
    assert len(st["read_by_month"]) == 12
    assert len(st["recent_finished"]) == 1

    # Weekly backup replaces any older zip and never accumulates
    backups_dir = settings.data_dir / "backups"
    backups_dir.mkdir(parents=True, exist_ok=True)
    (backups_dir / "old-backup-2025.zip").write_bytes(b"stale")

    r1 = client.post("/api/system/backup/run")
    assert r1.status_code == 200
    assert r1.json()["exists"] is True

    r2 = client.post("/api/system/backup/run")
    assert r2.status_code == 200
    zips = list(backups_dir.glob("*.zip"))
    assert len(zips) == 1
    assert zips[0].name == "library-backup-latest.zip"

    dl = client.get("/api/system/backup/download")
    assert dl.status_code == 200
    with zipfile.ZipFile(BytesIO(dl.content)) as zf:
        assert "library.db" in zf.namelist()


def test_chilean_isbn_fallbacks_buscalibre_and_bnc(client):
    import asyncio
    from app.services.metadata import lookup_isbn_external

    bc_cand = MetadataCandidate(
        isbn13="9789562825801",
        title="Imágenes Letales",
        authors=["Michel Bonnefoy"],
        publisher="Lom",
        providers=["buscalibre_cl"],
    )
    bnc_cand = MetadataCandidate(
        isbn13="9789562825801",
        title="Imágenes letales",
        authors=["Michel Bonnefoy"],
        published_year=2004,
        providers=["biblioteca_nacional_cl"],
    )

    with (
        patch("app.services.metadata.fetch_google_books", new=AsyncMock(return_value=None)),
        patch("app.services.metadata.fetch_open_library", new=AsyncMock(return_value=None)),
        patch("app.services.metadata.fetch_open_library_isbn_json", new=AsyncMock(return_value=None)),
        patch("app.services.metadata.fetch_buscalibre_chile", new=AsyncMock(return_value=bc_cand)) as mock_bc,
        patch("app.services.metadata.fetch_biblioteca_nacional", new=AsyncMock(return_value=bnc_cand)) as mock_bnc,
    ):
        res1 = asyncio.run(lookup_isbn_external("9789562825801"))
        assert res1 is not None
        assert res1.providers == ["buscalibre_cl"]
        assert mock_bc.await_count == 1
        assert mock_bnc.await_count == 0

    with (
        patch("app.services.metadata.fetch_google_books", new=AsyncMock(return_value=None)),
        patch("app.services.metadata.fetch_open_library", new=AsyncMock(return_value=None)),
        patch("app.services.metadata.fetch_open_library_isbn_json", new=AsyncMock(return_value=None)),
        patch("app.services.metadata.fetch_buscalibre_chile", new=AsyncMock(return_value=None)) as mock_bc2,
        patch("app.services.metadata.fetch_biblioteca_nacional", new=AsyncMock(return_value=bnc_cand)) as mock_bnc2,
    ):
        res2 = asyncio.run(lookup_isbn_external("9789562825801"))
        assert res2 is not None
        assert res2.providers == ["biblioteca_nacional_cl"]
        assert mock_bc2.await_count == 1
        assert mock_bnc2.await_count == 1


def test_partial_search_and_global_search(client):
    _setup_admin(client)
    loc = client.post("/api/locations", json={"name": "Dormitorio - Velador", "room": "Dormitorio"}).json()
    tag = client.post("/api/tags", json={"name": "Realismo mágico"}).json()

    cien = client.post(
        "/api/books",
        json={
            "isbn13": "9788437604947",
            "title": "Cien años de soledad",
            "authors": ["Gabriel García Márquez"],
            "description": "La saga de los Buendía en Macondo.",
            "location_id": loc["id"],
            "tag_ids": [tag["id"]],
            "source": "manual",
        },
    ).json()
    escritura = client.post(
        "/api/books",
        json={"title": "Mientras escribo: memorias de la escritura", "authors": ["Stephen King"], "source": "manual"},
    ).json()
    client.post(
        "/api/loans",
        json={"copy_id": escritura["copies"][0]["id"], "borrower_name": "Martín Pérez"},
    )

    def ids(params):
        res = client.get("/api/books", params=params)
        assert res.status_code == 200
        return [b["id"] for b in res.json()["items"]]

    assert ids({"q": "critura"}) == [escritura["id"]]
    assert ids({"q": "garcia marq"}) == [cien["id"]]
    assert ids({"q": "SOLEDAD cien"}) == [cien["id"]]
    assert ids({"q": "978-84-376"}) == [cien["id"]]
    assert ids({"q": "7604947"}) == [cien["id"]]
    assert ids({"q": "realismo"}) == [cien["id"]]
    assert ids({"q": "macondo"}) == [cien["id"]]
    assert ids({"q": "100%_"}) == []
    assert ids({"author": "marquez"}) == [cien["id"]]

    res = client.get("/api/search", params={"q": "de", "limit": 5})
    assert res.status_code == 200
    data = res.json()
    assert {b["id"] for b in data["books"]} == {cien["id"], escritura["id"]}
    assert data["books_total"] == 2

    data = client.get("/api/search", params={"q": "marquez"}).json()
    assert data["authors"] == [{"name": "Gabriel García Márquez", "book_count": 1}]
    assert data["books"][0]["locations"] == ["Dormitorio - Velador"]

    data = client.get("/api/search", params={"q": "velador"}).json()
    assert data["locations"][0]["book_count"] == 1

    data = client.get("/api/search", params={"q": "magico"}).json()
    assert data["tags"][0]["name"] == "Realismo mágico"

    data = client.get("/api/search", params={"q": "perez"}).json()
    assert data["loans"][0]["book_id"] == escritura["id"]

    assert client.get("/api/search", params={"q": "m"}).json()["books"] == []


def _jpeg_bytes() -> bytes:
    buf = BytesIO()
    Image.new("RGB", (300, 450), color=(200, 180, 150)).save(buf, format="JPEG")
    return buf.getvalue()


def test_gemini_photo_extraction_uses_isbn_hint(client, monkeypatch):
    from app.config import settings

    _setup_admin(client)
    monkeypatch.setattr(settings, "gemini_api_key", "test-key")
    model_json = (
        '{"title": "EL DÍA QUE SE PERDIÓ EL AMOR", "authors": ["Autora Ejemplo"], '
        '"publisher": "Editorial Austral", "published_year": 2019, "isbn": "9780000000002", '
        '"language": "ES", "categories": ["Novela", "Romance", "Drama", "Extra"]}'
    )
    captured = {}

    class FakeResponse:
        status_code = 200
        text = ""

        def json(self):
            return {
                "steps": [
                    {"type": "thought", "content": []},
                    {"type": "model_output", "content": [{"type": "text", "text": model_json}]},
                ]
            }

    async def fake_post(self, url, json=None, headers=None):
        captured["url"] = url
        captured["body"] = json
        captured["headers"] = headers
        return FakeResponse()

    with (
        patch("httpx.AsyncClient.post", new=fake_post),
        patch("app.services.vision.lookup_isbn_external", new=AsyncMock(return_value=None)),
        patch("app.services.vision.search_metadata_by_text", new=AsyncMock(return_value=[])),
    ):
        res = client.post(
            "/api/books/extract-photo",
            files={
                "file": ("cover.jpg", _jpeg_bytes(), "image/jpeg"),
                "back_file": ("back.jpg", _jpeg_bytes(), "image/jpeg"),
            },
            data={"isbn": "978-956-12-3456-7"},
        )

    assert res.status_code == 200, res.text
    data = res.json()
    assert data["engine"] == "gemini"
    extracted = data["extracted"]
    assert extracted["title"] == "El Día Que Se Perdió el Amor"
    # The scanned barcode wins over whatever ISBN the model read
    assert extracted["isbn13"] == "9789561234567"
    assert extracted["language"] == "es"
    assert extracted["categories"] == ["Novela", "Romance", "Drama"]
    assert captured["url"].endswith("/v1beta/interactions")
    assert captured["headers"]["x-goog-api-key"] == "test-key"
    assert "key=" not in captured["url"]
    images = [p for p in captured["body"]["input"] if p["type"] == "image"]
    assert len(images) == 2
    assert "9789561234567" in captured["body"]["input"][0]["text"]


def test_gemini_failure_falls_back_to_rapidocr(client, monkeypatch):
    from app.config import settings

    _setup_admin(client)
    monkeypatch.setattr(settings, "gemini_api_key", "test-key")
    monkeypatch.setattr("app.services.gemini.RETRY_DELAYS", (0.0, 0.0))

    class ErrorResponse:
        status_code = 429

        def json(self):
            return [{"error": {"message": "Quota exceeded", "code": 429}}]

    async def fake_post(self, url, json=None, headers=None):
        return ErrorResponse()

    with (
        patch("httpx.AsyncClient.post", new=fake_post),
        patch("app.services.vision.lookup_isbn_external", new=AsyncMock(return_value=None)),
        patch("app.services.vision.search_metadata_by_text", new=AsyncMock(return_value=[])),
    ):
        res = client.post(
            "/api/books/extract-photo",
            files={
                "file": ("cover.jpg", _jpeg_bytes(), "image/jpeg"),
                # An unreadable back cover is ignored instead of failing the request
                "back_file": ("back.jpg", b"not an image", "image/jpeg"),
            },
            data={"isbn": "9788437604947"},
        )

    assert res.status_code == 200
    data = res.json()
    assert data["engine"] == "rapidocr"
    assert data["extracted"]["isbn13"] == "9788437604947"
    # The UI shows why Gemini was skipped, in Google's words
    assert "respondió 429: Quota exceeded" in data["warning"]


def test_isbn_lookup_979_does_not_match_books_without_isbn10(client):
    _setup_admin(client)
    for title in ("Sin ISBN A", "Sin ISBN B"):
        client.post("/api/books", json={"title": title, "source": "manual"})

    with patch("app.routers.books.lookup_isbn_external", new=AsyncMock(return_value=None)):
        res = client.get("/api/books/lookup/9791099876546")
    assert res.status_code == 200
    assert res.json()["exists_locally"] is False
    assert res.json()["found_external"] is False


def test_update_book_returns_fresh_tags(client):
    _setup_admin(client)
    t1 = client.post("/api/tags", json={"name": "Uno"}).json()
    t2 = client.post("/api/tags", json={"name": "Dos"}).json()
    book = client.post("/api/books", json={"title": "X", "tag_ids": [t1["id"]], "source": "manual"}).json()
    res = client.patch(f"/api/books/{book['id']}", json={"tag_ids": [t2["id"]]})
    assert [t["name"] for t in res.json()["tags"]] == ["Dos"]


def _fake_gemini(model_json: str, captured: dict):
    class FakeResponse:
        status_code = 200
        text = ""

        def json(self):
            return {"steps": [{"type": "model_output", "content": [{"type": "text", "text": model_json}]}]}

    async def fake_post(self, url, json=None, headers=None):
        captured["body"] = json
        return FakeResponse()

    return fake_post


def test_book_assist_proposes_sanitized_changes(client, monkeypatch):
    from app.config import settings
    from app.services.metadata import save_cover_bytes

    _setup_admin(client)
    monkeypatch.setattr(settings, "gemini_api_key", "test-key")
    cover_path = asyncio.run(save_cover_bytes(_jpeg_bytes()))
    model_json = (
        '{"reply": "Corrijo el autor y agrego el año.", "changes": {'
        '"authors": ["Gabriel García Márquez"], "published_year": 1967, '
        '"title": "Cien años de soledad", "page_count": 99999, "publisher": "No pedido", '
        '"isbn13": "978-84-376-0494-7"}}'
    )
    captured: dict = {}
    with patch("httpx.AsyncClient.post", new=_fake_gemini(model_json, captured)):
        res = client.post(
            "/api/books/assist",
            json={
                "draft": {"title": "Cien años de soledad", "authors": ["G. Marquez"]},
                "messages": [
                    {"role": "user", "text": "El autor está mal escrito"},
                    {"role": "model", "text": "¿Cuál es el nombre correcto?"},
                    {"role": "user", "text": "García Márquez, y ponle el año"},
                ],
                "cover_path": cover_path,
                "fields": ["title", "authors", "published_year", "page_count", "isbn13"],
            },
        )

    assert res.status_code == 200, res.text
    data = res.json()
    assert data["reply"] == "Corrijo el autor y agrego el año."
    # Unchanged title, out-of-range page count and non-editable publisher are dropped
    assert data["changes"] == {
        "authors": ["Gabriel García Márquez"],
        "published_year": 1967,
        "isbn13": "9788437604947",
    }
    parts = captured["body"]["input"]
    assert any(p["type"] == "image" for p in parts)
    transcript = parts[1]["text"]
    assert "García Márquez, y ponle el año" in transcript
    assert "publisher" not in transcript.split("Conversación:")[0]


def test_book_assist_rejects_bad_requests(client, monkeypatch):
    from app.config import settings

    _setup_admin(client)
    body = {"draft": {"title": "X"}, "messages": [{"role": "user", "text": "hola"}]}

    monkeypatch.setattr(settings, "gemini_api_key", "")
    assert client.post("/api/books/assist", json=body).status_code == 503

    monkeypatch.setattr(settings, "gemini_api_key", "test-key")
    last_from_model = {**body, "messages": [{"role": "model", "text": "hola"}]}
    assert client.post("/api/books/assist", json=last_from_model).status_code == 400

    captured: dict = {}
    traversal = {**body, "cover_path": "/covers/../../etc/passwd"}
    with patch("httpx.AsyncClient.post", new=_fake_gemini("no es json", captured)):
        res = client.post("/api/books/assist", json=traversal)
    assert res.status_code == 503
    assert "no se pudo interpretar" in res.json()["detail"]
    assert not any(p["type"] == "image" for p in captured["body"]["input"])


def test_location_names_are_unique_on_create_and_rename(client):
    _setup_admin(client)
    first = client.post("/api/locations", json={"name": "Estante 1", "room": "Living"}).json()
    second = client.post("/api/locations", json={"name": "Estante 2", "room": "Pieza"}).json()

    res = client.post("/api/locations", json={"name": "Estante 1", "room": "Pieza"})
    assert res.status_code == 409
    res = client.patch(f"/api/locations/{second['id']}", json={"name": "Estante 1"})
    assert res.status_code == 409
    # Saving a shelf without renaming it is not a conflict with itself
    res = client.patch(
        f"/api/locations/{first['id']}", json={"name": "Estante 1", "room": "Comedor"}
    )
    assert res.status_code == 200
    assert res.json()["room"] == "Comedor"


def _tag_names(client) -> set[str]:
    return {t["name"] for t in client.get("/api/tags").json()}


def test_common_tags_are_seeded_once(client):
    import asyncio

    from app.database import init_db

    _setup_admin(client)
    tags = {t["name"]: t["id"] for t in client.get("/api/tags").json()}
    assert {"Novela", "Poesía", "Literatura chilena"} <= set(tags)

    client.delete(f"/api/tags/{tags['Cocina']}")
    asyncio.run(init_db())
    assert "Cocina" not in _tag_names(client)
    assert client.post("/api/tags", json={"name": "poesia"}).status_code == 409


def test_external_categories_only_link_existing_tags(client):
    _setup_admin(client)
    before = _tag_names(client)
    res = client.post(
        "/api/books",
        json={"title": "X", "categories": ["poesia", "Love stories"], "source": "isbn"},
    )
    assert [t["name"] for t in res.json()["tags"]] == ["Poesía"]
    assert res.json()["categories"] == ["poesia", "Love stories"]
    assert _tag_names(client) == before


def test_categorize_library_preview_and_apply(client, monkeypatch):
    import json

    from app.config import settings

    _setup_admin(client)
    assert client.post("/api/tags/categorize", json={}).status_code == 503
    monkeypatch.setattr(settings, "gemini_api_key", "test-key")

    tags = {t["name"]: t["id"] for t in client.get("/api/tags").json()}
    old = client.post("/api/tags", json={"name": "Love stories"}).json()["id"]
    mine = client.post("/api/tags", json={"name": "Regalos"}).json()["id"]

    def add(title, tag_ids, categories=()):
        body = {"title": title, "tag_ids": tag_ids, "categories": list(categories)}
        return client.post("/api/books", json={**body, "source": "manual"}).json()["id"]

    romance = add("Amor", [old], ["Love stories"])
    unknown = add("Desconocido", [])
    tagged = add("Ya etiquetado", [mine])

    captured: dict = {}
    answer = json.dumps(
        {
            "libros": [
                {"id": romance, "etiquetas": ["Romance", "Inventada", "Love stories"]},
                {"id": unknown, "etiquetas": []},
                {"id": 9999, "etiquetas": ["Novela"]},
            ]
        }
    )
    with patch("httpx.AsyncClient.post", new=_fake_gemini(answer, captured)):
        res = client.post("/api/tags/categorize", json={})
    assert res.status_code == 200, res.text
    preview = res.json()
    # Only tags from the vocabulary survive, and nothing has been saved yet
    assert [(s["book_id"], s["tag_ids"]) for s in preview["suggestions"]] == [
        (romance, [tags["Romance"]])
    ]
    assert [t["name"] for t in preview["obsolete_tags"]] == ["Love stories"]
    assert (preview["reviewed"], preview["failed"], preview["remaining"]) == (2, 0, 0)
    assert [t["id"] for t in client.get(f"/api/books/{romance}").json()["tags"]] == [old]

    sent = json.loads(captured["body"]["input"][1]["text"])
    assert {b["id"] for b in sent["libros"]} == {romance, unknown}
    assert "Regalos" in sent["etiquetas"] and "Love stories" not in sent["etiquetas"]

    payload = {
        "assignments": [
            {"book_id": romance, "tag_ids": [tags["Romance"], old, 9999]},
            {"book_id": 9999, "tag_ids": [tags["Romance"]]},
        ],
        "delete_tag_ids": [old],
    }
    res = client.post("/api/tags/categorize/apply", json=payload)
    assert res.json() == {"books_updated": 1, "tags_deleted": 1}
    book = client.get(f"/api/books/{romance}").json()
    assert [t["name"] for t in book["tags"]] == ["Romance"]
    book = client.get(f"/api/books/{tagged}").json()
    assert [t["name"] for t in book["tags"]] == ["Regalos"]
    # Applying twice is harmless
    res = client.post("/api/tags/categorize/apply", json=payload)
    assert res.json() == {"books_updated": 0, "tags_deleted": 0}

    with patch("httpx.AsyncClient.post", new=_fake_gemini("no es json", {})):
        assert client.post("/api/tags/categorize", json={}).status_code == 503


def test_gemini_retries_and_fallback_on_503(client, monkeypatch):
    from app.config import settings
    from app.services import gemini as gemini_mod

    _setup_admin(client)
    monkeypatch.setattr(settings, "gemini_api_key", "test-key")
    monkeypatch.setattr(settings, "gemini_model", "gemini-helium")
    monkeypatch.setattr(settings, "gemini_fallback_model", "gemini-3.5-flash-lite")
    monkeypatch.setattr(gemini_mod, "RETRY_DELAYS", (0.0, 0.0))

    models_called: list[str] = []

    class Resp503:
        status_code = 503

        def json(self):
            return {"error": {"message": "high demand", "code": "service_unavailable"}}

    class RespOk:
        status_code = 200
        text = ""

        def json(self):
            return {"output_text": '{"reply": "Listo desde fallback", "changes": {}}'}

    async def fake_post_fallback(self, url, *, json=None, headers=None, **kwargs):
        models_called.append(json["model"])
        if json["model"] == "gemini-3.5-flash-lite":
            return RespOk()
        return Resp503()

    body = {"draft": {"title": "Dune"}, "messages": [{"role": "user", "text": "revisa"}]}
    with patch("httpx.AsyncClient.post", new=fake_post_fallback):
        res = client.post("/api/books/assist", json=body)
    assert res.status_code == 200, res.text
    assert res.json()["reply"] == "Listo desde fallback"
    assert models_called == [
        "gemini-helium",
        "gemini-helium",
        "gemini-helium",
        "gemini-3.5-flash-lite",
    ]

    # When both models fail, the user gets what each one answered
    async def fake_post_always_503(self, url, *, json=None, headers=None, **kwargs):
        return Resp503()

    with patch("httpx.AsyncClient.post", new=fake_post_always_503):
        res2 = client.post("/api/books/assist", json=body)
    assert res2.status_code == 503
    assert res2.json()["detail"].splitlines() == [
        "gemini-helium respondió 503: high demand",
        "gemini-3.5-flash-lite respondió 503: high demand",
    ]

    # A model that hangs is not retried: the fallback answers right away
    models_called.clear()
    monkeypatch.setattr(settings, "gemini_timeout_seconds", 0.05)

    async def fake_post_hangs(self, url, *, json=None, headers=None, **kwargs):
        models_called.append(json["model"])
        if json["model"] == "gemini-helium":
            await asyncio.sleep(5)
        return RespOk()

    with patch("httpx.AsyncClient.post", new=fake_post_hangs):
        res3 = client.post("/api/books/assist", json=body)
    assert res3.status_code == 200, res3.text
    assert models_called == ["gemini-helium", "gemini-3.5-flash-lite"]
