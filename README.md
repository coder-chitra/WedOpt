# Shaadi Seating: how the whole project works

A wedding seating planner. Anyone can use it without an account. Logging in is optional and adds plans saved to your account, a "My plans" list, and a live share link.

This document explains every part of the project: what each file does, how data moves, how the seating algorithm thinks, and exactly how the local version maps onto AWS. Read it top to bottom once and you will know where to look for anything.

---

## 1. The big picture

```
                         BROWSER (web/)
        plain HTML + CSS + JavaScript, no build step
   ┌──────────────────────────────────────────────────────┐
   │ Home · My plans · Editor · Shared (read-only) view   │
   │                                                      │
   │ Guest mode:  plans live in localStorage              │
   │ Logged in:   plans live in the cloud (via the API)   │
   └───────┬─────────────────────┬────────────────────────┘
           │ sign up / log in    │ JSON over HTTPS
           ▼                     ▼
   ┌───────────────┐    ┌──────────────────────────────────┐
   │ Amazon Cognito│    │ API Gateway (HTTP API)           │
   │ (user pool)   │    │  public:  POST /solve            │
   │ issues an ID  │    │           GET  /shared/{token}   │
   │ token (JWT)   │───►│  private: /plans, /plans/{id},   │
   └───────────────┘    │           /plans/{id}/share      │
        token checked   │  (JWT authorizer = Cognito)      │
        by the API      └──────────────┬───────────────────┘
                                       ▼
                         ┌───────────────────────────┐
                         │ ApiFunction (Lambda, zip) │
                         │ handlers.api → plans_api  │
                         └───────┬───────────┬───────┘
                 plans CRUD      │           │ POST /solve
                                 ▼           ▼
                         ┌────────────┐  ┌──────────────────────────────┐
                         │ DynamoDB   │  │ Step Functions (Express)     │
                         │ PlansTable │  │ Check → Solve → Verify       │
                         └────────────┘  │ 3 Lambdas, Solve uses a      │
                                         │ container image with OR-Tools│
                                         └──────────────────────────────┘
   Hosting of the website itself: AWS Amplify (static files from web/)
```

Two modes, one codebase:

|                          | Local mode (your laptop)                     | AWS mode                                                 |
| ------------------------ | -------------------------------------------- | -------------------------------------------------------- |
| Website served by        | `local_server.py`                            | Amplify Hosting                                          |
| API                      | `local_server.py` calls `plans_api.route()`  | API Gateway → `ApiFunction` Lambda → `plans_api.route()` |
| Seating                  | `solver.pipeline()` in-process               | Step Functions: `sfn_check` → `sfn_solve` → `sfn_verify` |
| Plan storage (logged in) | JSON file `FileStore`                        | DynamoDB `DynamoStore`                                   |
| Login                    | Dev stand-in (`/auth/signup`, `/auth/login`) | Amazon Cognito                                           |
| Chosen by                | `web/config.js` → `mode: 'local'`            | `web/config.js` → `mode: 'aws'`                          |

The important design choice: **the same Python (`plans_api.route`) answers every request in both modes**, and only the "store" (file vs DynamoDB) and the "auth" (dev token vs Cognito) are swapped. That is why moving to AWS is mostly configuration, not rewriting.

---

## 2. Folder map

