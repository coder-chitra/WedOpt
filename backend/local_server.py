"""Local development server: serves the web app AND the same API that runs on AWS.

    pip install -r requirements-local.txt
    python local_server.py          ->  http://localhost:8000

Sign-up / login here is a DEV stand-in for Amazon Cognito (no email check).
Data is stored in .local-data/ (project root) so you can restart without losing plans.
"""
import base64
import hashlib
import hmac
import json
import os
import secrets
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import plans_api
import solver  # noqa: F401  (imported so a missing ortools shows up at start-up)

ROOT = Path(__file__).resolve().parent
WEB = ROOT.parent / "web"
DATA = Path(os.environ.get("SEATING_DATA", ROOT.parent / ".local-data"))
DATA.mkdir(parents=True, exist_ok=True)
STORE = plans_api.FileStore(str(DATA / "plans.json"))
USERS_FILE = DATA / "users.json"
SECRET = (DATA / "secret").read_bytes() if (DATA / "secret").exists() else None
if SECRET is None:
    SECRET = secrets.token_bytes(32)
    (DATA / "secret").write_bytes(SECRET)

TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
         ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
         ".ico": "image/x-icon", ".json": "application/json"}


def users():
    return json.loads(USERS_FILE.read_text()) if USERS_FILE.exists() else {}


def hash_pw(pw, salt):
    return hashlib.scrypt(pw.encode(), salt=salt, n=2 ** 14, r=8, p=1).hex()


def make_token(uid, email):
    payload = base64.urlsafe_b64encode(json.dumps({"sub": uid, "email": email}).encode()).decode()
    sig = hmac.new(SECRET, payload.encode(), hashlib.sha256).hexdigest()
    return f"{payload}.{sig}"


def read_token(token):
    try:
        payload, sig = token.split(".")
        good = hmac.new(SECRET, payload.encode(), hashlib.sha256).hexdigest()
        if hmac.compare_digest(sig, good):
            return json.loads(base64.urlsafe_b64decode(payload))["sub"]
    except Exception:
        pass
    return None


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        if os.environ.get("SEATING_VERBOSE"):
            super().log_message(*a)

    def send(self, code, kind, body):
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def json(self, code, obj):
        self.send(code, "application/json", json.dumps(obj).encode())

    def user(self):
        h = self.headers.get("Authorization", "")
        return read_token(h[7:]) if h.startswith("Bearer ") else None

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > plans_api.MAX_BODY_BYTES:
            return None
        try:
            return json.loads(self.rfile.read(n) or b"{}")
        except ValueError:
            return None

    def do_GET(self):
        path = self.path.split("?")[0]
        if path.startswith(("/plans", "/shared")):
            return self.api("GET")
        f = (WEB / ("index.html" if path == "/" else path.lstrip("/"))).resolve()
        if WEB.resolve() in f.parents and f.is_file():
            return self.send(200, TYPES.get(f.suffix, "application/octet-stream"), f.read_bytes())
        self.send(404, "text/plain", b"Not found")

    def do_POST(self):
        path = self.path.split("?")[0]
        if path.startswith("/auth/"):
            return self.auth(path)
        self.api("POST")

    def do_PUT(self):
        self.api("PUT")

    def do_DELETE(self):
        self.api("DELETE")

    def api(self, method):
        body = self.body()
        if body is None:
            return self.json(400, {"error": "Invalid or too large request."})
        status, out = plans_api.route(method, self.path.split("?")[0], self.user(), body, STORE)
        self.json(status, out)

    def auth(self, path):
        b = self.body() or {}
        email, pw = str(b.get("email", "")).strip().lower(), str(b.get("password", ""))
        db = users()
        if path == "/auth/signup":
            if "@" not in email or len(pw) < 8:
                return self.json(400, {"error": "Enter a valid email and a password of 8+ characters."})
            if email in db:
                return self.json(409, {"error": "An account with this email already exists. Log in instead."})
            salt = secrets.token_bytes(16)
            db[email] = {"id": secrets.token_hex(8), "salt": salt.hex(), "hash": hash_pw(pw, salt)}
            USERS_FILE.write_text(json.dumps(db))
            return self.json(200, {"token": make_token(db[email]["id"], email), "email": email})
        if path == "/auth/login":
            u = db.get(email)
            if not u or not hmac.compare_digest(u["hash"], hash_pw(pw, bytes.fromhex(u["salt"]))):
                return self.json(401, {"error": "Email or password is not correct."})
            return self.json(200, {"token": make_token(u["id"], email), "email": email})
        self.json(404, {"error": "Not found."})


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    print(f"Open http://localhost:{port}  (Ctrl+C to stop)")
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
