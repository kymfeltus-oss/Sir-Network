"""Isolated end-to-end acceptance test for the five-step member onboarding flow.

Run from the application directory with:

    python test_onboarding_flow.py

The app is imported against a temporary SQLite database. No checked-in or
production database is used.
"""
import importlib
import io
import os
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image

APP_ROOT = Path(__file__).resolve().parent
TMP = tempfile.TemporaryDirectory(prefix="sir-onboarding-")
os.environ["SANDBOX_MODE"] = "true"
os.environ["SIR_ORIGIN"] = "http://testserver"
os.environ["SIR_DB"] = str(Path(TMP.name) / "onboarding.sqlite3")
sys.path.insert(0, str(APP_ROOT))
sys.modules.pop("server", None)
server = importlib.import_module("server")
from fastapi.testclient import TestClient

HEADERS = {"Origin": "http://testserver"}


class OnboardingAcceptance(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(server.app, headers=HEADERS)

    def tearDown(self):
        self.client.close()

    def register(self, suffix, name):
        response = self.client.post(
            "/api/register",
            json={
                "email": f"{suffix}@example.test",
                "handle": suffix.replace("-", "_"),
                "name": name,
                "password": "correct-horse-2026!",
            },
        )
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()

    def test_complete_onboarding_persists_profile_and_follow(self):
        root = self.client.get("/")
        self.assertEqual(root.status_code, 200)
        self.assertIn("onboardingStepTwo", root.text)
        self.assertIn("onboardingStepFive", root.text)
        self.assertIn("data-onboarding-follow", root.text)

        account = self.register("onboarding-owner", "Onboarding Owner")
        owner_id = account["id"]
        self.assertEqual(account["onboarding_completed"], 0)
        self.assertFalse(self.client.get("/api/me").json()["user"]["onboarding_completed"])

        available = self.client.get("/api/auth/check-username?username=future_member")
        self.assertEqual(available.status_code, 200)
        self.assertTrue(available.json()["available"])
        taken = self.client.get("/api/auth/check-username?username=onboarding_owner")
        self.assertEqual(taken.status_code, 200)
        self.assertFalse(taken.json()["available"])

        image = io.BytesIO()
        Image.new("RGB", (64, 64), (205, 230, 80)).save(image, format="PNG")
        image.seek(0)
        avatar = self.client.post(
            "/api/users/me/avatar",
            files={"file": ("acceptance-avatar.png", image.getvalue(), "image/png")},
        )
        self.assertEqual(avatar.status_code, 200, avatar.text)
        avatar_url = avatar.json()["avatar_url"]
        self.assertTrue(avatar_url.startswith("/assets/avatars/"))
        self.assertEqual(self.client.get(avatar_url).status_code, 200)

        creator = self.register("onboarding-creator", "Suggested Creator")
        # Re-authenticate the creator in a separate client because registration
        # above intentionally leaves the original client signed in as creator.
        owner = TestClient(server.app, headers=HEADERS)
        owner.post("/api/login", json={"email": "onboarding-owner@example.test", "password": "correct-horse-2026!"})
        creator_session = TestClient(server.app, headers=HEADERS)
        creator_session.post("/api/login", json={"email": "onboarding-creator@example.test", "password": "correct-horse-2026!"})
        channel = creator_session.post(
            "/api/channel",
            json={"name": "Suggested Creator Society", "handle": "suggested_creator_society", "bio": "Acceptance creator", "category": "Culture"},
        )
        self.assertEqual(channel.status_code, 200, channel.text)
        creator_session.close()

        suggestions = owner.get("/api/users/suggested")
        self.assertEqual(suggestions.status_code, 200, suggestions.text)
        suggested = next((item for item in suggestions.json() if item["id"] == creator["id"]), None)
        self.assertIsNotNone(suggested)
        self.assertTrue(suggested["creator"])

        save = owner.patch(
            "/api/users/me/onboarding",
            json={
                "display_name": "Onboarding Owner Updated",
                "bio": "SIR SOCIAL ACCEPTANCE TEST onboarding bio",
                "website_url": "https://example.test/onboarding",
                "interests": ["Music", "Art & Design", "Music"],
                "role": "member",
                "complete": False,
            },
        )
        self.assertEqual(save.status_code, 200, save.text)
        self.assertEqual(save.json()["user"]["interests_json"], '["Music", "Art & Design"]')

        follow = owner.post(f"/api/users/{creator['id']}/follow", json={"active": True})
        self.assertEqual(follow.status_code, 200, follow.text)
        self.assertTrue(follow.json()["following"])
        with server.db() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM follows WHERE follower_id=? AND following_id=?", (owner_id, creator["id"])).fetchone()[0], 1)

        complete = owner.patch(
            "/api/users/me/onboarding",
            json={
                "display_name": "Onboarding Owner Updated",
                "bio": "SIR SOCIAL ACCEPTANCE TEST onboarding bio",
                "website_url": "https://example.test/onboarding",
                "interests": ["Music", "Art & Design"],
                "role": "member",
                "complete": True,
            },
        )
        self.assertEqual(complete.status_code, 200, complete.text)
        self.assertTrue(complete.json()["onboarding_completed"])

        profile = owner.get("/api/social/profile")
        self.assertEqual(profile.status_code, 200, profile.text)
        profile_data = profile.json()
        self.assertEqual(profile_data["name"], "Onboarding Owner Updated")
        self.assertEqual(profile_data["bio"], "SIR SOCIAL ACCEPTANCE TEST onboarding bio")
        self.assertEqual(profile_data["avatar"], avatar_url)
        self.assertEqual(profile_data["following_count"], 1)

        # A fresh client with the persisted session sees the completed state.
        restarted = TestClient(server.app, headers=HEADERS)
        try:
            restarted.cookies.update(owner.cookies)
            fresh_me = restarted.get("/api/me")
            self.assertEqual(fresh_me.status_code, 200)
            self.assertFalse(fresh_me.json()["onboarding_required"])
            self.assertEqual(fresh_me.json()["user"]["bio"], "SIR SOCIAL ACCEPTANCE TEST onboarding bio")
            self.assertEqual(restarted.get("/api/social/profile").json()["avatar"], avatar_url)
            self.assertTrue(restarted.get("/api/users/suggested").json()[0]["id"] in (creator["id"], owner_id))
        finally:
            restarted.close()
        owner.close()


if __name__ == "__main__":
    unittest.main(verbosity=2)