```
shaadi-seating/
├── README.md                  this file
├── template.yaml              AWS SAM template: creates ALL the AWS resources
├── .gitignore
├── scripts/
│   └── make-config.sh         after deploy: writes web/config.js, zips the site for Amplify
├── backend/                   Python
│   ├── solver.py              the seating algorithm + validation + verification
│   ├── plans_api.py           the API logic: routes, plan storage, sharing, 3 store classes
│   ├── handlers.py            AWS Lambda entry points (thin wrappers)
│   ├── local_server.py        laptop server: website + API + dev login
│   ├── Dockerfile             container image for the Solve Lambda (OR-Tools is large)
│   ├── requirements-solver.txt   what the container installs (ortools)
│   └── requirements-local.txt    what you install on your laptop (ortools)
├── web/                       the website, no build step
│   ├── index.html             page shell + script loading order
│   ├── styles.css             design tokens, components, responsive rules, print layout
│   ├── config.js              mode + AWS settings (overwritten by make-config.sh)
│   ├── util.js                helpers, icons, rule checking, sample data, CSV parsing
│   ├── api.js                 Auth (login), Api (HTTP calls), Plans (guest vs account storage)
│   ├── ui.js                  toast, dialogs, top bar, login dialog, table card drawing
│   ├── views.js               Home, My plans, Shared (read-only) screens
│   ├── editor.js              the plan editor (the biggest file)
│   ├── export.js              CSV download and print/PDF layout
│   └── main.js                the router (which screen for which URL)
└── tests/
    └── test_backend.py        automated tests for solver, API, Lambda wrapper
```

---

## 3. The data model

Everything is built around one JSON object, called a **plan document**:

```json
{
  "name": "Priya & Arjun",
  "eventDate": "2027-01-24",
  "tables": [
    { "seats": 10, "warm": true, "draughty": false, "accessible": true },
    { "seats": 10, "warm": false, "draughty": true, "accessible": false }
  ],
  "groups": [
    { "name": "Sharma family", "size": 4, "wheelchairs": 0, "elders": true },
    { "name": "Uncle Raj", "size": 2, "wheelchairs": 0, "elders": false }
  ],
  "apart": [["Uncle Raj", "Uncle Vijay"]],
  "plan": { "Sharma family": 0, "Uncle Raj": 1 }
}
```

