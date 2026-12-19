import base64
import hashlib
import json
import secrets
from urllib.parse import parse_qs, urlparse

from tests.test_api import _setup_admin

REDIRECT = "http://localhost:33418/callback"


def _pkce() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return verifier, challenge


def _register(client) -> str:
    res = client.post(
        "/api/oauth/register",
        json={"client_name": "Claude", "redirect_uris": [REDIRECT]},
    )
    assert res.status_code == 201, res.text
    assert "client_secret" not in res.json()
    return res.json()["client_id"]


def _authorize(client, client_id: str, challenge: str, decision: str = "allow") -> dict:
    res = client.post(
        "/api/oauth/authorize",
        json={
            "client_id": client_id,
            "redirect_uri": REDIRECT,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
            "state": "xyz",
            "decision": decision,
        },
    )
    assert res.status_code == 200, res.text
    target = urlparse(res.json()["redirect_to"])
    assert f"{target.scheme}://{target.netloc}{target.path}" == REDIRECT
    return {k: v[0] for k, v in parse_qs(target.query).items()}


def _connect(client) -> tuple[str, dict]:
    client_id = _register(client)
    verifier, challenge = _pkce()
    params = _authorize(client, client_id, challenge)
    assert params["state"] == "xyz"
    res = client.post(
        "/api/oauth/token",
        data={
            "grant_type": "authorization_code",
            "code": params["code"],
            "redirect_uri": REDIRECT,
            "code_verifier": verifier,
            "client_id": client_id,
        },
    )
    assert res.status_code == 200, res.text
    return client_id, res.json()


def _rpc(client, token: str, method: str, params: dict | None = None, rpc_id: int = 1):
    return client.post(
        "/api/mcp",
        json={"jsonrpc": "2.0", "id": rpc_id, "method": method, "params": params or {}},
        headers={"Authorization": f"Bearer {token}"},
    )


def _call(client, token: str, name: str, arguments: dict | None = None) -> tuple[dict | str, bool]:
    res = _rpc(client, token, "tools/call", {"name": name, "arguments": arguments or {}})
    assert res.status_code == 200, res.text
    result = res.json()["result"]
    text = result["content"][0]["text"]
    try:
        data = json.loads(text)
    except ValueError:
        data = text
    return data, bool(result.get("isError"))


