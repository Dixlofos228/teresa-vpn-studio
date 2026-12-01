"""Exercise Meta sign-in and local Reel upload without contacting a provider."""
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlencode, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import instagram_facebook
import publish


class Response:
    headers = {}

    def __init__(self, video):
        self.video = video
        self.response_headers = {}

    def send_json(self, data, status=200):
        self.data, self.status = data, status

    def send_response(self, status):
        self.status = status

    def send_header(self, key, value):
        self.response_headers[key] = value

    def end_headers(self):
        pass

    def video_path(self, file_id):
        assert file_id == "local"
        return self.video


class FacebookLogin(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.video = self.root / "clip.mp4"
        self.video.write_bytes(b"Local MP4 fixture")
        self.reply = Response(self.video)
        self.redirect = "https://studio.example.org/login/return"
        self.generation = 1
        self.sent = []
        self.denied = False
        self.wrong_identity = False
        self.enterContext(patch.dict(os.environ, {}, clear=True))
        self.api = publish.Publisher(self.root)
        self.enterContext(patch.object(publish, "_provider_request", side_effect=self.provider))
        self.post("/config/instagram", {"client_id":"100", "client_secret":"fake-client-secret",
                  "redirect_uri":self.redirect, "instagram_login":"facebook"})
        self.assertEqual(self.reply.status, 200)

    def post(self, path, body):
        self.assertTrue(self.api.handle_post(self.reply, "/api/publish" + path, body))
        return self.reply.data

    def login(self):
        self.assertTrue(self.api.handle_get(self.reply, "/api/publish/oauth/instagram", {}))
        self.assertEqual(self.reply.status, 303)
        destination = urlsplit(self.reply.response_headers["Location"])
        self.assertEqual(destination.hostname, "www.facebook.com")
        fields = parse_qs(destination.query)
        self.assertEqual(fields["response_type"], ["code"])
        self.assertEqual(fields["redirect_uri"], [self.redirect])
        self.assertNotIn("client_secret", fields)
        if "config_id" in fields:
            self.assertEqual(fields["config_id"], ["12345"])
            self.assertNotIn("scope", fields)
        else:
            self.assertEqual(set(fields["scope"][0].split(",")), set(instagram_facebook.PERMISSIONS))
        self.last_callback = self.redirect + "?" + urlencode({"code":"example-code", "state":fields["state"][0]})
        return self.post("/accounts/instagram/callback", {"url":self.last_callback})

    def provider(self, method, url, label, **request):
        uri = urlsplit(url)
        path = uri.path.removeprefix("/v27.0")
        q = parse_qs(uri.query)
        auth = request.get("headers", {}).get("Authorization")
        if path == "/oauth/access_token":
            self.assertEqual(q["client_secret"], ["fake-client-secret"])
            if "code" in q:
                self.assertEqual(q["redirect_uri"], [self.redirect])
                result = {"access_token":"short"}
            else:
                self.assertEqual((q["fb_exchange_token"], q["grant_type"]), (["short"], ["fb_exchange_token"]))
                result = {"access_token":"long-user"}
        elif path == "/me/permissions":
            self.assertEqual(auth, "Bearer long-user")
            result = {"data":[{"permission":p, "status":"declined" if self.denied else "granted"}
                              for p in instagram_facebook.PERMISSIONS]}
        elif path == "/me/accounts":
            self.assertEqual(auth, "Bearer long-user")
            second_page = q.get("after") == ["next"]
            profile = "502" if second_page else "501"
            page = {"access_token":f"page-{profile}-{self.generation}", "instagram_business_account":{"id":profile},
                    "tasks":["CREATE_CONTENT"], "id":"2" if second_page else "1"}
            result = {"data":[page, {"id":"3", "tasks":["ANALYZE"]}]}
            if not second_page:
                result["paging"] = {"cursors":{"after":"next"}, "next":"https://graph.facebook.com/next?..."}
        elif uri.hostname == "rupload.facebook.com":
            self.assertEqual(method, "POST")
            profile = uri.path.rsplit("/", 1)[1][1:]
            self.assertEqual(auth, f"OAuth page-{profile}-{self.generation}")
            self.assertEqual(request["data"].read(), self.video.read_bytes())
            self.sent.append(profile)
            result = {"success":True}
        elif path in ("/501", "/502"):
            profile = path[1:]
            self.assertEqual(auth, f"Bearer page-{profile}-{self.generation}")
            result = {"id":"42" if self.wrong_identity and profile=="502" else profile,
                      "username":f"ig_{profile}_{self.generation}", "followers_count":101,
                      "follows_count":5, "media_count":0}
        elif path.endswith("/media"):
            profile = path.split("/")[1]
            self.assertEqual(request["payload"], {"media_type":"REELS", "caption":"", "upload_type":"resumable"})
            self.assertEqual(auth, f"Bearer page-{profile}-{self.generation}")
            result = {"id":"8" + profile, "uri":"https://rupload.facebook.com/ig-api-upload/v27.0/8" + profile}
        elif path in ("/8501", "/8502"):
            result = {"status_code":"FINISHED"}
        elif path.endswith("/media_publish"):
            profile = path.split("/")[1]
            self.assertEqual(auth, f"Bearer page-{profile}-{self.generation}")
            self.assertEqual(request["payload"], {"creation_id":"8" + profile})
            result = {"id":"9" + profile}
        elif path in ("/9501", "/9502"):
            result = {"permalink":"https://www.instagram.com/reel/example/"}
        else:
            self.fail(f"Unexpected provider request: {method} {uri.hostname}{path}")
        return 200, {}, result

    def test_connect_two_reauthorize_then_upload_local_file_to_both(self):
        def connected(result):
            return {a["provider_id"]:a for a in result["accounts"] if a["platform"]=="instagram" and a["connected"]}

        first = connected(self.login())
        self.assertEqual(set(first), {"501", "502"})
        self.assertTrue(all(a["requires_public_url"] is False and a["expires_at"] is None for a in first.values()))
        self.assertEqual(first["501"]["metrics"], {"followers":101, "following":5, "posts":0})
        self.assertNotIn("page-50", json.dumps(first))
        self.assertNotIn("fake-client-secret", json.dumps(first))
        self.post("/accounts/instagram/callback", {"url":self.last_callback})
        self.assertEqual(self.reply.status, 400)
        self.api = publish.Publisher(self.root)
        self.generation += 1
        self.post("/config/instagram", {"facebook_config_id":"12345"})
        self.assertEqual(self.reply.status, 200)
        second = connected(self.login())
        for profile, row in first.items():
            self.assertEqual(row["connection_id"], second[profile]["connection_id"])
            self.assertNotEqual(row["label"], second[profile]["label"])
        jobs = [{"file_id":"local", "platform":"instagram", "consent":True,
                 "connection_id":row["connection_id"]} for row in second.values()]
        self.post("/jobs/batch", {"request_id":"instagram-all", "jobs":jobs})
        self.assertEqual(self.reply.status, 201)
        # Each pass steps one provider state. Advance the simulated processing delay after upload.
        for _ in jobs:
            self.api._process_job(self.api._claim())
        with self.api._db() as db:
            db.execute("UPDATE jobs SET next_attempt=0 WHERE state='processing'")
        for _ in jobs:
            self.api._process_job(self.api._claim())
        self.assertEqual([j["status"] for j in self.api._jobs()], ["published", "published"])
        self.assertCountEqual(self.sent, ["501", "502"])

    def test_permissions_or_identity_mismatch_add_no_partial_profiles(self):
        self.denied = True
        self.assertIn("instagram_content_publish", self.login()["error"])
        self.denied = False
        self.wrong_identity = True
        self.assertIn("error", self.login())
        self.assertFalse(any(a["connected"] for a in self.api._accounts()))


if __name__ == "__main__":
    unittest.main()