| Field       | Meaning                                                                                                                                                                                           |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tables[i]` | Table number is `i + 1` on screen. `warm` = near the heater, `draughty` = near the door, `accessible` = wheelchair friendly. A table cannot be both warm and draughty (the editor enforces this). |
| `groups[]`  | A "group" is a family (or any set of people who sit together). `size` is people, `wheelchairs` is how many of them use one, `elders` means grandparents are in the group.                         |
| `apart`     | Pairs of family names that must never share a table.                                                                                                                                              |
| `plan`      | The result: family name → table index (0-based). `null` before the first plan.                                                                                                                    |

**Seat spaces.** A wheelchair takes one extra seat space. So a family needs `size + wheelchairs` spaces (`need(g)` in both Python and JavaScript). A family of 3 with 1 wheelchair needs 4.

**Extra fields added when saved in the cloud:** `planId`, `userId`, `createdAt`, `updatedAt`, `version`, `shareToken`, plus summary fields `guestCount`, `tableCount`, `seated` used by the "My plans" list so the list does not need to load every full plan.

---

## 4. The seating algorithm (`backend/solver.py`)

It has four jobs, always in this order: **clean the input, check it, solve, verify.**

### 4.1 `clean_input` (never trust the browser)

The `/solve` endpoint is public, so the data is treated as hostile. It converts types, trims names to 80 characters, and rejects anything over the limits: **200 tables, 1000 families, 500 keep-apart pairs, 30 seats per table**. It returns a plain-language error if something is wrong.

### 4.2 `check` (fast, friendly failures)

Before spending time on the solver, simple problems are caught with clear messages:

- no tables
- two families with the same name
- not enough total seats (says how many more are needed)
- a family that fits no table, with the reason (too big for any table, no accessible table exists, every table is draughty)

### 4.3 `solve` (the optimiser)

It uses **OR-Tools CP-SAT**, a constraint solver. Think of it as filling a grid of yes/no questions: "does family _g_ sit at table _t_?" One yes/no variable `x[g, t]` exists for every allowed pairing.

**Hard rules (must be true, or no plan is produced):**

1. Every family sits at exactly one table.
2. A table's total (`size + wheelchairs`) never exceeds its seats.
3. A family with wheelchairs is only allowed at `accessible` tables. (A family is not even offered tables it can't use: see `allowed()`.)
4. A family with `elders` is never at a `draughty` table.
5. For each keep-apart pair, they are never both at the same table.

**Wishes (the solver tries to maximise a score):**

- A family at a warm table scores `size × 5` if it has grandparents, otherwise `size × 1`. So warm tables go to grandparents first.
- A family that stays at its **previous** table scores `size × 10`. This is the reason a late RSVP does not reshuffle the room: moving anyone costs more points than any other gain.

The previous plan is also given to the solver as a _hint_ (`AddHint`) so it starts from the old arrangement and finishes fast.

**Stopping:** it stops when it is within 1% of the best possible score or after 12 seconds. For 400 guests it takes about a second.

If no plan can satisfy the rules, you get "No plan can satisfy all the rules. Remove a keep-apart pair, split a family, or add a table."

### 4.4 `verify` (a second opinion)

A completely separate function re-checks the finished plan against every rule and returns a list of plain-language problems (empty list = all good). It exists so a bug in the solver can never silently reach the user. The same logic is written again in JavaScript (`verifyPlan` in `web/util.js`) so the screen can react instantly when you change something, without calling the server.

### 4.5 `pipeline`

`clean_input → solve → verify → summary`, in one call. Used by the local server and by the Lambda when Step Functions is switched off.

---

## 5. The API (`backend/plans_api.py`)

One function does all the work:

```python
route(method, path, user, body, store) -> (status_code, json_body)
```

It knows nothing about AWS or HTTP servers. `user` is the logged-in user's id (or `None`), and `store` is where plans are kept. That is why it is easy to test and why it runs unchanged on a laptop and in Lambda.

### Routes

| Method & path              | Who       | What it does                                                                              |
| -------------------------- | --------- | ----------------------------------------------------------------------------------------- |
| `POST /solve`              | anyone    | Runs the seating pipeline. No login needed (guests use the tool).                         |
| `GET /shared/{token}`      | anyone    | Returns a read-only copy of a plan whose owner turned sharing on. Never exposes `userId`. |
| `GET /plans`               | logged in | Lists your plans (summary fields only), newest first.                                     |
| `POST /plans`              | logged in | Creates a plan. Max 100 per user.                                                         |
| `GET /plans/{id}`          | logged in | Loads one of your plans.                                                                  |
| `PUT /plans/{id}`          | logged in | Saves a plan. Needs the current `version` (see below).                                    |
| `DELETE /plans/{id}`       | logged in | Deletes a plan.                                                                           |
| `POST /plans/{id}/share`   | logged in | Creates (or keeps) a share token.                                                         |
| `DELETE /plans/{id}/share` | logged in | Removes the token, so the link stops working.                                             |

A user can only ever reach plans stored under their own id. Asking for someone else's plan returns "not found", never "forbidden", so ids can't be probed.

### Saving safely: the `version` number

Every plan has a `version`. When the browser saves, it sends the version it last saw. If the stored version is different (you edited in another tab or device), the save is refused with **409 Conflict** and the editor shows "Changed elsewhere. Reload". This stops one device silently overwriting another. In DynamoDB this is a conditional write (`version = :v`). Turning sharing on or off also bumps the version, and the editor updates its copy from the response.

### The three stores

| Class         | Used for     | Where data lives                                                                     |
| ------------- | ------------ | ------------------------------------------------------------------------------------ |
| `MemoryStore` | tests        | a Python dict                                                                        |
| `FileStore`   | local server | `.local-data/plans.json`                                                             |
| `DynamoStore` | AWS          | DynamoDB table (connects lazily on first use, which keeps `/solve` cold starts fast) |

All three expose the same five methods: `list`, `get`, `put`, `delete`, `find_by_token`. To use another database, write a new class with those five methods.

### Validation on save

`_build()` reuses `solver.clean_input`, then also checks the date format, removes plan entries for families or tables that don't exist, and computes `guestCount`, `tableCount` and `seated`.

---

## 6. AWS entry points (`backend/handlers.py`)

| Function     | Purpose                                                                                                                                                                                                                                                                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `api`        | Receives every HTTP request from API Gateway. Reads the user id from the verified Cognito token (`requestContext.authorizer.jwt.claims.sub`), rejects bodies over 350 KB, then calls `plans_api.route`. For `POST /solve`, if the `STATE_MACHINE_ARN` environment variable exists, it runs the Step Functions workflow and waits for the answer. |
| `sfn_check`  | Step 1 of the workflow: `clean_input` + `check`.                                                                                                                                                                                                                                                                                                 |
| `sfn_solve`  | Step 2: `solve`.                                                                                                                                                                                                                                                                                                                                 |
| `sfn_verify` | Step 3: `verify` + summary.                                                                                                                                                                                                                                                                                                                      |

A small detail that matters on AWS: DynamoDB returns numbers as Python `Decimal`, which `json.dumps` cannot write. `_reply()` converts them. (This would have crashed the first deploy; there is a test for it.)

### The Step Functions workflow

It is an **Express** workflow, which runs synchronously, so the API waits and gets the result back in one call:

```
Check ──error?──► Done
  │ ok
  ▼
