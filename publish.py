"""Local OAuth connections and durable delivery of completed video exports."""

import base64
from contextlib import closing, contextmanager
from datetime import date, datetime, time as clock_time, timedelta, timezone
import hashlib
from http.client import HTTPException
import ipaddress
import json
import math
import os
from pathlib import Path
import random
import re
import secrets
import sqlite3
import stat
import threading
import time
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


API = "/api/publish"
GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO = "https://openidconnect.googleapis.com/v1/userinfo"
YOUTUBE_API = "https://www.googleapis.com"
YOUTUBE_UPLOAD = YOUTUBE_API + "/upload/youtube/v3/videos"
TIKTOK_API = "https://open.tiktokapis.com/v2"
TIKTOK_TOKEN = TIKTOK_API + "/oauth/token/"
INSTAGRAM_AUTH = "https://www.instagram.com/oauth/authorize"
INSTAGRAM_SHORT_TOKEN = "https://api.instagram.com/oauth/access_token"
INSTAGRAM_GRAPH = "https://graph.instagram.com"
FACEBOOK_GRAPH = "https://graph.facebook.com"
INSTAGRAM_UPLOAD = "https://rupload.facebook.com"
PLATFORMS = {"youtube": "YouTube", "tiktok": "TikTok", "instagram": "Instagram"}
GOOGLE_SCOPE = "https://www.googleapis.com/auth/youtube.upload"
GOOGLE_PROFILE = "https://www.googleapis.com/auth/youtube.readonly"
GOOGLE_IDENTITY_SCOPES = {"openid", "profile", "email", "https://www.googleapis.com/auth/userinfo.profile",
                          "https://www.googleapis.com/auth/userinfo.email"}
AVATAR_DOMAINS = ("googleusercontent.com", "ggpht.com", "tiktokcdn.com", "tiktokcdn-us.com", "tiktokcdn-eu.com",
                  "tiktokcdn-in.com", "ibyteimg.com", "tiktokv.com", "cdninstagram.com", "fbcdn.net", "media.zernio.com")
INSTAGRAM_SCOPES = "instagram_business_basic,instagram_business_content_publish"
MIB = 1024 * 1024


class PublishError(Exception):
    def __init__(self, message, status=400, retry=False):
        super().__init__(message)
        self.status = status
        self.retry = retry


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, file, code, message, headers, new_url):
        return None


def _url(endpoint, fields):
    return endpoint + "?" + urlencode(fields)


def _provider_code(payload):
    error = payload.get("error", {})
    if isinstance(error, dict):
        errors = error.get("errors") or []
        if errors and isinstance(errors[0], dict):
            return str(errors[0].get("reason") or error.get("code") or "")
        return str(error.get("code") or "")
    return str(error)


def _safe_code(value):
    value = str(value)
    return value if re.fullmatch(r"[A-Za-z0-9_:-]{1,80}", value) else ""


def _data_object(value):
    data = value.get("data", value)
    if isinstance(data, list):
        data = data[0] if data else {}
    return data if isinstance(data, dict) else {}


def _public_profile(name="", email="", avatar=""):
    details = {}
    if isinstance(name, str) and name.strip():
        details["full_name"] = name.strip()[:200]
    if isinstance(email, str) and len(email) <= 254 and re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        details["email"] = email
    if isinstance(avatar, str) and len(avatar) <= 4096 and not any(c.isspace() for c in avatar):
        try:
            url = urlsplit(avatar)
            host = url.hostname or ""
            if (url.scheme == "https" and url.port in (None, 443) and not url.username and not url.password
                    and any(host == domain or host.endswith("." + domain) for domain in AVATAR_DOMAINS)):
                details["avatar_url"] = avatar
        except ValueError:
            pass
    return details


def _provider_request(method, url, label, *, form=None, multipart=None, payload=None, headers=None, data=None, accepted=()):
    headers = dict(headers or {})
    if form is not None:
        headers["Content-Type"] = "application/x-www-form-urlencoded"
        headers["Cache-Control"] = "no-cache"
        data = urlencode(form).encode()
    if multipart is not None:
        boundary = secrets.token_hex(24)
        headers["Content-Type"] = f"multipart/form-data; boundary={boundary}"
        parts = [f'--{boundary}\r\nContent-Disposition: form-data; name="{key}"\r\n\r\n{value}\r\n'
                 for key, value in multipart.items()]
        data = ("".join(parts) + f"--{boundary}--\r\n").encode()
    if payload is not None:
        headers["Content-Type"] = "application/json; charset=UTF-8"
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    request = Request(url, headers=headers, data=data, method=method)
    try:
        response = build_opener(NoRedirect).open(request, timeout=60)
    except HTTPError as error:
        response = error
    except (URLError, TimeoutError, OSError, HTTPException):
        raise PublishError(f"{label} недоступен. Повторим попытку.", 502, retry=True) from None
    try:
        with closing(response):
            status = response.code
            response_headers = response.headers
            raw = response.read(1024 * 1024)
    except (TimeoutError, OSError, HTTPException):
        raise PublishError(f"{label} не подтвердил ответ. Проверим статус ещё раз.", 502, retry=True) from None
    try:
        result = json.loads(raw) if raw else {}
    except (UnicodeError, ValueError):
        result = {}
    if not isinstance(result, dict):
        result = {}
    if status in accepted:
        return status, response_headers, result
    code = _safe_code(_provider_code(result))
    if not 200 <= status < 300 or code not in ("", "ok"):
        suffix = f", {code}" if code else ""
        retry = status in (408, 425, 429, 500, 502, 503, 504)
        if code in ("rate_limit_exceeded", "internal_error", "backendError", "rateLimitExceeded"):
            retry = True
        error = PublishError(f"{label} вернул ошибку ({status}{suffix}).", 502, retry=retry)
        error.needs_login = status == 401 or code in ("invalid_grant", "invalid_token", "access_token_invalid", "190")
        if error.needs_login:
            submitted = headers.get("Authorization", "").partition(" ")[2] or (form or {}).get("refresh_token")
            if not submitted:
                submitted = parse_qs(urlsplit(url).query).get("access_token", [""])[0]
            if submitted:
                error.token_digest = hashlib.sha256(submitted.encode()).digest()
        raise error
    return status, response_headers, result


def _trusted_upload(url, hosts, suffixes=()):
    if not isinstance(url, str):
        raise PublishError("Платформа не предоставила адрес загрузки.", 502)
    parts = urlsplit(url)
    host = parts.hostname or ""
    allowed = host in hosts or any(host.endswith(suffix) for suffix in suffixes)
    if parts.scheme != "https" or not allowed or parts.username or parts.password:
        raise PublishError("Платформа предоставила неожиданный адрес загрузки.", 502)
    return url


def _public_video_url(value):
    if not isinstance(value, str) or len(value) > 4096:
        raise PublishError("Укажите публичный HTTPS-адрес MP4.")
    parts = urlsplit(value)
    host = parts.hostname or ""
    if parts.scheme != "https" or "." not in host or parts.username or parts.password or parts.fragment:
        raise PublishError("Укажите публичный HTTPS-адрес MP4.")
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        return value
    if not address.is_global:
        raise PublishError("Укажите публичный HTTPS-адрес MP4.")
    return value


def _iso(timestamp):
    return datetime.fromtimestamp(timestamp, timezone.utc).isoformat(timespec="seconds")


def _schedule(value):
    if not value:
        return time.time()
    if not isinstance(value, str):
        raise PublishError("Укажите дату и время с часовым поясом.")
    try:
        date = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if date.tzinfo is None:
            raise ValueError
        return date.timestamp()
    except (ValueError, OverflowError, OSError):
        raise PublishError("Укажите дату и время с часовым поясом.") from None


def _video_duration(path):
    from engine import Engine, EngineError
    try:
        return float(Engine().probe(path)["duration"])
    except (EngineError, OSError, ValueError, KeyError):
        raise PublishError("Не удалось проверить длительность MP4.") from None


