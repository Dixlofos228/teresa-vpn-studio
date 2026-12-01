"""Zernio account linking and cloud delivery for the local publishing queue."""

from collections import Counter, defaultdict
from datetime import datetime, timezone
import json
import os
import re
import time
from urllib.parse import urlsplit
from uuid import uuid4

from publish import PLATFORMS, PublishError, _iso, _provider_request, _public_profile, _safe_code, _url


PROFILE_NAME = "Teresa VPN Studio"
MODES = {"youtube": "upload", "tiktok": "direct", "instagram": "reels"}
API = "https://zernio.com/api/v1"
AUTH_HOSTS = {
    "zernio.com", "my.zernio.com", "www.tiktok.com", "business.tiktok.com", "business-api.tiktok.com",
    "www.instagram.com", "instagram.com", "api.instagram.com", "www.facebook.com", "accounts.google.com",
}
STORAGE_HOSTS = ("r2.cloudflarestorage.com", "amazonaws.com", "storage.googleapis.com", "zernio.com")


def object_id(value):
    return isinstance(value, str) and re.fullmatch(r"[a-fA-F0-9]{24}", value) is not None


def _profile_metrics(row):
    metadata = row.get("metadata") or {}
    profile = metadata.get("profileData") or {}
    data = {**(profile.get("extraData") or {}), **profile, **metadata, **row}
    fields = {
        "followers": ("followersCount", "followerCount", "subscriberCount", "currentFollowers"),
        "following": ("followingCount", "followsCount"),
        "posts": ("videoCount", "mediaCount", "postCount"),
        "likes": ("likesCount", "likeCount"),
        "views": ("viewCount", "viewsCount"),
    }
    metrics = {}
    for field, aliases in fields.items():
        for alias in aliases:
            value = data.get(alias)
            if type(value) is int and value >= 0:
                metrics[field] = value
                break
    return metrics


def _https(value, hosts, subdomains=False):
    if isinstance(value, str):
        try:
            url = urlsplit(value)
            host = url.hostname or ""
            if (url.scheme == "https" and url.port in (None, 443) and not url.username and not url.password
                    and not any(c.isspace() for c in value)
                    and (host in hosts or (subdomains and any(host.endswith("." + h) for h in hosts)))):
                return value
        except ValueError:
            pass
    raise PublishError("Zernio вернул неожиданный адрес.", 502)


