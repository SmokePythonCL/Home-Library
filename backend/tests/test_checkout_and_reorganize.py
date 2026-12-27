import asyncio
import sqlite3
from unittest.mock import patch

import pytest

from app.config import settings
from app.database import init_db, reset_engine


@pytest.fixture()
def admin(client):
    body = {"username": "admin", "display_name": "Administrador", "password": "password123"}
    assert client.post("/api/auth/setup", json=body).status_code == 201
    return client


def _add_book(client, title, tag_ids=(), categories=()):
    body = {
        "title": title,
        "tag_ids": list(tag_ids),
        "categories": list(categories),
        "source": "manual",
    }
    res = client.post("/api/books", json=body)
    assert res.status_code == 201, res.text
    return res.json()


def _login_as_member(client):
    body = {
        "username": "ana",
        "display_name": "Ana",
        "password": "password123",
        "role": "member",
    }
    user = client.post("/api/users", json=body).json()
    client.post("/api/auth/logout")
    res = client.post("/api/auth/login", json={"username": "ana", "password": "password123"})
    assert res.status_code == 200
    return user["id"]


def test_member_checks_out_and_returns_a_book(admin):
    client = admin
    first = _add_book(client, "Dune")["copies"][0]["id"]
    second = _add_book(client, "Emma")
    client.post(
        "/api/loans", json={"copy_id": second["copies"][0]["id"], "borrower_name": "Vecina"}
    )
    ana = _login_as_member(client)

    assert client.post("/api/loans/checkout", json={"copy_id": 9999}).status_code == 404
    res = client.post("/api/loans/checkout", json={"copy_id": first})
    assert res.status_code == 201, res.text
    loan = res.json()
    assert (loan["borrower_user_id"], loan["borrower_name"]) == (ana, "Ana")

    again = client.post("/api/loans/checkout", json={"copy_id": first})
    assert again.status_code == 409
    assert "Ana" in again.json()["detail"]

    book = client.get(f"/api/books/{loan['book_id']}").json()
    assert book["available_count"] == 0
    assert book["copies"][0]["active_loan"]["borrower_user_id"] == ana

    mine = client.get("/api/loans", params={"mine": True, "active_only": True}).json()
    assert [l["id"] for l in mine] == [loan["id"]]
    others = client.get("/api/loans", params={"active_only": True}).json()
    assert {l["borrower_user_id"] for l in others} == {ana, None}

    assert client.post(f"/api/loans/{loan['id']}/return").json()["returned_at"]
    assert client.get("/api/loans", params={"mine": True, "active_only": True}).json() == []
    assert client.post("/api/loans/checkout", json={"copy_id": first}).status_code == 201


def test_loan_history_survives_a_deleted_user(admin):
    client = admin
    copy_id = _add_book(client, "Dune")["copies"][0]["id"]
    ana = _login_as_member(client)
    client.post("/api/loans/checkout", json={"copy_id": copy_id})
    client.post("/api/auth/logout")
    client.post("/api/auth/login", json={"username": "admin", "password": "password123"})
    assert client.delete(f"/api/users/{ana}").status_code == 204
    (loan,) = client.get("/api/loans").json()
    assert (loan["borrower_user_id"], loan["borrower_name"]) == (None, "Ana")


def test_simultaneous_checkouts_give_the_copy_to_one_person(admin):
    import httpx

    from app.main import app

    copy_id = _add_book(admin, "Dune")["copies"][0]["id"]
    cookies = dict(admin.cookies)

    async def race():
        await reset_engine()
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://testserver", cookies=cookies
        ) as c:
            res = await asyncio.gather(
                *(c.post("/api/loans/checkout", json={"copy_id": copy_id}) for _ in range(6))
            )
        await reset_engine()
        return sorted(r.status_code for r in res)

    assert asyncio.run(race()) == [201, 409, 409, 409, 409, 409]


