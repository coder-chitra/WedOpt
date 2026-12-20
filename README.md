<div align="center">

# 💍 Shaadi Seating

**Wedding seating, solved. Add your families, press one button, and get a plan that respects every rule.**

![Python](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)
![OR-Tools](https://img.shields.io/badge/OR--Tools-CP--SAT-4285F4)
![AWS SAM](https://img.shields.io/badge/AWS-SAM-FF9900?logo=amazonaws&logoColor=white)
![Serverless](https://img.shields.io/badge/Serverless-Lambda%20%C2%B7%20DynamoDB%20%C2%B7%20Step%20Functions-232F3E)
![Frontend](https://img.shields.io/badge/Frontend-Vanilla%20JS%20%C2%B7%20No%20build-F7DF1E?logo=javascript&logoColor=black)
![Tests](https://img.shields.io/badge/tests-8%20passing-brightgreen)

</div>

---

## ✨ Why Shaadi Seating?

Seating a wedding is a puzzle: grandparents need warmth, wheelchair users need accessible tables, feuding uncles must sit apart, and the late RSVP arrives the night before. Doing this by hand for 400 guests takes hours. This tool does it in about a second.

- 🧠 **Optimal, not just valid.** An OR-Tools CP-SAT solver guarantees every hard rule and maximises comfort.
- 🔒 **Stable plans.** A late RSVP doesn't reshuffle the room. Staying put scores highest, so nobody else moves.
- 👤 **No account needed.** Guests plan instantly. Logging in is optional and adds cloud-saved plans and live share links.
- 🔗 **Live share link.** Relatives open a read-only view that updates as you edit, with a "find your family" lookup.
- ⚡ **Instant feedback.** Rule violations turn red in the browser immediately, with no server round trip.
- 🖨️ **Print and export.** CSV download plus a print-ready seating chart and A–Z "find your table" list.
- ☁️ **One-command AWS deploy.** The whole backend is created by a single SAM template.

---

## 🏗️ Architecture

```mermaid
flowchart TD
    B["🌐 Browser (HTML + CSS + JS, no build step)<br/>Guest: localStorage · Logged in: cloud"]
    B -->|sign up / log in| C["Amazon Cognito<br/>issues ID token (JWT)"]
    B -->|JSON over HTTPS| G["API Gateway (HTTP API)<br/>public: POST /solve, GET /shared/{token}<br/>private: /plans/*"]
    C -.->|JWT authorizer| G
    G --> L["ApiFunction (Lambda)<br/>plans_api.route()"]
    L -->|plans CRUD| D[("DynamoDB<br/>PlansTable + ShareIndex")]
    L -->|POST /solve| S["Step Functions (Express)<br/>Check → Solve → Verify"]
    S --> O["Solve Lambda<br/>container image + OR-Tools"]
    A["AWS Amplify<br/>static hosting"] --> B
```

**One codebase, two modes.** The same Python function (`plans_api.route`) answers every request locally and on AWS. Only the *store* and the *auth* are swapped.

| | 💻 Local | ☁️ AWS |
|---|---|---|
| Website | `local_server.py` | Amplify Hosting |
| API | `local_server.py` → `plans_api.route()` | API Gateway → Lambda → `plans_api.route()` |
| Seating | `solver.pipeline()` in-process | Step Functions: Check → Solve → Verify |
| Plan storage | JSON `FileStore` | DynamoDB `DynamoStore` |
| Login | Dev stand-in | Amazon Cognito |
| Switch | `web/config.js` → `mode: 'local'` | `web/config.js` → `mode: 'aws'` |

---

## 🧮 How the seating algorithm works

The pipeline always runs in four stages: **clean → check → solve → verify.**

1. **Clean:** the public endpoint treats input as hostile. It converts types, trims names, and enforces limits.
2. **Check:** fast, friendly failures before any heavy work, such as "you need 6 more seats" or "no accessible table exists".
3. **Solve:** CP-SAT picks one yes/no variable per family-table pairing.
4. **Verify:** a separate function re-checks the finished plan so a solver bug can never reach the user.

| Hard rules (never broken) | Wishes (maximised) |
|---|---|
| Every family sits at exactly one table | Warm tables go to grandparents first (×5 vs ×1 per person) |
| Table capacity is never exceeded (a wheelchair takes one extra space) | Families keep their previous table (×10 per person) |
| Wheelchair families only at accessible tables | |
| Grandparents never at draughty tables | |
| Keep-apart pairs never share a table | |

The previous plan is also passed as a solver hint, so re-solves finish fast. It stops within 1% of optimal or after 12 seconds. 400 guests take about 1 second.

---

## 🧩 Data model

Everything is one JSON **plan document**:

```json
{
  "name": "Priya & Arjun",
  "eventDate": "2027-01-24",
  "tables": [{ "seats": 10, "warm": true, "draughty": false, "accessible": true }],
  "groups": [{ "name": "Sharma family", "size": 4, "wheelchairs": 0, "elders": true }],
  "apart": [["Uncle Raj", "Uncle Vijay"]],
  "plan": { "Sharma family": 0 }
}
```

`plan` maps family name → table index (0-based) and is `null` before the first solve. In the cloud, plans also carry `planId`, `userId`, `version`, `shareToken`, timestamps and summary fields for fast listing.

---

## 🔌 API

| Endpoint | Access | Purpose |
|---|---|---|
| `POST /solve` | Public | Run the seating pipeline |
| `GET /shared/{token}` | Public | Read-only plan (owner id never exposed) |
| `GET /plans` · `POST /plans` | 🔐 Login | List (newest first) · create (max 100) |
| `GET /plans/{id}` · `PUT` · `DELETE` | 🔐 Login | Load · save · delete |
| `POST /plans/{id}/share` · `DELETE` | 🔐 Login | Create or revoke the share link |

**Safe saving:** every save carries the `version` it last saw. A mismatch returns **409 Conflict** (a DynamoDB conditional write), so two devices can never silently overwrite each other.

**Owner isolation:** a user only ever reaches plans under their own verified token id. Someone else's plan returns "not found", never "forbidden", so ids can't be probed.

---

## 📁 Project structure

```
shaadi-seating/
├── template.yaml          # AWS SAM: creates every AWS resource
├── scripts/make-config.sh # writes web/config.js and zips the site for Amplify
├── backend/
│   ├── solver.py          # clean → check → solve → verify
│   ├── plans_api.py       # routes, validation, sharing, 3 store classes
│   ├── handlers.py        # thin Lambda entry points
│   ├── local_server.py    # laptop server: site + API + dev login
│   └── Dockerfile         # container image for the OR-Tools Lambda
├── web/
│   ├── index.html · styles.css · config.js
│   ├── util.js            # helpers, rule checker, CSV
│   ├── api.js             # Auth · Api · Plans (guest vs account)
│   ├── ui.js · views.js · editor.js · export.js · main.js
└── tests/test_backend.py
```

<details>
<summary><b>🖥️ Frontend internals</b></summary>

- **No framework, no build step.** Plain scripts load in order: `config → util → api → ui → export → views → editor → main`.
- **Hash router:** `#/` Home · `#/plans` My plans · `#/plan/{id}` Editor · `#/s/{token}` Shared view.
- **Guest and account storage meet in `Plans`.** Ids starting `l_` live on the device; UUIDs live in the cloud. `moveToAccount()` migrates a plan when a guest signs up.
- **Auth** talks straight to Cognito's HTTPS API with `fetch` (no SDK) and silently refreshes tokens before expiry.
- **Editor:** one `doc` object is the source of truth. Small paint functions keep typing from being wiped, and autosave (250 ms local, 900 ms cloud) reports Saved / Saving / Changed elsewhere.
- **Late RSVP:** "Add and seat" re-solves with the old plan as `previous`. If seats run out, a tray offers "Add N tables and seat".
- **Shared view** polls every 15 s and redraws only when `updatedAt` changes.
- **Import:** paste or upload CSV (`family, people, wheelchairs, grandparents`) with a preview and error list.
- **Security:** every user-typed string passes through `esc()` before rendering.

</details>

---

## 🚀 Quick start (local)

```bash
cd backend
pip install -r requirements-local.txt
python local_server.py          # → http://localhost:8000
```

Run the tests from the project root:

```bash
pip install pytest
python -m pytest tests
```

The 8 tests cover 400 guests with all rules respected, late RSVPs moving nobody, clear errors, `verify` catching violations, per-user isolation, stale-version rejection, the DynamoDB `Decimal` fix, and anonymous Lambda calls never touching the database.

To reset local data, delete `.local-data/`.

---

## ☁️ Deploy to AWS

**Prerequisites:** AWS account (set a budget alert), AWS CLI configured, SAM CLI, Docker running.

```bash
# 1. Build and deploy the backend
sam build
sam deploy --guided      # stack: shaadi-seating · AllowedOrigin: * (for now)

# 2. Point the website at your stack (writes web/config.js, creates dist/web.zip)
scripts/make-config.sh shaadi-seating

# 3. Host: AWS Console → Amplify → Deploy without Git → upload dist/web.zip

# 4. Lock down CORS to your Amplify URL (no trailing slash)
sam deploy --parameter-overrides AllowedOrigin=https://<your-app>.amplifyapp.com
```

**Updating:** backend changes → `sam build && sam deploy`. Website changes → re-run `make-config.sh` and upload the new zip.
**Removing:** `sam delete`, then delete the DynamoDB table (it is retained by design) and the Amplify app.

<details>
<summary><b>📦 Resources created by <code>template.yaml</code></b></summary>

| Resource | Type | Role |
|---|---|---|
| `PlansTable` + `ShareIndex` | DynamoDB | Plans (`userId` + `planId`); token lookup for share links. On-demand, encrypted, PITR, retained on delete |
| `UserPool` / `UserPoolClient` | Cognito | Email sign-up with verification code; no client secret; 60-min tokens, 30-day refresh; user-existence errors hidden |
| `Api` | API Gateway HTTP API | CORS, throttling (10 rps, burst 20), JWT authorizer on private routes |
| `ApiFunction` | Lambda (zip, 512 MB) | Runs `plans_api.route`, least-privilege IAM |
| `CheckFunction` / `VerifyFunction` | Lambda (zip, 256 MB) | Lightweight workflow steps |
| `SolveFunction` | Lambda (container, 2 GB) | The only function needing OR-Tools |
| `SeatingWorkflow` | Step Functions Express | Check → Solve → Verify with retries |

**Why the ID token?** The JWT authorizer validates `aud` against the app client id, and only the ID token carries it.
**Why Step Functions?** It makes the stages visible and independently retryable, and it confines the heavy OR-Tools image to the one step that needs it.

</details>

---

## 🔐 Security

- Public endpoints are size-limited, strictly validated and throttled (add AWS WAF if abuse appears).
- Share links use random 72-bit tokens: view-only, unlisted, and revocable instantly.
- The user id always comes from the **verified token**, never the request body.
- Passwords are handled entirely by Cognito. The local dev login hashes with scrypt, and `.local-data/` is excluded from the Lambda package.
- All user text is escaped before rendering to prevent XSS.

## 📏 Limits and cost

200 tables · 1,000 families · 30 seats/table · 500 keep-apart pairs · 100 plans/account · 350 KB/plan.
Light use costs close to nothing (everything is pay-per-request). The biggest line is usually ECR image storage, at cents per month.
> Cognito's built-in email is capped at about 50 messages a day. Switch to Amazon SES before a real launch.

<details>
<summary><b>🛠️ Troubleshooting</b></summary>

| Symptom | Fix |
|---|---|
| CORS error in console | `AllowedOrigin` must exactly match the Amplify URL (`https`, no trailing slash), or use `*` while testing |
| Login can't reach sign-in service | `web/config.js` still says `local` or has empty `region`/`clientId`. Re-run `make-config.sh` and re-upload |
| 401 right after login | Client id is from another stack, or the refresh failed. Log out and in |
| Solve image build fails | Start Docker and free disk space |
| `import ortools` error in Lambda | Check `PackageType: Image` and the Dockerfile path in `template.yaml` |
| "No plan found in time" | Add a table, remove a keep-apart pair, or split a large family |
| Local `ortools` not found | `pip install -r backend/requirements-local.txt` |

Per-step inputs and outputs are in CloudWatch Logs and the Step Functions execution history.

</details>

---

## 🗺️ Roadmap

- [ ] Drag-and-drop seating with live rule checking
- [ ] Per-table seat counts (long head tables)
- [ ] Real-time co-editing
- [ ] Sign in with Google (Cognito)
- [ ] Server-side PDF generation
- [ ] Amazon SES, custom domain, and an `AWS::Amplify::App` resource in the template

---

<div align="center">

Made with ❤️ for stress-free weddings

</div>