def schedule_preview(body):
    """Spread phase-specific posting counts inside each day's local time window."""
    if not isinstance(body, dict):
        raise PublishError("Укажите параметры расписания.")
    try:
        start = date.fromisoformat(body["start_date"])
        zone = ZoneInfo(body["timezone"])
        window_start = clock_time.fromisoformat(body["window_start"])
        window_end = clock_time.fromisoformat(body["window_end"])
        if any(value.tzinfo or value.second or value.microsecond for value in (window_start, window_end)):
            raise ValueError
    except (KeyError, ValueError, TypeError, ZoneInfoNotFoundError):
        raise PublishError("Укажите дату начала, часовой пояс и время начала и конца окна.") from None
    gap = body.get("min_interval_minutes", 0)
    if type(gap) is not int or not 0 <= gap <= 1440:
        raise PublishError("Интервал между публикациями должен быть от 0 до 1440 минут.")
    gap = max(gap, 1)
    if window_end <= window_start:
        raise PublishError("Конец окна публикации должен быть позже его начала.")
    phases = body.get("phases")
    if not isinstance(phases, list) or not 1 <= len(phases) <= 20:
        raise PublishError("Добавьте от 1 до 20 этапов.")
    seed = body.get("seed") or secrets.token_hex(12)
    if not isinstance(seed, str) or len(seed) > 128:
        raise PublishError("Некорректное значение случайного плана.")
    generator = random.Random(seed)
    windows = []
    days_total = 0
    for phase_number, phase in enumerate(phases, start=1):
        if not isinstance(phase, dict):
            raise PublishError("Укажите длительность этапа и число публикаций в день.")
        days = phase.get("days")
        posts = phase.get("posts_per_day")
        if type(days) is not int or type(posts) is not int or not 1 <= days <= 365 or not 1 <= posts <= 48:
            raise PublishError("Для этапа требуется от 1 до 365 дней и от 1 до 48 публикаций в день.")
        if days_total + days > 365 or len(windows) + days * posts > 1000:
            raise PublishError("План вмещает до 365 дней и 1000 публикаций.")
        try:
            for day in range(days):
                local_date = start + timedelta(days=days_total + day)
                lower = int(datetime.combine(local_date, window_start, zone).timestamp() // 60)
                upper = int(datetime.combine(local_date, window_end, zone).timestamp() // 60)
                windows.extend([(lower, upper, phase_number)] * posts)
        except (OSError, OverflowError, ValueError):
            raise PublishError("Выбранная дата выходит за диапазон планировщика.") from None
        days_total += days
    last_allowed = float("inf")
    bounds = []
    for lower, upper, phase_number in reversed(windows):
        upper = min(upper, last_allowed)
        if upper < lower:
            raise PublishError("Публикации не помещаются в окно с указанным минимальным интервалом.")
        bounds.append((lower, upper, phase_number))
        last_allowed = upper - gap
    slots = []
    next_allowed = -float("inf")
    for lower, upper, phase_number in reversed(bounds):
        minute = generator.randint(max(lower, next_allowed), upper)
        local = datetime.fromtimestamp(minute * 60, zone)
        slots.append({
            "scheduled_at": _iso(minute * 60),
            "date": local.date().isoformat(),
            "time": local.strftime("%H:%M"),
            "phase": phase_number,
        })
        next_allowed = minute + gap
    return {"slots": slots, "seed": seed, "timezone": zone.key}


class Publisher:
    def __init__(self, data_dir, base_url=None):
        directory = Path(data_dir) / "publishing"
        directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.db_path = directory / "queue.sqlite3"
        if not self.db_path.exists():
            fd = os.open(self.db_path, os.O_CREAT | os.O_WRONLY, 0o600)
            os.close(fd)
        self.base_url = (base_url or os.environ.get("SHORTS_BASE_URL") or "http://127.0.0.1:8765").rstrip("/")
        self.token_lock = threading.RLock()
        self.wake = threading.Event()
        self.stopped = threading.Event()
        self.worker = None
        with self._db() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS accounts (
                    connection_id TEXT PRIMARY KEY,
                    platform TEXT NOT NULL,
                    provider_id TEXT NOT NULL,
                    mode TEXT NOT NULL,
                    connected_at REAL NOT NULL,
                    data TEXT NOT NULL,
                    UNIQUE(platform,provider_id,mode)
                );
                CREATE TABLE IF NOT EXISTS states (
                    id TEXT PRIMARY KEY,
                    platform TEXT NOT NULL,
                    verifier TEXT NOT NULL,
                    expires REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS jobs (
                    id TEXT PRIMARY KEY,
                    state TEXT NOT NULL,
                    due REAL NOT NULL,
                    next_attempt REAL NOT NULL,
                    data TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS jobs_pickup ON jobs(state, next_attempt);
                CREATE TABLE IF NOT EXISTS publish_receipts (
                    request_id TEXT PRIMARY KEY,
                    signature TEXT NOT NULL,
                    job_ids TEXT NOT NULL
                );
            """)

            db.execute("CREATE TABLE IF NOT EXISTS client_settings(platform TEXT PRIMARY KEY, data TEXT NOT NULL)")
        self.info = self._configuration()
        from zernio_publishing import Zernio
        self.zernio = Zernio(self)

    @contextmanager
    def _db(self):
        with closing(sqlite3.connect(self.db_path, timeout=8)) as db:
            with db:
                yield db

    def _installed_google_client(self):
        path = self.db_path.with_name("google-desktop.json")
        try:
            flags = os.O_RDONLY | getattr(os, "O_NONBLOCK", 0)
            with os.fdopen(os.open(path, flags), "rb") as source:
                info = os.fstat(source.fileno())
                if (not stat.S_ISREG(info.st_mode) or info.st_size > 65536
                        or (os.name == "posix" and (info.st_uid != os.getuid() or info.st_mode & 0o077))):
                    return {}
                document = json.loads(source.read(65537))
        except (OSError, ValueError):
            return {}
        client = document.get("installed") if isinstance(document, dict) else None
        if not isinstance(client, dict):
            return {}
        client_id, secret = client.get("client_id"), client.get("client_secret")
        if not isinstance(client_id, str) or not re.fullmatch(r"[A-Za-z0-9._-]+\.apps\.googleusercontent\.com", client_id):
            return {}
        if not isinstance(secret, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,2048}", secret):
            return {}
        return {"client_id": client_id, "client_secret": secret}

    def _configuration(self):
        config = {}
        installed_google = self._installed_google_client()
        with self._db() as db:
            stored = {p: json.loads(data) for p, data in db.execute("SELECT platform,data FROM client_settings")}
        for platform in PLATFORMS:
            prefix = f"SHORTS_{platform.upper()}_"
            values = stored.get(platform, {})
            mode = {"youtube": "upload", "instagram": "reels", "tiktok": "draft"}[platform]
            redirect = self.base_url if platform == "youtube" else f"{self.base_url}{API}/callback/{platform}"
            if platform == "instagram":
                redirect = ""
            fields = {"client_id": "CLIENT_ID", "client_secret": "CLIENT_SECRET", "redirect_uri": "REDIRECT_URI"}
            if platform == "tiktok":
                fields.update(mode="MODE", stats_enabled="STATS_ENABLED")
            if platform == "instagram":
                fields.update(instagram_login="LOGIN", facebook_config_id="FACEBOOK_CONFIG_ID")
            environment = {k: os.environ[prefix + name].strip()
                           for k, name in fields.items() if os.environ.get(prefix + name)}
            managed = (installed_google if platform == "youtube"
                       and not {"client_id", "client_secret"}.intersection(environment) else {})
            locked = list({**managed, **environment})
            values = {**values, **managed, **environment}
            config[platform] = {
                "key": values.get("client_id", ""),
                "secret": values.get("client_secret", ""),
                "redirect": values.get("redirect_uri") or redirect,
                "mode": values.get("mode", mode),
                "stats_enabled": str(values.get("stats_enabled", True)).lower() not in ("false", "0", "no"),
                "locked_fields": locked,
                "managed_oauth": bool(managed) or {"client_id", "client_secret"}.issubset(environment),
            }
            if platform == "instagram":
                config[platform]["instagram_login"] = values.get("instagram_login", "instagram")
                config[platform]["facebook_config_id"] = values.get("facebook_config_id", "")
        config["instagram"]["token"] = os.environ.get("SHORTS_INSTAGRAM_ACCESS_TOKEN", "").strip()
        config["instagram"]["facebook_token"] = os.environ.get("SHORTS_INSTAGRAM_FACEBOOK_ACCESS_TOKEN", "").strip()
        config["instagram"]["facebook_ig_id"] = os.environ.get("SHORTS_INSTAGRAM_FACEBOOK_IG_ID", "").strip()
        config["instagram"]["version"] = os.environ.get("SHORTS_INSTAGRAM_API_VERSION", "v27.0")
        config["instagram"]["scope"] = os.environ.get("SHORTS_INSTAGRAM_SCOPES", INSTAGRAM_SCOPES)
        if not re.fullmatch(r"v[0-9]+\.[0-9]+", config["instagram"]["version"]):
            raise ValueError("SHORTS_INSTAGRAM_API_VERSION должен иметь вид v27.0")
        return config

    def _save_configuration(self, platform, body):
        if not isinstance(body, dict):
            raise PublishError("Введите данные приложения.")
        fields = {"client_id", "client_secret", "redirect_uri"}
        if platform == "tiktok":
            fields.update(("mode", "stats_enabled"))
        if platform == "instagram":
            fields.update(("instagram_login", "facebook_config_id"))
        values = {k: v for k, v in body.items() if k in fields and k not in self.info[platform]["locked_fields"]}
        for key in ("client_id", "client_secret", "redirect_uri", "facebook_config_id"):
            if key in values:
                value = values[key]
                if not isinstance(value, str) or len(value) > 2048 or any(ord(c) < 32 for c in value):
                    raise PublishError("Проверьте введённые данные приложения.")
                values[key] = value.strip()
        if not values.get("client_secret"):
            values.pop("client_secret", None)
        if "client_id" in values and not values["client_id"]:
            raise PublishError("Введите идентификатор приложения.")
        if platform == "instagram":
            if values.get("instagram_login", "instagram") not in ("instagram", "facebook"):
                raise PublishError("Выберите способ входа в Instagram.")
            if values.get("facebook_config_id") and not re.fullmatch(r"[0-9]{1,32}", values["facebook_config_id"]):
                raise PublishError("ID конфигурации Facebook Login должен содержать только цифры.")
            if not values.get("redirect_uri", self.info[platform]["redirect"]):
                raise PublishError("Введите HTTPS-адрес возврата, зарегистрированный в Meta.")
        redirect = values.get("redirect_uri")
        if redirect:
            try:
                uri = urlsplit(redirect)
                port = uri.port
            except ValueError:
                raise PublishError("Проверьте адрес возврата.") from None
            local = uri.hostname in ("127.0.0.1", "localhost") and uri.scheme == "http" and port
            remote = uri.scheme == "https" and bool(uri.hostname)
            if uri.query or uri.fragment or uri.username or uri.password or not (local or remote):
                raise PublishError(
                    "Укажите зарегистрированный HTTPS-адрес или HTTP-адрес возврата на localhost с портом."
                )
            if platform == "tiktok" and not local:
                raise PublishError("Для TikTok Desktop нужен HTTP-адрес 127.0.0.1 или localhost с портом.")
            if platform == "youtube" and not local:
                raise PublishError("Для клиента Google Desktop app укажите HTTP-адрес 127.0.0.1 или localhost с портом.")
            if platform == "instagram" and not remote:
                raise PublishError("Укажите зарегистрированный в Meta HTTPS-адрес возврата.")
        if ("mode" in values and values["mode"] not in ("direct", "draft")) or (
            "stats_enabled" in values and type(values["stats_enabled"]) is not bool
        ):
            raise PublishError("Проверьте настройки TikTok.")
        with self.token_lock:
            with self._db() as db:
                db.execute("BEGIN IMMEDIATE")
                previous = db.execute("SELECT data FROM client_settings WHERE platform=?", (platform,)).fetchone()
                data = json.loads(previous[0]) if previous else {}
                if values.get("client_id", self.info[platform]["key"]) != self.info[platform]["key"] and (
                    "client_secret" not in values and "client_secret" not in self.info[platform]["locked_fields"]
                ):
                    raise PublishError("При смене приложения введите его новый секрет.")
                data.update(values)
                db.execute("INSERT OR REPLACE INTO client_settings VALUES (?,?)", (platform, json.dumps(data)))
                db.execute("DELETE FROM states WHERE platform=?", (platform,))
                # Migrated sessions keep the credentials that originally issued their refresh token.
                for uid, payload in db.execute(
                    "SELECT connection_id,data FROM accounts WHERE platform=?", (platform,)
                ).fetchall():
                    account = json.loads(payload)
                    if "oauth_client" not in account and self.info[platform]["key"]:
                        account["oauth_client"] = [self.info[platform]["key"], self.info[platform]["secret"]]
                        db.execute("UPDATE accounts SET data=? WHERE connection_id=?", (json.dumps(account), uid))
            self.info = self._configuration()

    def _scope(self, platform):
        if platform == "youtube":
            return f"{GOOGLE_SCOPE} {GOOGLE_PROFILE} openid profile email"
        if platform == "tiktok":
            posting = "video.publish" if self.info[platform]["mode"] == "direct" else "video.upload"
            return f"user.info.basic,{posting}" + (",user.info.stats" if self.info[platform]["stats_enabled"] else "")
        return self.info[platform]["scope"]

    def _oauth_configured(self, platform):
        entry = self.info[platform]
        return bool(entry["key"] and entry["secret"] and entry["redirect"])

    def _account(self, platform, connection_id=None):
        mode = self.info[platform]["mode"]
        with self._db() as db:
            if connection_id:
                row = db.execute("SELECT data FROM accounts WHERE platform=? AND connection_id=?",
                                 (platform, connection_id)).fetchone()
            else:
                row = db.execute("SELECT data FROM accounts WHERE platform=? AND mode=? ORDER BY connected_at DESC LIMIT 1",
                                 (platform, mode)).fetchone()
        return json.loads(row[0]) if row else None

    def _save_account(self, platform, account):
        self._save_accounts(platform, [account])

    def _save_accounts(self, platform, accounts):
        with self._db() as db:
            db.execute("BEGIN IMMEDIATE")
            for account in accounts:
                self._upsert_account(db, platform, account)

    def _upsert_account(self, db, platform, account):
        previous = db.execute(
            "SELECT connection_id,connected_at,data FROM accounts WHERE platform=? AND provider_id=? AND mode=?",
            (platform, account["id"], account["mode"]),
        ).fetchone()
        connected_at = time.time()
        if previous:
            if account["connection_id"] == previous[0]:
                connected_at = previous[1]
            account["connection_id"] = previous[0]
            old = json.loads(previous[2])
            old_client = old.get("oauth_client") or [self.info[platform]["key"]]
            if not account.get("refresh_token") and old_client[0] == account.get("oauth_client", old_client)[0]:
                account["refresh_token"] = old.get("refresh_token", "")
                account["refresh_expires_at"] = old.get("refresh_expires_at")
            account.setdefault("metrics", old.get("metrics", {}))
            account.setdefault("stats_at", old.get("stats_at"))
        db.execute(
            """INSERT OR REPLACE INTO accounts(connection_id,platform,provider_id,mode,connected_at,data)
               VALUES (?,?,?,?,?,?)""",
            (
                account["connection_id"],
                platform,
                account["id"],
                account["mode"],
                connected_at,
                json.dumps(account, ensure_ascii=False),
            ),
        )

    def _accounts(self):
        entries = []
        with self._db() as db:
            rows = db.execute("SELECT platform,data,connected_at FROM accounts ORDER BY connected_at DESC").fetchall()
        for platform, label in PLATFORMS.items():
            mode = self.info[platform]["mode"]
            account_rows = [(json.loads(data), stamp) for name, data, stamp in rows if name == platform]
            config = self.info[platform]
            has_token = bool(config.get("token") or (config.get("facebook_token") and config.get("facebook_ig_id")))
            common = {
                "platform": platform,
                "name": label,
                "client_id": config["key"],
                "secret_set": bool(config["secret"]),
                "redirect_uri": config["redirect"],
                "config_mode": mode,
                "stats_enabled": config["stats_enabled"],
                "locked_fields": config["locked_fields"],
                "managed_oauth": config["managed_oauth"],
                "configured": self._oauth_configured(platform) or has_token,
                "mode": mode,
                "requires_public_url": False,
                "oauth_configured": self._oauth_configured(platform),
                "token_configured": has_token,
                "zernio_configured": bool(self.zernio.key),
            }
            if platform == "instagram":
                common.update(
                    instagram_login=config["instagram_login"], facebook_config_id=config["facebook_config_id"]
                )
            if not account_rows:
                entries.append(dict(common, connected=False, connection_id="", label=label))
            for account, stamp in account_rows:
                details = account.get("profile") or {}
                entries.append(
                    dict(
                        common,
                        connected=True,
                        connection_id=account["connection_id"],
                        provider_id=account.get("platform_account_id") or account["id"],
                        label=account["label"],
                        profile=_public_profile(details.get("full_name"), details.get("email"), details.get("avatar_url")),
                        mode=account["mode"],
                        source=account.get("source", "direct"),
                        requires_public_url=(platform == "instagram" and account.get("source") != "zernio"
                                             and account.get("instagram_api") != "facebook"),
                        connected_at=datetime.fromtimestamp(stamp, timezone.utc).isoformat(timespec="microseconds"),
                        metrics=account.get("metrics", {}),
                        stats_at=account.get("stats_at"),
                        stats_error=account.get("stats_error", ""),
                        reauth_required=account.get("reauth_required", False) or self._expired_session(account),
                        expires_at=_iso(account["expires_at"]) if account.get("expires_at") else None,
                    )
                )
        return entries

    def _authorization_url(self, platform):
        if not self._oauth_configured(platform):
            raise PublishError(f"Добавьте данные OAuth для {PLATFORMS[platform]} в разделе «Публикации».")
        config = self.info[platform]
        state = secrets.token_urlsafe(32)
        verifier = secrets.token_urlsafe(64)
        now = time.time()
        with self._db() as db:
            db.execute("DELETE FROM states WHERE expires<?", (now,))
            db.execute(
                "INSERT INTO states(id,platform,verifier,expires) VALUES (?,?,?,?)",
                (state, platform, verifier, now + 600),
            )
        fields = {
            "client_id": config["key"], "response_type": "code", "redirect_uri": config["redirect"],
            "state": state, "scope": self._scope(platform),
        }
        digest = hashlib.sha256(verifier.encode())
        if platform == "youtube":
            fields["code_challenge"] = base64.urlsafe_b64encode(digest.digest()).rstrip(b"=").decode()
            fields["code_challenge_method"] = "S256"
            fields["access_type"] = "offline"
            fields["prompt"] = "select_account consent"
            return _url(GOOGLE_AUTH, fields)
        if platform == "tiktok":
            fields["client_key"] = fields.pop("client_id")
            fields["code_challenge"] = digest.hexdigest()
            fields["code_challenge_method"] = "S256"
            return _url("https://www.tiktok.com/v2/auth/authorize/", fields)
        if config["instagram_login"] == "facebook":
            from instagram_facebook import authorization_url
            return authorization_url(config, state)
        fields["enable_fb_login"] = "true"
        fields["force_reauth"] = "true"
        return _url(INSTAGRAM_AUTH, fields)

    @staticmethod
    def _query_value(query, name):
        value = query.get(name, "")
        return value[0] if isinstance(value, (tuple, list)) and value else value

    def callback_platform(self, path, query, port=None):
        """Route an active system-browser callback to its initiating provider."""
        state = self._query_value(query, "state")
        if not isinstance(state, str) or not state or not (
                self._query_value(query, "code") or self._query_value(query, "error")):
            return None
        with self._db() as db:
            row = db.execute("SELECT platform FROM states WHERE id=? AND expires>?", (state, time.time())).fetchone()
        if not row:
            return None
        platform = row[0]
        redirect = urlsplit(self.info[platform]["redirect"])
        if redirect.scheme == "http" and redirect.hostname in ("127.0.0.1", "localhost"):
            if path == (redirect.path or "/") and (port is None or redirect.port == port):
                return platform
        elif redirect.scheme == "https" and path == f"{API}/callback/{platform}":
            if port is None or urlsplit(self.base_url).port == port:
                return platform
        return None

    def _authorization_callback(self, platform, query):
        state = self._query_value(query, "state")
        with self._db() as db:
            db.execute("BEGIN IMMEDIATE")
            record = db.execute(
                "SELECT verifier FROM states WHERE id=? AND platform=? AND expires>?",
                (state, platform, time.time()),
            ).fetchone()
            if record:
                db.execute("DELETE FROM states WHERE id=?", (state,))
        if not record:
            raise PublishError("Сеанс OAuth истёк. Начните подключение заново.")
        code = self._query_value(query, "code")
        if not code or self._query_value(query, "error"):
            raise PublishError("Платформа не подтвердила доступ к аккаунту.")
        config = self.info[platform]
        if platform == "instagram" and config["instagram_login"] == "facebook":
            from instagram_facebook import exchange_accounts
            accounts = []
            for profile in exchange_accounts(config, code):
                account = self._new_account(platform, profile, profile["id"], profile["label"])
                account.update(instagram_api="facebook", metrics=profile["metrics"], stats_at=_iso(time.time()),
                               profile=_public_profile(profile.get("name"), avatar=profile.get("profile_picture_url")))
                accounts.append(account)
        else:
            accounts = [self._exchange_code(platform, code, record[0])]
        with self.token_lock:
            self._save_accounts(platform, accounts)

    def _exchange_code(self, platform, code, verifier):
        config = self.info[platform]
        label = PLATFORMS[platform]
        fields = {
            "client_id": config["key"], "client_secret": config["secret"],
            "grant_type": "authorization_code", "code": code, "redirect_uri": config["redirect"],
        }
        if platform != "instagram":
            fields["code_verifier"] = verifier
        if platform == "youtube":
            _, _, token = _provider_request("POST", GOOGLE_TOKEN, label, form=fields)
            if "scope" in token and not {GOOGLE_SCOPE, GOOGLE_PROFILE}.issubset(token["scope"].split()):
                raise PublishError("Для подключения канала разрешите чтение профиля и загрузку видео в Google.")
            return self._connected_profile(platform, token)
        if platform == "tiktok":
            fields["client_key"] = fields.pop("client_id")
            _, _, token = _provider_request("POST", TIKTOK_TOKEN, label, form=fields)
            granted = set(token.get("scope", "").replace(",", " ").split())
            required = set(self._scope(platform).split(",")) - {"user.info.stats"}
            if not required.issubset(granted):
                raise PublishError("TikTok не предоставил доступ на загрузку и чтение профиля.")
            return self._connected_profile(platform, token)
        _, _, result = _provider_request("POST", INSTAGRAM_SHORT_TOKEN, label, multipart=fields)
        short = _data_object(result)
        permissions = short.get("permissions")
        if permissions and not set(INSTAGRAM_SCOPES.split(",")).issubset(set(str(permissions).replace(",", " ").split())):
            raise PublishError("Instagram не предоставил доступ к профилю и публикации Reels.")
        short_token = self._access_token(short)
        _, _, token = _provider_request("GET", _url(INSTAGRAM_GRAPH + "/access_token", {
            "grant_type": "ig_exchange_token", "client_secret": config["secret"], "access_token": short_token,
        }), label)
        return self._instagram_profile(token)

    def _instagram_profile(self, token):
        return self._connected_profile("instagram", token)

    def _profile(self, platform, account):
        token = account["access_token"]
        auth = {"Authorization": "Bearer " + token}
        error = ""
        details = {}
        if platform == "youtube":
            _, _, result = _provider_request(
                "GET",
                _url(YOUTUBE_API + "/youtube/v3/channels", {"part": "snippet,statistics", "mine": "true"}),
                "YouTube",
                headers=auth,
            )
            channels = result.get("items") or []
            if len(channels) != 1:
                raise PublishError(
                    "Выберите нужный канал YouTube в окне Google. Для другого канала добавьте аккаунт ещё раз."
                )
            source = channels[0]
            snippet = source.get("snippet") or {}
            profile_id, name = source.get("id"), snippet.get("title")
            thumbnails = snippet.get("thumbnails") or {}
            photo = (thumbnails.get("medium") or thumbnails.get("default") or thumbnails.get("high") or {}).get("url")
            identity = {}
            if GOOGLE_IDENTITY_SCOPES.intersection(account.get("scopes", [])):
                try:
                    _, _, identity = _provider_request("GET", GOOGLE_USERINFO, "Google", headers=auth)
                except PublishError:
                    pass
            details = _public_profile(identity.get("name"), identity.get("email") if identity.get("email_verified") else "",
                                      photo or identity.get("picture"))
            fields = {"followers": "subscriberCount", "views": "viewCount", "posts": "videoCount"}
            counters = source.get("statistics") or {}
            if counters.get("hiddenSubscriberCount"):
                fields.pop("followers")
        elif platform == "tiktok":
            fields = {
                "followers": "follower_count",
                "following": "following_count",
                "likes": "likes_count",
                "posts": "video_count",
            }
            metrics_allowed = "user.info.stats" in account.get("scopes", [])
            params = ["open_id", "display_name", "avatar_url"] + (list(fields.values()) if metrics_allowed else [])
            data = self._tiktok_request("/user/info/?fields=" + ",".join(params), token, method="GET")
            counters = data.get("user") or {}
            profile_id, name = counters.get("open_id"), counters.get("display_name")
            details = _public_profile(avatar=counters.get("avatar_url"))
            if not metrics_allowed:
                error = (
                    "Для счётчиков TikTok разрешите user.info.stats в приложении и повторно подключите этот профиль."
                )
        else:
            facebook = account.get("instagram_api") == "facebook"
            ident = "id" if facebook else "user_id"
            fields = {"followers": "followers_count", "following": "follows_count", "posts": "media_count"}
            path = self._instagram_url(account["id"] if facebook else "me", "facebook" if facebook else "instagram")
            _, _, result = _provider_request(
                "GET",
                _url(path, {"fields": ",".join([ident, "username", "name", "profile_picture_url", *fields.values()])}),
                "Instagram",
                headers=auth,
            )
            counters = _data_object(result)
            profile_id, name = counters.get(ident), counters.get("username")
            details = _public_profile(counters.get("name"), avatar=counters.get("profile_picture_url"))
        if not profile_id or not name:
            raise PublishError("Платформа не предоставила профиль аккаунта.", 502)
        metrics = {
            k: int(counters[v])
            for k, v in fields.items()
            if type(counters.get(v)) in (str, int) and re.fullmatch(r"[0-9]{1,22}", str(counters[v]))
        }
        return str(profile_id), str(name), metrics, error, details

    def _connected_profile(self, platform, token, api=None, account_id=None):
        account = self._new_account(platform, token, account_id or "pending", "pending")
        if api:
            account["instagram_api"] = api
        uid, name, metrics, error, profile = self._profile(platform, account)
        account.update(
            id=uid, label=name, profile=profile, metrics=metrics, stats_at=_iso(time.time()) if metrics else None,
            stats_error=error
        )
        return account

    def _update_stats(self, platform, uid):
        if not isinstance(uid, str) or not re.fullmatch(r"[a-f0-9]{32}", uid):
            raise PublishError("Выберите подключённый аккаунт.")
        account = self._account(platform, uid)
        if not account:
            raise PublishError("Аккаунт отключён.", 404)
        if account.get("source") == "zernio":
            self.zernio.sync()
            return next(row for row in self._accounts() if row["connection_id"] == uid)
        updates = {}
        try:
            account = self._refresh(platform, uid)
            profile_id, name, metrics, error, profile = self._profile(platform, account)
            if profile_id != account["id"]:
                raise PublishError("Платформа вернула другой профиль. Войдите в нужный аккаунт повторно.")
            updates.update(label=name, profile={**account.get("profile", {}), **profile},
                           stats_error=error, reauth_required=False)
            if metrics or not error:
                updates.update(metrics=metrics, stats_at=_iso(time.time()))
        except PublishError as error:
            updates["stats_error"] = str(error)
            if getattr(error, "needs_login", False) or self._expired_session(account):
                updates.update(
                    reauth_required=True, stats_error=f"Повторно подключите аккаунт {PLATFORMS[platform]}."
                )
        with self.token_lock, self._db() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(
                "SELECT data FROM accounts WHERE connection_id=? AND platform=?", (uid, platform)
            ).fetchone()
            if not row:
                raise PublishError("Аккаунт отключён.", 404)
            latest = json.loads(row[0])
            if latest["access_token"] == account["access_token"]:
                latest.update(updates)
                db.execute(
                    "UPDATE accounts SET data=? WHERE connection_id=?", (json.dumps(latest, ensure_ascii=False), uid)
                )
        for row in self._accounts():
            if row["connection_id"] == uid:
                return row
        raise PublishError("Аккаунт отключён.", 404)

    def _mark_reauth(self, platform, connection_id, error):
        digest = getattr(error, "token_digest", None)
        if not connection_id or not digest:
            return
        with self.token_lock, self._db() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(
                "SELECT data FROM accounts WHERE platform=? AND connection_id=?", (platform, connection_id)
            ).fetchone()
            if not row:
                return
            account = json.loads(row[0])
            tokens = (account["access_token"], account.get("refresh_token"))
            if any(token and hashlib.sha256(token.encode()).digest() == digest for token in tokens):
                account.update(
                    reauth_required=True, stats_error=f"Повторно подключите аккаунт {PLATFORMS[platform]}."
                )
                db.execute("UPDATE accounts SET data=? WHERE connection_id=?", (json.dumps(account), connection_id))

    def _import_instagram_token(self):
        config = self.info["instagram"]
        if config["token"]:
            return self._instagram_profile({"access_token": config["token"], "expires_in": 55 * 86400})
        token, ig_id = config["facebook_token"], config["facebook_ig_id"]
        if not token or not ig_id.isdigit():
            raise PublishError("Задайте токен Instagram или токен страницы Facebook и ID Instagram в окружении приложения.")
        return self._connected_profile("instagram", {"access_token": token, "expires_in": 55*86400}, "facebook", ig_id)

    @staticmethod
    def _access_token(result):
        token = result.get("access_token")
        if not isinstance(token, str) or not token:
            raise PublishError("Платформа не предоставила токен доступа.", 502)
        return token

    def _new_account(self, platform, token, account_id, label):
        if not account_id or not label:
            raise PublishError("В ответе платформы отсутствует профиль аккаунта.", 502)
        expires = token.get("expires_in", 3600)
        refresh_expires = token.get("refresh_expires_in", token.get("refresh_token_expires_in"))
        return {
            "id": str(account_id),
            "connection_id": uuid4().hex,
            "oauth_client": [self.info[platform]["key"], self.info[platform]["secret"]],
            "scopes": str(token.get("scope", "")).replace(",", " ").split(),
            "label": str(label),
            "mode": self.info[platform]["mode"],
            "access_token": self._access_token(token),
            "refresh_token": token.get("refresh_token", ""),
            "expires_at": time.time() + float(expires) if expires is not None else None,
            "refresh_expires_at": time.time() + float(refresh_expires) if refresh_expires is not None else None,
        }

    @staticmethod
    def _expired_session(account):
        expires = account.get("expires_at")
        refresh_expires = account.get("refresh_expires_at")
        can_renew = account.get("refresh_token") and (refresh_expires is None or refresh_expires > time.time())
        return expires is not None and expires <= time.time() and not can_renew

    def _refresh(self, platform, connection_id=None):
        with self.token_lock:
            account = self._account(platform, connection_id)
            if not account:
                if connection_id:
                    raise PublishError("Выбранный аккаунт отключён. Подключите аккаунт и создайте новое задание.")
                raise PublishError(f"Подключите аккаунт {PLATFORMS[platform]}.")
            if account.get("source") == "zernio" or account["expires_at"] is None:
                return account
            time_remaining = account["expires_at"] - time.time()
            if time_remaining > (86400 * 5 if platform == "instagram" else 180):
                return account
            if platform == "instagram":
                if time_remaining <= 0:
                    raise PublishError("Срок доступа к Instagram истёк. Подключите аккаунт заново.")
                if account.get("instagram_api") == "facebook":
                    return account
                _, _, token = _provider_request("GET", _url(INSTAGRAM_GRAPH + "/refresh_access_token", {
                    "grant_type": "ig_refresh_token", "access_token": account["access_token"],
                }), "Instagram")
            else:
                refresh_expires = account.get("refresh_expires_at")
                if not account["refresh_token"] or (refresh_expires is not None and refresh_expires <= time.time()):
                    if time_remaining > 0:
                        return account
                    raise PublishError("Срок доступа истёк. Подключите аккаунт заново.")
                config = self.info[platform]
                client = account.get("oauth_client") or [config["key"],config["secret"]]
                if client[0] == config["key"]:
                    client = [config["key"],config["secret"]]
                fields = {
                    "client_id" if platform == "youtube" else "client_key": client[0],
                    "client_secret": client[1],
                    "refresh_token": account["refresh_token"],
                    "grant_type": "refresh_token",
                }
                url = GOOGLE_TOKEN if platform == "youtube" else TIKTOK_TOKEN
                _, _, token = _provider_request("POST", url, PLATFORMS[platform], form=fields)
            account["access_token"] = self._access_token(token)
            account["refresh_token"] = token.get("refresh_token") or account["refresh_token"]
            account["expires_at"] = time.time() + float(token.get("expires_in", 3600))
            refresh_expires = token.get("refresh_expires_in", token.get("refresh_token_expires_in"))
            if refresh_expires is not None:
                account["refresh_expires_at"] = time.time() + float(refresh_expires)
            self._save_account(platform, account)
            return account

    @staticmethod
    def _redirect(handler, location):
        handler.send_response(303)
        handler.send_header("Location", location)
        handler.send_header("Cache-Control", "no-store")
        handler.send_header("Referrer-Policy", "no-referrer")
        handler.send_header("Content-Length", "0")
        handler.end_headers()

    def handle_get(self, handler, path, query):
        if path == f"{API}/accounts":
            handler.send_json({"accounts": self._accounts()})
            return True
        if path == f"{API}/jobs":
            handler.send_json({"jobs": self._jobs()})
            return True
        match = re.fullmatch(rf"{API}/(oauth|callback)/(youtube|tiktok|instagram)/?", path)
        if match:
            action, platform = match.groups()
            try:
                if action == "oauth":
                    with self.token_lock:
                        self._redirect(handler, self._authorization_url(platform))
                else:
                    with self.token_lock:
                        self._authorization_callback(platform, query)
                    self._redirect(handler, _url("/", {"publish_oauth": "connected", "platform": platform}))
            except PublishError as error:
                if action == "callback":
                    self._redirect(handler, _url("/", {"publish_oauth": "error", "message": str(error), "platform": platform}))
                else:
                    handler.send_json({"error": str(error)}, status=error.status)
            return True
        if path == f"{API}/accounts/tiktok/options":
            try:
                account = self._refresh("tiktok", self._query_value(query, "connection_id"))
                if account["mode"] != "direct":
                    raise PublishError("Для этого аккаунта используется черновик TikTok.")
                handler.send_json(self.zernio.creator_info(account) if account.get("source") == "zernio"
                                  else self._creator_info(account["access_token"]))
            except PublishError as error:
                handler.send_json({"error": str(error)}, status=error.status)
            return True
        return False

    def handle_post(self, handler, path, body):
        if not path.startswith(API + "/"):
            return False
        try:
            origin = handler.headers.get("Origin")
            local_alias = self.base_url.replace("://127.0.0.1", "://localhost", 1)
            if origin and origin not in (self.base_url, local_alias):
                raise PublishError("Откройте интерфейс студии по её адресу запуска.", 403)
            if path == f"{API}/zernio/config":
                self.zernio.configure(body)
                handler.send_json({"accounts": self._accounts()})
                return True
            if path == f"{API}/zernio/sync":
                self.zernio.sync()
                handler.send_json({"accounts": self._accounts()})
                return True
            connect = re.fullmatch(rf"{API}/zernio/authorize/(youtube|tiktok|instagram)", path)
            if connect:
                handler.send_json({"url": self.zernio.authorization(connect[1])})
                return True
            if path == f"{API}/jobs":
                if not isinstance(body, dict):
                    raise PublishError("Параметры задания должны быть объектом JSON.")
                handler.send_json({"job": self._enqueue(handler, body)}, status=201)
                return True
            if path == f"{API}/jobs/batch":
                jobs = body.get("jobs") if isinstance(body, dict) else None
                if not isinstance(jobs, list) or not 1 <= len(jobs) <= 1000 or not all(isinstance(item, dict) for item in jobs):
                    raise PublishError("Выберите от 1 до 1000 заданий.")
                handler.send_json({"jobs": self._enqueue_jobs(handler, jobs, body.get("request_id"))}, status=201)
                return True
            if path == f"{API}/schedule/preview":
                handler.send_json(schedule_preview(body))
                return True
            match = re.fullmatch(rf"{API}/jobs/([a-f0-9]{{32}})/cancel", path)
            if match:
                handler.send_json({"job": self._cancel(match[1])})
                return True
            match = re.fullmatch(rf"{API}/config/(youtube|tiktok|instagram)", path)
            if match:
                self._save_configuration(match[1], body)
                handler.send_json({"accounts": self._accounts()})
                return True
            match = re.fullmatch(rf"{API}/accounts/(youtube|tiktok|instagram)/(stats|callback)", path)
            if match:
                if not isinstance(body,dict):
                    raise PublishError("Проверьте параметры запроса.")
                platform, action = match.groups()
                if action == "stats":
                    handler.send_json({"account":self._update_stats(platform,body.get("connection_id"))})
                else:
                    raw = body.get("url")
                    if not isinstance(raw,str) or len(raw)>10000:
                        raise PublishError("Вставьте полный адрес после входа.")
                    try:
                        actual, expected = urlsplit(raw), urlsplit(self.info[platform]["redirect"])
                    except ValueError:
                        raise PublishError("Проверьте адрес возврата.") from None
                    if not expected.netloc or (actual.scheme,actual.netloc,actual.path or "/")!=(
                            expected.scheme,expected.netloc,expected.path or "/"):
                        raise PublishError("Адрес не совпадает с зарегистрированным адресом возврата.")
                    with self.token_lock:
                        self._authorization_callback(platform,parse_qs(actual.query))
                    handler.send_json({"accounts":self._accounts()})
                return True
            match = re.fullmatch(rf"{API}/accounts/(youtube|tiktok|instagram)/disconnect", path)
            if match:
                requested_account = body.get("connection_id") if isinstance(body, dict) else None
                if requested_account is not None and not isinstance(requested_account, str):
                    raise PublishError("Выберите аккаунт для отключения.")
                with self.token_lock:
                    account = self._account(match[1], requested_account)
                    if account:
                        if account.get("source") == "zernio":
                            raise PublishError("Управляйте этим подключением в кабинете Zernio.")
                        with self._db() as db:
                            db.execute("DELETE FROM accounts WHERE connection_id=?", (account["connection_id"],))
                            db.execute("DELETE FROM states WHERE platform=?", (match[1],))
                handler.send_json({"accounts": self._accounts()})
                return True
            if path == f"{API}/accounts/instagram/connect-token":
                account = self._import_instagram_token()
                with self.token_lock:
                    self._save_account("instagram", account)
                handler.send_json({"accounts": self._accounts()})
                return True
        except PublishError as error:
            handler.send_json({"error": str(error)}, status=error.status)
            return True
        return False

    def _enqueue(self, handler, body):
        return self._enqueue_jobs(handler, [body], body.get("request_id"))[0]

    def _receipt_jobs(self, db, request_id, signature):
        row = db.execute("SELECT signature,job_ids FROM publish_receipts WHERE request_id=?", (request_id,)).fetchone()
        if not row:
            return None
        if row[0] != signature:
            raise PublishError("Состав отправки изменился. Создайте новую отправку.", 409)
        jobs = db.execute("""SELECT j.data FROM json_each(?) r JOIN jobs j ON j.id=r.value
                             ORDER BY r.key""", (row[1],))
        return [self._public_job(json.loads(data)) for data, in jobs]

    def _enqueue_jobs(self, handler, bodies, request_id=None):
        if request_id is not None:
            if not isinstance(request_id, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{8,80}", request_id):
                raise PublishError("Некорректный идентификатор отправки.")
            signature = hashlib.sha256(json.dumps(bodies, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
            with self._db() as db:
                replay = self._receipt_jobs(db, request_id, signature)
                if replay is not None:
                    return replay
            targets = set()
            for item in bodies:
                account = item.get("connection_id")
                if not isinstance(account, str) or not account:
                    raise PublishError("Выберите аккаунт для каждого задания.")
                target = (account, item.get("file_id"), item.get("scheduled_at") or "")
                if not all(isinstance(value, str) for value in target):
                    raise PublishError("Проверьте выбранный файл и время отправки.")
                if target in targets:
                    raise PublishError("В списке дважды выбраны один ролик, аккаунт и время.")
                targets.add(target)
        tiktok_profiles = {}
        jobs = [self._prepare_job(handler, body, tiktok_profiles) for body in bodies]
        with self._db() as db:
            db.execute("BEGIN IMMEDIATE")
            if request_id is not None:
                replay = self._receipt_jobs(db, request_id, signature)
                if replay is not None:
                    return replay
                db.execute("INSERT INTO publish_receipts VALUES(?,?,?)",
                           (request_id, signature, json.dumps([job["id"] for job, _ in jobs])))
            db.executemany(
                "INSERT INTO jobs(id,state,due,next_attempt,data) VALUES (?,?,?,?,?)",
                [(job["id"], job["status"], scheduled,
                  time.time() if job.get("youtube_schedule_requested") or
                  (job.get("source") == "zernio" and job["platform"] != "youtube") else scheduled,
                  json.dumps(job, ensure_ascii=False))
                 for job, scheduled in jobs],
            )
        self.wake.set()
        return [self._public_job(job) for job, _ in jobs]

    def _prepare_job(self, handler, body, tiktok_profiles):
        platform = body.get("platform")
        if not isinstance(platform, str) or platform not in PLATFORMS:
            raise PublishError("Выберите платформу.")
        if body.get("consent") is not True:
            raise PublishError("Подтвердите отправку выбранного видео на эту платформу.")
        file_id = body.get("file_id")
        if not isinstance(file_id, str) or not file_id:
            raise PublishError("Выберите готовый экспорт MP4.")
        try:
            path = Path(handler.video_path(file_id)).resolve(strict=True)
        except (FileNotFoundError, KeyError, TypeError, OSError, ValueError):
            raise PublishError("Готовый экспорт MP4 не найден.", 404) from None
        if path.suffix.lower() != ".mp4" or not path.is_file() or path.stat().st_size < 1:
            raise PublishError("Выберите готовый экспорт MP4.")
        connection_id = body.get("connection_id")
        if connection_id is not None and (not isinstance(connection_id, str) or not connection_id):
            raise PublishError("Выберите действующий аккаунт платформы.")
        if connection_id is None:
            with self._db() as db:
                count = db.execute("SELECT COUNT(*) FROM accounts WHERE platform=?", (platform,)).fetchone()[0]
            if count > 1:
                raise PublishError(f"Подключено несколько аккаунтов {PLATFORMS[platform]}. Выберите получателя.")
        account = self._account(platform, connection_id)
        if not account:
            raise PublishError(f"Подключите выбранный аккаунт {PLATFORMS[platform]}.", 409)
        if account.get("reauth_required") or self._expired_session(account):
            raise PublishError(f"Войдите повторно в аккаунт {account['label']} ({PLATFORMS[platform]}).", 409)
        title = body.get("title") or ""
        caption = body.get("caption") or ""
        privacy = body.get("privacy") or ""
        if not all(isinstance(value, str) for value in (title, caption, privacy)):
            raise PublishError("Название, подпись и видимость должны быть строками.")
        if platform == "youtube":
            if not title.strip() or len(title) > 100 or "<" in title or ">" in title:
                raise PublishError("Введите заголовок YouTube до 100 символов, без знаков < и >.")
            if len(caption.encode("utf-8")) > 5000 or "<" in caption or ">" in caption:
                raise PublishError("Описание YouTube должно быть до 5000 байт, без знаков < и >.")
            privacy = privacy or "private"
            if privacy not in ("public", "unlisted", "private"):
                raise PublishError("Выберите действительную видимость YouTube.")
        if platform != "youtube" and len(caption.encode("utf-16-le")) // 2 > 2200:
            raise PublishError("Подпись слишком длинная. Сократите её до 2200 символов.")
        video_url = _public_video_url(body["video_url"]) if platform == "instagram" and body.get("video_url") else ""
        source_kind = account.get("source", "direct")
        cover_jpeg = body.get("cover_jpeg")
        if cover_jpeg is not None:
            if platform != "youtube" or source_kind != "direct" or not isinstance(cover_jpeg, str) or len(cover_jpeg) > 510_000:
                raise PublishError("Не удалось принять JPEG обложки YouTube.")
            try:
                jpeg = base64.b64decode(cover_jpeg, validate=True)
                if not jpeg.startswith(b"\xff\xd8\xff") or not jpeg.endswith(b"\xff\xd9"):
                    raise ValueError
            except ValueError:
                raise PublishError("Обложка YouTube должна быть изображением JPEG.") from None
        if platform == "instagram" and source_kind != "zernio" and account.get("instagram_api") != "facebook" and not video_url:
            raise PublishError("Для Instagram Login укажите публичную HTTPS-ссылку на экспорт MP4.")
        flags = {
            field: body.get(field) is True for field in
            ("allow_comment", "allow_duet", "allow_stitch", "brand_organic", "brand_content", "is_aigc",
             "made_for_kids", "contains_synthetic_media")
        }
        if platform == "youtube" and source_kind == "direct" and body.get("paid_product_placement") is True:
            flags["paid_product_placement"] = True
        cover_midpoint = body.get("cover_midpoint") is True
        cover_ms = None
        if platform == "tiktok" and account["mode"] == "direct":
            if body.get("content_preview_confirmed") is not True:
                raise PublishError("Подтвердите предпросмотр этого ролика для TikTok.")
            if not caption:
                caption = title
            if len(caption.encode("utf-16-le")) // 2 > 2200:
                raise PublishError("Подпись TikTok должна быть до 2200 символов.")
            profile_key = account["connection_id"]
            if profile_key not in tiktok_profiles:
                current = self._refresh(platform, profile_key)
                tiktok_profiles[profile_key] = (self.zernio.creator_info(current) if source_kind == "zernio"
                                                else self._creator_info(current["access_token"]))
            duration = self._validate_tiktok_post(tiktok_profiles[profile_key], path, privacy, flags)
            if cover_midpoint:
                cover_ms = int(duration * 500)
        if platform == "instagram" and cover_midpoint:
            duration = _video_duration(path)
            if not math.isfinite(duration) or duration <= 0:
                raise PublishError("Не удалось выбрать кадр обложки Reels.")
            cover_ms = int(duration * 500)
        source = path.stat()
        if source.st_size > (4000 * MIB if platform == "tiktok" else 256 * 1024 * MIB):
            raise PublishError("Размер ролика превышает лимит платформы.")
        if source_kind == "zernio" and platform == "instagram" and source.st_size > 300 * MIB:
            raise PublishError("Для Reels через Zernio выберите MP4 размером до 300 МБ.")
        if source_kind == "zernio" and source.st_size > 5 * 1024 ** 3:
            raise PublishError("Для отправки через Zernio выберите MP4 размером до 5 ГБ.")
        scheduled = _schedule(body.get("scheduled_at"))
        now = time.time()
        job = {
            "id": uuid4().hex, "platform": platform, "file_id": file_id, "path": str(path),
            "title": title, "caption": caption, "privacy": privacy, "mode": account["mode"],
            "account": account["label"], "connection_id": account["connection_id"], "video_url": video_url,
            "flags": flags, "status": "queued", "error": "", "created_at": _iso(now),
            "scheduled_at": _iso(scheduled), "remote_id": "", "url": "",
            "source": source_kind,
            "cover_ms": cover_ms,
            "source_stat": [source.st_dev, source.st_ino, source.st_size, source.st_mtime_ns],
        }
        if cover_jpeg is not None:
            job["cover_jpeg"] = cover_jpeg
        if platform == "youtube" and source_kind == "direct" and privacy == "public" and scheduled > now:
            job["youtube_schedule_requested"] = True
        return job, scheduled

    @staticmethod
    def _public_job(job):
        fields = ("id", "platform", "file_id", "title", "caption", "mode", "privacy", "account",
                  "status", "error", "created_at", "scheduled_at", "remote_id", "url", "connection_id")
        return {**{field: job[field] for field in fields}, "source": job.get("source", "direct"),
                "server_schedule": job.get("server_schedule", "")}

    def _jobs(self):
        with self._db() as db:
            rows = db.execute("SELECT data FROM jobs ORDER BY rowid DESC LIMIT 200").fetchall()
        return [self._public_job(json.loads(row[0])) for row in rows]

    def _cancel(self, job_id):
        with self._db() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT data FROM jobs WHERE id=? AND state IN ('queued','scheduled')", (job_id,)).fetchone()
            if not row:
                raise PublishError("Задание уже обрабатывается или завершено.", 409)
            job = json.loads(row[0])
            if job["status"] == "scheduled":
                if job.get("server_schedule") == "youtube":
                    raise PublishError("Отмените расписание ролика в YouTube Studio.", 409)
                self.zernio.cancel(job["remote_id"])
            job["status"] = "cancelled"
            db.execute("UPDATE jobs SET state=?,data=? WHERE id=?", (
                job["status"], json.dumps(job, ensure_ascii=False), job_id,
            ))
        return self._public_job(job)

    def start(self):
        if self.worker and self.worker.is_alive():
            return
        self.stopped.clear()
        self.worker = threading.Thread(target=self._work, name="shorts-publisher", daemon=True)
        self.worker.start()

    def close(self):
        self.stopped.set()
        self.wake.set()

    def _claim(self, busy_accounts=()):
        now = time.time()
        exclude = ""
        params = [now]
        if busy_accounts:
            placeholders = ",".join("?" for _ in busy_accounts)
            exclude = f" AND COALESCE(json_extract(data,'$.connection_id'),'') NOT IN ({placeholders})"
            params.extend(busy_accounts)
        with self._db() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(
                """SELECT data FROM jobs WHERE state IN ('queued','uploading','processing','scheduled')
                   AND next_attempt<=?""" + exclude + " ORDER BY next_attempt,due,rowid LIMIT 1", params,
            ).fetchone()
            if not row:
                return None
            job = json.loads(row[0])
            job["status"] = "processing" if job.get("received") else "uploading"
            db.execute("UPDATE jobs SET state=?,next_attempt=?,data=? WHERE id=?", (
                job["status"], now + 3600, json.dumps(job, ensure_ascii=False), job["id"],
            ))
            return job

    def _store(self, job, delay=None):
        next_attempt = time.time() + (delay if delay is not None else 3600)
        with self._db() as db:
            db.execute("UPDATE jobs SET state=?,next_attempt=?,data=? WHERE id=?", (
                job["status"], next_attempt, json.dumps(job, ensure_ascii=False), job["id"],
            ))

    def _work(self):
        # A separate SQLite file provides a cross-process lock without blocking
        # ordinary writes to queue.sqlite3. The OS releases it on process exit.
        active = {}
        with closing(sqlite3.connect(self.db_path.with_name("worker.sqlite3"), timeout=0.5)) as lease:
            while not self.stopped.is_set():
                try:
                    lease.execute("BEGIN IMMEDIATE")
                    break
                except sqlite3.OperationalError as error:
                    if error.sqlite_errorcode not in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED):
                        raise
            if self.stopped.is_set():
                return
            with self._db() as db:
                db.execute("UPDATE jobs SET next_attempt=? WHERE state IN ('uploading','processing') AND next_attempt>?",
                           (time.time(), time.time() + 600))
            try:
                while not self.stopped.is_set():
                    self.wake.clear()
                    active = {key: worker for key, worker in active.items() if worker.is_alive()}
                    job = self._claim(active) if len(active) < 4 else None
                    if job is None:
                        self.wake.wait(2)
                        continue
                    worker = threading.Thread(target=self._process_job, args=(job,), daemon=True,
                                              name="publish-" + job["platform"])
                    active[job.get("connection_id") or ""] = worker
                    worker.start()
            finally:
                for worker in active.values():
                    worker.join()

    def _process_job(self, job):
        try:
            self._deliver(job)
            job["error"] = job.pop("remote_error", "") or job.get("cover_warning", "")
            job["attempts"] = 0
            if job["status"] == "scheduled":
                self._store(job, delay=max(15, min(1800, _schedule(job["scheduled_at"]) - time.time())))
            elif job["status"] == "processing":
                self._store(job, delay=60 if job["platform"] == "instagram" else 15)
            else:
                self._store(job)
        except PublishError as error:
            job["error"] = str(error)
            job["attempts"] = job.get("attempts", 0) + 1
            if getattr(error, "needs_login", False) and job.get("source") != "zernio":
                self._mark_reauth(job["platform"], job.get("connection_id"), error)
            if error.retry and job["attempts"] <= 5:
                self._store(job, delay=min(300, 2 ** job["attempts"] * 5))
            else:
                job["status"] = "failed"
                self._store(job)
        except (OSError, ValueError, KeyError, TypeError):
            job["status"] = "failed"
            job["error"] = "Не удалось обработать файл или ответ платформы."
            self._store(job)
        finally:
            self.wake.set()

    def _deliver(self, job):
        platform = job["platform"]
        connection = job.get("connection_id")
        if not connection:
            raise PublishError("В задании отсутствует получатель. Выберите аккаунт и создайте отправку заново.")
        path = Path(job["path"])
        if job.get("source") == "zernio" and job["remote_id"]:
            self.zernio.deliver(job, None, path)
            return
        account = self._refresh(platform, connection)
        if account["mode"] != job["mode"]:
            raise PublishError("Режим подключения изменился. Создайте отправку с текущими настройками.")
        if not job.get("received"):
            if not path.is_file():
                raise PublishError("Файл экспорта перемещён или удалён.")
            source = path.stat()
            if job.get("source_stat") != [source.st_dev, source.st_ino, source.st_size, source.st_mtime_ns]:
                raise PublishError("Файл экспорта изменился после создания задания.")
        if job.get("source") == "zernio":
            if account.get("source") != "zernio" or account.get("reauth_required"):
                raise PublishError("Повторно подключите аккаунт в Zernio.")
            self.zernio.deliver(job, account, path)
        elif platform == "youtube":
            self._youtube_upload(job, account, path)
        elif platform == "tiktok":
            self._tiktok_upload(job, account, path)
        else:
            self._instagram_publish(job, account, path)

    def _youtube_upload(self, job, account, path):
        token = {"Authorization": f"Bearer {account['access_token']}"}
        if job.get("remote_id") and job.get("youtube_publish_at"):
            self._youtube_scheduled(job, token)
            return
        if job.get("remote_id") and job.get("cover_jpeg"):
            self._youtube_cover(job, token)
            return
        size = path.stat().st_size
        if not job.get("upload_url"):
            payload = {
                "snippet": {"title": job["title"], "description": job["caption"], "categoryId": "22"},
                "status": {
                    "privacyStatus": job["privacy"],
                    "selfDeclaredMadeForKids": job["flags"]["made_for_kids"],
                    "containsSyntheticMedia": job["flags"]["contains_synthetic_media"],
                },
            }
            parts = "snippet,status"
            if job["flags"].get("paid_product_placement"):
                payload["paidProductPlacementDetails"] = {"hasPaidProductPlacement": True}
                parts += ",paidProductPlacementDetails"
            if job.get("youtube_schedule_requested") and _schedule(job["scheduled_at"]) > time.time():
                job["youtube_publish_at"] = job["scheduled_at"]
                payload["status"].update(privacyStatus="private", publishAt=job["youtube_publish_at"])
            else:
                job.pop("youtube_publish_at", None)
            _, response_headers, _ = _provider_request(
                "POST", _url(YOUTUBE_UPLOAD, {"uploadType": "resumable", "part": parts}), "YouTube",
                headers={**token, "X-Upload-Content-Type": "video/mp4", "X-Upload-Content-Length": str(size)},
                payload=payload,
            )
            job["upload_url"] = _trusted_upload(response_headers.get("Location"), {"www.googleapis.com"})
            job["upload_size"] = size
            self._store(job)
            offset = 0
        else:
            if job["upload_size"] != size:
                raise PublishError("Файл экспорта изменился после начала загрузки.")
            code, headers, result = _provider_request(
                "PUT", job["upload_url"], "YouTube",
                headers={**token, "Content-Length": "0", "Content-Range": f"bytes */{size}"},
                data=b"", accepted=(308, 404, 410),
            )
            if code in (404, 410):
                raise PublishError("Сеанс загрузки YouTube истёк. Проверьте канал перед повторной отправкой.")
            if code != 308:
                self._youtube_completed(job, result)
                return
            byte_range = re.fullmatch(r"bytes=0-([0-9]+)", headers.get("Range", ""))
            offset = int(byte_range[1]) + 1 if byte_range else 0
        if offset >= size:
            raise PublishError("YouTube ещё не подтвердил загрузку.", 502, retry=True)
        with path.open("rb") as stream:
            stream.seek(offset)
            length = size - offset
            code, _, result = _provider_request(
                "PUT", job["upload_url"], "YouTube",
                headers={
                    **token, "Content-Type": "video/mp4", "Content-Length": str(length),
                    "Content-Range": f"bytes {offset}-{size - 1}/{size}",
                },
                data=stream, accepted=(308,),
            )
        if code == 308:
            raise PublishError("YouTube принял часть файла. Загрузка продолжится.", 502, retry=True)
        self._youtube_completed(job, result)

    @staticmethod
    def _youtube_completed(job, result):
        video = result.get("id", "")
        if not isinstance(video, str) or not re.fullmatch(r"[A-Za-z0-9_-]{8,40}", video):
            raise PublishError("YouTube не вернул ID ролика. Проверьте канал перед повторной отправкой.")
        status = result.get("status") or {}
        privacy = status.get("privacyStatus")
        if not job.get("youtube_publish_at") and privacy in ("public", "unlisted", "private"):
            job["privacy"] = privacy
        job.update(status="published", remote_id=video, url=f"https://www.youtube.com/shorts/{video}")
        if job.get("cover_jpeg") or job.get("youtube_publish_at"):
            job.update(status="processing", received=True, submitted_at=time.time())
        if job.get("youtube_publish_at") and privacy == "private" and status.get("publishAt"):
            try:
                scheduled = _schedule(status["publishAt"])
            except PublishError:
                return
            job.update(server_schedule="youtube", scheduled_at=_iso(scheduled))
            if not job.get("cover_jpeg"):
                job["status"] = "scheduled"

    @staticmethod
    def _youtube_scheduled(job, token):
        video = job["remote_id"]
        parts = "status,processingDetails" if job.get("cover_jpeg") else "status"
        _, _, result = _provider_request(
            "GET", _url(YOUTUBE_API + "/youtube/v3/videos", {"id": video, "part": parts}),
            "YouTube", headers=token,
        )
        item = next((row for row in result.get("items", []) if row.get("id") == video), {})
        status = item.get("status") or {}
        privacy = status.get("privacyStatus")
        if status.get("uploadStatus") in ("failed", "rejected", "deleted"):
            raise PublishError("YouTube не обработал запланированный ролик.")
        scheduled = None
        if privacy == "private" and status.get("publishAt"):
            try:
                scheduled = _schedule(status["publishAt"])
            except PublishError:
                pass
        if scheduled is not None:
            job.update(server_schedule="youtube", scheduled_at=_iso(scheduled))
        if job.get("cover_jpeg"):
            processing = (item.get("processingDetails") or {}).get("processingStatus") or ""
            Publisher._youtube_cover(job, token, processing)
            if job["status"] == "failed":
                return
        if privacy == "public":
            job.update(privacy="public", status="processing" if job.get("cover_jpeg") else "published")
        elif scheduled is not None:
            if time.time() > scheduled + 3600:
                raise PublishError("YouTube не выпустил ролик через час после назначенного времени. Проверьте YouTube Studio.")
            job["status"] = "processing" if job.get("cover_jpeg") else "scheduled"
        elif job.get("server_schedule") == "youtube" and privacy == "private":
            job.update(status="cancelled", remote_error="Расписание снято в YouTube Studio.")
            job.pop("cover_jpeg", None)
        elif time.time() - job["submitted_at"] >= 3600:
            raise PublishError("YouTube принял файл, но не подтвердил расписание. Проверьте YouTube Studio.")
        else:
            job["status"] = "processing"

    @staticmethod
    def _youtube_cover(job, token, processing=None):
        video = job["remote_id"]
        try:
            if processing is None:
                _, _, result = _provider_request(
                    "GET", _url(YOUTUBE_API + "/youtube/v3/videos", {"id": video, "part": "processingDetails"}),
                    "YouTube", headers=token,
                )
                item = next((row for row in result.get("items", []) if row.get("id") == video), {})
                processing = (item.get("processingDetails") or {}).get("processingStatus")
            if processing in ("terminated", "failed"):
                job.update(status="failed", remote_error="YouTube не завершил обработку видео.")
                job.pop("cover_jpeg", None)
                return
            if processing != "succeeded":
                if time.time() - job["submitted_at"] < 3600:
                    return
                raise PublishError("YouTube не подтвердил обработку для обложки за час.")
            _provider_request(
                "POST", _url(YOUTUBE_API + "/upload/youtube/v3/thumbnails/set", {"videoId": video, "uploadType": "media"}),
                "YouTube", headers={**token, "Content-Type": "image/jpeg"}, data=base64.b64decode(job["cover_jpeg"]),
            )
        except PublishError as error:
            if error.retry and time.time() - job["submitted_at"] < 3600:
                job.update(remote_error=str(error))
                return
            job["cover_warning"] = f"Видео загружено. Обложка не установлена. {error}"
        job.update(status="published")
        job.pop("cover_jpeg", None)

    @staticmethod
    def _tiktok_request(endpoint, token, payload=None, method="POST"):
        _, _, reply = _provider_request(
            method, TIKTOK_API + endpoint, "TikTok",
            headers={"Authorization": f"Bearer {token}"}, payload=payload,
        )
        return _data_object(reply)

    def _creator_info(self, token):
        data = self._tiktok_request("/post/publish/creator_info/query/", token, {})
        if not data.get("creator_nickname") or not data.get("privacy_level_options"):
            raise PublishError("TikTok сейчас не разрешает отправку видео для этого аккаунта.")
        return data

    def _validate_tiktok_post(self, profile, path, privacy, flags):
        if privacy not in profile.get("privacy_level_options", []):
            raise PublishError("Выберите доступную видимость TikTok.")
        if flags["brand_content"] and privacy not in ("PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS"):
            raise PublishError("Партнёрский контент TikTok доступен только всем или друзьям.")
        for permission in ("comment", "duet", "stitch"):
            if profile.get(f"{permission}_disabled") and flags[f"allow_{permission}"]:
                raise PublishError("Настройки TikTok изменились. Проверьте доступные взаимодействия.")
        duration = _video_duration(path)
        limit = profile.get("max_video_post_duration_sec")
        if not limit or not 0 < duration <= float(limit):
            raise PublishError(f"Длительность ролика превышает лимит аккаунта TikTok ({limit or 0} сек.).")
        return duration

    def _tiktok_status(self, job, account):
        info = self._tiktok_request("/post/publish/status/fetch/", account["access_token"], {"publish_id": job["remote_id"]})
        status = info.get("status")
        if status == "FAILED":
            reason = _safe_code(info.get("fail_reason", ""))
            raise PublishError(f"TikTok отклонил ролик{f' ({reason})' if reason else ''}.")
        if status == "SEND_TO_USER_INBOX":
            job.update(status="draft", received=True)
        if status == "PUBLISH_COMPLETE":
            job.update(status="published", received=True)
            public_ids = info.get("publicaly_available_post_id") or info.get("publicly_available_post_id") or []
            creator = job.get("creator_username", "")
            if public_ids and re.fullmatch(r"[A-Za-z0-9_.]+", creator) and str(public_ids[0]).isdigit():
                job["url"] = f"https://www.tiktok.com/@{creator}/video/{public_ids[0]}"
        return info

    @staticmethod
    def _chunk_size(size):
        return size if size <= 64 * MIB else 16 * MIB

    def _tiktok_upload(self, job, account, path):
        token = account["access_token"]
        if job.get("received"):
            if time.time() - job["submitted_at"] > 24 * 3600:
                raise PublishError("TikTok не подтвердил результат за сутки. Проверьте аккаунт перед повторной отправкой.")
            self._tiktok_status(job, account)
            return
        size = path.stat().st_size
        chunk_size = self._chunk_size(size)
        chunks = size // chunk_size
        offset = 0
        if not job["remote_id"]:
            source = {"source": "FILE_UPLOAD", "video_size": size, "chunk_size": chunk_size, "total_chunk_count": chunks}
            endpoint = "/post/publish/inbox/video/init/"
            body = {"source_info": source}
            if job["mode"] == "direct":
                profile = self._creator_info(token)
                self._validate_tiktok_post(profile, path, job["privacy"], job["flags"])
                job["creator_username"] = profile.get("creator_username", "")
                endpoint = "/post/publish/video/init/"
                body["post_info"] = {
                    "title": job["caption"],
                    "privacy_level": job["privacy"],
                    "disable_comment": not job["flags"]["allow_comment"],
                    "disable_stitch": not job["flags"]["allow_stitch"],
                    "disable_duet": not job["flags"]["allow_duet"],
                    "brand_organic_toggle": job["flags"]["brand_organic"],
                    "brand_content_toggle": job["flags"]["brand_content"],
                    "is_aigc": job["flags"]["is_aigc"],
                }
                if job.get("cover_ms") is not None:
                    body["post_info"]["video_cover_timestamp_ms"] = job["cover_ms"]
            data = self._tiktok_request(endpoint, token, body)
            publish_id = data.get("publish_id")
            if not publish_id:
                raise PublishError("TikTok не предоставил ID загрузки.", 502)
            job["upload_url"] = _trusted_upload(data.get("upload_url"), {"open-upload.tiktokapis.com"}, (".tiktokapis.com",))
            job.update(remote_id=publish_id, upload_size=size, submitted_at=time.time())
            self._store(job)
        else:
            if job["upload_size"] != size:
                raise PublishError("Файл экспорта изменился после начала загрузки.")
            info = self._tiktok_status(job, account)
            if job.get("received"):
                return
            uploaded = int(info.get("uploaded_bytes", 0))
            offset = max(uploaded, job.get("upload_offset", 0))
            if offset < size and offset % chunk_size:
                raise PublishError("TikTok не подтвердил границу загруженной части.", 502, retry=True)
        with path.open("rb") as stream:
            stream.seek(offset)
            while offset < size:
                chunk_number = offset // chunk_size + 1
                length = size - offset if chunk_number == chunks else chunk_size
                data = stream.read(length)
                if len(data) != length:
                    raise PublishError("Файл экспорта изменился во время загрузки.")
                _provider_request(
                    "PUT", job["upload_url"], "TikTok",
                    headers={
                        "Content-Type": "video/mp4", "Content-Length": str(length),
                        "Content-Range": f"bytes {offset}-{offset + length - 1}/{size}",
                    },
                    data=data,
                )
                offset += length
                job["upload_offset"] = offset
                self._store(job)
        job.update(received=True, status="processing")
        self._tiktok_status(job, account)

    def _instagram_url(self, path, api="instagram"):
        graph = FACEBOOK_GRAPH if api == "facebook" else INSTAGRAM_GRAPH
        return f"{graph}/{self.info['instagram']['version']}/{path}"

    def _instagram_publish(self, job, account, path):
        access_token = account["access_token"]
        auth = {"Authorization": f"Bearer {access_token}"}
        ig_id = account["id"]
        api = account.get("instagram_api", "instagram")
        if not ig_id.isdigit():
            raise PublishError("Instagram не вернул ID профессионального аккаунта.")
        if api != "facebook" and not job["video_url"]:
            raise PublishError("Для отправки локального MP4 подключите этот профиль через Facebook "
                               "и назначьте отправку ещё раз.")
        if not job["remote_id"]:
            payload = {"media_type": "REELS", "caption": job["caption"]}
            if job.get("cover_ms") is not None:
                payload["thumb_offset"] = str(job["cover_ms"])
            if job["video_url"]:
                payload["video_url"] = job["video_url"]
            else:
                payload["upload_type"] = "resumable"
            _, _, result = _provider_request(
                "POST", self._instagram_url(f"{ig_id}/media", api), "Instagram",
                headers=auth, payload=payload,
            )
            container = str(result.get("id", ""))
            if not container.isdigit():
                raise PublishError("Instagram не предоставил ID контейнера.", 502)
            job.update(remote_id=container, submitted_at=time.time(), received=bool(job["video_url"]))
            if not job["video_url"]:
                upload = result.get("uri") or f"{INSTAGRAM_UPLOAD}/ig-api-upload/{self.info['instagram']['version']}/{container}"
                job["upload_url"] = _trusted_upload(upload, {"rupload.facebook.com"})
            self._store(job)
        container = job["remote_id"]
        status = ""
        if job.get("received") or job.get("transfer_started"):
            _, _, check = _provider_request(
                "GET", _url(self._instagram_url(container, api), {"fields": "status_code"}), "Instagram", headers=auth,
            )
            status = check.get("status_code", "")
            if status == "PUBLISHED":
                job.update(status="published", received=True)
                return
            if status in ("EXPIRED", "ERROR"):
                raise PublishError(f"Instagram завершил обработку с ошибкой ({status}).")
        if not job.get("received") and status not in ("IN_PROGRESS", "FINISHED"):
            size = path.stat().st_size
            job["transfer_started"] = True
            self._store(job)
            with path.open("rb") as stream:
                _, _, result = _provider_request(
                    "POST", job["upload_url"], "Instagram",
                    headers={
                        "Authorization": f"OAuth {access_token}", "offset": "0", "file_size": str(size),
                        "Content-Type": "application/octet-stream", "Content-Length": str(size),
                    },
                    data=stream,
                )
            if result.get("success") not in (True, "true"):
                raise PublishError("Instagram не подтвердил загрузку файла.", 502)
        job.update(received=True, status="processing")
        if status != "FINISHED":
            if time.time() - job["submitted_at"] > 6 * 60:
                raise PublishError("Instagram не подтвердил обработку. Проверьте аккаунт перед повторной отправкой.")
            return
        self._store(job)
        _, _, result = _provider_request(
            "POST", self._instagram_url(f"{ig_id}/media_publish", api), "Instagram",
            headers=auth, payload={"creation_id": container},
        )
        media_id = str(result.get("id", ""))
        if not media_id.isdigit():
            raise PublishError("Instagram не вернул ID публикации. Проверьте аккаунт перед повторной отправкой.")
        job.update(status="published", remote_id=media_id)
        try:
            _, _, info = _provider_request(
                "GET", _url(self._instagram_url(media_id, api), {"fields": "permalink"}), "Instagram", headers=auth,
            )
        except PublishError:
            return
        permalink = info.get("permalink", "")
        if isinstance(permalink, str) and re.fullmatch(r"https://(?:www\.)?instagram\.com/(?:reels?|p)/[A-Za-z0-9_-]+/?", permalink):
            job["url"] = permalink
