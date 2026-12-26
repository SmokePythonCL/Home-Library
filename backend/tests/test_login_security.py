"""Captcha, attempt limits, second factor, revocable sessions and OPDS device passwords."""

import asyncio
import base64
import sqlite3
import time

from fastapi.testclient import TestClient
import httpx
import jwt
import pytest

from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

from app import cli
from app.config import settings
from app.database import init_db, reset_engine
from app.services import totp, turnstile

PASSWORD = "password123"
CREDENTIALS = {"username": "admin", "password": PASSWORD}


def _setup(client):
    res = client.post("/api/auth/setup", json={**CREDENTIALS, "display_name": "Admin"})
    assert res.status_code == 201, res.text


def _browser(client, ip: str | None = None) -> TestClient:
    """Another browser; with `ip`, one that arrives through the Cloudflare tunnel."""
    if ip is None:
        return TestClient(client.app)
    headers = {"cf-connecting-ip": ip, "x-forwarded-for": ip, "x-forwarded-proto": "https"}
    # uvicorn wraps the app with this by default, so request.client is already the visitor.
    app = ProxyHeadersMiddleware(client.app, trusted_hosts="127.0.0.1")
    return TestClient(app, client=("127.0.0.1", 50000), headers=headers, base_url="https://testserver")


def _enable_totp(client) -> tuple[str, list[str]]:
    """Leaves the current step unused, so tests can log in right away."""
    secret = client.post("/api/auth/totp/setup", json={"password": PASSWORD}).json()["secret"]
    res = client.post("/api/auth/totp/enable", json={"code": totp.code_at(secret, int(time.time() // 30) - 1)})
    assert res.status_code == 200, res.text
    return secret, res.json()["recovery_codes"]


def _code(secret: str) -> str:
    return totp.code_at(secret, int(time.time() // 30))


def _basic(user: str, password: str) -> dict[str, str]:
    return {"Authorization": "Basic " + base64.b64encode(f"{user}:{password}".encode()).decode()}


# --- Captcha ---


@pytest.fixture()
def captcha(client, monkeypatch):
    settings.turnstile_site_key = "site"
    settings.turnstile_secret = "secret"
    settings.public_url = "https://biblioteca.example.com"
    reply = {"success": True, "action": "login", "hostname": "biblioteca.example.com"}

    async def verify(token, _ip):
        return reply if token == "good" else {"success": False}

    monkeypatch.setattr(turnstile, "_siteverify", verify)
    _setup(client)
    return reply


def test_captcha_is_required_only_from_the_internet(client, captcha):
    public, lan = _browser(client, "203.0.113.7"), _browser(client)
    assert public.get("/api/auth/setup-status").json()["captcha_site_key"] == "site"
    assert lan.get("/api/auth/setup-status").json()["captcha_site_key"] is None
    assert public.post("/api/auth/login", json=CREDENTIALS).status_code == 400
    assert public.post("/api/auth/login", json={**CREDENTIALS, "captcha_token": "bad"}).status_code == 400
    assert public.post("/api/auth/login", json={**CREDENTIALS, "captcha_token": "good"}).status_code == 200
    assert lan.post("/api/auth/login", json=CREDENTIALS).status_code == 200


@pytest.mark.parametrize("wrong", [{"action": "contact"}, {"hostname": "evil.example"}])
def test_captcha_solved_elsewhere_is_refused(client, captcha, wrong):
    captcha.update(wrong)
    res = _browser(client, "203.0.113.7").post("/api/auth/login", json={**CREDENTIALS, "captcha_token": "good"})
    assert res.status_code == 400


def test_captcha_outage_refuses_public_logins(client, captcha, monkeypatch):
    async def down(_token, _ip):
        raise httpx.ConnectError("sin red")

    monkeypatch.setattr(turnstile, "_siteverify", down)
    res = _browser(client, "203.0.113.7").post("/api/auth/login", json={**CREDENTIALS, "captcha_token": "good"})
    assert res.status_code == 400


# --- Attempt limits ---


def test_login_attempts_are_limited_per_network_not_per_account(client):
    _setup(client)
    attacker = _browser(client, "2001:db8:1:2::1")
    for _ in range(10):
        assert attacker.post("/api/auth/login", json={**CREDENTIALS, "password": "nope"}).status_code == 401
    # Over the limit not even the right password gets in, also from another address of the same /64.
    assert attacker.post("/api/auth/login", json=CREDENTIALS).status_code == 429
    assert _browser(client, "2001:db8:1:2::99").post("/api/auth/login", json=CREDENTIALS).status_code == 429
    # The owner is not locked out.
    assert _browser(client, "198.51.100.9").post("/api/auth/login", json=CREDENTIALS).status_code == 200


def test_own_login_does_not_reset_the_limit(client):
    _setup(client)
    client.post("/api/users", json={"username": "ana", "display_name": "Ana", "password": PASSWORD})
    ana = _browser(client, "203.0.113.7")
    for _ in range(9):
        assert ana.post("/api/auth/login", json={**CREDENTIALS, "password": "nope"}).status_code == 401
    assert ana.post("/api/auth/login", json={"username": "ana", "password": PASSWORD}).status_code == 200
    assert ana.post("/api/auth/login", json={**CREDENTIALS, "password": "nope"}).status_code == 401
    assert ana.post("/api/auth/login", json={**CREDENTIALS, "password": "nope"}).status_code == 429


def test_confirming_the_password_is_limited(client):
    _setup(client)
    body = {"current_password": "nope", "new_password": "new-password-1"}
    for _ in range(10):
        assert client.post("/api/auth/change-password", json=body).status_code == 400
    body["current_password"] = PASSWORD
    assert client.post("/api/auth/change-password", json=body).status_code == 429


# --- Sessions ---


def test_changing_the_password_closes_everything_else(client):
    _setup(client)
    other = _browser(client)
    other.post("/api/auth/login", json=CREDENTIALS)
    device = client.post("/api/opds/devices", json={"name": "KOReader"}).json()["password"]
    res = client.post(
        "/api/auth/change-password", json={"current_password": PASSWORD, "new_password": "new-password-1"}
    )
    assert res.status_code == 200
    assert client.get("/api/auth/me").status_code == 200
    assert other.get("/api/auth/me").status_code == 401
    assert _browser(client).get("/opds", headers=_basic("admin", device)).status_code == 401


def test_logout_all_keeps_only_this_session(client):
    _setup(client)
    other = _browser(client)
    other.post("/api/auth/login", json=CREDENTIALS)
    assert client.post("/api/auth/logout-all").status_code == 200
    assert client.get("/api/auth/me").status_code == 200
    assert other.get("/api/auth/me").status_code == 401


def test_session_of_a_deleted_user_does_not_open_a_new_one(client):
    _setup(client)
    member = {"username": "ana", "display_name": "Ana", "password": PASSWORD}
    first = client.post("/api/users", json=member).json()
    ana = _browser(client)
    ana.post("/api/auth/login", json={"username": "ana", "password": PASSWORD})
    client.delete(f"/api/users/{first['id']}")
    second = client.post("/api/users", json={**member, "username": "beto"}).json()
    assert second["id"] == first["id"]  # SQLite reuses it: that is the risk under test
    assert ana.get("/api/auth/me").status_code == 401


def test_tokens_from_before_revocable_sessions_are_refused(client):
    _setup(client)
    old = jwt.encode({"sub": "1", "exp": int(time.time()) + 600}, settings.secret_key, algorithm="HS256")
    assert _browser(client).get("/api/auth/me", headers={"Authorization": f"Bearer {old}"}).status_code == 401


def test_new_passwords_need_ten_characters(client):
    short = {"username": "admin", "display_name": "Admin", "password": "123456789"}
    assert client.post("/api/auth/setup", json=short).status_code == 422


# --- Second factor ---


@pytest.mark.parametrize("seconds,expected", [(59, "94287082"), (1111111109, "07081804"), (20000000000, "65353130")])
def test_totp_matches_rfc6238_vectors(seconds, expected):
    secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"  # base32 of the RFC's "12345678901234567890"
    assert totp.code_at(secret, seconds // 30, digits=8) == expected


def test_totp_login(client):
    _setup(client)
    secret, recovery = _enable_totp(client)
    assert client.get("/api/auth/me").json()["totp_enabled"] is True

    browser = _browser(client)
    first = browser.post("/api/auth/login", json=CREDENTIALS)
    assert first.json()["needs_totp"] is True and not first.cookies
    challenge = first.json()["challenge"]
    # The challenge is not a session, and a session is not a challenge.
    bearer = {"Authorization": f"Bearer {challenge}"}
    assert browser.get("/api/auth/me", headers=bearer).status_code == 401
    session = client.cookies["hl_session"]
    code = _code(secret)
    assert browser.post("/api/auth/login/totp", json={"challenge": session, "code": code}).status_code == 410

    assert browser.post("/api/auth/login/totp", json={"challenge": challenge, "code": "abc"}).status_code == 401
    assert browser.post("/api/auth/login/totp", json={"challenge": challenge, "code": code}).status_code == 200
    assert browser.get("/api/auth/me").status_code == 200
    # Codes work once, recovery codes too.
    assert browser.post("/api/auth/login/totp", json={"challenge": challenge, "code": code}).status_code == 401
    spend = {"challenge": challenge, "code": recovery[0].lower()}
    assert browser.post("/api/auth/login/totp", json=spend).status_code == 200
    assert browser.post("/api/auth/login/totp", json=spend).status_code == 401


def test_totp_guesses_are_limited(client):
    _setup(client)
    secret, recovery = _enable_totp(client)
    attacker = _browser(client, "203.0.113.7")
    challenge = attacker.post("/api/auth/login", json=CREDENTIALS).json()["challenge"]
    wrong = "000000" if _code(secret) != "000000" else "111111"
    for _ in range(10):
        res = attacker.post("/api/auth/login/totp", json={"challenge": challenge, "code": wrong})
        assert res.status_code == 401
        res = attacker.post("/api/auth/login/totp", json={"challenge": challenge, "code": "x"})
        assert res.status_code == 401
    # From any address: the limit is per account.
    owner = _browser(client, "198.51.100.9")
    res = owner.post("/api/auth/login/totp", json={"challenge": challenge, "code": _code(secret)})
    assert res.status_code == 429
    # A recovery code still lets the owner in.
    res = owner.post("/api/auth/login/totp", json={"challenge": challenge, "code": recovery[0]})
    assert res.status_code == 200


def test_disabling_totp_needs_password_and_code(client):
    _setup(client)
    secret, _ = _enable_totp(client)
    assert client.post("/api/auth/totp/disable", json={"password": "x", "code": _code(secret)}).status_code == 400
    assert client.post("/api/auth/totp/disable", json={"password": PASSWORD, "code": "x"}).status_code == 400
    ok = client.post("/api/auth/totp/disable", json={"password": PASSWORD, "code": _code(secret)})
    assert ok.status_code == 200
    assert "needs_totp" not in _browser(client).post("/api/auth/login", json=CREDENTIALS).json()


def test_cli_disables_totp(client):
    _setup(client)
    _enable_totp(client)
    assert asyncio.run(cli.run("disable-2fa", "Admin")) == 0
    assert asyncio.run(cli.run("disable-2fa", "nadie")) == 1
    assert client.get("/api/auth/me").status_code == 401
    assert "needs_totp" not in client.post("/api/auth/login", json=CREDENTIALS).json()


def test_cli_resets_the_password(client):
    _setup(client)
    device = client.post("/api/opds/devices", json={"name": "KOReader"}).json()["password"]
    assert asyncio.run(cli.run("reset-password", "admin", "another-password")) == 0
    assert client.get("/api/auth/me").status_code == 401
    assert _browser(client).get("/opds", headers=_basic("admin", device)).status_code == 401
    assert client.post("/api/auth/login", json=CREDENTIALS).status_code == 401
    assert client.post("/api/auth/login", json={**CREDENTIALS, "password": "another-password"}).status_code == 200


# --- OPDS devices ---


def test_opds_only_accepts_device_passwords(client):
    _setup(client)
    reader = _browser(client)
    assert reader.get("/opds", headers=_basic("admin", PASSWORD)).status_code == 401

    created = client.post("/api/opds/devices", json={"name": " KOReader "}).json()
    assert created["name"] == "KOReader"
    typed = created["password"].upper().replace("-", " ")
    assert reader.get("/opds", headers=_basic("Admin", typed)).status_code == 200
    # Another user's name does not work, nor does the device password outside /opds.
    assert reader.get("/opds", headers=_basic("ana", created["password"])).status_code == 401
    login = reader.post("/api/auth/login", json={"username": "admin", "password": created["password"]})
    assert login.status_code == 401
    assert reader.get("/api/books", headers=_basic("admin", created["password"])).status_code == 401

    listed = client.get("/api/opds/devices").json()
    assert [d["name"] for d in listed] == ["KOReader"] and listed[0]["last_used_at"]
    assert "password" not in listed[0] and "password_hash" not in listed[0]

    assert client.delete(f"/api/opds/devices/{created['id']}").status_code == 204
    assert reader.get("/opds", headers=_basic("admin", created["password"])).status_code == 401


def test_opds_devices_belong_to_their_user(client):
    _setup(client)
    device = client.post("/api/opds/devices", json={"name": "KOReader"}).json()
    client.post("/api/users", json={"username": "ana", "display_name": "Ana", "password": PASSWORD})
    ana = _browser(client)
    ana.post("/api/auth/login", json={"username": "ana", "password": PASSWORD})
    assert ana.get("/api/opds/devices").json() == []
    assert ana.delete(f"/api/opds/devices/{device['id']}").status_code == 404


def test_opds_failures_are_limited_without_locking_out_other_readers(client):
    _setup(client)
    password = client.post("/api/opds/devices", json={"name": "KOReader"}).json()["password"]
    reader = _browser(client)
    for _ in range(10):
        assert reader.get("/opds", headers=_basic("admin", "nope")).status_code == 401
    assert reader.get("/opds", headers=_basic("admin", "nope")).status_code == 429
    assert reader.get("/opds", headers=_basic("admin", password)).status_code == 200


# --- Migration ---


def test_migration_gives_each_existing_user_its_own_session_key(tmp_path):
    settings.data_dir = tmp_path / "old"
    settings.ensure_dirs()
    with sqlite3.connect(settings.db_path) as db:
        db.execute(
            "CREATE TABLE users (id INTEGER PRIMARY KEY, username VARCHAR(64) NOT NULL, display_name VARCHAR(120)"
            " NOT NULL, password_hash VARCHAR(255) NOT NULL, role VARCHAR(20) NOT NULL,"
            " kindle_email VARCHAR(255), created_at DATETIME DEFAULT CURRENT_TIMESTAMP)"
        )
        db.executemany("INSERT INTO users VALUES (?, ?, 'x', 'x', 'member', NULL, NULL)", [(1, "a"), (2, "b")])

    def keys():
        with sqlite3.connect(settings.db_path) as db:
            return [r[0] for r in db.execute("SELECT session_key FROM users ORDER BY id")]

    async def start():
        await reset_engine()
        await init_db()
        await reset_engine()

    asyncio.run(start())
    first = keys()
    assert len(set(first)) == 2 and all(len(k) == 32 for k in first)
    asyncio.run(start())
    assert keys() == first  # restarting does not close sessions

    # A start cut short after the first ALTER is completed by the next one.
    with sqlite3.connect(settings.db_path) as db:
        for column in ("totp_secret", "totp_enabled", "totp_last_step"):
            db.execute(f"ALTER TABLE users DROP COLUMN {column}")
        db.execute("UPDATE users SET session_key = ''")
    asyncio.run(start())
    assert len(set(keys())) == 2 and "" not in keys()
    with sqlite3.connect(settings.db_path) as db:
        db.execute("SELECT totp_secret, totp_enabled, totp_last_step FROM users")