Solve ──error?──► Done
  │ ok
  ▼
Verify ─────────► Done  (returns { plan, problems, summary } or { error })
```

Each step is a Lambda; each receives and returns the same JSON document. A failed check or solve is not a crash: it just returns `{ "error": "..." }` and jumps to `Done`, so the user sees a friendly message. Transient Lambda failures are retried twice.

Why bother with Step Functions for something one function can do? It makes the three stages visible and separately retryable, and it keeps the heavy OR-Tools image limited to the one step that needs it.

---

## 7. The local server (`backend/local_server.py`)

A single Python file using the standard library. It does three jobs:

1. **Serves the website:** files in `web/`.
2. **Serves the API:** forwards to `plans_api.route()` with a `FileStore`.
3. **Fake login (development only):** `POST /auth/signup` and `/auth/login`. Passwords are hashed with scrypt, tokens are signed with HMAC. There is no email verification. It exists so you can test the whole flow on your laptop without AWS.

Data goes in `.local-data/` at the project root (kept out of the Lambda package on purpose, so dev password hashes can never be uploaded). Delete that folder to reset everything.

---

## 8. The website (`web/`)

No framework and no build step: plain scripts loaded in this order by `index.html` (order matters because they share global functions):

`config.js → util.js → api.js → ui.js → export.js → views.js → editor.js → main.js`

### 8.1 Screens and routing (`main.js`)

The URL hash picks the screen:

| URL                  | Screen                             | Function       |
| -------------------- | ---------------------------------- | -------------- |
| `#/`                 | Home                               | `renderHome`   |
| `#/plans`            | My plans                           | `renderPlans`  |
| `#/plan/{id}`        | Editor                             | `renderEditor` |
| `#/plan/{id}/import` | Editor with the import dialog open | `renderEditor` |
| `#/s/{token}`        | Shared, read-only view             | `renderShared` |

Each screen function draws into `#app` and may return a cleanup function (stop timers, save pending edits). The router calls the old screen's cleanup before drawing the next.

### 8.2 `util.js`: the toolbox

- DOM helpers (`$`, `$$`), `esc()` for escaping text (**every user-typed name goes through `esc()`**, which prevents script injection, especially important because the shared view is public).
- `icon()` and the icon set.
- `verifyPlan()` rule checker (mirror of the Python one).
- `makeTables`, `newDoc`, `sampleDoc` (the 400-guest sample).
- CSV parsing (`parseGuestList`) and CSV writing (`toCSV`, `download`).

### 8.3 `api.js`: three things

**`Auth`** handles login.

