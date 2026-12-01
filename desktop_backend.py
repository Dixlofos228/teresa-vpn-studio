"""Private JSON-line bridge between the desktop process and the studio engine."""

import argparse
from html import escape
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import logging
import mimetypes
import os
from pathlib import Path
import re
import stat
import sys
from threading import Lock, Thread
from urllib.parse import parse_qs, urlsplit

from engine import EngineError
from studio import MIME, RequestError, Studio, StudioRoutes

CALLBACK = re.compile(r"/api/publish/callback/(youtube|tiktok|instagram)/?")
AUTHORIZE = re.compile(r"/api/publish/oauth/(youtube|tiktok|instagram)/?")


class DesktopReply(StudioRoutes):

    def __init__(self, studio, method="GET", body=None, callback_listener=None):
        self.studio = studio
        self.command = method
        self.body = {} if body is None else body
        self.headers = {}
        self.payload = {"status": 200, "headers": {}}
        self.callback_listener = callback_listener

    def send_json(self, data, status=200):
        self.payload.update(status=status, json=data)

    def send_file(self, path, download=None):
        if not path.is_file():
            raise FileNotFoundError
        content_type = MIME.get(path.suffix.lower()) or mimetypes.guess_type(path.name)[0]
        self.payload.update(file=str(path), mime=content_type or "application/octet-stream", download=download)

    def send_response(self, status):
        self.payload["status"] = status

    def send_header(self, name, value):
        self.payload["headers"][name] = value

    def end_headers(self):
        pass

    def json_body(self):
        if not isinstance(self.body, dict):
            raise RequestError("Ожидался объект настроек.")
        return self.body

    def run(self, request):
        if self.command not in {"GET", "HEAD", "POST"}:
            raise RequestError("Недопустимый тип операции.")
        if request.get("op") == "render-update":
            self.send_json(self.studio.update_export(request["job"], request["values"]))
            return self.payload
        if request.get("op") == "import-file":
            path = Path(request["file"])
            if not path.is_absolute():
                raise RequestError("Выберите файл через диалог приложения.")
            with path.open("rb") as source:
                info = os.fstat(source.fileno())
                if not stat.S_ISREG(info.st_mode):
                    raise RequestError("Выберите обычный файл.")
                self.send_json(self.studio.ingest(source, path.name, info.st_size), 201)
            return self.payload
        parsed = urlsplit(request.get("path", ""))
        path = parsed.path
        query = parse_qs(parsed.query)
        if parsed.netloc or parsed.scheme or path == "/api/upload" or CALLBACK.fullmatch(path):
            raise RequestError("Недоступная операция.")
        authorize = AUTHORIZE.fullmatch(path)
        if authorize and self.command == "GET":
            redirect = urlsplit(self.studio.publisher.info[authorize[1]]["redirect"])
            if redirect.hostname in {"127.0.0.1", "localhost"} and redirect.scheme == "http":
                self.callback_listener.open(redirect.port)
            elif redirect.scheme == "https":
                # An owner's HTTPS return page can send the browser back to the studio.
                # Manual completion in the settings also works if the local port is busy.
                try:
                    self.callback_listener.open()
                except RequestError:
                    pass
        self.dispatch_local(path, query)
        return self.payload


class CallbackListener:
    """Accept only provider callbacks, opening the port on demand."""

    def __init__(self, studio, port):
        self.studio = studio
        self.port = port
        self.servers = {}
        self.lock = Lock()

    def open(self, port=None):
        port = port or self.port
        with self.lock:
            if port in self.servers:
                return
            parent = self

            class CallbackRequest(BaseHTTPRequestHandler):
                def do_GET(self):
                    parsed = urlsplit(self.path)
                    if self.headers.get("Host") not in {f"127.0.0.1:{port}", f"localhost:{port}"}:
                        self.send_error(403)
                        return
                    query = parse_qs(parsed.query)
                    platform = parent.studio.publisher.callback_platform(parsed.path, query, port)
                    if not platform:
                        self.send_error(404)
                        return
                    reply = DesktopReply(parent.studio)
                    parent.studio.publisher.handle_get(reply, f"/api/publish/callback/{platform}", query)
                    result = parse_qs(urlsplit(reply.payload["headers"].get("Location", "")).query)
                    connected = result.get("publish_oauth") == ["connected"]
                    message = ("Аккаунт подключён. Вернитесь в Teresa VPN Studio."
                               if connected else escape(result.get("message", ["Подключение не завершено."])[0]) +
                               " Вернитесь в Teresa VPN Studio.")
                    data = ("<!doctype html><html lang='ru'><meta charset='utf-8'>"
                            "<title>Teresa VPN Studio</title><main><h1>Teresa VPN Studio</h1><p>" + message + "</p></main></html>").encode()
                    self.send_response(200 if connected else 400)
                    self.send_header("Content-Type", "text/html; charset=utf-8")
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
                    self.send_header("Referrer-Policy", "no-referrer")
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)

                def log_message(self, *_):
                    pass

            try:
                server = ThreadingHTTPServer(("127.0.0.1", port), CallbackRequest)
            except OSError as exc:
                raise RequestError(f"Локальный порт для входа {port} занят.") from exc
            self.servers[port] = server
            Thread(target=server.serve_forever, daemon=True, name="oauth-callback").start()

    def close(self):
        for server in self.servers.values():
            server.shutdown()
            server.server_close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", type=Path, required=True)
    parser.add_argument("--callback-port", type=int, default=8765)
    args = parser.parse_args()
    os.umask(0o077)
    logging.basicConfig(level=logging.INFO, stream=sys.stderr)
    studio = Studio(args.data_dir.resolve(), args.callback_port)
    callbacks = CallbackListener(studio, args.callback_port)
    output_lock = Lock()
    studio.publisher.start()

    def write(value):
        wire = memoryview((json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n").encode())
        with output_lock:
            try:
                while wire:
                    wire = wire[os.write(sys.stdout.fileno(), wire):]
            except BrokenPipeError:
                return

    def handle(request):
        try:
            response = DesktopReply(studio, request.get("method", "GET"), request.get("body"), callbacks).run(request)
        except FileNotFoundError:
            response = {"status":404, "json":{"error":"Файл или раздел не найден."}}
        except (RequestError, EngineError, UnicodeError, OSError, ValueError) as exc:
            response = {"status":400, "json":{"error":str(exc)[:550]}}
        except Exception:
            logging.exception("Desktop studio operation")
            response = {"status":422, "json":{"error":"Операция не завершилась. Проверьте журнал приложения."}}
        write({"id":request.get("id"), **response})

    try:
        with ThreadPoolExecutor(max_workers=5, thread_name_prefix="desktop-api") as workers:
            for line in sys.stdin:
                if len(line) > 4 * 1024 ** 2:
                    continue
                try:
                    request = json.loads(line)
                    if isinstance(request, dict):
                        workers.submit(handle, request)
                except ValueError:
                    logging.warning("Invalid desktop request")
    finally:
        callbacks.close()
        studio.publisher.close()


if __name__ == "__main__":
    main()