class Zernio:
    def __init__(self, publisher):
        self.publisher = publisher
        self.pending = {}
        self.key = os.environ.get("ZERNIO_API_KEY", "").strip() or self._stored_key()

    def _stored_key(self):
        with self.publisher._db() as db:
            row = db.execute("SELECT data FROM client_settings WHERE platform='zernio'").fetchone()
        return json.loads(row[0]).get("api_key", "") if row else ""

    @staticmethod
    def _request(method, path, key, *, query=None, body=None, headers=None):
        if not key:
            raise PublishError("Подключите Zernio в разделе «Публикации».", 409)
        status, _, result = _provider_request(
            method, _url(API + path, query) if query else API + path, "Zernio", payload=body,
            headers={"Authorization": "Bearer " + key, **(headers or {})}, accepted=(207, 402)
        )
        if status == 402:
            raise PublishError("Для этого подключения Zernio требует настройки оплаты. Проверьте тариф в кабинете Zernio.", 402)
        return result

    def request(self, method, path, **kwargs):
        return self._request(method, path, self.key, **kwargs)

    def _list(self, key, include_over_limit=False):
        rows, seen = [], set()
        query = {"limit": 50}
        if include_over_limit:
            query["includeOverLimit"] = "true"
        while True:
            data = self._request("GET", "/accounts", key, query=query)
            page = data.get("accounts")
            if not isinstance(page, list) or not all(isinstance(row, dict) for row in page):
                raise PublishError("Zernio не вернул список аккаунтов.", 502)
            rows.extend(page)
            cursor = (data.get("pagination") or {}).get("nextCursor")
            if not cursor:
                return rows
            if not isinstance(cursor, str) or cursor in seen:
                raise PublishError("Zernio вернул неполный список аккаунтов.", 502)
            seen.add(cursor)
            query["cursor"] = cursor

    def configure(self, body):
        key = body.get("api_key") if isinstance(body, dict) else None
        if os.environ.get("ZERNIO_API_KEY", "").strip():
            raise PublishError("Ключ Zernio задан в настройках запуска.")
        if not isinstance(key, str) or not re.fullmatch(r"(?:sk_|zrk_)[a-zA-Z0-9_-]{20,120}", key.strip()):
            raise PublishError("Вставьте API-ключ из кабинета Zernio.")
        key = key.strip()
        with self.publisher.token_lock:
            rows = self._list(key)
            with self.publisher._db() as db:
                db.execute("BEGIN IMMEDIATE")
                self._update_rows(db, rows)
                db.execute("INSERT OR REPLACE INTO client_settings(platform,data) VALUES (?,?)",
                           ("zernio", json.dumps({"api_key": key})))
            self.key = key
            self.pending.clear()

    @staticmethod
    def _profile_id(row):
        value = row.get("profileId")
        return value.get("_id") if isinstance(value, dict) else value

    def authorization(self, platform):
        with self.publisher.token_lock:
            occupied_rows = self._list(self.key, include_over_limit=True)
            occupied = {self._profile_id(row) for row in occupied_rows if row.get("platform") == platform}
            pending = self.pending.get(platform)
            if pending and pending[0] > time.monotonic() and pending[1] not in occupied:
                return pending[2]
            # Never reuse an occupied slot, since Zernio may replace the connected account.
            profiles = self.request("GET", "/profiles").get("profiles")
            if not isinstance(profiles, list):
                raise PublishError("Zernio не вернул список профилей.", 502)
            reusable = [row for row in profiles if isinstance(row, dict) and object_id(row.get("_id"))
                        and row["_id"] not in occupied and
                        (row.get("name") == PROFILE_NAME or str(row.get("name", "")).startswith(PROFILE_NAME + " · "))]
            profile_id = reusable[0]["_id"] if reusable else None
            if profile_id is None:
                existing_names = {row.get("name") for row in profiles if isinstance(row, dict)}
                name = PROFILE_NAME if PROFILE_NAME not in existing_names else f"{PROFILE_NAME} · {uuid4().hex[:8]}"
                profile = self.request("POST", "/profiles", body={"name": name}).get("profile") or {}
                profile_id = profile.get("_id")
            if not object_id(profile_id):
                raise PublishError("Zernio не создал профиль для входа.", 502)
            query = {"profileId": profile_id, "scopes": "posting,analytics"}
            if platform == "instagram":
                query["loginMethod"] = "instagram_login"
            result = self.request("GET", f"/connect/{platform}", query=query)
            url = _https(result.get("authUrl"), AUTH_HOSTS)
            self.pending[platform] = (time.monotonic() + 240, profile_id, url)
            return url

    def sync(self):
        with self.publisher.token_lock:
            rows = self._list(self.key)
            with self.publisher._db() as db:
                db.execute("BEGIN IMMEDIATE")
                self._update_rows(db, rows)

    def _update_rows(self, db, rows):
        existing = {(platform, account["id"]): account for platform, data in db.execute("SELECT platform,data FROM accounts")
                    if (account := json.loads(data)).get("source") == "zernio"}
        current = {(row["platform"], "zernio:" + row["_id"]): row for row in rows
                   if row.get("platform") in PLATFORMS and object_id(row.get("_id"))}
        identities = Counter((platform, uid) for (platform, _), row in current.items()
                             if isinstance(uid := row.get("platformUserId"), str) and uid)
        missing = defaultdict(list)
        for key, account in existing.items():
            uid = account.get("platform_account_id")
            if key not in current and isinstance(uid, str) and uid:
                missing[(key[0], uid)].append(key)

        for (platform, remote_id), row in current.items():
            previous = existing.pop((platform, remote_id), None)
            expired = (row.get("isActive") is False or row.get("needsReconnection") is True or row.get("needsReconnect") is True
                       or row.get("status") in ("expired", "error", "disconnected", "revoked"))
            platform_account_id = row.get("platformUserId")
            if not isinstance(platform_account_id, str) or not platform_account_id:
                platform_account_id = None
            identity = (platform, platform_account_id)
            candidates = missing.get(identity, [])
            if previous is None and not expired and identities[identity] == 1 and len(candidates) == 1:
                # The provider created a new connection for the same social account.
                # Keep the local ID used by the publishing queue.
                previous = existing.pop(candidates[0])
            previous = previous or {}
            username = row.get("username") or row.get("platformUsername")
            name = row.get("displayName") or row.get("name")
            label = username if isinstance(username, str) and username.strip() else name
            label = label.strip()[:200] if isinstance(label, str) and label.strip() else PLATFORMS[platform]
            profile = _public_profile(name, "", row.get("profilePicture") or row.get("profilePictureUrl")
                                      or row.get("avatarUrl") or row.get("profileImageUrl") or row.get("profile_picture"))
            metrics = _profile_metrics(row)
            account = dict(previous, source="zernio", id=remote_id, zernio_id=row["_id"],
                           platform_account_id=platform_account_id or previous.get("platform_account_id"),
                           connection_id=previous.get("connection_id") or uuid4().hex,
                           mode=MODES[platform], label=label,
                           profile={**previous.get("profile", {}), **profile},
                           reauth_required=expired,
                           stats_error="Обновите доступ в кабинете Zernio." if expired else "")
            if metrics:
                previous_metrics = previous.get("metrics", {})
                stats_at = row.get("followersLastUpdated") if "followers" in metrics else None
                if not isinstance(stats_at, str) or not stats_at:
                    stats_at = previous.get("stats_at") if metrics == previous_metrics else _iso(time.time())
                account.update(metrics={**previous_metrics, **metrics}, stats_at=stats_at or _iso(time.time()))
            self.publisher._upsert_account(db, platform, account)
        for (platform, _), account in existing.items():
            if not account.get("reauth_required"):
                account.update(reauth_required=True, stats_error="Аккаунт больше не доступен в Zernio.")
                self.publisher._upsert_account(db, platform, account)

    def creator_info(self, account):
        info = self.request("GET", f"/accounts/{account['zernio_id']}/tiktok/creator-info", query={"mediaType": "video"})
        creator, limits = info.get("creator") or {}, info.get("postingLimits") or {}
        interactions = limits.get("interactionSettings") or {}
        levels = [item["value"] for item in info.get("privacyLevels", []) if isinstance(item, dict)
                  and isinstance(item.get("value"), str)]
        if not levels or not limits.get("maxVideoDurationSec"):
            raise PublishError("Zernio не вернул доступные настройки публикации TikTok.", 502)
        return dict(creator_nickname=creator.get("nickname") or account["label"],
                    privacy_level_options=levels, max_video_post_duration_sec=limits["maxVideoDurationSec"],
                    **{f"{name}_disabled": (interactions.get(f"allow_{name}") or {}).get("enabled") is not True
                       for name in ("comment", "duet", "stitch")})

    def deliver(self, job, account, path):
        if job["remote_id"]:
            self.update_status(job, self.request("GET", f"/posts/{job['remote_id']}"))
            return
        self.upload_media(job, path)
        target = {"platform": job["platform"], "accountId": account["zernio_id"]}
        payload = {"platforms": [target], "content": job["caption"],
                   "mediaItems": [{"type": "video", "url": job["zernio_media"]}]}
        if job["platform"] == "youtube":
            target["platformSpecificData"] = {
                "title": job["title"], "visibility": job["privacy"], "madeForKids": job["flags"]["made_for_kids"],
                "containsSyntheticMedia": job["flags"]["contains_synthetic_media"],
            }
        elif job["platform"] == "tiktok":
            flags = job["flags"]
            payload["tiktokSettings"] = {
                "privacy_level": job["privacy"], "content_preview_confirmed": True,
                "express_consent_given": True, "is_aigc": flags["is_aigc"],
                "is_brand_organic_post": flags["brand_organic"], "brand_partner_promote": flags["brand_content"],
                **{flag: flags[flag] for flag in ("allow_comment", "allow_duet", "allow_stitch")},
            }
            if job.get("cover_ms") is not None:
                target["platformSpecificData"] = {"videoCoverTimestampMs": job["cover_ms"]}
        elif job["platform"] == "instagram" and job.get("cover_ms") is not None:
            target["platformSpecificData"] = {"thumbOffset": job["cover_ms"]}
        if datetime.fromisoformat(job["scheduled_at"]) > datetime.now(timezone.utc):
            payload["scheduledFor"] = job["scheduled_at"]
        else:
            payload["publishNow"] = True
        # Freeze the submitted payload so retrying after a timeout keeps the same operation.
        if not job.get("zernio_payload"):
            job["zernio_payload"] = payload
            self.publisher._store(job)
        self.update_status(job, self.request("POST", "/posts", body=job["zernio_payload"],
                                            headers={"Idempotency-Key": job["id"]}))

    def cancel(self, remote_id):
        path = f"/posts/{remote_id}"
        post = self.request("GET", path).get("post") or {}
        if post.get("status") != "scheduled":
            raise PublishError("Zernio уже начал публикацию. Обновите календарь.", 409)
        self.request("DELETE", path)

    def upload_media(self, job, path):
        if job.get("zernio_media"):
            return
        size = path.stat().st_size
        uploads = self.request("POST", "/media/presign", body={
            "filename": job["id"] + ".mp4", "contentType": "video/mp4", "size": size,
        })
        upload = _https(uploads.get("uploadUrl"), STORAGE_HOSTS, subdomains=True)
        public = _https(uploads.get("publicUrl"), ("media.zernio.com",))
        with path.open("rb") as source:
            _provider_request("PUT", upload, "Хранилище Zernio", data=source, headers={
                "Content-Type": "video/mp4", "Content-Length": str(size),
            })
        job["zernio_media"] = public
        self.publisher._store(job)

    @staticmethod
    def update_status(job, response):
        post = response.get("post") or {}
        if not object_id(post.get("_id")):
            raise PublishError("Zernio не подтвердил постановку ролика в очередь.", 502, retry=True)
        job["remote_id"] = post["_id"]
        job["received"] = True
        entries = post.get("platforms") or []
        entry = entries[0] if entries else {}
        status = entry.get("status") or post.get("status")
        if status == "published":
            job.update(status="published", url=entry.get("platformPostUrl") or "")
        elif status in ("failed", "cancelled", "canceled"):
            job["status"] = "cancelled" if status in ("cancelled", "canceled") else "failed"
            if job["status"] == "failed":
                code = _safe_code(entry.get("errorCategory", ""))
                job["remote_error"] = "Zernio не смог опубликовать ролик." + (f" ({code})" if code else "")
        else:
            job["status"] = "scheduled" if post.get("status") in ("queued", "scheduled") else "processing"