- In **AWS mode** it talks directly to Cognito's public HTTPS API (`cognito-idp.<region>.amazonaws.com`) using plain `fetch`: `SignUp`, `ConfirmSignUp`, `InitiateAuth`, `ForgotPassword`, and so on. No Cognito SDK is needed.
- In **local mode** it calls the dev endpoints.
- It stores the session in `localStorage` (`shaadi.session`) and silently refreshes the ID token a minute before it expires, using the refresh token (valid 30 days).

**`Api`** is a thin `fetch` wrapper. It adds `Authorization: Bearer <ID token>`, turns errors into readable messages, and logs the user out on a 401.

**`Plans`** is where guest mode and account mode meet. This is the key idea of the whole "login is optional" design:

- Every plan id tells you where it lives. Ids starting with `l_` are **on this device** (`localStorage`, key `shaadi.plans`). Any other id (a UUID) is **in the account** (the API).
- `Plans.create()` puts a new plan in the account if someone is logged in, otherwise on the device.
- `Plans.moveToAccount(id)` copies a device plan to the cloud and removes the local copy. This is what runs when a guest signs up and chooses to keep their plan.
- `list()` merges both sources so My plans shows everything, labelled "On this device" or "In your account".

### 8.4 `ui.js`: shared pieces

Toasts (with an Undo action), dialogs (built on the native `<dialog>` element, so focus trapping and Escape work for free), the top bar and account menu, and the **login dialog**, a small state machine: `login`, `signup`, `confirm` (6-digit email code), `forgot`, `reset`. Also `tableCard()`, which draws one round table as SVG (seats around a circle, coloured by family, wheelchair spaces as dark squares). The editor, the shared view, the home preview and nothing else all use this one function.

### 8.5 `editor.js`: the main screen

Layout: a left panel with three tabs (**Guests**, **Hall**, **Rules**) and the hall on the right with stats, the Generate/Update button, a find-a-guest box, messages and the table cards.

How it stays responsive:

- **One `doc` object** is the single source of truth. Every action changes `doc`, calls `touch()` (schedule a save), then repaints.
- **Painting is split into small functions** (`paintStats`, `paintHall`, `paintGuestList`, …) so typing in a form is never wiped by a redraw.
- **Live rule checking:** after any change, `verifyPlan(doc)` runs on the browser. If you tag a table draughty while grandparents sit there, the table turns red and the banner says what to fix. You press **Update seating** and the server solves again, preferring to move nobody.

**Autosave (`touch` / `flush`):**

- Edits mark the plan "dirty" and schedule a save (250 ms for device plans, 900 ms for the cloud).
- Only one save runs at a time. If you edit while saving, it saves again afterwards.
- States shown in the header: Saved, Unsaved changes, Saving, Not saved (with the reason), Changed elsewhere (409).
- On closing the tab, a dirty device plan is saved synchronously; a dirty cloud plan triggers the browser's "leave site?" warning.

**Seating (`seat()`):** sends `tables`, `groups`, `apart` and the current `plan` (as `previous`) to `POST /solve`. It then compares the result with the old plan and reports how many families moved, highlighting changes in yellow. "Start over" sends no previous plan, so the room is re-solved from scratch (after a confirmation).

**Late RSVP:** when a plan already exists, the add button becomes **Add and seat**. It adds the family and calls `seat()` immediately. Because staying put scores highest, the message is normally "Nobody else moved". If there are not enough seats, the family stays on the list as "Not seated", a red tray explains, and a button offers "Add N tables and seat".

**Share (`openShare`)** is a decision tree:

1. Not logged in → explains live links need an account; offers sign up / log in. After success, the plan is moved to the account automatically and the share dialog reopens (this is what the `shaadi.openShare` flag in `sessionStorage` is for).
2. Logged in but the plan is on the device → "Save to your account first".
3. Plan is in the account → create link / copy link / stop sharing.

