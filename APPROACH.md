# Deployment Approach (90-Minute AWS Free Tier Speedrun)

For a 1.5-hour speedrun on AWS Free Tier, use just **3 AWS services** (plus an IAM role for EC2, which is free):

| # | Service | Why you need it | Free Tier | Status in repo |
| - | --- | --- | --- | --- |
| 1 | **Amazon EC2** (`t2.micro` / `t3.micro`) | Hosts Flask web server & middleware (`backend/app.py`), serves `web/`, and runs `backend/solver.py` (OR-Tools) directly in-process | 750 hrs/mo (12 mo) | Implemented in `backend/app.py` |
| 2 | **Amazon DynamoDB** (`PlansTable` + `ShareIndex`) | Persists saved plans, optimistic locking (`version`), and public share links | 25 GB storage + 25 RCU / 25 WCU (Always Free) | Wired via `DynamoStore` + `PLANS_TABLE` |
| 3 | **Amazon Cognito** (`UserPool` + `UserPoolClient`) | Email signup, login, verification code, and password reset (proxied through Flask) | 10,000 MAUs/mo (Free) | Wired via `_CognitoAuth` + `COGNITO_CLIENT_ID` |

> **Optional #4 (if you finish early):** **Amazon S3** (5 GB free) — upload/download exported CSVs from `web/export.js` via `boto3` presigned URLs. (Today `web/export.js` generates CSV downloads client-side in the browser, so this is strictly optional.)

---

## Middleware Architecture

```text
Browser (web/ — HTML/CSS/JS + Google Fonts + Google Material Icons)
   │
   ▼  HTTP
EC2 (Gunicorn + Flask backend/app.py)
   ├── serves web/ static files
   ├── calls plans_api.route() ─► solver.pipeline() directly (OR-Tools)
   ├── proxies /auth/* ─────────► Amazon Cognito (when COGNITO_CLIENT_ID is set)
   └── uses DynamoStore (boto3) ► Amazon DynamoDB (when PLANS_TABLE is set)
```

---

## Tech Stack

- **Frontend (`web/`):** HTML, CSS, Vanilla JavaScript, Google Fonts (`Bricolage Grotesque`, `Figtree`), **Google Material Icons Outlined**
- **Web Server & Middleware (`backend/app.py`):** Flask + Gunicorn (serves `web/`, proxies `/auth/*`, delegates API routes to `plans_api.route()`, handles `Decimal` JSON serialization, security headers, CORS, and `MAX_CONTENT_LENGTH`)
- **Solver & Data:** OR-Tools (`backend/solver.py`), DynamoDB (`DynamoStore`) or local JSON (`FileStore`), Cognito (`_CognitoAuth`) or local dev auth (`_LocalAuth`)

---

## What to Skip (Saves ~1+ Hour & Avoids Costs)

- **AWS App Runner / Elastic Beanstalk / ALB / NAT Gateway** — Not free tier or slow to configure.
- **Step Functions + Lambda + Docker/ECR** — Removed from the repo; building and pushing the OR-Tools container image eats too much time in a 90-minute hackathon.
- **SES, Bedrock, SQS, CloudFront, Route 53, WAF** — Unnecessary for a working MVP.

---

## AWS Resource Specs (Console Setup)

- **DynamoDB (`PlansTable`):**
  - Partition key: `userId` (`String`)
  - Sort key: `planId` (`String`)
  - Global Secondary Index: `ShareIndex` — partition key `shareToken` (`String`), projection `ALL`
  - Capacity: **Provisioned** (e.g., `5 RCU / 5 WCU` on both `PlansTable` and `ShareIndex`) to stay strictly inside the Always Free 25 RCU / 25 WCU allowance.
- **Cognito (`UserPool` + `UserPoolClient`):**
  - Sign-in option: `email` (`auto-verify email`)
  - Password policy: min length `8`, lowercase + numbers
  - App client: **public client** (no client secret)
  - Auth flows: enable `ALLOW_USER_PASSWORD_AUTH` and `ALLOW_REFRESH_TOKEN_AUTH`
- **EC2 IAM Role:** Attach a role with `dynamodb:GetItem`, `dynamodb:PutItem`, `dynamodb:DeleteItem`, and `dynamodb:Query` on `PlansTable` and `PlansTable/index/ShareIndex`.

---

## Environment Variables

Copy `.env.example` to `.env` (or export directly in your shell / systemd unit):

| Variable | Purpose | Default |
| --- | --- | --- |
| `PLANS_TABLE` | DynamoDB table name (enables `DynamoStore`) | unset (`FileStore`) |
| `COGNITO_CLIENT_ID` | Cognito App Client ID (enables `_CognitoAuth`) | unset (`_LocalAuth`) |
| `AWS_DEFAULT_REGION` | AWS region for DynamoDB and Cognito clients | boto3 default |
| `ALLOWED_ORIGIN` | Optional CORS origin (not needed when same-origin) | unset |
| `HOST` / `PORT` | Bind host/port for `python backend/app.py` | `127.0.0.1:8000` |
| `SEATING_DATA` | Local mode data directory for `plans.json` / `users.json` | `.local-data/` |
| `SEATING_VERBOSE` | Enable request logging in Flask middleware | unset |

---

## Quick Free-Tier Caveats

- **EC2 RAM & Gunicorn:** `t2.micro` / `t3.micro` only has 1 GB RAM. Add a 1 GB swap file if `pip install ortools` or solving gets tight on memory, and run Gunicorn with `--workers 1 --threads 4 --timeout 30` (since `solver.pipeline()` defaults to a 12-second solve limit and each worker loads OR-Tools into RAM).
- **Cognito email:** Default Cognito emails work out of the box (capped at ~50 emails/day, plenty for a hackathon demo).
- **Security group:** Open only ports `22` (SSH) and `80` (or `5000`/`8000` for quick testing, since binding port `80` needs root, `setcap`, or a reverse proxy).

---

## 90-Minute Split

1. **0–20 min:** Create `PlansTable` (+ `ShareIndex` GSI) in DynamoDB and `UserPool` + `UserPoolClient` in Cognito via the AWS Console.
2. **20–40 min:** Install `backend/requirements.txt`, run `python backend/app.py` locally, and verify guest mode, solving, auth, and plan saving.
3. **40–75 min:** Launch EC2, attach the IAM role, clone the repo, copy `.env.example` → `.env` (fill in `PLANS_TABLE`, `COGNITO_CLIENT_ID`, `AWS_DEFAULT_REGION`), and run:
   ```bash
   ./deploy/deploy.sh
   ```
   *(Adds 1 GB swap if missing, installs `backend/requirements.txt` into `.venv`, sets up `systemd` via `deploy/wedopt.service`, configures Nginx on port `80` via `deploy/nginx-wedopt.conf`, and checks `/health`.)*
4. **75–90 min:** Smoke test `/health`, guest mode → solve → signup → email confirm → save plan → live share link, and prep your demo pitch.
