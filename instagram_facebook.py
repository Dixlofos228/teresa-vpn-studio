"""Connect Instagram professional profiles through Facebook Login for Business."""

import re
from urllib.parse import urlencode

import publish


PERMISSIONS = ("pages_show_list", "pages_read_engagement", "instagram_basic", "instagram_content_publish")
PUBLISH_TASKS = {"CREATE_CONTENT", "MANAGE", "PROFILE_PLUS_CREATE_CONTENT", "PROFILE_PLUS_MANAGE",
                 "PROFILE_PLUS_FULL_CONTROL"}
METRICS = {"followers": "followers_count", "following": "follows_count", "posts": "media_count"}


def authorization_url(config, state):
    fields = {"client_id": config["key"], "redirect_uri": config["redirect"], "state": state,
              "response_type": "code"}
    if config.get("facebook_config_id"):
        fields["config_id"] = config["facebook_config_id"]
    else:
        fields["scope"] = ",".join(PERMISSIONS)
    return f"https://www.facebook.com/{config['version']}/dialog/oauth?{urlencode(fields)}"


def _get(endpoint, params, token=None):
    headers = {"Authorization": "Bearer " + token} if token else {}
    _, _, data = publish._provider_request("GET", endpoint + "?" + urlencode(params), "Meta", headers=headers)
    return data


def _collection(endpoint, fields, token):
    params = {"fields": fields, "limit": 100}
    used = set()
    while True:
        response = _get(endpoint, params, token)
        rows = response.get("data")
        if not isinstance(rows, list):
            raise publish.PublishError("Meta не вернула запрошенный список.", 502)
        yield from (row for row in rows if isinstance(row, dict))
        paging = response.get("paging") or {}
        if not paging.get("next"):
            return
        # Keep the bearer on the configured Graph endpoint even when a next-page URL includes a token.
        cursor = (paging.get("cursors") or {}).get("after")
        if not isinstance(cursor, str) or not cursor or cursor in used:
            raise publish.PublishError("Meta не подтвердила следующую страницу результатов.", 502)
        used.add(cursor)
        params["after"] = cursor


def _token(response):
    token = response.get("access_token")
    if not isinstance(token, str) or not token:
        raise publish.PublishError("Meta не предоставила токен доступа.", 502)
    return token


def exchange_accounts(config, code):
    graph = f"{publish.FACEBOOK_GRAPH}/{config['version']}"
    credentials = {"client_id": config["key"], "client_secret": config["secret"]}
    token_endpoint = graph + "/oauth/access_token"
    short = _token(_get(token_endpoint, {**credentials, "code": code, "redirect_uri": config["redirect"]}))
    long_user_token = _token(_get(token_endpoint, {
        **credentials, "grant_type": "fb_exchange_token", "fb_exchange_token": short,
    }))
    granted = {row.get("permission") for row in _collection(
        graph + "/me/permissions", "permission,status", long_user_token) if row.get("status") == "granted"}
    missing = sorted(set(PERMISSIONS) - granted)
    if missing:
        raise publish.PublishError("Для подключения Instagram разрешите в Meta: " + ", ".join(missing) + ".")

    accounts = {}
    pages = _collection(graph + "/me/accounts", "id,tasks,access_token,instagram_business_account", long_user_token)
    for page in pages:
        ig_id = str((page.get("instagram_business_account") or {}).get("id", ""))
        if not ig_id.isdigit() or ig_id in accounts or not PUBLISH_TASKS.intersection(page.get("tasks") or []):
            continue
        page_token = _token(page)
        profile = _get(f"{graph}/{ig_id}",
                       {"fields": ",".join(["id", "username", "name", "profile_picture_url", *METRICS.values()])},
                       page_token)
        if str(profile.get("id")) != ig_id or not isinstance(profile.get("username"), str) or not profile["username"]:
            raise publish.PublishError("Meta не подтвердила профиль Instagram для выбранной страницы.", 502)
        metrics = {key: int(profile[field]) for key, field in METRICS.items()
                   if re.fullmatch(r"[0-9]{1,22}", str(profile.get(field, "")))}
        # A page token obtained from a long-lived user token has no fixed expiry. Meta can still revoke it.
        accounts[ig_id] = {"id": ig_id, "label": profile["username"], "metrics": metrics,
                           "name": profile.get("name"), "profile_picture_url": profile.get("profile_picture_url"),
                           "access_token": page_token, "expires_in": None, "scope": ",".join(PERMISSIONS)}
    if not accounts:
        raise publish.PublishError("Выберите в Facebook страницу с правом публикации и связанным "
                                   "профессиональным аккаунтом Instagram (бизнес или автор).")
    return list(accounts.values())