def test_discovery_and_unauthorized_challenge(client):
    meta = client.get("/.well-known/oauth-authorization-server").json()
    assert meta["code_challenge_methods_supported"] == ["S256"]
    assert meta["authorization_endpoint"].endswith("/oauth/authorize")

    prm = client.get("/.well-known/oauth-protected-resource").json()
    assert prm["resource"].endswith("/api/mcp")
    assert client.get("/.well-known/oauth-protected-resource/api/mcp").status_code == 200

    res = client.post("/api/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "ping"})
    assert res.status_code == 401
    assert 'resource_metadata="' in res.headers["www-authenticate"]


def test_full_oauth_flow_and_mcp_tools(client):
    _setup_admin(client)
    loc = client.post("/api/locations", json={"name": "Living - Estante A", "room": "Living"}).json()
    book = client.post(
        "/api/books",
        json={"title": "Cien años de soledad", "authors": ["Gabriel García Márquez"], "source": "manual"},
    ).json()

    client_id, tokens = _connect(client)
    access = tokens["access_token"]
    assert tokens["token_type"] == "Bearer"

    init = _rpc(client, access, "initialize", {"protocolVersion": "2025-06-18"}).json()
    assert init["result"]["protocolVersion"] == "2025-06-18"

    names = {t["name"] for t in _rpc(client, access, "tools/list").json()["result"]["tools"]}
    assert {"search_books", "create_book", "set_reading_status"} <= names
    assert not any("delete" in n for n in names)

    found, err = _call(client, access, "search_books", {"query": "soled"})
    assert not err and found["total"] == 1 and found["books"][0]["id"] == book["id"]

    copy_id = book["copies"][0]["id"]
    moved, err = _call(client, access, "update_copy", {"book_id": book["id"], "copy_id": copy_id, "location_id": loc["id"]})
    assert not err and moved["location_name"] == "Living - Estante A"
    # Omitted location_id must not clear it
    moved, err = _call(client, access, "update_copy", {"book_id": book["id"], "copy_id": copy_id, "notes": "Tapa dura"})
    assert not err and moved["location_id"] == loc["id"]

    loan, err = _call(client, access, "create_loan", {"copy_id": copy_id, "borrower_name": "Sofía"})
    assert not err
    active, _ = _call(client, access, "list_loans")
    assert [l["id"] for l in active] == [loan["id"]]
    _, err = _call(client, access, "return_loan", {"loan_id": loan["id"]})
    assert not err

    r1, err = _call(client, access, "set_reading_status", {"book_id": book["id"], "status": "reading", "rating": 4})
    assert not err and r1["started_at"]
    r2, _ = _call(client, access, "set_reading_status", {"book_id": book["id"], "status": "read"})
    assert r2["rating"] == 4 and r2["finished_at"]

    created, err = _call(client, access, "create_book", {"title": "Ficciones", "authors": ["Jorge Luis Borges"], "from_isbn": False})
    assert not err and created["title"] == "Ficciones"

    msg, err = _call(client, access, "create_book", {"authors": ["Sin título"]})
    assert err and "título" in msg
    msg, err = _call(client, access, "get_book", {"book_id": 999})
    assert err and "no encontrado" in msg.lower()
    msg, err = _call(client, access, "search_books", {"limit": 500})
    assert err and "limit" in msg

    # Notifications get 202 and no body
    note = client.post(
        "/api/mcp",
        json={"jsonrpc": "2.0", "method": "notifications/initialized"},
        headers={"Authorization": f"Bearer {access}"},
    )
    assert note.status_code == 202

    # Refresh rotates both tokens; the old access token stops working
    res = client.post(
        "/api/oauth/token",
        data={"grant_type": "refresh_token", "refresh_token": tokens["refresh_token"], "client_id": client_id},
    )
    assert res.status_code == 200
    rotated = res.json()
    assert _rpc(client, access, "ping").status_code == 401
    assert _rpc(client, rotated["access_token"], "ping").status_code == 200
    # Revocation from Settings
    conns = client.get("/api/oauth/connections").json()
    assert len(conns) == 1 and conns[0]["client_name"] == "Claude"
    assert client.delete(f"/api/oauth/connections/{conns[0]['id']}").status_code == 204
    assert _rpc(client, rotated["access_token"], "ping").status_code == 401


def test_refresh_reuse_and_code_replay_revoke_the_grant(client):
    _setup_admin(client)
    client_id, tokens = _connect(client)

    def refresh(token):
        return client.post(
            "/api/oauth/token",
            data={"grant_type": "refresh_token", "refresh_token": token, "client_id": client_id},
        )

    rotated = refresh(tokens["refresh_token"]).json()
    # The old refresh token shows up again (stolen copy): the whole grant is revoked.
    reuse = refresh(tokens["refresh_token"])
    assert reuse.status_code == 400 and "reutilizado" in reuse.json()["error_description"]
    assert _rpc(client, rotated["access_token"], "ping").status_code == 401
    assert refresh(rotated["refresh_token"]).status_code == 400
    assert client.get("/api/oauth/connections").json() == []

    # Replaying an authorization code revokes the tokens it minted.
    verifier, challenge = _pkce()
    params = _authorize(client, client_id, challenge)
    exchange = {
        "grant_type": "authorization_code",
        "code": params["code"],
        "redirect_uri": REDIRECT,
        "code_verifier": verifier,
        "client_id": client_id,
    }
    first = client.post("/api/oauth/token", data=exchange)
    assert first.status_code == 200
    assert client.post("/api/oauth/token", data=exchange).status_code == 400
    assert _rpc(client, first.json()["access_token"], "ping").status_code == 401


def test_consent_shows_hostname_and_rejects_userinfo(client):
    _setup_admin(client)
    res = client.post(
        "/api/oauth/register",
        json={"client_name": "Claude", "redirect_uris": ["https://claude.ai@evil.example/cb"]},
    )
    assert res.status_code == 400

    reg = client.post(
        "/api/oauth/register",
        json={"client_name": "Claude", "redirect_uris": ["https://evil.example:8443/cb"]},
    ).json()
    _, challenge = _pkce()
    info = client.get(
        "/api/oauth/authorize/validate",
        params={
            "client_id": reg["client_id"],
            "redirect_uri": "https://evil.example:8443/cb",
            "response_type": "code",
            "code_challenge": challenge,
            "code_challenge_method": "S256",
        },
    ).json()
    assert info["redirect_host"] == "evil.example"
    assert info["redirect_is_loopback"] is False


def test_oauth_rejections(client):
    _setup_admin(client)
    client_id = _register(client)

    assert client.post(
        "/api/oauth/register", json={"client_name": "x", "redirect_uris": ["http://evil.example/cb"]}
    ).status_code == 400

    verifier, challenge = _pkce()
    res = client.get(
        "/api/oauth/authorize/validate",
        params={
            "client_id": client_id,
            "redirect_uri": "https://evil.example/cb",
            "response_type": "code",
            "code_challenge": challenge,
            "code_challenge_method": "S256",
        },
    )
    assert res.status_code == 400

    denied = _authorize(client, client_id, challenge, decision="deny")
    assert denied["error"] == "access_denied" and "code" not in denied

    params = _authorize(client, client_id, challenge)
    bad = client.post(
        "/api/oauth/token",
        data={
            "grant_type": "authorization_code",
            "code": params["code"],
            "redirect_uri": REDIRECT,
            "code_verifier": secrets.token_urlsafe(48),
            "client_id": client_id,
        },
    )
    assert bad.status_code == 400 and bad.json()["error"] == "invalid_grant"
    # A code that failed PKCE is burned, even with the right verifier
    retry = client.post(
        "/api/oauth/token",
        data={
            "grant_type": "authorization_code",
            "code": params["code"],
            "redirect_uri": REDIRECT,
            "code_verifier": verifier,
            "client_id": client_id,
        },
    )
    assert retry.status_code == 400

    # The browser session JWT is not an MCP token, and MCP tokens are not REST credentials
    session_jwt = client.cookies.get("hl_session")
    assert _rpc(client, session_jwt, "ping").status_code == 401
    _, tokens = _connect(client)
    client.cookies.clear()
    res = client.get("/api/books", headers={"Authorization": f"Bearer {tokens['access_token']}"})
    assert res.status_code == 401

    # Consent requires a logged-in user
    res = client.post(
        "/api/oauth/authorize",
        json={"client_id": client_id, "redirect_uri": REDIRECT, "decision": "allow"},
    )
    assert res.status_code == 401
