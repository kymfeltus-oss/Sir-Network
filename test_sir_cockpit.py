import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import server


@pytest.fixture()
def cockpit_client(tmp_path, monkeypatch):
    monkeypatch.setattr(server, "DB", tmp_path / "cockpit.sqlite3")
    monkeypatch.setattr(server, "SANDBOX_MODE", True)
    monkeypatch.setenv("PRIMARY_HLS_PLAYBACK_URL", "https://media.example.com/live.m3u8")
    monkeypatch.setenv("BACKUP_HLS_PLAYBACK_URL", "https://backup.example.com/live.m3u8")
    monkeypatch.setenv("ALLOWED_HLS_HOSTS", "media.example.com,backup.example.com")
    with server.db() as conn:
        conn.executescript(server.SCHEMA)
    with TestClient(server.app, headers={"Origin": "http://testserver"}) as client:
        yield client


def creator(client, email="producer@example.com", handle="producer"):
    response = client.post(
        "/api/register",
        json={
            "email": email,
            "handle": handle,
            "name": "Producer",
            "password": "correct-horse-1234",
        },
    )
    assert response.status_code == 201, response.text
    response = client.patch(
        "/api/users/me/onboarding",
        json={"display_name": "Producer", "role": "creator", "complete": True},
    )
    assert response.status_code == 200, response.text
    with server.db() as conn:
        conn.execute("UPDATE users SET admin=1 WHERE handle=?", (handle,))


def test_cockpit_is_admin_only(tmp_path, monkeypatch):
    monkeypatch.setattr(server, "DB", tmp_path / "admin-only.sqlite3")
    monkeypatch.setattr(server, "SANDBOX_MODE", True)
    with server.db() as conn:
        conn.executescript(server.SCHEMA)
    with TestClient(server.app, headers={"Origin": "http://testserver"}) as client:
        response = client.post(
            "/api/register",
            json={
                "email": "creator-only@example.com",
                "handle": "creator_only",
                "name": "Creator Only",
                "password": "correct-horse-1234",
            },
        )
        assert response.status_code == 201
        client.patch(
            "/api/users/me/onboarding",
            json={"display_name": "Creator Only", "role": "creator", "complete": True},
        )
        assert client.get("/api/owner/broadcast").status_code == 403


def test_full_cockpit_flow_and_revision_sync(cockpit_client, monkeypatch):
    creator(cockpit_client)
    monkeypatch.setattr(
        server,
        "probe_hls",
        lambda url: {
            "configured": bool(url),
            "reachable": bool(url),
            "segments": bool(url),
            "healthy": bool(url),
            "segments_seen": 3 if url else 0,
            "detail": "Live segments detected." if url else "Not configured.",
        },
    )

    initial = cockpit_client.get("/api/owner/broadcast")
    assert initial.status_code == 200, initial.text
    broadcast = initial.json()
    assert broadcast["publish_status"] == "offline"
    assert broadcast["playback_status"] == "off_air"
    assert broadcast["revision"] == 0
    assert "MUX_STREAM_KEY" not in initial.text

    preflight = cockpit_client.post("/api/owner/broadcast/preflight", json={})
    assert preflight.status_code == 200
    assert preflight.json()["blocked"] is False

    live = cockpit_client.post(
        "/api/owner/broadcast/go-live", json={"confirm": True}
    )
    assert live.status_code == 200, live.text
    live_state = live.json()["state"]
    assert live_state["publish_status"] == "publishing"
    assert live_state["playback_status"] == "on_air"
    assert live_state["revision"] >= 2

    graphics = cockpit_client.patch(
        "/api/owner/broadcast/graphics",
        json={
            "graphics": {
                "lower_third": {
                    "enabled": True,
                    "title": "SIR Live",
                    "subtitle": "Culture in motion",
                },
                "ticker": {"enabled": True, "text": "Now on air"},
            }
        },
    )
    assert graphics.status_code == 200
    assert graphics.json()["state"]["graphics"]["lower_third"]["title"] == "SIR Live"

    countdown = cockpit_client.patch(
        "/api/owner/broadcast/countdown",
        json={"enabled": True, "duration_seconds": 60, "label": "Next up"},
    )
    assert countdown.status_code == 200
    assert countdown.json()["state"]["countdown"]["enabled"] is True

    production = cockpit_client.patch(
        "/api/owner/broadcast/production",
        json={"latency_mode": "low", "relay_enabled": True, "target": "backup"},
    )
    assert production.status_code == 200
    assert production.json()["state"]["latency_mode"] == "low"

    audio = cockpit_client.patch(
        "/api/owner/broadcast/audio",
        json={"mic_status": "live", "program_audio_status": "ready"},
    )
    assert audio.status_code == 200
    assert audio.json()["state"]["mic_status"] == "live"

    switched = cockpit_client.post(
        "/api/owner/broadcast/switch-feed", json={"source": "backup"}
    )
    assert switched.status_code == 200
    assert switched.json()["state"]["active_source"] == "backup"

    overlay = cockpit_client.get(
        "/api/overlay/state",
        params={"broadcast_id": live_state["broadcast_id"]},
    )
    assert overlay.status_code == 200
    assert overlay.json()["graphics"]["ticker"]["text"] == "Now on air"

    ended = cockpit_client.post("/api/owner/broadcast/end", json={})
    assert ended.status_code == 200
    assert ended.json()["state"]["publish_status"] == "offline"
    assert ended.json()["state"]["playback_status"] == "off_air"