def test_old_loans_table_gets_the_new_column(admin):
    copy_id = _add_book(admin, "Dune")["copies"][0]["id"]
    admin.post("/api/loans", json={"copy_id": copy_id, "borrower_name": "Vicky"})
    asyncio.run(reset_engine())
    db = sqlite3.connect(settings.db_path)
    # The table as it was before users could take books.
    db.executescript(
        """
        CREATE TABLE old AS SELECT * FROM loans;
        DROP TABLE loans;
        CREATE TABLE loans (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            copy_id INTEGER NOT NULL REFERENCES copies(id) ON DELETE CASCADE,
            borrower_name VARCHAR(150) NOT NULL, borrower_contact VARCHAR(150),
            loaned_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
            loaned_at DATE NOT NULL, due_date DATE, returned_at DATE, notes TEXT
        );
        INSERT INTO loans SELECT id, copy_id, borrower_name, borrower_contact, loaned_by,
            loaned_at, due_date, returned_at, notes FROM old;
        DROP TABLE old;
        """
    )
    db.close()

    asyncio.run(init_db())
    asyncio.run(init_db())
    asyncio.run(reset_engine())
    (loan,) = admin.get("/api/loans").json()
    assert (loan["borrower_name"], loan["borrower_user_id"]) == ("Vicky", None)


class _Reply:
    status_code = 200

    def __init__(self, text):
        self._text = text

    def json(self):
        return {"output_text": self._text}


def _gemini(books, merges):
    """Answers each of the two kinds of question; `merges=None` makes that one fail."""

    async def post(self, url, *, json=None, **kwargs):
        import json as jsonlib

        if "fusiones" in json["response_format"]["schema"]["properties"]:
            return _Reply("nada" if merges is None else jsonlib.dumps({"fusiones": merges}))
        sent = {b["id"] for b in jsonlib.loads(json["input"][1]["text"])["libros"]}
        found = [{"id": i, "etiquetas": t} for i, t in books.items() if i in sent]
        return _Reply(jsonlib.dumps({"libros": found}))

    return patch("httpx.AsyncClient.post", new=post)


def _names(client, book_id):
    return sorted(t["name"] for t in client.get(f"/api/books/{book_id}").json()["tags"])


def test_reorganize_replaces_merges_and_keeps_personal_tags(admin, monkeypatch):
    client = admin
    monkeypatch.setattr(settings, "gemini_api_key", "test-key")
    tags = {t["name"]: t["id"] for t in client.get("/api/tags").json()}
    typo = client.post("/api/tags", json={"name": "Hsitoria novelada"}).json()["id"]
    mine = client.post("/api/tags", json={"name": "Regalos"}).json()["id"]

    memoir = _add_book(client, "El águila solitaria", [tags["Novela"], mine])["id"]
    saga = _add_book(client, "Los dientes del dragón", [typo])["id"]
    unknown = _add_book(client, "Desconocido", [tags["Novela"]])["id"]
    fine = _add_book(client, "Rimas", [tags["Poesía"]])["id"]
    answer = {
        memoir: ["Biografía y memorias"],
        saga: ["Hsitoria novelada", "Clásicos"],
        unknown: [],
        fine: ["Poesía"],
    }
    merges = [
        {"etiqueta": "Hsitoria novelada", "fusionar_en": "Novela histórica"},
        {"etiqueta": "Novela", "fusionar_en": "Romance"},  # not a custom tag
        {"etiqueta": "Regalos", "fusionar_en": "Inventada"},
    ]
    with _gemini(answer, merges):
        res = client.post("/api/tags/categorize", json={"reorganize": True})
    assert res.status_code == 200, res.text
    preview = res.json()
    assert preview["merges"] == [{"tag_id": typo, "into_tag_id": tags["Novela histórica"]}]
    changes = {s["book_id"]: (s["tag_ids"], s["remove_tag_ids"]) for s in preview["suggestions"]}
    assert changes == {
        memoir: ([tags["Biografía y memorias"]], [tags["Novela"]]),
        saga: ([tags["Clásicos"]], []),
    }
    assert _names(client, memoir) == ["Novela", "Regalos"]  # nothing saved yet

    payload = {"assignments": preview["suggestions"], "merges": preview["merges"]}
    res = client.post("/api/tags/categorize/apply", json=payload)
    assert res.json() == {"books_updated": 2, "tags_deleted": 1}
    assert _names(client, memoir) == ["Biografía y memorias", "Regalos"]
    assert _names(client, saga) == ["Clásicos", "Novela histórica"]
    assert _names(client, unknown) == ["Novela"]
    assert _names(client, fine) == ["Poesía"]