**Import:** paste text or choose a CSV (columns: family, people, wheelchairs, grandparents). It previews valid rows and lists problems (duplicates skipped, wheelchairs more than people, and so on) before you import.

### 8.6 `views.js`: Home, My plans, Shared

- **Home** is the tool first: Start planning / Try 400 sample guests, a live preview hall, four task cards (new plan, import, sample, open plans), what the planner handles, and an optional-account section that hides itself once you are logged in. Recent plans appear when any exist.
- **My plans** shows device and account plans, with duplicate, delete (with confirmation), and Save to account. A banner nudges guests gently and lets logged-in users move all device plans at once.
- **Shared view** fetches `GET /shared/{token}` with no login, then **polls every 15 seconds** (and again when the tab becomes visible) and redraws only if `updatedAt` changed. It has a "find your family" box that shows the table number big. If the owner stops sharing, the next poll returns 404 and it shows "This link is no longer shared".

### 8.7 `export.js`

- **CSV:** family, people, wheelchairs, grandparents, table; sorted by table. A byte-order mark is added so Excel reads non-English names correctly.
- **Print / PDF:** builds a hidden `#print` section (a table-by-table chart and an A to Z "find your table" list) and calls `window.print()`. `@media print` in `styles.css` hides the app and shows only that section. The user picks "Save as PDF" in the print dialog.

### 8.8 What is stored in the browser

| Key                 | Where          | Contents                                              |
| ------------------- | -------------- | ----------------------------------------------------- |
| `shaadi.plans`      | localStorage   | all device plans                                      |
| `shaadi.session`    | localStorage   | email, ID token, refresh token, expiry                |
| `shaadi.hideBanner` | sessionStorage | the "saved in this browser only" banner was dismissed |
| `shaadi.openShare`  | sessionStorage | reopen the share dialog after signup / move           |

---

## 9. Step-by-step flows (follow these to understand the system)

**A. Guest builds a plan**

1. Click **Start planning** → `startPlan('new')` → `Plans.create()` (nobody logged in) → saved in localStorage with id `l_…` → hash becomes `#/plan/l_…`.
2. Add families (form → `addFamily`, validated in the browser) → `doc.groups` grows → autosave to localStorage.
3. Click **Generate seating** → `POST /solve` → API Gateway → `ApiFunction` → Step Functions → Check, Solve, Verify → `{ plan, problems, summary }` comes back → `doc.plan` set → tables draw their families.

**B. Guest signs up and keeps the plan**

1. Click Share (or Sign up) → login dialog → `Auth.signUp` → Cognito emails a code → `Auth.confirm` → `Auth.login` → tokens stored.
2. `Plans.moveToAccount(id)` sends the plan to `POST /plans` (the JWT authorizer verifies the token; the Lambda reads `sub` as the owner), then deletes the local copy.
3. The hash changes to the new UUID plan id; the editor reloads it from the API.

**C. Sharing**

1. `POST /plans/{id}/share` → server creates `secrets.token_urlsafe(9)` and saves it on the plan.
2. The link is `https://<your-amplify-domain>/#/s/<token>`.
3. A viewer opens it; `GET /shared/<token>` queries the DynamoDB `ShareIndex` by token and returns a copy without the owner id.
4. Owner edits → autosave → `updatedAt` changes → viewers' next poll redraws.
5. Owner clicks Stop sharing → token removed → the link returns 404.

**D. Late RSVP**

1. Owner adds a family with the plan already seated → `seat()` sends the old plan as `previous`.
2. The solver gives +10 per person for each family staying put, so it fills a free gap with the new family and leaves everyone else where they are.

---

## 10. Moving to AWS: what the template creates

`template.yaml` is an AWS SAM template (a friendlier form of CloudFormation). One `sam deploy` creates all of this:

