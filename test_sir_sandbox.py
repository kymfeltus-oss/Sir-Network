"""Self-contained local sandbox integration checks for SIR Network.

The module uses a temporary SQLite database and never touches the checked-in
database. Run it with the application's Python environment:

    python test_sir_sandbox.py
"""
import importlib
import os
import re
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

APP_ROOT = Path(__file__).resolve().parent
_IMPORT_TMP = tempfile.TemporaryDirectory(prefix="sir-sandbox-import-")
os.environ["SANDBOX_MODE"] = "true"
os.environ["SIR_ORIGIN"] = "http://testserver"
os.environ["SIR_DB"] = str(Path(_IMPORT_TMP.name) / "sandbox.sqlite3")
sys.path.insert(0, str(APP_ROOT))
sys.modules.pop("server", None)
server = importlib.import_module("server")
from fastapi.testclient import TestClient

HEADERS = {"Origin": "http://testserver"}


class SandboxAcceptance(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = _IMPORT_TMP
        server.DB = Path(cls.tmp.name) / "sandbox.sqlite3"
        server.DB.parent.mkdir(parents=True, exist_ok=True)
        with server.db() as conn:
            conn.executescript(server.SCHEMA)
        cls.creator = TestClient(server.app, headers=HEADERS)
        cls.socialite = TestClient(server.app, headers=HEADERS)
        cls.nonmember = TestClient(server.app, headers=HEADERS)

    @classmethod
    def tearDownClass(cls):
        for client in (cls.creator, cls.socialite, cls.nonmember):
            client.close()
        cls.tmp.cleanup()

    def test_auth_controls_and_session_lifecycle(self):
        html = self.creator.get("/").text
        self.assertIn('href="#register"', html)
        self.assertIn('href="#login"', html)
        self.assertIn("button('Sign out','logout'", html)
        self.assertIn("if(kind==='login'||kind==='register')", html)
        self.assertIn("if(a==='logout')", html)
        self.assertIn("api('me')", html)

        client = TestClient(server.app, headers=HEADERS)
        try:
            missing = client.post(
                "/api/register",
                json={"email": "auth-controls@example.test", "handle": "auth_controls"},
            )
            self.assertEqual(missing.status_code, 400)

            invalid_handle = client.post(
                "/api/register",
                json={
                    "email": "auth-controls@example.test",
                    "handle": "bad-handle",
                    "name": "Auth Controls",
                    "password": "correct-horse-2026!",
                },
            )
            self.assertEqual(invalid_handle.status_code, 400)

            registered = client.post(
                "/api/register",
                json={
                    "email": "auth-controls@example.test",
                    "handle": "auth_controls",
                    "name": "Auth Controls",
                    "password": "correct-horse-2026!",
                },
            )
            self.assertEqual(registered.status_code, 201, registered.text)
            account_id = registered.json()["id"]
            self.assertEqual(client.get("/api/me").json()["user"]["id"], account_id)

            duplicate = client.post(
                "/api/register",
                json={
                    "email": "auth-controls@example.test",
                    "handle": "auth_controls",
                    "name": "Auth Controls Duplicate",
                    "password": "correct-horse-2026!",
                },
            )
            self.assertEqual(duplicate.status_code, 409)

            with server.db() as conn:
                self.assertEqual(conn.execute("SELECT COUNT(*) FROM users WHERE id=?", (account_id,)).fetchone()[0], 1)
                self.assertEqual(conn.execute("SELECT COUNT(*) FROM sessions WHERE user_id=?", (account_id,)).fetchone()[0], 1)

            logged_out = client.post("/api/logout", json={})
            self.assertEqual(logged_out.status_code, 200, logged_out.text)
            self.assertIsNone(client.get("/api/me").json()["user"])
            self.assertEqual(client.get("/api/dashboard").status_code, 401)

            invalid_login = client.post(
                "/api/login",
                json={"email": "auth-controls@example.test", "password": "wrong-password-2026!"},
            )
            self.assertEqual(invalid_login.status_code, 401)
            self.assertIsNone(client.get("/api/me").json()["user"])

            valid_login = client.post(
                "/api/login",
                json={"email": "auth-controls@example.test", "password": "correct-horse-2026!"},
            )
            self.assertEqual(valid_login.status_code, 200, valid_login.text)
            self.assertEqual(client.get("/api/me").json()["user"]["handle"], "auth_controls")

            with TestClient(server.app, headers=HEADERS) as fresh_client:
                fresh_client.cookies.update(client.cookies)
                self.assertEqual(fresh_client.get("/api/me").json()["user"]["id"], account_id)
        finally:
            client.close()

    def register(self, client, suffix, name):
        response = client.post(
            "/api/register",
            json={
                "email": f"{suffix}@example.test",
                "handle": suffix.replace("-", "_"),
                "name": name,
                "password": "correct-horse-2026!",
            },
        )
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()["id"]

    def test_static_assets_and_ues_contract(self):
        with TestClient(server.app, headers=HEADERS) as client:
            root = client.get("/")
            self.assertEqual(root.status_code, 200)
            html = root.text
            self.assertIn("overflow-x:hidden", client.get("/static/sandbox-ui.css").text)
            self.assertIn("100dvh", client.get("/static/sandbox-ui.css").text)
            self.assertIn("env(safe-area-inset-bottom)", client.get("/static/sandbox-ui.css").text)
            self.assertIn("prefers-reduced-motion", client.get("/static/sandbox-ui.css").text)
            self.assertIn('src="/static/sandbox-ui.js"', html)
            self.assertIn('href="/static/sandbox-ui.css"', html)
            self.assertIn("sandboxSocietyPage", client.get("/static/sandbox-ui.js").text)
            for url in re.findall(r'<(?:script|link|img)[^>]+(?:src|href)="([^"]+)"', html):
                if url.startswith("/") and "${" not in url:
                    self.assertEqual(client.get(url).status_code, 200, url)
            for url in ("/assets/network.webp", "/assets/founder.webp"):
                self.assertEqual(client.get(url).status_code, 200, url)
            self.assertIn("addEventListener('submit'", html)
            self.assertIn("addEventListener('click'", html)
            self.assertIn("data-form=", html)
            self.assertIn("data-action=", html)
            self.assertIn("Processing…", html)
            sandbox_js = client.get("/static/sandbox-ui.js").text
            self.assertIn("state==='error'", sandbox_js)
            self.assertIn("sandbox/stripe/simulate-event", sandbox_js)

    def test_database_bootstrap_and_society_lifecycle(self):
        with TestClient(server.app, headers=HEADERS) as probe:
            self.assertEqual(probe.get("/api/health").json(), {"status": "ok"})

        creator_id = self.register(self.creator, "sandbox-creator", "Sandbox Creator")
        socialite_id = self.register(self.socialite, "sandbox-socialite", "Sandbox Socialite")
        nonmember_id = self.register(self.nonmember, "sandbox-observer", "Sandbox Observer")

        billing = self.creator.get("/api/sandbox/billing")
        self.assertEqual(billing.status_code, 200, billing.text)
        self.assertTrue(billing.json()["customer"]["customer_id"].startswith("cus_sandbox_"))

        society = self.creator.post(
            "/api/society/create",
            json={"name": "Sandbox Society", "slug": "sandbox-society", "description": "Acceptance Society"},
        )
        self.assertEqual(society.status_code, 200, society.text)
        society_id = society.json()["id"]

        payout = self.creator.post(f"/api/society/{society_id}/payout-setup", json={})
        self.assertEqual(payout.status_code, 200, payout.text)
        self.assertTrue(payout.json()["payouts_enabled"])
        self.assertTrue(payout.json()["is_live"])
        self.assertTrue(payout.json()["account_id"].startswith("acct_sandbox_"))

        tier = self.creator.post(
            "/api/society/tiers",
            json={
                "society_id": society_id,
                "title": "Sandbox Socialite",
                "description": "Members-only sandbox access",
                "amount_cents": 1200,
            },
        )
        self.assertEqual(tier.status_code, 200, tier.text)
        tier_data = tier.json()
        self.assertTrue(tier_data["product_id"].startswith("prod_sandbox_"))
        self.assertTrue(tier_data["price_id"].startswith("price_sandbox_"))

        membership = self.socialite.post(
            "/api/socialite/register",
            json={"society_id": society_id, "tier_id": tier_data["id"]},
        )
        self.assertEqual(membership.status_code, 200, membership.text)
        membership_id = membership.json()["id"]
        self.assertEqual(membership.json()["status"], "pending")

        event = self.socialite.post(
            "/api/sandbox/stripe/simulate-event",
            json={"membership_id": membership_id, "event_type": "checkout.session.completed"},
        )
        self.assertEqual(event.status_code, 200, event.text)
        self.assertEqual(event.json()["status"], "active")

        gated = self.creator.post(
            "/api/social/posts",
            json={
                "title": "Sandbox gated post",
                "body": "Members-only acceptance content",
                "format": "text",
                "visibility": "members",
                "state": "published",
            },
        )
        self.assertEqual(gated.status_code, 200, gated.text)
        record_id = gated.json()["id"]
        self.assertEqual(self.socialite.get(f"/api/social/posts/{record_id}").status_code, 200)
        self.assertEqual(self.nonmember.get(f"/api/social/posts/{record_id}").status_code, 404)

        comment = self.socialite.post(f"/api/records/{record_id}/comments", json={"body": "Sandbox member comment"})
        self.assertEqual(comment.status_code, 200, comment.text)
        self.assertEqual(self.creator.get(f"/api/records/{record_id}/comments").status_code, 200)

        story = self.creator.post(
            "/api/social/posts",
            json={
                "title": "Sandbox acceptance story",
                "body": "SIR SOCIAL ACCEPTANCE TEST story",
                "format": "story",
                "media": "https://example.test/sir-social-acceptance.webp",
                "visibility": "public",
                "state": "published",
            },
        )
        self.assertEqual(story.status_code, 200, story.text)
        story_id = story.json()["id"]
        archive = self.creator.get("/api/social/stories/archive")
        self.assertEqual(archive.status_code, 200, archive.text)
        self.assertTrue(any(item["id"] == story_id for item in archive.json()["items"]))
        self.assertEqual(self.socialite.post(f"/api/social/stories/{story_id}/view", json={}).status_code, 200)
        reply = self.socialite.post(
            f"/api/social/stories/{story_id}/reply",
            json={"body": "SIR SOCIAL ACCEPTANCE TEST story reply", "reaction": "👏"},
        )
        self.assertEqual(reply.status_code, 200, reply.text)
        highlight = self.creator.post(
            "/api/social/highlights",
            json={"title": "SIR SOCIAL ACCEPTANCE TEST", "story_ids": [story_id]},
        )
        self.assertEqual(highlight.status_code, 200, highlight.text)
        highlight_id = highlight.json()["id"]
        self.assertEqual(self.socialite.get(f"/api/social/highlights/{highlight_id}").status_code, 200)
        self.assertTrue(self.creator.get(f"/api/social/accounts/{creator_id}/highlights").json()["items"])

        self.assertEqual(self.socialite.put("/api/social/messages/preferences", json={"mode": "all"}).status_code, 200)
        share = self.creator.post(
            f"/api/social/messages/{socialite_id}",
            json={"body": "", "kind": "share", "shared_record_id": record_id},
        )
        self.assertEqual(share.status_code, 200, share.text)
        share_id = share.json()["id"]
        thread = self.socialite.get(f"/api/social/messages/{creator_id}")
        self.assertEqual(thread.status_code, 200, thread.text)
        self.assertTrue(any(item["id"] == share_id and item["kind"] == "share" for item in thread.json()["items"]))

        self.assertEqual(self.creator.put("/api/social/messages/preferences", json={"mode": "all"}).status_code, 200)
        message = self.socialite.post(f"/api/social/messages/{creator_id}", json={"body": "Sandbox member DM"})
        self.assertEqual(message.status_code, 200, message.text)
        self.assertEqual(self.socialite.get("/api/sandbox/billing").status_code, 200)
        self.assertEqual(self.creator.get(f"/api/society/{society_id}/payout").status_code, 200)

        with server.db() as conn:
            tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            for name in ("users", "sessions", "creator_societies", "society_tiers", "socialite_memberships", "sandbox_billing", "sandbox_stripe_events", "entitlements", "comments", "direct_messages", "social_story_views", "social_highlights", "social_highlight_items"):
                self.assertIn(name, tables)
            self.assertEqual(conn.execute("PRAGMA integrity_check").fetchone()[0], "ok")
            self.assertFalse(conn.execute("PRAGMA foreign_key_check").fetchall())
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM sandbox_billing WHERE user_id=?", (creator_id,)).fetchone()[0], 1)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM sandbox_billing WHERE user_id=?", (socialite_id,)).fetchone()[0], 1)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM sandbox_billing WHERE user_id=?", (nonmember_id,)).fetchone()[0], 1)
            self.assertEqual(conn.execute("SELECT status FROM socialite_memberships WHERE id=?", (membership_id,)).fetchone()[0], "active")
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM entitlements WHERE user_id=?", (socialite_id,)).fetchone()[0], 1)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM comments WHERE record_id=?", (record_id,)).fetchone()[0], 1)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM direct_messages WHERE sender=? AND recipient=?", (socialite_id, creator_id)).fetchone()[0], 1)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM social_story_views WHERE story_id=?", (story_id,)).fetchone()[0], 1)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM social_highlight_items WHERE highlight_id=?", (highlight_id,)).fetchone()[0], 1)
            share_row = conn.execute("SELECT kind,shared_record_id FROM direct_messages WHERE id=?", (share_id,)).fetchone()
            self.assertEqual(share_row["kind"], "share")
            self.assertEqual(share_row["shared_record_id"], record_id)

        with TestClient(server.app, headers=HEADERS) as restarted:
            self.assertEqual(restarted.get(f"/api/social/highlights/{highlight_id}").status_code, 200)
            with server.db() as conn:
                self.assertEqual(conn.execute("SELECT COUNT(*) FROM social_highlights WHERE id=?", (highlight_id,)).fetchone()[0], 1)
                self.assertEqual(conn.execute("SELECT COUNT(*) FROM direct_messages WHERE id=?", (share_id,)).fetchone()[0], 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
