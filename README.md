# Shaadi Seating

A wedding seating planner for hundreds of guests. Anyone can use it without an account; logging in adds account-saved plans, a **My plans** list, and live read-only share links.

---

## Tech Stack

- **Frontend (`web/`):** HTML, CSS, Vanilla JavaScript, Google Fonts (`Bricolage Grotesque`, `Figtree`), **Google Material Icons Outlined**
- **Web Server & Middleware (`backend/app.py`):** Flask + Gunicorn (serves `web/`, proxies `/auth/*`, routes plan/solve APIs, enforces request limits & security headers)
- **Solver:** Google OR-Tools (`backend/solver.py`)
- **Storage & Auth:** Local JSON files + dev auth by default, or **Amazon DynamoDB** + **Amazon Cognito** via environment variables (see [APPROACH.md](APPROACH.md))

---

## Architecture

```text
Browser (web/ — HTML, CSS, JS, Google Fonts, Google Material Icons)
   │
   ▼  HTTP
Flask (backend/app.py, run with Gunicorn on EC2)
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
│   ├── app.py                 # Flask web server, middleware, and auth proxy
│   ├── plans_api.py           # Routing, validation, sharing, FileStore & DynamoStore
│   ├── solver.py              # OR-Tools seating solver (clean -> check -> solve -> verify)
│   └── requirements.txt       # flask, gunicorn, boto3, ortools
├── web/
│   ├── index.html             # Shell, Google Fonts, Material Icons, script order
│   ├── styles.css             # Design tokens, layout, responsive & print styles
│   ├── config.js              # Optional apiUrl override (empty = same-origin Flask)
│   ├── util.js                # Helpers, Material Icons map, client-side rules, CSV
│   ├── api.js                 # Auth, Api, and Plans (localStorage vs account)
│   ├── ui.js                  # Toasts, dialogs, top bar, auth modal, table cards
│   ├── views.js               # Home, My plans, and Shared (read-only) views
│   ├── editor.js              # Seating plan editor
│   ├── export.js              # CSV download and print/PDF layout
│   └── main.js                # Hash router (#/, #/plans, #/plan/:id, #/s/:token)
└── tests/
    ├── test_backend.py        # Solver & plans_api unit tests
    └── test_flask_app.py      # Flask routes, auth, static security & Decimal tests
```

---

## Run Locally

```bash
pip install -r backend/requirements.txt
python backend/app.py
```

Open `http://127.0.0.1:8000`. In local mode, plans and dev accounts are stored under `.local-data/`.

---

## Run on EC2 (DynamoDB + Cognito)

See [APPROACH.md](APPROACH.md) for DynamoDB (`PlansTable` + `ShareIndex`), Cognito (`UserPool` + `UserPoolClient`), and EC2 IAM setup. On Ubuntu EC2, copy `.env.example` to `.env`, fill in your AWS values, and run the automated deploy script (`systemd` + Nginx on port `80`):

```bash
cp .env.example .env && nano .env
./deploy/deploy.sh
```

Or run Gunicorn directly:

```bash
gunicorn --chdir backend --workers 1 --threads 4 --timeout 30 -b 0.0.0.0:8000 app:app
```

---

## API Routes

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | Health check + active store/auth mode |
| `POST` | `/solve` | Public | Run `solver.pipeline()` on tables/groups/apart rules |
| `GET` | `/shared/<token>` | Public | Read-only public view of a shared plan |
| `POST` | `/auth/signup`, `/login`, `/confirm`, `/resend`, `/refresh`, `/forgot`, `/reset` | Public | Auth proxy (local dev auth or Amazon Cognito) |
| `GET`, `POST` | `/plans` | Bearer token | List or create saved plans |
| `GET`, `PUT`, `DELETE` | `/plans/<id>` | Bearer token | Read, save (optimistic version lock), or delete a plan |
| `POST`, `DELETE` | `/plans/<id>/share` | Bearer token | Enable or revoke a public share link |

---

## Tests

```bash
pip install pytest
python -m pytest tests
```

---

## Security Notes

- Every user-supplied string rendered into HTML passes through `esc()` in `web/util.js`.
- Static serving in `backend/app.py` verifies resolved paths stay strictly inside `web/`.
- Cognito Bearer `AccessToken`s are validated via `cognito-idp.get_user()` to obtain the authoritative `sub` claim.
- Flask middleware adds `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, and enforces `MAX_CONTENT_LENGTH` (350 KB).
- Public share links use `secrets.token_urlsafe(9)` and never expose `userId` or `apart` rules.
