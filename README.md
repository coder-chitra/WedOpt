# Shaadi Seating

A wedding seating planner built for hundreds of guests. Anyone can plan directly in the browser with no account required; signing up adds cloud-saved plans, a **My plans** list, and live read-only share links.

---

## Features

- **Guest mode (no account needed):** Plans are saved in browser `localStorage` (`shaadi.plans`) and can be moved to an account later. Includes a built-in **400-guest, 45-table sample wedding**.
- **Constraint-based seating solver (`backend/solver.py`):** Powered by Google OR-Tools CP-SAT with a `clean → check → solve → verify` pipeline.
  - **Hard rules:** One table per family, seat capacity (each wheelchair reserves +1 extra space), grandparents never at draughty tables, wheelchairs only at accessible tables, and keep-apart pairs.
  - **Preferences & late RSVPs:** Prioritizes warm tables for grandparents first and hints the solver with the previous assignment so already-seated families stay put whenever possible.
  - **Plain-language diagnostics:** Flags rule violations in real time (client- and server-side) and offers one-click fixes when short on seats.
- **Interactive plan editor (`#/plan/:id`):** Manage Guests, Hall size/date, and Keep-apart Rules; toggle table attributes (`warm`, `draughty`, `accessible`); undo removals; search and jump to any family; autosave with optimistic version locking (`version`).
- **Import & export:** Paste or upload CSV/TSV guest lists (with downloadable template and validation warnings). Export to Excel-compatible CSV (UTF-8 BOM) or print/save as PDF with both a table-by-table layout and an alphabetical "Find your table" directory.
- **Accounts & live share links (`#/s/:token`):** Duplicate plans, move device plans to your account, and toggle public read-only links that auto-refresh every 15 seconds with guest name lookup and never expose `userId` or keep-apart rules.

---

## Tech Stack

- **Frontend (`web/`):** HTML, CSS, Vanilla JavaScript (no build step), Google Fonts (`Bricolage Grotesque`, `Figtree`), **Google Material Icons Outlined**
- **Web Server & Middleware (`backend/app.py`):** Flask + Gunicorn (serves `web/`, auto-loads `.env`, proxies `/auth/*`, delegates plan/solve APIs, serializes DynamoDB `Decimal` values, enforces body limits & security headers)
- **Solver:** Google OR-Tools (`backend/solver.py`)
- **Storage & Auth:** Local JSON files + dev auth by default, or **Amazon DynamoDB** + **Amazon Cognito** via environment variables (see [APPROACH.md](APPROACH.md))
- **Deployment (`deploy/`):** Ubuntu EC2 with `systemd`, Gunicorn, and Nginx reverse proxy

---

## Architecture

```text
Browser (web/ — HTML, CSS, JS, Google Fonts, Google Material Icons)
   │
   ▼  HTTP (port 80 in production)
Nginx (deploy/nginx-wedopt.conf, optional on EC2)
   │
   ▼  HTTP (127.0.0.1:8000)
Flask + Gunicorn (backend/app.py, managed by deploy/wedopt.service)
   ├── serves static files from web/
   ├── delegates /solve, /plans*, /shared/* ─► plans_api.route()
   │      ├── solver.pipeline() (OR-Tools, in-process)
   │      └── FileStore (local) or DynamoStore (DynamoDB)
   └── proxies /auth/* ─► _LocalAuth (local) or _CognitoAuth (Cognito)
```

---

## Project Structure

```text
WedOpt/
├── README.md
├── APPROACH.md                # 90-minute AWS Free Tier deployment guide
├── .env.example               # Environment variable template
├── backend/
│   ├── app.py                 # Flask web server, middleware, .env loader & auth proxy
│   ├── plans_api.py           # Routing, validation, sharing, FileStore & DynamoStore
│   ├── solver.py              # OR-Tools CP-SAT solver (clean -> check -> solve -> verify)
│   └── requirements.txt       # flask, gunicorn, boto3, ortools
├── deploy/
│   ├── deploy.sh              # Automated Ubuntu EC2 setup/re-deploy script
│   ├── nginx-wedopt.conf      # Nginx reverse proxy config (gzip, timeouts, 1 MB limit)
│   └── wedopt.service         # systemd service unit template for Gunicorn
├── web/
│   ├── index.html             # App shell, Google Fonts, Material Icons, script order
│   ├── styles.css             # Design tokens, layout, responsive & print styles
│   ├── config.js              # Optional apiUrl override (empty = same-origin Flask)
│   ├── util.js                # DOM/icon helpers, client-side rules, sample data, CSV
│   ├── api.js                 # Auth client, API wrapper & Plans (localStorage/cloud)
│   ├── ui.js                  # Toasts, dialogs, top bar, auth modal, round table SVGs
│   ├── views.js               # Home, My plans & Shared (live read-only) views
│   ├── editor.js              # Seating plan editor (Guests, Hall, Rules, Import, Share)
│   ├── export.js              # CSV download and print/PDF layout
│   └── main.js                # Hash router (#/, #/plans, #/plan/:id[/import], #/s/:token)
└── tests/
    ├── test_backend.py        # Solver, verification & plans_api CRUD/sharing tests
    └── test_flask_app.py      # Flask routes, auth, static security & Decimal tests
```

---

## Run Locally

```bash
pip install -r backend/requirements.txt
python backend/app.py
```

*(Pass an optional port argument such as `python backend/app.py 8080`, or set `PORT` in `.env` / your shell. Use `python3` if `python` is not aliased.)*

Open `http://127.0.0.1:8000`. In local mode (with `PLANS_TABLE` and `COGNITO_CLIENT_ID` unset), plans, dev users, and the signing secret are stored under `.local-data/`.

