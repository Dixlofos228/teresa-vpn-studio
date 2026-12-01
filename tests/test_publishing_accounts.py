"""Provider OAuth, account isolation, cached metrics and application setup, entirely offline."""
import base64
import hashlib
import json
import os
import sqlite3
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlencode, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import publish


class Reply:
    headers = {}

    def send_json(self, body, status=200):
        self.status = status
        self.body = body

    def send_response(self, status):
        self.status = status
        self.response_headers = {}

    def send_header(self, key, value):
        self.response_headers[key] = value

    def end_headers(self):
        pass


class PublishingAccounts(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, {}, clear=True))
        self.network = self.enterContext(patch("publish._provider_request", side_effect=AssertionError("network")))
        self.studio = publish.Publisher(self.root)
        self.reply = Reply()

    def post(self, path, body, status=200):
        self.assertTrue(self.studio.handle_post(self.reply, publish.API + path, body))
        self.assertEqual(self.reply.status, status, self.reply.body)
        return self.reply.body

    def configure(self, platform, **options):
        return self.post("/config/" + platform, {
            "client_id": "test-client", "client_secret": "private-test-secret", **options
        })["accounts"]

    def begin(self, platform):
        self.studio.handle_get(self.reply, publish.API + "/oauth/" + platform, {})
        self.assertEqual(303, self.reply.status)
        url = urlsplit(self.reply.response_headers["Location"])
        return url, parse_qs(url.query)

    def finish(self, platform, flow, code, status=200):
        redirect = flow["redirect_uri"][0] + "?" + urlencode({"state": flow["state"][0], "code": code})
        return self.post(f"/accounts/{platform}/callback", {"url": redirect}, status)

    @staticmethod
    def channel(uid, title, hidden=False):
        return {"id": uid, "snippet": {"title": title}, "statistics": {
            "viewCount": "0", "videoCount": "7", "subscriberCount": "123", "hiddenSubscriberCount": hidden
        }}

    def test_private_gui_config_survives_restart_and_environment_precedence(self):
        public = self.configure("youtube")
        self.assertNotIn("private-test-secret", json.dumps(public))
        self.assertTrue(public[0]["secret_set"])
        self.assertEqual(self.studio.db_path.stat().st_mode & 0o777, 0o600)
        self.post("/config/youtube", {"client_id": "test-client", "client_secret": ""})
        self.post("/config/youtube", {"client_id": "different"}, 400)
        self.post("/config/youtube", {"redirect_uri": "https://example.invalid/web-only"}, 400)
        self.post("/config/instagram", {"client_id": "test-client", "client_secret": "test-only"}, 400)
        self.studio = publish.Publisher(self.root)
        self.assertTrue(self.studio._oauth_configured("youtube"))
        with patch.dict(os.environ, {"SHORTS_YOUTUBE_CLIENT_ID": "locked", "SHORTS_YOUTUBE_CLIENT_SECRET": "env-test"}):
            self.studio = publish.Publisher(self.root)
            accounts = self.configure("youtube")
            self.assertEqual(accounts[0]["client_id"], "locked")
            self.assertIn("client_secret", accounts[0]["locked_fields"])
            self.assertNotIn("env-test", json.dumps(accounts))
        self.assertEqual(publish.Publisher(self.root).info["youtube"]["key"], "test-client")

    def test_google_pkce_two_accounts_reconnect_and_one_time_callback(self):
        settings = self.studio.db_path.with_name("google-desktop.json")
        settings.write_text(json.dumps({"installed": {
            "client_id": "123-teresa-test.apps.googleusercontent.com",
            "client_secret": "owner-only-secret",
        }}))
        settings.chmod(0o644)
        self.assertFalse(publish.Publisher(self.root)._accounts()[0]["oauth_configured"])
        settings.chmod(0o600)
        self.studio = publish.Publisher(self.root)
        state = self.studio._accounts()[0]
        self.assertTrue(state["managed_oauth"] and state["oauth_configured"])
        self.assertNotIn("owner-only-secret", json.dumps(state))
        name = {"a": "First", "b": "Second"}
        def google(method, endpoint, label, **args):
            if endpoint == publish.GOOGLE_TOKEN:
                self.assertEqual(method, "POST")
                form = args["form"]
                self.assertIn("code_verifier", form)
                self.assertEqual(form["client_secret"], "owner-only-secret")
                scopes = f"{publish.GOOGLE_SCOPE} {publish.GOOGLE_PROFILE}"
                if form["code"] == "a":
                    scopes += " openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile"
                return 200, {}, {"access_token": "fixture-" + form["code"], "expires_in": 3600, "scope": scopes}
            if endpoint == publish.GOOGLE_USERINFO:
                self.assertEqual(args["headers"]["Authorization"], "Bearer fixture-a")
                return 200, {}, {"name": "Иван Тестов", "email": "account@example.test", "email_verified": True}
            self.assertEqual(parse_qs(urlsplit(endpoint).query), {"part": ["snippet,statistics"], "mine": ["true"]})
            ident = args["headers"]["Authorization"][-1]
            channel = self.channel(ident, name[ident], hidden=ident=="b")
            channel["snippet"]["thumbnails"] = {"medium": {"url":
                ("https://yt3.googleusercontent.com/profile.jpg" if ident=="a" else "https://exfil.invalid/avatar")}}
            return 200, {}, {"items": [channel]}
        self.network.side_effect = google
        saved = {}
        for code in ("a","b","a"):
            auth, flow = self.begin("youtube")
            self.assertEqual(auth.netloc, "accounts.google.com")
            self.assertEqual(flow["client_id"], ["123-teresa-test.apps.googleusercontent.com"])
            self.assertEqual(flow["prompt"], ["select_account consent"])
            self.assertEqual(flow["access_type"], ["offline"])
            self.assertTrue({"openid", "profile", "email"}.issubset(flow["scope"][0].split()))
            with self.studio._db() as db:
                verifier, = db.execute("SELECT verifier FROM states WHERE id=?", (flow["state"][0],)).fetchone()
            expected = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
            self.assertEqual(flow["code_challenge"], [expected])
            query = {"state": flow["state"], "code": [code]}
            self.assertEqual(self.studio.callback_platform("/", query, 8765), "youtube")
            self.assertIsNone(self.studio.callback_platform("/wrong", query, 8765))
            self.assertIsNone(self.studio.callback_platform("/", query, 8764))
            self.post("/accounts/youtube/callback", {"url": "https://wrong.invalid/?" + urlencode(query, doseq=True)}, 400)
            data = self.finish("youtube",flow,code)
            row = next(a for a in data["accounts"] if a.get("provider_id")==code)
            if code in saved:
                self.assertEqual(row["connection_id"], saved[code])
                self.assertEqual(row["label"], "Renamed")
            saved[code] = row["connection_id"]
            self.assertEqual(row["metrics"].get("followers"), None if code=="b" else 123)
            self.assertEqual(row["metrics"]["views"], 0)
            expected_profile = {"full_name": "Иван Тестов", "email": "account@example.test",
                                "avatar_url": "https://yt3.googleusercontent.com/profile.jpg"}
            self.assertEqual(row["profile"], expected_profile if code == "a" else {})
            name["a"] = "Renamed"
            self.finish("youtube",flow,code,400)
        rows = [a for a in publish.Publisher(self.root)._accounts() if a["connected"]]
        self.assertEqual(len(rows), 2)
        self.assertEqual({r["connection_id"] for r in rows}, set(saved.values()))
        self.assertNotIn("fixture-",json.dumps(rows))

    def test_tiktok_scopes_pkce_modes_and_partial_stats(self):
        self.configure("tiktok")
        self.post("/config/tiktok", {"redirect_uri":"https://example.invalid/auth"}, 400)
        self.network.side_effect = [
            (200, {}, {"access_token":"one","scope":"video.upload,user.info.basic"}),
            (200, {}, {"data":{"user":{"open_id":"first","display_name":"First",
                                       "avatar_url":"https://p19-sign.tiktokcdn-us.com/avatar.jpg"}}}),
            (200, {}, {"access_token":"two","scope":"user.info.stats,video.publish,user.info.basic"}),
            (200, {}, {"data":{"user":{"open_id":"second","display_name":"Second","follower_count":3,
                                       "following_count":0,"likes_count":4,"video_count":6}}}),
        ]
        auth, flow = self.begin("tiktok")
        self.assertEqual(auth.netloc, "www.tiktok.com")
        self.assertIn("user.info.stats", flow["scope"][0])
        with self.studio._db() as db:
            verifier, = db.execute("SELECT verifier FROM states WHERE id=?", (flow["state"][0],)).fetchone()
        self.assertEqual(flow["code_challenge"], [hashlib.sha256(verifier.encode()).hexdigest()])
        self.finish("tiktok", flow, "sample")
        self.assertNotIn("follower_count", self.network.call_args.args[1])
        self.post("/config/tiktok", {"mode":"direct"})
        _, flow = self.begin("tiktok")
        self.assertIn("video.publish", flow["scope"][0])
        data = self.finish("tiktok", flow, "sample2")
        rows = {a["mode"]:a for a in data["accounts"] if a["connected"]}
        self.assertEqual(set(rows), {"direct","draft"})
        self.assertTrue(rows["draft"]["stats_error"])
        self.assertEqual(rows["draft"]["profile"], {"avatar_url": "https://p19-sign.tiktokcdn-us.com/avatar.jpg"})
        self.assertIsNone(rows["draft"]["stats_at"])
        self.assertEqual(rows["direct"]["metrics"], {"followers":3,"following":0,"likes":4,"posts":6})
        self.assertEqual(self.studio._account("tiktok",rows["draft"]["connection_id"])["mode"],"draft")

    def test_meta_exchange_and_forwarded_callback(self):
        redirect = "https://owner.example/oauth"
        self.configure("instagram", redirect_uri=redirect)
        _, flow = self.begin("instagram")
        self.assertEqual(set(flow["scope"][0].split(",")), set(publish.INSTAGRAM_SCOPES.split(",")))
        self.assertEqual(flow["force_reauth"], ["true"])
        query = {"code":["meta-test"],"state":flow["state"]}
        self.assertEqual(self.studio.callback_platform("/api/publish/callback/instagram",query,8765), "instagram")
        self.assertIsNone(self.studio.callback_platform("/api/publish/callback/youtube",query,8765))
        self.network.side_effect = [
            (200,{},{"data":[{"access_token":"sample-short","permissions":publish.INSTAGRAM_SCOPES}]}),
            (200,{},{"access_token":"sample-long","expires_in":60*86400}),
            (200,{},{"data":[{"user_id":"123","username":"example","follows_count":8,"media_count":0}]}),
        ]
        rows = self.finish("instagram",flow,"meta-test")["accounts"]
        row = next(a for a in rows if a["connected"])
        self.assertTrue(row["requires_public_url"])
        self.assertEqual(row["metrics"], {"following":8,"posts":0})
        self.assertNotIn("sample-long", json.dumps(rows))

    def test_cache_refresh_expiry_and_failed_reauth_preserve_metrics(self):
        self.configure("youtube")
        token = {"access_token":"sample-old","refresh_token":"sample-refresh","expires_in":-1}
        saved = self.studio._new_account("youtube",token,"id","Before")
        saved.update(metrics={"views":100},stats_at="2020-01-01")
        self.studio._save_account("youtube",saved)
        self.configure("youtube",client_id="next-client",client_secret="next-secret")
        self.network.side_effect = [
            (200,{},{"access_token":"sample-renewed","refresh_token":"sample-renewed-refresh","expires_in":3600}),
            (200,{},{"items":[self.channel("id","After")]}),
        ]
        path = "/accounts/youtube/stats"
        body = {"connection_id":saved["connection_id"]}
        latest = self.post(path,body)["account"]
        self.assertEqual(latest["label"],"After")
        self.assertEqual(self.network.call_args_list[0].kwargs["form"]["client_id"],"test-client")
        self.assertFalse(latest["reauth_required"])
        self.network.side_effect = publish.PublishError("Temporary offline",502,retry=True)
        failed = self.post(path,body)["account"]
        self.assertEqual(failed["metrics"], latest["metrics"])
        self.assertEqual(failed["stats_at"], latest["stats_at"])
        self.assertFalse(failed["reauth_required"])
        revoked = publish.PublishError("Revoked",502)
        revoked.needs_login = True
        self.network.side_effect = revoked
        self.assertTrue(self.post(path,body)["account"]["reauth_required"])
        self.post("/accounts/youtube/disconnect",body)
        self.post(path,body,404)

    def test_preexisting_database_keeps_account_and_work(self):
        original = self.studio._new_account("youtube", {"access_token":"sample","refresh_token":"original-refresh"},"id","Before")
        with sqlite3.connect(self.studio.db_path) as db:
            db.execute("DROP TABLE client_settings")
            original.pop("scopes")
            original.pop("oauth_client")
            db.execute("INSERT INTO accounts VALUES(?,?,?,?,?,?)", (original["connection_id"],"youtube","id","upload",
                                                                   time.time(),json.dumps(original)))
            db.execute("INSERT INTO jobs VALUES(?,?,?,?,?)",("existing-job","scheduled",100.,100.,'{}'))
        self.studio = publish.Publisher(self.root)
        self.configure("youtube")
        new = self.studio._new_account("youtube", {"access_token":"renewed"},"id","After")
        self.studio._save_account("youtube",new)
        self.assertEqual(new["connection_id"],original["connection_id"])
        self.assertEqual(new["refresh_token"],"original-refresh")
        with self.studio._db() as db:
            self.assertEqual(db.execute("SELECT id FROM jobs").fetchall(),[("existing-job",)])

    def test_provider_refresh_expiry_and_revocation_apply_to_exact_session(self):
        token = {"access_token": "old-test-token", "expires_in": 25, "refresh_token": "old-test-refresh",
                 "refresh_expires_in": -10}
        account = self.studio._new_account("tiktok", token, "example", "Old")
        self.studio._save_account("tiktok", account)
        uid = account["connection_id"]
        self.assertFalse(self.studio._expired_session(account))
        self.assertEqual(self.studio._refresh("tiktok", uid)["access_token"], "old-test-token")
        account["expires_at"] = time.time() - 1
        self.studio._save_account("tiktok",account)
        self.assertTrue(next(row for row in self.studio._accounts() if row["connected"])["reauth_required"])
        replacement = self.studio._new_account("tiktok", {"access_token":"new-test-token", "refresh_token":"new-test-refresh"},
                                              "example", "Reconnected")
        self.studio._save_account("tiktok",replacement)
        error = publish.PublishError("Rejected")
        error.token_digest = hashlib.sha256(b"old-test-token").digest()
        self.studio._mark_reauth("tiktok",uid,error)
        self.assertFalse(next(row for row in self.studio._accounts() if row["connected"])["reauth_required"])
        error.token_digest = hashlib.sha256(b"new-test-token").digest()
        self.studio._mark_reauth("tiktok",uid,error)
        self.assertTrue(next(row for row in self.studio._accounts() if row["connected"])["reauth_required"])


if __name__ == "__main__":
    unittest.main()
