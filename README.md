# Shaadi Seating

Wedding seating planner. Works for anyone with no account; logging in is optional and adds saved plans on every device and a live share link.

| Layer | What it uses |
|---|---|
| Website | Plain HTML/CSS/JS in `web/` (no build step), hosted on **AWS Amplify** |
| Login (optional) | **Amazon Cognito** user pool (email + password, email verification) |
| API | **API Gateway HTTP API** + **Lambda** (JWT authorizer on saved-plan routes only) |
| Seating | OR-Tools CP-SAT in a container Lambda, run by a **Step Functions** Express workflow: check, solve, verify |
| Saved plans | **DynamoDB** (one item per plan, share links via a sparse index) |

## What people can do

- **Without an account:** build a plan, import a CSV guest list, generate seating, add late RSVPs, export CSV or print/save as PDF. Plans are kept in the browser.
- **With an account:** plans saved to the account (open them anywhere), a "My plans" list, duplicate/delete, move device plans into the account, and a **live share link** (read-only, auto-refreshing, guests can look up their own table). Sharing can be turned off at any time.

## Run it on your computer

```
cd backend
pip install -r requirements-local.txt
python local_server.py          # then open http://localhost:8000
```
Local login is a development stand-in for Cognito (no email check). Data goes to `.local-data/`.

Tests: `pip install pytest && python -m pytest tests`

## Put it on AWS

You need an AWS account, the AWS CLI (signed in), SAM CLI and Docker. Set a **budget alert** first.

1. `sam build` then `sam deploy --guided` (stack name `shaadi-seating`; leave `AllowedOrigin` as `*` for now). Accept the prompt about routes without authorizers: `/solve` and `/shared/{token}` are intentionally public.
2. `scripts/make-config.sh` writes `web/config.js` from the stack outputs and creates `dist/web.zip`.
3. In **Amplify**: Host a web app, deploy without Git, upload `dist/web.zip`.
4. Tighten CORS: `sam deploy --parameter-overrides AllowedOrigin=https://YOUR-AMPLIFY-URL` (no trailing slash).
5. Open the Amplify URL: try it as a guest, then sign up (Cognito emails a 6-digit code), save, share.

Remove everything: `sam delete`. The DynamoDB table is set to **Retain**, so delete it by hand if you want the data gone.

## Things to know

- Not yet deployed by the author: the template passes `cfn-lint` and every code path is tested locally, but the first real deploy may need a small fix.
- Cognito's default email sender is limited to about 50 emails a day. Move to Amazon SES before real launch.
- Tokens are kept in browser storage (normal for a static site). Do not paste untrusted scripts into the page.
- `/solve` is public so guests can use the tool; it is rate limited (10 requests/second) and capped in size. Add AWS WAF if it is ever abused.
- Limits: 200 tables, 1000 families, 100 plans per account.
- Export to PDF uses the browser's print dialog (Save as PDF). The layout has a table-by-table chart and an A to Z "find your table" list.
