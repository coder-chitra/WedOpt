"""Flask web server & middleware for Shaadi Seating.

Serves the static frontend (web/) AND the same API routes that run on AWS.

Local mode (default — no AWS credentials required):
    pip install -r backend/requirements.txt
    python backend/app.py                ->  http://localhost:8000

AWS mode (EC2 + DynamoDB + Cognito):
    PLANS_TABLE=PlansTable \
    COGNITO_CLIENT_ID=your-client-id \
    AWS_DEFAULT_REGION=ap-south-1 \
    gunicorn --chdir backend --workers 1 --threads 4 --timeout 30 -b 0.0.0.0:8000 app:app
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import sys
from decimal import Decimal
from pathlib import Path

from flask import Flask, Response, request

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import plans_api  # noqa: E402

WEB_DIR = (ROOT.parent / "web").resolve()

COGNITO_MESSAGES = {
    "UsernameExistsException": "An account with this email already exists. Log in instead.",
    "NotAuthorizedException": "Email or password is not correct.",
    "UserNotFoundException": "Email or password is not correct.",
    "UserNotConfirmedException": "Please verify your email address before logging in.",
    "CodeMismatchException": "That code is not correct. Check the email and try again.",
    "ExpiredCodeException": "That code has expired. Request a new one.",
    "InvalidPasswordException": "Use at least 8 characters, including a number and a lowercase letter.",
    "InvalidParameterException": "Check the email and password and try again.",
    "LimitExceededException": "Too many attempts. Wait a few minutes and try again.",
    "TooManyRequestsException": "Too many attempts. Wait a few minutes and try again.",
}

COGNITO_STATUS = {
    "UsernameExistsException": 409,
    "NotAuthorizedException": 401,
    "UserNotFoundException": 401,
    "UserNotConfirmedException": 403,
    "LimitExceededException": 429,
    "TooManyRequestsException": 429,
}

STATIC_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".json": "application/json",
}


def _number(obj):
    """DynamoDB hands numbers back as Decimal, which json.dumps cannot write."""
    if isinstance(obj, Decimal):
        return int(obj) if obj == obj.to_integral_value() else float(obj)
    raise TypeError(f"Cannot serialise {type(obj)}")


def _json_response(status: int, payload: dict) -> Response:
    return Response(
        json.dumps(payload, default=_number),
        status=status,
        mimetype="application/json",
    )


def _decode_jwt_payload(token: str) -> dict:
    """Decode JWT payload without verifying signature (only for tokens returned directly by Cognito over TLS)."""
    try:
        part = token.split(".")[1]
        part += "=" * (-len(part) % 4)
        return json.loads(base64.urlsafe_b64decode(part))
    except Exception:
        return {}


class _LocalAuth:
    """Dev stand-in for Amazon Cognito (scrypt password hashes + HMAC-signed tokens)."""

    def __init__(self, data_dir: Path):
        data_dir.mkdir(parents=True, exist_ok=True)
        self.users_file = data_dir / "users.json"
        secret_file = data_dir / "secret"
        if secret_file.exists():
            self.secret = secret_file.read_bytes()
        else:
            self.secret = secrets.token_bytes(32)
            secret_file.write_bytes(self.secret)

    def _users(self) -> dict:
        return json.loads(self.users_file.read_text(encoding="utf-8")) if self.users_file.exists() else {}

    def _hash_pw(self, pw: str, salt: bytes) -> str:
        return hashlib.scrypt(pw.encode(), salt=salt, n=2 ** 14, r=8, p=1).hex()

    def _make_token(self, uid: str, email: str) -> str:
        payload = base64.urlsafe_b64encode(json.dumps({"sub": uid, "email": email}).encode()).decode()
        sig = hmac.new(self.secret, payload.encode(), hashlib.sha256).hexdigest()
        return f"{payload}.{sig}"

    def user_from_token(self, token: str):
        try:
            payload, sig = token.split(".")
            good = hmac.new(self.secret, payload.encode(), hashlib.sha256).hexdigest()
            if hmac.compare_digest(sig, good):
                return json.loads(base64.urlsafe_b64decode(payload))["sub"]
        except Exception:
            pass
        return None

    def signup(self, email: str, password: str):
        if "@" not in email or len(password) < 8:
            return 400, {"error": "Enter a valid email and a password of 8+ characters."}
        db = self._users()
        if email in db:
            return 409, {"error": "An account with this email already exists. Log in instead."}
        salt = secrets.token_bytes(16)
        uid = secrets.token_hex(8)
        db[email] = {"id": uid, "salt": salt.hex(), "hash": self._hash_pw(password, salt)}
        self.users_file.write_text(json.dumps(db), encoding="utf-8")
        return 200, {"needsConfirm": False, "token": self._make_token(uid, email), "email": email}

    def login(self, email: str, password: str):
        u = self._users().get(email)
        if not u or not hmac.compare_digest(u["hash"], self._hash_pw(password, bytes.fromhex(u["salt"]))):
            return 401, {"error": "Email or password is not correct."}
        return 200, {"token": self._make_token(u["id"], email), "email": email}


class _CognitoAuth:
    """Proxies auth operations to Amazon Cognito and validates AccessTokens via get_user."""

    def __init__(self, client_id: str, region: str | None = None):
        import boto3
        self.client_id = client_id
        self.client = boto3.client("cognito-idp", region_name=region) if region else boto3.client("cognito-idp")

    def _error(self, exc):
        code = exc.response.get("Error", {}).get("Code", "")
        msg = COGNITO_MESSAGES.get(code) or exc.response.get("Error", {}).get("Message") or "Something went wrong."
        return COGNITO_STATUS.get(code, 400), {"error": msg, "code": code}

    def _token_reply(self, result: dict, fallback_email: str = "", prev_refresh: str | None = None):
        access_token = result["AccessToken"]
        id_claims = _decode_jwt_payload(result.get("IdToken", ""))
        access_claims = _decode_jwt_payload(access_token)
        exp_sec = id_claims.get("exp") or access_claims.get("exp")
        out = {
            "token": access_token,
            "email": id_claims.get("email") or fallback_email,
        }
        refresh = result.get("RefreshToken") or prev_refresh
        if refresh:
            out["refreshToken"] = refresh
        if exp_sec:
            out["exp"] = int(exp_sec) * 1000
        return 200, out

    def user_from_token(self, token: str):
        from botocore.exceptions import ClientError
        try:
            res = self.client.get_user(AccessToken=token)
            for attr in res.get("UserAttributes", []):
                if attr.get("Name") == "sub":
                    return attr.get("Value")
        except ClientError:
            return None
        return None

    def signup(self, email: str, password: str):
        from botocore.exceptions import ClientError
        try:
            self.client.sign_up(
                ClientId=self.client_id,
                Username=email,
                Password=password,
                UserAttributes=[{"Name": "email", "Value": email}],
            )
            return 200, {"needsConfirm": True, "email": email}
        except ClientError as exc:
            return self._error(exc)

    def confirm(self, email: str, code: str):
        from botocore.exceptions import ClientError
        try:
            self.client.confirm_sign_up(ClientId=self.client_id, Username=email, ConfirmationCode=code.strip())
            return 200, {"confirmed": True}
        except ClientError as exc:
            return self._error(exc)

    def resend(self, email: str):
        from botocore.exceptions import ClientError
        try:
            self.client.resend_confirmation_code(ClientId=self.client_id, Username=email)
            return 200, {"sent": True}
        except ClientError as exc:
            return self._error(exc)

    def login(self, email: str, password: str):
        from botocore.exceptions import ClientError
        try:
            res = self.client.initiate_auth(
                ClientId=self.client_id,
                AuthFlow="USER_PASSWORD_AUTH",
                AuthParameters={"USERNAME": email, "PASSWORD": password},
            )
            return self._token_reply(res["AuthenticationResult"], fallback_email=email)
        except ClientError as exc:
            return self._error(exc)

    def refresh(self, refresh_token: str):
        from botocore.exceptions import ClientError
        try:
            res = self.client.initiate_auth(
                ClientId=self.client_id,
                AuthFlow="REFRESH_TOKEN_AUTH",
                AuthParameters={"REFRESH_TOKEN": refresh_token},
            )
            return self._token_reply(res["AuthenticationResult"], prev_refresh=refresh_token)
        except ClientError as exc:
            return self._error(exc)

    def forgot(self, email: str):
        from botocore.exceptions import ClientError
        try:
            self.client.forgot_password(ClientId=self.client_id, Username=email)
            return 200, {"sent": True}
        except ClientError as exc:
            return self._error(exc)

    def reset_password(self, email: str, code: str, password: str):
        from botocore.exceptions import ClientError
        try:
            self.client.confirm_forgot_password(
                ClientId=self.client_id,
                Username=email,
                ConfirmationCode=code.strip(),
                Password=password,
            )
            return 200, {"reset": True}
        except ClientError as exc:
            return self._error(exc)


def _load_dotenv(path: Path) -> None:
    """Load KEY=VALUE pairs from .env without overriding existing environment variables."""
    if not path.is_file():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        if key:
            os.environ.setdefault(key, val)


def create_app(*, store=None, auth=None, web_dir: Path = WEB_DIR) -> Flask:
    """Create and configure the Flask web server & API middleware."""
    _load_dotenv(ROOT.parent / ".env")
    app = Flask(__name__, static_folder=None)
    app.config["MAX_CONTENT_LENGTH"] = plans_api.MAX_BODY_BYTES

    data_dir = Path(os.environ.get("SEATING_DATA", ROOT.parent / ".local-data"))
    plans_table = os.environ.get("PLANS_TABLE", "").strip()
    cognito_client_id = os.environ.get("COGNITO_CLIENT_ID", "").strip()
    aws_region = (os.environ.get("AWS_REGION") or os.environ.get("AWS_DEFAULT_REGION") or "").strip() or None
    allowed_origin = os.environ.get("ALLOWED_ORIGIN", "").strip()
    verbose = bool(os.environ.get("SEATING_VERBOSE"))

    if store is None:
        if plans_table:
            store = plans_api.DynamoStore(plans_table)
        else:
            data_dir.mkdir(parents=True, exist_ok=True)
            store = plans_api.FileStore(str(data_dir / "plans.json"))

    if auth is None:
        if cognito_client_id:
            auth = _CognitoAuth(cognito_client_id, aws_region)
        else:
            auth = _LocalAuth(data_dir)

    store_mode = "dynamodb" if isinstance(store, plans_api.DynamoStore) else "file"
    auth_mode = "cognito" if isinstance(auth, _CognitoAuth) else "local"
    web_root = web_dir.resolve()

    def _body():
        raw = request.get_data(cache=False, as_text=True) or ""
        if not raw.strip():
            return {}
        try:
            data = json.loads(raw)
        except ValueError:
            return None
        return data if isinstance(data, dict) else None

    def _current_user():
        header = request.headers.get("Authorization", "")
        if not header.startswith("Bearer "):
            return None
        token = header[7:].strip()
        return auth.user_from_token(token) if token else None

    def _api(require_user: bool = True):
        body = _body()
        if body is None:
            return _json_response(400, {"error": "Invalid JSON request body."})
        user = _current_user() if require_user else None
        status, out = plans_api.route(request.method, request.path, user, body, store)
        return _json_response(status, out)

    # ------------------------------------------------------------ middleware --
    @app.before_request
    def handle_preflight():
        if request.method == "OPTIONS" and allowed_origin:
            return Response(status=204)
        return None

    @app.after_request
    def add_headers(resp: Response):
        resp.headers.setdefault("Cache-Control", "no-store")
        resp.headers.setdefault("X-Content-Type-Options", "nosniff")
        resp.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        if allowed_origin:
            resp.headers["Access-Control-Allow-Origin"] = allowed_origin
            resp.headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization"
            resp.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, DELETE, OPTIONS"
        if verbose:
            app.logger.info("%s %s -> %s", request.method, request.path, resp.status_code)
        return resp

    @app.errorhandler(413)
    def handle_too_large(_err):
        return _json_response(413, {"error": "Invalid or too large request."})

    # --------------------------------------------------------------- health --
    @app.route("/health", methods=["GET"])
    def health():
        return _json_response(200, {"status": "ok", "store": store_mode, "auth": auth_mode})

    # ----------------------------------------------------------------- auth --
    @app.route("/auth/<action>", methods=["POST"])
    def auth_route(action: str):
        b = _body()
        if b is None:
            return _json_response(400, {"error": "Invalid JSON request body."})
        email = str(b.get("email", "")).strip().lower()
        password = str(b.get("password", ""))
        code = str(b.get("code", "")).strip()

        if action == "signup":
            status, out = auth.signup(email, password)
        elif action == "login":
            status, out = auth.login(email, password)
        elif action == "confirm":
            status, out = auth.confirm(email, code) if hasattr(auth, "confirm") else (200, {"confirmed": True})
        elif action == "resend":
            status, out = auth.resend(email) if hasattr(auth, "resend") else (200, {"sent": True})
        elif action == "refresh":
            if hasattr(auth, "refresh"):
                status, out = auth.refresh(str(b.get("refreshToken", "")))
            else:
                status, out = 400, {"error": "Token refresh is only used in Cognito mode."}
        elif action == "forgot":
            if hasattr(auth, "forgot"):
                status, out = auth.forgot(email)
            else:
                status, out = 400, {"error": "Password reset emails are only available with Cognito."}
        elif action == "reset":
            if hasattr(auth, "reset_password"):
                status, out = auth.reset_password(email, code, password)
            else:
                status, out = 400, {"error": "Password reset emails are only available with Cognito."}
        else:
            status, out = 404, {"error": "Not found."}
        return _json_response(status, out)

    # ------------------------------------------------------------------ api --
    @app.route("/solve", methods=["POST"])
    def solve_route():
        return _api(require_user=False)

    @app.route("/shared/<token>", methods=["GET"])
    def shared_route(token: str):
        return _api(require_user=False)

    @app.route("/plans", methods=["GET", "POST"])
    def plans_collection():
        return _api(require_user=True)

    @app.route("/plans/<plan_id>", methods=["GET", "PUT", "DELETE"])
    def plan_item(plan_id: str):
        return _api(require_user=True)

    @app.route("/plans/<plan_id>/share", methods=["POST", "DELETE"])
    def plan_share(plan_id: str):
        return _api(require_user=True)

    # ---------------------------------------------------------- static web/ --
    @app.route("/", methods=["GET"])
    def serve_index():
        index_file = web_root / "index.html"
        if not index_file.is_file():
            return Response("index.html not found", status=404, mimetype="text/plain")
        return Response(index_file.read_bytes(), status=200, mimetype="text/html; charset=utf-8")

    @app.route("/<path:filename>", methods=["GET"])
    def serve_static(filename: str):
        if filename.startswith(("plans/", "auth/", "shared/")):
            return _json_response(404, {"error": "Not found."})
        target = (web_root / filename).resolve()
        if web_root in target.parents and target.is_file():
            kind = STATIC_TYPES.get(target.suffix, "application/octet-stream")
            return Response(target.read_bytes(), status=200, mimetype=kind)
        return Response("Not found", status=404, mimetype="text/plain")

    return app


app = create_app()

if __name__ == "__main__":
    try:
        import ortools  # noqa: F401
    except ImportError:
        print("Warning: 'ortools' is not installed yet. /solve will fail until you install backend/requirements.txt.")
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get("PORT", "8000"))
    print(f"Open http://{host}:{port}  (Ctrl+C to stop)")
    app.run(host=host, port=port, debug=bool(os.environ.get("FLASK_DEBUG")))