def test_reorganize_continues_and_reports_failed_merges(admin, monkeypatch):
    from app.services import tagging

    client = admin
    monkeypatch.setattr(settings, "gemini_api_key", "test-key")
    monkeypatch.setattr(tagging, "MAX_BOOKS", 2)
    client.post("/api/tags", json={"name": "Regalos"})
    ids = [_add_book(client, title)["id"] for title in ("A", "B", "C")]
    again = {"reorganize": True, "skip": 2, "merges": []}
    with _gemini({i: ["Novela"] for i in ids}, None):
        first = client.post("/api/tags/categorize", json={"reorganize": True}).json()
        rest = client.post("/api/tags/categorize", json=again).json()
    assert [s["book_id"] for s in first["suggestions"]] == ids[:2]
    assert (first["remaining"], first["merges_failed"], first["merges"]) == (1, True, [])
    assert [s["book_id"] for s in rest["suggestions"]] == ids[2:]
    assert (rest["remaining"], rest["merges_failed"]) == (0, False)


def test_merge_into_a_deleted_tag_changes_nothing(admin):
    client = admin
    source = client.post("/api/tags", json={"name": "guia"}).json()["id"]
    target = client.post("/api/tags", json={"name": "Trámites"}).json()["id"]
    book = _add_book(client, "Guía del trámite", [source])["id"]
    body = {
        "merges": [{"tag_id": source, "into_tag_id": target}],
        "delete_tag_ids": [target],
    }
    assert client.post("/api/tags/categorize/apply", json=body).status_code == 409
    assert _names(client, book) == ["guia"]


def test_simultaneous_applies_do_not_collide(admin):
    import httpx

    from app.main import app

    terror = next(t["id"] for t in admin.get("/api/tags").json() if t["name"] == "Terror")
    books = [_add_book(admin, f"Libro {i}")["id"] for i in range(40)]
    body = {"assignments": [{"book_id": b, "tag_ids": [terror]} for b in books]}
    cookies = dict(admin.cookies)

    async def race():
        await reset_engine()
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://testserver", cookies=cookies
        ) as c:
            res = await asyncio.gather(
                *(c.post("/api/tags/categorize/apply", json=body) for _ in range(5))
            )
        await reset_engine()
        return sorted(r.json()["books_updated"] for r in res)

    assert asyncio.run(race()) == [0, 0, 0, 0, 40]


def test_primary_model_does_not_eat_the_fallback_reserve(monkeypatch):
    from app.services import gemini

    calls = []

    async def fake_post(client, model, content, schema, headers, timeout):
        calls.append(model)
        if model == "primary":
            await asyncio.sleep(0.2)
            raise gemini.GeminiError("saturado", retryable=True, use_fallback=True)
        return "ok"

    monkeypatch.setattr(settings, "gemini_api_key", "test")
    monkeypatch.setattr(settings, "gemini_model", "primary")
    monkeypatch.setattr(settings, "gemini_fallback_model", "fallback")
    monkeypatch.setattr(gemini, "_post_interaction", fake_post)
    monkeypatch.setattr(gemini, "TOTAL_BUDGET_SECONDS", 1.0)
    monkeypatch.setattr(gemini, "FALLBACK_RESERVE_SECONDS", 0.5)

    assert asyncio.run(gemini.interact([], None)) == "ok"
    assert calls == ["primary", "fallback"]