| Resource                          | Type                                    | Why it exists                                                                                                                                                                                                                                             |
| --------------------------------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PlansTable`                      | DynamoDB table                          | Stores plans. Key: `userId` (partition) + `planId` (sort). Pay per request, encrypted, point-in-time recovery on. `DeletionPolicy: Retain`, so your data survives stack deletion.                                                                         |
| `ShareIndex`                      | DynamoDB index on `shareToken`          | Finds a plan from its share link. Only plans that are shared appear in it.                                                                                                                                                                                |
| `UserPool`                        | Cognito                                 | Accounts. Email as username, email verification code, password rule: 8+ characters with a lowercase letter and a number.                                                                                                                                  |
| `UserPoolClient`                  | Cognito app client                      | What the website logs in through. No secret (browsers cannot keep one). Allows `USER_PASSWORD_AUTH`. ID and access tokens last 60 minutes, refresh token 30 days. `PreventUserExistenceErrors` stops attackers learning which emails have accounts.       |
| `Api`                             | API Gateway HTTP API                    | The public URL. CORS configured. Default throttling 10 requests/second (burst 20). A JWT authorizer named `CognitoJwt` checks tokens against your user pool; it is the default for all routes, and `/solve` and `/shared/{token}` explicitly turn it off. |
| `ApiFunction`                     | Lambda (zip, Python 3.12, 512 MB, 29 s) | Runs `handlers.api`. Allowed to read/write the table and start the workflow, nothing else.                                                                                                                                                                |
| `CheckFunction`, `VerifyFunction` | Lambda (zip, 256 MB, 10 s)              | Workflow steps 1 and 3. Small and fast because they don't import OR-Tools.                                                                                                                                                                                |
| `SolveFunction`                   | Lambda (container image, 2 GB, 25 s)    | Workflow step 2. The only function that needs OR-Tools, which is too big for a zip package, hence the `Dockerfile`.                                                                                                                                       |
| `SeatingWorkflow`                 | Step Functions (Express)                | The Check → Solve → Verify pipeline.                                                                                                                                                                                                                      |

Outputs printed at the end: `ApiUrl`, `UserPoolId`, `UserPoolClientId`, `Region`.

**Not created by the template: the website host.** Amplify is set up by hand (upload a zip), which keeps the first deploy simple. If you later want it fully automated, add an `AWS::Amplify::App` resource or connect a Git repository.

### Why the ID token and not the access token?

The API's JWT authorizer checks the token's `aud` (audience) against your app client id. Only the **ID token** carries `aud`. The browser therefore sends the ID token as `Authorization: Bearer …`.

---

## 11. Deploy, step by step

**Prerequisites:** an AWS account (set a **budget alert** first), AWS CLI signed in (`aws configure`), SAM CLI, Docker running.

1. **Try it locally first** (see section 12). Fix problems where debugging is cheap.
2. **Build and deploy the backend**
   ```
   sam build
   sam deploy --guided
   ```
   Suggested answers: stack name `shaadi-seating`, your region, `AllowedOrigin` = `*` for now, allow SAM to create roles, and **accept** the warning that some routes have no authorizer (`/solve`, `/shared/{token}`) because that is intentional. Say yes to saving the config.
3. **Point the website at your stack**
   ```
   scripts/make-config.sh shaadi-seating
   ```
   This writes `web/config.js` with your real API URL, region and client id, and creates `dist/web.zip`.
4. **Host the website:** AWS Console → Amplify → Host a web app → **Deploy without Git** → upload `dist/web.zip`. Amplify gives you a URL like `https://main.d1abc2def3.amplifyapp.com`.
5. **Lock down CORS** (only your site may call the API):
   ```
   sam deploy --parameter-overrides AllowedOrigin=https://main.d1abc2def3.amplifyapp.com
   ```
   No trailing slash.
6. **Test it:** open the Amplify URL. Use it as a guest, then sign up (check email for the code), generate a plan, save, open **My plans**, share a link and open it in a private window.

**Updating later**

- Backend change: `sam build && sam deploy`.
- Website change: re-run `scripts/make-config.sh`, upload the new zip in Amplify.

