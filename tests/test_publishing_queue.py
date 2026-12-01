"""Offline tests for submitting the same export to multiple connected accounts."""
import base64
import json
import hashlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import publish


class Handler:
    headers = {}

    def __init__(self, path):
        self.path = path

    def video_path(self, file_id):
        if file_id != "finished":
            raise FileNotFoundError
        return self.path

    def send_json(self, data, status=200):
        self.result = status, data


class PublishingQueue(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.video = self.root / "video.mp4"
        self.video.write_bytes(b"offline video fixture")
        self.publisher = publish.Publisher(self.root)
        self.handler = Handler(self.video)
        self.connection_ids = []
        for provider_id in ["first", "second"]:
            account = self.publisher._new_account("youtube", {
                "access_token": "fixture-" + provider_id, "expires_in": 86400
            }, provider_id, "Channel " + provider_id)
            self.publisher._save_account("youtube", account)
            self.connection_ids.append(account["connection_id"])

    def submit(self, publisher, key="a-test-batch", jobs=None):
        handler = Handler(self.video)
        if jobs is None:
            jobs = [self.target(connection_id) for connection_id in self.connection_ids]
        publisher.handle_post(handler, "/api/publish/jobs/batch", {"request_id": key, "jobs": jobs})
        return handler.result

    @staticmethod
    def target(connection_id):
        return {"platform": "youtube", "file_id": "finished", "consent": True,
                "title": "New clip", "connection_id": connection_id}

    def test_old_database_keeps_jobs_and_connections(self):
        # Recreate the previous release's queue tables and open them with the new version.
        old_root = self.root / "legacy"
        directory = old_root / "publishing"
        directory.mkdir(parents=True)
        connection_id = self.connection_ids[0]
        self.submit(self.publisher)
        with self.publisher._db() as db:
            account = db.execute("SELECT * FROM accounts WHERE connection_id=?", (connection_id,)).fetchone()
            job = db.execute("SELECT * FROM jobs ORDER BY rowid LIMIT 1").fetchone()
        stored = json.loads(account[5])
        for field in ("oauth_client", "scopes", "metrics", "stats_at"):
            stored.pop(field, None)
        with sqlite3.connect(directory / "queue.sqlite3") as db:
            db.executescript("""
                CREATE TABLE accounts (connection_id TEXT PRIMARY KEY, platform TEXT NOT NULL,
                    provider_id TEXT NOT NULL, mode TEXT NOT NULL, connected_at REAL NOT NULL,
                    data TEXT NOT NULL, UNIQUE(platform,provider_id,mode));
                CREATE TABLE states (id TEXT PRIMARY KEY, platform TEXT NOT NULL, verifier TEXT NOT NULL,
                    expires REAL NOT NULL);
                CREATE TABLE jobs (id TEXT PRIMARY KEY, state TEXT NOT NULL, due REAL NOT NULL,
                    next_attempt REAL NOT NULL, data TEXT NOT NULL);
                CREATE INDEX jobs_pickup ON jobs(state,next_attempt);
            """)
            db.execute("INSERT INTO accounts VALUES (?,?,?,?,?,?)", (*account[:5], json.dumps(stored)))
            db.execute("INSERT INTO jobs VALUES (?,?,?,?,?)", job)
        restored = publish.Publisher(old_root)
        self.assertEqual(restored._jobs()[0]["id"], job[0])
        self.assertEqual(restored._account("youtube", connection_id)["label"], "Channel first")
        self.assertEqual(restored._claim()["connection_id"], connection_id)
        status, _ = self.submit(restored, jobs=[self.target(connection_id)])
        self.assertEqual(status, 201)
        self.assertEqual(len(restored._jobs()), 2)

    def test_concurrent_requests_retry_across_restart_and_conflicting_reuse(self):
        with ThreadPoolExecutor(max_workers=6) as callers:
            results = list(callers.map(lambda _: self.submit(self.publisher), range(6)))
        self.assertEqual([status for status, _ in results], [201] * 6)
        ids = [job["id"] for job in results[0][1]["jobs"]]
        self.assertEqual(len(set(ids)), 2)
        self.assertTrue(all([job["id"] for job in result["jobs"]] == ids for _, result in results))
        self.assertEqual(len(self.publisher._jobs()), 2)
        restored = publish.Publisher(self.root)
        restored._cancel(ids[0])
        with patch.object(Handler, "video_path", side_effect=AssertionError("replay touched the source file")):
            status, reply = self.submit(restored)
        self.assertEqual(status, 201)
        self.assertEqual(reply["jobs"][0]["status"], "cancelled")
        self.assertEqual(self.submit(restored, jobs=[self.target(self.connection_ids[1])])[0], 409)
        self.assertEqual(len(restored._jobs()), 2)

    def test_invalid_or_repeated_target_is_atomic(self):
        first = self.target(self.connection_ids[0])
        for invalid in [dict(first), {**first, "connection_id": ""}, {**first, "connection_id": "disconnected"},
                        {**self.target(self.connection_ids[1]), "consent": False}]:
            self.assertGreaterEqual(self.submit(self.publisher, jobs=[first, invalid])[0], 400)
        self.assertEqual(self.publisher._jobs(), [])
        self.publisher.handle_post(self.handler, "/api/publish/jobs", {**first, "connection_id": None})
        self.assertEqual(self.handler.result[0], 400)
        self.assertEqual(self.publisher._jobs(), [])

    def test_instagram_login_needs_public_url_and_facebook_login_accepts_a_local_file(self):
        for provider, expected in [("instagram", 400), ("facebook", 201)]:
            account = self.publisher._new_account("instagram", {"access_token":"fake", "expires_in":9999},
                                                  "123" if provider == "facebook" else "234", "Studio")
            account["instagram_api"] = provider
            self.publisher._save_account("instagram", account)
            job = {**self.target(account["connection_id"]), "platform": "instagram"}
            self.assertEqual(self.submit(self.publisher, "ig-case-" + provider, [job])[0], expected)
            if provider == "instagram":
                job["video_url"] = "https://example.org/media/export.mp4"
                self.assertEqual(self.submit(self.publisher, "ig-case-public", [job])[0], 201)

    def test_disconnected_queued_recipient_cannot_fall_back_to_other_channel(self):
        first = self.connection_ids[0]
        self.assertEqual(self.submit(self.publisher, jobs=[self.target(first)])[0], 201)
        self.publisher.handle_post(self.handler, "/api/publish/accounts/youtube/disconnect", {"connection_id":first})
        self.assertEqual(self.handler.result[0], 200)
        with patch.object(publish, "_provider_request", side_effect=AssertionError("unexpected delivery")):
            self.publisher._process_job(self.publisher._claim())
        self.assertEqual(self.publisher._jobs()[0]["status"], "failed")
        self.assertEqual(self.publisher._account("youtube", self.connection_ids[1])["label"], "Channel second")

    def test_expired_or_revoked_connection_prevents_new_jobs(self):
        connection = self.connection_ids[1]
        account = self.publisher._account("youtube", connection)
        account["expires_at"] = 1
        self.publisher._save_account("youtube", account)
        self.assertEqual(self.submit(self.publisher)[0], 409)
        self.assertEqual(self.publisher._jobs(), [])
        account["expires_at"] = time.time() + 86400
        self.publisher._save_account("youtube", account)
        self.assertEqual(self.submit(self.publisher, jobs=[self.target(connection)])[0], 201)
        unauthorized = publish.PublishError("Access revoked")
        unauthorized.needs_login = True
        unauthorized.token_digest = hashlib.sha256(account["access_token"].encode()).digest()
        with patch.object(publish, "_provider_request", side_effect=unauthorized):
            self.publisher._process_job(self.publisher._claim())
        self.assertEqual(self.publisher._jobs()[0]["status"], "failed")
        self.assertTrue(self.publisher._account("youtube", connection)["reauth_required"])
        self.assertEqual(self.submit(self.publisher, "revoked-batch", [self.target(connection)])[0], 409)
        self.assertEqual(self.submit(self.publisher, "different-account", [self.target(self.connection_ids[0])])[0], 201)

    def test_distinct_accounts_send_in_parallel_and_fail_independently(self):
        self.assertEqual(self.submit(self.publisher)[0], 201)
        send_together = threading.Barrier(2)
        lock = threading.Lock()
        destinations = []

        def exchange(method, url, provider, **request):
            token = request["headers"]["Authorization"]
            with lock:
                destinations.append((method, token))
            if method == "POST":
                send_together.wait(5)
                if token == "Bearer fixture-second":
                    raise publish.PublishError("Upload permission revoked.")
                return 200, {"Location": "https://www.googleapis.com/test-session"}, {}
            self.assertEqual((method, token), ("PUT", "Bearer fixture-first"))
            self.assertEqual(request["data"].read(), self.video.read_bytes())
            return 201, {}, {"id": "published01", "status": {"privacyStatus": "private"}}

        second_service = publish.Publisher(self.root)
        with patch.object(publish, "_provider_request", side_effect=exchange):
            self.publisher.start()
            second_service.start()
            try:
                deadline = time.monotonic() + 8
                while time.monotonic() < deadline:
                    jobs = self.publisher._jobs()
                    if all(job["status"] in ("published", "failed") for job in jobs):
                        break
                    time.sleep(.03)
            finally:
                for publisher in [self.publisher, second_service]:
                    publisher.close()
                for publisher in [self.publisher, second_service]:
                    publisher.worker.join(3)
                    self.assertFalse(publisher.worker.is_alive())
        jobs = {job["account"]: job for job in self.publisher._jobs()}
        self.assertEqual(jobs["Channel first"]["status"], "published")
        self.assertEqual(jobs["Channel second"]["status"], "failed")
        self.assertCountEqual(destinations, [("POST", "Bearer fixture-first"), ("POST", "Bearer fixture-second"),
                                             ("PUT", "Bearer fixture-first")])
        replay = self.submit(second_service)[1]["jobs"]
        self.assertCountEqual([job["status"] for job in replay], ["published", "failed"])
        self.assertNotIn("fixture-first", json.dumps(replay))

    def test_youtube_cover_is_sent_after_processing_without_repeating_video_upload(self):
        jpeg = b"\xff\xd8\xfffixture\xff\xd9"
        fields = dict(self.target(self.connection_ids[0]), cover_jpeg=base64.b64encode(jpeg).decode(), paid_product_placement=True)
        self.assertEqual(self.submit(self.publisher, jobs=[fields])[0], 201)
        remotes = [
            (200, {"Location": "https://www.googleapis.com/test-session"}, {}),
            (201, {}, {"id": "published01", "status": {"privacyStatus": "public"}}),
            (200, {}, {"items": [{"id": "published01", "processingDetails": {"processingStatus": "processing"}}]}),
            (200, {}, {"items": [{"id": "published01", "processingDetails": {"processingStatus": "succeeded"}}]}),
            (200, {}, {}),
        ]
        with patch.object(publish, "_provider_request", side_effect=remotes) as service:
            for state in ("processing", "processing", "published"):
                with self.publisher._db() as db:
                    db.execute("UPDATE jobs SET next_attempt=0")
                self.publisher._process_job(self.publisher._claim())
                self.assertEqual(self.publisher._jobs()[0]["status"], state)
        self.assertEqual([call.args[0] for call in service.call_args_list], ["POST", "PUT", "GET", "GET", "POST"])
        self.assertIn("paidProductPlacementDetails", service.call_args_list[0].args[1])
        self.assertEqual(service.call_args_list[0].kwargs["payload"]["paidProductPlacementDetails"], {"hasPaidProductPlacement": True})
        self.assertIn("/thumbnails/set", service.call_args.args[1])
        self.assertEqual(service.call_args.kwargs["data"], jpeg)

    def test_public_youtube_schedule_is_accepted_in_the_cloud_and_preserved_across_restart(self):
        scheduled = publish._iso(time.time() + 7200)
        jpeg = b"\xff\xd8\xfffixture\xff\xd9"
        fields = dict(self.target(self.connection_ids[0]), privacy="public", scheduled_at=scheduled,
                      cover_jpeg=base64.b64encode(jpeg).decode())
        status, _ = self.submit(self.publisher, jobs=[fields])
        self.assertEqual(status, 201)
        remotes = [
            (200, {"Location": "https://www.googleapis.com/test-session"}, {}),
            (201, {}, {"id": "published01", "status": {"privacyStatus": "private", "publishAt": scheduled}}),
            (200, {}, {"items": [{"id": "published01", "processingDetails": {"processingStatus": "succeeded"},
                                 "status": {"privacyStatus": "private", "publishAt": scheduled}}]}),
            (200, {}, {}),
            (200, {}, {"items": [{"id": "published01", "status": {"privacyStatus": "public"}}]}),
        ]
        with patch.object(publish, "_provider_request", side_effect=remotes) as service:
            self.publisher._process_job(self.publisher._claim())
            job = self.publisher._jobs()[0]
            self.assertEqual((job["status"], job["server_schedule"], job["privacy"]), ("processing", "youtube", "public"))
            restored = publish.Publisher(self.root)
            for state in ("scheduled", "published"):
                with restored._db() as db:
                    db.execute("UPDATE jobs SET next_attempt=0")
                restored._process_job(restored._claim())
                self.assertEqual(restored._jobs()[0]["status"], state)
                if state == "scheduled":
                    with self.assertRaisesRegex(publish.PublishError, "YouTube Studio"):
                        restored._cancel(job["id"])
        self.assertEqual([call.args[0] for call in service.call_args_list], ["POST", "PUT", "GET", "POST", "GET"])
        request = service.call_args_list[0].kwargs["payload"]
        self.assertEqual(request["status"]["privacyStatus"], "private")
        self.assertEqual(request["status"]["publishAt"], scheduled)
        self.assertIn("/thumbnails/set", service.call_args_list[3].args[1])
        self.assertEqual(service.call_args_list[3].kwargs["data"], jpeg)
        self.assertEqual(self.publisher._jobs()[0]["scheduled_at"], scheduled)

    def test_future_private_youtube_send_remains_local_until_due(self):
        fields = dict(self.target(self.connection_ids[0]), privacy="private", scheduled_at=publish._iso(time.time() + 3600))
        self.assertEqual(self.submit(self.publisher, jobs=[fields])[0], 201)
        self.assertIsNone(self.publisher._claim())
        job = self.publisher._jobs()[0]
        self.assertEqual((job["status"], job["server_schedule"]), ("queued", ""))
        self.assertEqual(self.publisher._cancel(job["id"])["status"], "cancelled")

if __name__ == "__main__":
    unittest.main()