def test_entitlement_scope_and_expiry(cockpit_client):
    creator(cockpit_client)
    with server.db() as conn:
        owner = conn.execute("SELECT * FROM users WHERE handle='producer'").fetchone()
        member_id = conn.execute(
            "INSERT INTO users(email,handle,name,password,created) VALUES(?,?,?,?,?)",
            ("member@example.com", "member", "Member", "unused", server.now()),
        ).lastrowid
        society = conn.execute(
            "SELECT * FROM creator_societies WHERE owner=?", (owner["id"],)
        ).fetchone()
        record_id = conn.execute(
            "INSERT INTO records(kind,owner,title,body,created,updated) VALUES(?,?,?,?,?,?)",
            ("tier", owner["id"], "Tier", "Access", server.now(), server.now()),
        ).lastrowid
        tier_id = conn.execute(
            "INSERT INTO society_tiers(society_id,record_id,title,description,amount_cents,tier_rank,product_id,price_id,created) VALUES(?,?,?,?,?,?,?,?,?)",
            (society["id"], record_id, "Tier", "Access", 100, 1, "prod-test", "price-test", server.now()),
        ).lastrowid
        membership_id = conn.execute(
            "INSERT INTO socialite_memberships(user_id,society_id,tier_id,status,customer_id,subscription_id,created) VALUES(?,?,?,?,?,?,?)",
            (member_id, society["id"], tier_id, "active", "cus-test", "sub-test", server.now()),
        ).lastrowid
        conn.execute(
            "INSERT INTO entitlements(user_id,tier_id,expires) VALUES(?,?,?)",
            (member_id, record_id, server.now() + 3600),
        )
        state = server.ensure_broadcast_state(conn, owner)
        assert server.can_view_broadcast(conn, member_id, state["id"]) is True
        conn.execute(
            "UPDATE entitlements SET expires=? WHERE user_id=? AND tier_id=?",
            (server.now() - 1, member_id, record_id),
        )
        assert server.can_view_broadcast(conn, member_id, state["id"]) is False
        assert membership_id > 0


def test_ssrf_and_redirect_guards(monkeypatch):
    monkeypatch.setenv("ALLOWED_HLS_HOSTS", "media.example.com")
    assert server._public_hls_url("http://127.0.0.1/live.m3u8")[0] == ""
    assert server._public_hls_url("https://not-allowlisted.example/live.m3u8")[0] == ""
    assert server._NoRedirect().redirect_request(None, None, 302, "Found", {}, "https://x") is None


@pytest.mark.parametrize("viewport", [(390, 844), (1440, 900)])
def test_cockpit_ues_contract(viewport):
    root = Path(__file__).resolve().parent
    html = (root / "public" / "index.html").read_text(encoding="utf-8")
    css = (root / "public" / "sandbox-ui.css").read_text(encoding="utf-8")
    cockpit = (root / "public" / "production-cockpit.js").read_text(encoding="utf-8")
    frame = root / "public" / "assets" / "sir-live-mobile-frame.png"
    assert "/static/production-cockpit.js" in html
    assert "min-height:48px" in css
    assert "font-size:16px" in css
    assert "overflow:hidden" in css
    assert "data-cockpit-action=\"go-live\"" in cockpit
    assert "data-cockpit-action=\"end\"" in cockpit
    assert frame.exists() and frame.stat().st_size > 1000
    assert viewport[0] >= 320