**Removing everything:** `sam delete`, then delete the DynamoDB table by hand if you also want the data gone, and delete the Amplify app.

---

## 12. Running and testing locally

```
cd backend
pip install -r requirements-local.txt
python local_server.py            # http://localhost:8000
```

Run the tests (from the project root):

```
pip install pytest
python -m pytest tests
```

The 8 tests cover: 400 guests with every rule respected, a late RSVP moving nobody, clear error messages, `verify` catching violations, plan create/save/share/delete with per-user isolation, stale-version rejection, bad-plan rejection, the DynamoDB `Decimal` fix, and the Lambda wrapper not touching the database for anonymous requests.

---

## 13. Security notes

- **Public endpoints** (`/solve`, `/shared/{token}`) are limited in size, strictly validated and rate limited. Add AWS WAF if abuse ever appears.
- **Share tokens** are random (about 72 bits) and unlisted, so a link is only known to people you give it to. Anyone with the link can view; nobody can edit. Turning sharing off kills the link immediately.
- **Owner isolation:** all private routes use the user id from the _verified token_, never from the request body.
- **Names and XSS:** every user-supplied string is escaped before being placed into the page.
- **Tokens in `localStorage`:** normal for static sites but readable by any script on the page. Don't add third-party scripts you don't trust.
- **Passwords** are handled entirely by Cognito in AWS mode and never touch your code.

## 14. Limits and costs

- Limits: 200 tables, 1000 families, 30 seats per table, 500 keep-apart pairs, 100 plans per account, 350 KB per plan.
- Cost for light use is close to zero: Lambda, DynamoDB (on demand), API Gateway, Cognito and Step Functions Express all have free tiers or tiny per-request prices. The largest line is usually the container image storage in ECR (cents per month).
- Cognito's built-in email is capped at about 50 messages a day. Switch the user pool to Amazon SES before a real launch.

## 15. Troubleshooting

| Symptom                                                       | Likely cause and fix                                                                                                                         |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser console shows a CORS error                            | `AllowedOrigin` doesn't exactly match the Amplify URL (no trailing slash, `https`). Redeploy with the right value, or use `*` while testing. |
| Site loads but login says it cannot reach the sign-in service | `web/config.js` still has `mode: 'local'`, or `region`/`clientId` is empty. Re-run `make-config.sh` and re-upload the zip.                   |
| Every saved-plan request gives 401 right after login          | The client id in `config.js` is from a different stack, or the token expired and refresh failed. Log out and in again.                       |
| `sam deploy` fails building the Solve image                   | Docker isn't running, or you're out of disk space. Start Docker and retry.                                                                   |
| Seating fails with "import ortools" error in Lambda logs      | The Solve function isn't using the container image. Check `PackageType: Image` and the `Dockerfile` path in `template.yaml`.                 |
| "No plan found in time"                                       | The solver timed out on a very constrained plan. Add a table, remove a keep-apart pair, or split a large family.                             |
| Share link shows "no longer shared" immediately               | Sharing was switched off, or the link was copied from a plan that has since been deleted.                                                    |
| Local server says `ortools` not found                         | `pip install -r backend/requirements-local.txt`.                                                                                             |
| Local data looks wrong                                        | Stop the server and delete `.local-data/`.                                                                                                   |

CloudWatch Logs for each Lambda (and the state machine's execution history in the Step Functions console) show exactly what each step received and returned.

## 16. Ideas for what to build next

- Drag a family to another table by hand, with the rule checker running on every move.
- Per-table seat counts (a long head table).
- Real-time co-editing (right now two editors are detected by `version` and one must reload).
- Sign in with Google (Cognito supports it).
- A true PDF file made server-side, if "Save as PDF" in the print dialog is not enough.
- Amazon SES for email, a custom domain on Amplify, and an `AWS::Amplify::App` resource in the template.
