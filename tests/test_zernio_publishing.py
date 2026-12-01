"""Exercise linking and cloud delivery through the publishing API without posting live."""

import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from test_publishing_accounts import Reply
from publish import Publisher
from zernio_publishing import API

ACCOUNT_ID = "a" * 24
OTHER_ID = "b" * 24
PROFILE_ID = "c" * 24
POST_ID = "d" * 24
KEY = "sk_" + "f" * 64


class ZernioPublishing(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, {}, clear=True))
        self.publisher = Publisher(self.root)
        self.reply = Reply()
        self.accounts = []
        self.requests = []
        self.enterContext(patch("zernio_publishing._provider_request", side_effect=self.provider))

    def provider(self, method, url, label, **kwargs):
        path = urlsplit(url).path.removeprefix("/api/v1")
        self.requests.append((method, path, kwargs.get("payload")))
        if method != "PUT":
            self.assertTrue(url.startswith(API + "/"))
            self.assertEqual(kwargs["headers"]["Authorization"], "Bearer " + KEY)
        if path == "/accounts":
            return 200, {}, {"accounts": self.accounts}
        if path == "/profiles":
            if method == "POST":
                self.assertTrue(kwargs["payload"]["name"].startswith("Teresa VPN Studio · "))
                return 201, {}, {"profile": {"_id": "e" * 24}}
            return 200, {}, {"profiles": [{"_id": PROFILE_ID, "name": "Teresa VPN Studio"}]}
        if path == "/connect/instagram":
            query = parse_qs(urlsplit(url).query)
            self.assertEqual(query, {"profileId": [PROFILE_ID], "loginMethod": ["instagram_login"], "scopes": ["posting,analytics"]})
            return 200, {}, {"authUrl": "https://www.instagram.com/oauth/authorize"}
        if path == "/connect/youtube":
            self.assertEqual(parse_qs(urlsplit(url).query), {"profileId": ["e" * 24], "scopes": ["posting,analytics"]})
            return 200, {}, {"authUrl": "https://accounts.google.com/o/oauth2/v2/auth"}
        if path.endswith("/tiktok/creator-info"):
            return 200, {}, {
                "creator": {"nickname": "Lector"},
                "privacyLevels": [{"value": "PUBLIC_TO_EVERYONE"}],
                "postingLimits": {"maxVideoDurationSec": 120, "interactionSettings": {
                    "allow_comment": {"enabled": True},
                }},
            }
        if path == "/media/presign":
            return 200, {}, {"uploadUrl": "https://studio.r2.cloudflarestorage.com/file?sig=private",
                             "publicUrl": "https://media.zernio.com/test.mp4"}
        if method == "PUT" and path == "/file":
            self.assertNotIn("Authorization", kwargs["headers"])
            self.assertEqual(kwargs["data"].read(), b"test MP4")
            return 200, {}, {}
        if method == "POST" and path == "/posts":
            self.assertEqual(kwargs["headers"]["Idempotency-Key"], self.job_id)
            return 201, {}, {"post": {"_id": POST_ID, "status": "scheduled", "platforms": [{"status": "pending"}]}}
        if path == f"/posts/{POST_ID}" and method == "GET":
            return 200, {}, {"post": {"_id": POST_ID, "status": "scheduled"}}
        if path == f"/posts/{POST_ID}" and method == "DELETE":
            return 200, {}, {"message": "Cancelled"}
        raise AssertionError((method, path))

    def post(self, path, body, status=200):
        self.assertTrue(self.publisher.handle_post(self.reply, "/api/publish" + path, body))
        self.assertEqual(status, self.reply.status, self.reply.body)
        return self.reply.body

    def test_linked_accounts_are_synchronised_without_leaking_the_key(self):
        data = self.post("/zernio/config", {"api_key": KEY})
        self.assertNotIn(KEY, json.dumps(data))
        self.assertEqual(self.publisher.db_path.stat().st_mode & 0o777, 0o600)
        link = self.post("/zernio/authorize/instagram", {})
        self.assertEqual(link["url"], "https://www.instagram.com/oauth/authorize")
        self.accounts = [
            {"_id": ACCOUNT_ID, "platform": "instagram", "username": "creator", "displayName": "Creator",
             "profilePicture": "https://scontent.cdninstagram.com/avatar.png", "followersCount": 0,
             "followersLastUpdated": "2026-12-01T00:00:00.000Z",
             "metadata": {"profileData": {"extraData": {"mediaCount": 2, "followsCount": 4}}}},
        ]
        rows = self.post("/zernio/sync", {})["accounts"]
        account, = [row for row in rows if row["connected"]]
        self.assertEqual(account["source"], "zernio")
        self.assertFalse(account["requires_public_url"])
        self.assertEqual(account["profile"]["full_name"], "Creator")
        self.assertIn("avatar_url", account["profile"])
        self.assertEqual(account["metrics"], {"followers": 0, "posts": 2, "following": 4})
        self.assertEqual(account["stats_at"], "2026-12-01T00:00:00.000Z")
        self.assertNotIn(KEY, json.dumps(rows))
        fresh, = [row for row in Publisher(self.root)._accounts() if row["connected"]]
        self.assertEqual(fresh["connection_id"], account["connection_id"])
        self.accounts = []
        stale, = [row for row in self.post("/zernio/sync", {})["accounts"] if row["connected"]]
        self.assertTrue(stale["reauth_required"])

    def test_reconnected_instagram_updates_the_existing_card_and_queue_account(self):
        self.accounts = [{"_id": ACCOUNT_ID, "platform": "instagram", "username": "old-handle",
                          "displayName": "Old name", "platformUserId": "instagram-user", "isActive": False,
                          "followersCount": 12}]
        old, = [row for row in self.post("/zernio/config", {"api_key": KEY})["accounts"] if row["connected"]]
        self.assertTrue(old["reauth_required"])
        self.accounts = [{"_id": OTHER_ID, "platform": "instagram", "username": "new-handle",
                          "displayName": "New name", "platformUserId": "instagram-user", "isActive": True,
                          "profilePicture": "https://scontent.cdninstagram.com/updated.png"}]
        refreshed, = [row for row in self.post("/zernio/sync", {})["accounts"] if row["connected"]]
        self.assertFalse(refreshed["reauth_required"])
        self.assertEqual(refreshed["connection_id"], old["connection_id"])
        self.assertEqual(refreshed["label"], "new-handle")
        self.assertEqual(refreshed["profile"], {"full_name": "New name",
                                                  "avatar_url": "https://scontent.cdninstagram.com/updated.png"})
        self.assertEqual(refreshed["metrics"], {"followers": 12})
        self.assertEqual(self.publisher._account("instagram", old["connection_id"])["zernio_id"], OTHER_ID)
        self.assertEqual(self.post("/zernio/sync", {})["accounts"], self.publisher._accounts())

    def test_reused_instagram_handle_does_not_replace_another_platform_user(self):
        self.accounts = [{"_id": ACCOUNT_ID, "platform": "instagram", "username": "same-handle",
                          "platformUserId": "first-user"}]
        self.post("/zernio/config", {"api_key": KEY})
        self.accounts = [{"_id": OTHER_ID, "platform": "instagram", "username": "same-handle",
                          "platformUserId": "another-user"}]
        rows = [row for row in self.post("/zernio/sync", {})["accounts"] if row["connected"]]
        self.assertEqual({(row["provider_id"], row["reauth_required"]) for row in rows},
                         {("first-user", True), ("another-user", False)})

    def test_additional_youtube_uses_an_unoccupied_profile_and_can_publish(self):
        self.accounts = [{
            "_id": OTHER_ID, "platform": "youtube", "username": "cloud-channel",
            "platformUserId": "UC-cloud", "profileId": {"_id": PROFILE_ID},
        }]
        native = self.publisher._new_account("youtube", {"access_token": "native-token"}, "UC-native", "Native")
        self.publisher._save_account("youtube", native)
        rows = self.post("/zernio/config", {"api_key": KEY})["accounts"]
        self.assertEqual({row["provider_id"] for row in rows if row["connected"]}, {"UC-native", "UC-cloud"})
        auth = self.post("/zernio/authorize/youtube", {})
        self.assertEqual(urlsplit(auth["url"]).hostname, "accounts.google.com")
        cloud = next(row for row in rows if row.get("source") == "zernio")
        file = self.root / "finished.mp4"
        file.write_bytes(b"test MP4")
        self.reply.video_path = lambda _: file
        fields = {"platform": "youtube", "connection_id": cloud["connection_id"], "file_id": "video",
                  "title": "Test Short", "privacy": "unlisted", "contains_synthetic_media": True, "consent": True}
        later = self.post("/jobs", dict(fields, scheduled_at="2099-07-04T13:30:00+00:00"), 201)["job"]
        self.assertIsNone(self.publisher._claim())
        self.post(f"/jobs/{later['id']}/cancel", {})
        self.job_id = self.post("/jobs", fields, 201)["job"]["id"]
        self.publisher._process_job(self.publisher._claim())
        request, = [body for method, route, body in self.requests if method == "POST" and route == "/posts"]
        self.assertTrue(request["publishNow"])
        self.assertEqual(request["platforms"], [{
            "platform": "youtube", "accountId": OTHER_ID, "platformSpecificData": {
                "title": "Test Short", "visibility": "unlisted", "madeForKids": False,
                "containsSyntheticMedia": True,
            },
        }])

    def test_tiktok_schedules_on_zernio_immediately_with_verified_consent(self):
        self.accounts = [{"_id": ACCOUNT_ID, "platform": "tiktok", "username": "lector"}]
        rows = self.post("/zernio/config", {"api_key": KEY})["accounts"]
        connected, = [row for row in rows if row["connected"]]
        file = self.root / "finished.mp4"
        file.write_bytes(b"test MP4")
        self.reply.video_path = lambda _: file
        fields = {"platform": "tiktok", "connection_id": connected["connection_id"], "file_id": "video",
                  "caption": "Test caption", "privacy": "PUBLIC_TO_EVERYONE", "allow_comment": True,
                  "scheduled_at": "2099-07-04T13:30:00+00:00", "consent": True}
        self.post("/jobs", fields, 400)
        with patch("publish._video_duration", return_value=74):
            job = self.post("/jobs", dict(fields, content_preview_confirmed=True, cover_midpoint=True), 201)["job"]
        self.job_id = job["id"]
        claimed = self.publisher._claim()
        self.assertEqual(claimed["id"], self.job_id)
        self.publisher._process_job(claimed)
        stored, = self.publisher._jobs()
        self.assertEqual(stored["status"], "scheduled")
        request, = [body for method, route, body in self.requests if method == "POST" and route == "/posts"]
        self.assertEqual(request["scheduledFor"], fields["scheduled_at"])
        self.assertTrue(request["tiktokSettings"]["content_preview_confirmed"])
        self.assertTrue(request["tiktokSettings"]["express_consent_given"])
        self.assertEqual(request["platforms"], [{
            "platform": "tiktok", "accountId": ACCOUNT_ID, "platformSpecificData": {"videoCoverTimestampMs": 37000}
        }])
        cancelled = self.post(f"/jobs/{self.job_id}/cancel", {})["job"]
        self.assertEqual(cancelled["status"], "cancelled")

    def test_instagram_reels_use_the_middle_frame_and_keep_hashtags(self):
        self.accounts = [{"_id": ACCOUNT_ID, "platform": "instagram", "username": "reels"}]
        rows = self.post("/zernio/config", {"api_key": KEY})["accounts"]
        connected, = [row for row in rows if row["connected"]]
        file = self.root / "finished.mp4"
        file.write_bytes(b"test MP4")
        self.reply.video_path = lambda _: file
        caption = "Одна подпись\n\n#видео #shorts"
        with patch("publish._video_duration", return_value=17.8):
            job = self.post("/jobs", {
                "platform": "instagram", "connection_id": connected["connection_id"], "file_id": "video",
                "caption": caption, "consent": True, "cover_midpoint": True, "scheduled_at": "2099-07-04T13:30:00+00:00",
            }, 201)["job"]
        self.job_id = job["id"]
        self.publisher._process_job(self.publisher._claim())
        request, = [body for method, route, body in self.requests if method == "POST" and route == "/posts"]
        self.assertEqual(request["content"], caption)
        self.assertEqual(request["platforms"][0]["platformSpecificData"], {"thumbOffset": 8900})