---

## Environment Variables

`backend/app.py` automatically loads key/value pairs from `.env` at the repo root without overriding variables already set in the environment. See [`.env.example`](.env.example).

| Variable | Purpose | Default |
| --- | --- | --- |
| `PLANS_TABLE` | DynamoDB table name (enables `DynamoStore`) | unset (`FileStore`) |
| `COGNITO_CLIENT_ID` | Cognito public App Client ID (enables `_CognitoAuth`) | unset (`_LocalAuth`) |
| `AWS_REGION` / `AWS_DEFAULT_REGION` | AWS region for Cognito/DynamoDB (`AWS_REGION` checked first) | boto3 default |
| `ALLOWED_ORIGIN` | Optional CORS origin when serving `web/` from another origin | unset (same-origin) |
| `HOST` | Bind host for `python backend/app.py` | `127.0.0.1` |
| `PORT` | Bind port for `python backend/app.py` | `8000` |
| `FLASK_DEBUG` | Enable Flask debug mode when running `backend/app.py` directly | unset |
| `SEATING_DATA` | Directory for local `plans.json`, `users.json`, and `secret` | `.local-data/` |
| `SEATING_VERBOSE` | Log HTTP requests and status codes in Flask middleware | unset |

---

## Deploy on EC2 (DynamoDB + Cognito)

See [APPROACH.md](APPROACH.md) for creating DynamoDB (`PlansTable` + `ShareIndex` GSI), Cognito (`UserPool` + public `UserPoolClient`), and the EC2 IAM role.

On Ubuntu EC2, copy `.env.example` to `.env`, fill in your AWS values, and run `deploy/deploy.sh` as a regular user (not `sudo`):

```bash
cp .env.example .env && nano .env
chmod +x deploy/deploy.sh
./deploy/deploy.sh
```

`deploy/deploy.sh` sets `chmod 600` on `.env`, installs system packages (`python3-venv`, `python3-pip`, `git`, `nginx`, `curl`), adds a 1 GB swap file if none is active (helpful for OR-Tools on 1 GB RAM instances), fast-forward pulls clean git updates, installs Python dependencies into `.venv`, installs/restarts the `wedopt` `systemd` service, configures Nginx on port `80`, and verifies `http://127.0.0.1/health`.

To check logs after deploying:

```bash
sudo systemctl status wedopt
sudo journalctl -u wedopt -n 50 --no-pager
```

Or run Gunicorn directly without Nginx/`systemd`:

```bash
gunicorn --chdir backend --workers 1 --threads 4 --timeout 30 -b 0.0.0.0:8000 app:app
```

---

## API Routes

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | Health check returning `{status, store, auth}` (`file`/`dynamodb`, `local`/`cognito`) |
| `POST` | `/solve` | Public | Run `solver.pipeline()` on `tables`, `groups`, `apart`, and optional `previous` |
| `GET` | `/shared/<token>` | Public | Read-only public view of a shared plan (excludes `userId` and `apart`) |
| `POST` | `/auth/signup`, `/auth/login` | Public | Create account or log in (local dev auth or Cognito) |
| `POST` | `/auth/confirm`, `/auth/resend` | Public | Confirm signup email or resend code (no-op `200` in local mode) |
| `POST` | `/auth/refresh`, `/auth/forgot`, `/auth/reset` | Public | Refresh token or reset password (Cognito only; `400` in local mode) |
| `GET`, `POST` | `/plans` | Bearer token | List saved plans (newest first) or create a new plan |
| `GET`, `PUT`, `DELETE` | `/plans/<id>` | Bearer token | Read, update (`version` optimistic lock; `409` on conflict), or delete a plan |
| `POST`, `DELETE` | `/plans/<id>/share` | Bearer token | Enable or revoke a public share link (increments `version`) |

---

## Validation & Limits

- **Hall & guest limits (`backend/solver.py`):** Up to `200` tables, `1,000` families, `500` keep-apart pairs, and `30` seats per table.
- **Solver defaults:** `12s` time limit (`relative_gap_limit = 0.01`); independent `verify()` pass runs on every result.
- **Plans (`backend/plans_api.py`):** Up to `100` saved plans per account; plan and family names capped at `80` characters; `eventDate` formatted as `YYYY-MM-DD`.
- **Request size:** `350 KB` (`MAX_BODY_BYTES = 350_000`) enforced by Flask; Nginx allows up to `1m`.

---

## Tests

```bash
pip install pytest
python -m pytest tests
```

- `tests/test_backend.py` — 400-guest solve with all rules, late RSVP stability, error handling, `verify()` checks, and plan CRUD/share/isolation.
- `tests/test_flask_app.py` — `/health`, static path traversal defense, auth & plan isolation, and `Decimal` JSON serialization.

---

## Security Notes

- Every user-supplied string rendered into HTML passes through `esc()` in `web/util.js`.
- Static serving in `backend/app.py` verifies resolved paths stay strictly inside `web/`.
- Local dev auth hashes passwords with `scrypt` (`n=2^14, r=8, p=1`, random per-user salt) and signs tokens with HMAC-SHA256 using a persisted 32-byte secret (`.local-data/secret`).
- Cognito Bearer `AccessToken`s are validated via `cognito-idp.get_user()` to obtain the authoritative `sub` claim.
- Flask middleware sets `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, and `X-Frame-Options: SAMEORIGIN`, and enforces `MAX_CONTENT_LENGTH` (350 KB).
- Public share links use `secrets.token_urlsafe(9)` and never expose `userId` or `apart` rules.
- `deploy/deploy.sh` tightens `.env` permissions to `chmod 600`.
