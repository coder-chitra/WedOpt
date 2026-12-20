#!/usr/bin/env bash
# Deploy / update Shaadi Seating on Ubuntu EC2 (git clone + systemd + Nginx).
#
# First-time usage on EC2:
#   git clone <your-repo-url> WedOpt && cd WedOpt
#   cp .env.example .env && nano .env   # set PLANS_TABLE, COGNITO_CLIENT_ID, AWS_DEFAULT_REGION
#   chmod +x deploy/deploy.sh
#   ./deploy/deploy.sh
#
# Re-deploy after pushing changes:
#   cd WedOpt && ./deploy/deploy.sh

set -euo pipefail

if [[ "${EUID}" -eq 0 ]]; then
  echo "Run this script as a regular user (e.g. ubuntu), not with sudo." >&2
  exit 1
fi

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_USER="$(id -un)"
ENV_FILE="${APP_DIR}/.env"
SERVICE_NAME="wedopt"
NGINX_SITE="/etc/nginx/sites-available/${SERVICE_NAME}"

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "Missing ${ENV_FILE}. Run: cp .env.example .env && nano .env" >&2
  exit 1
fi

# Tighten permissions on .env and validate required AWS vars
chmod 600 "${ENV_FILE}"
set -a
# shellcheck disable=SC1090
source "${ENV_FILE}"
set +a

for var in PLANS_TABLE COGNITO_CLIENT_ID AWS_DEFAULT_REGION; do
  if [[ -z "${!var:-}" ]]; then
    echo "Warning: ${var} is not set in .env (app may fall back to local mode)." >&2
  fi
done

echo "==> [1/6] Ensuring system packages are installed"
sudo apt-get update -qq
sudo apt-get install -y -qq python3-venv python3-pip git nginx curl

echo "==> [2/6] Checking swap space (helps OR-Tools on 1 GB RAM instances)"
if [[ -z "$(swapon --show --noheadings)" ]]; then
  sudo fallocate -l 1G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile >/dev/null
  sudo swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
  echo "    Added 1 GB swap file."
else
  echo "    Swap already enabled."
fi

echo "==> [3/6] Updating git checkout (if clean remote exists)"
if [[ -d "${APP_DIR}/.git" ]] && git -C "${APP_DIR}" remote get-url origin >/dev/null 2>&1; then
  if git -C "${APP_DIR}" diff --quiet && git -C "${APP_DIR}" diff --cached --quiet; then
    git -C "${APP_DIR}" pull --ff-only || echo "    Skipped git pull (no upstream tracking branch or conflict)."
  else
    echo "    Local edits detected; skipped git pull."
  fi
fi

echo "==> [4/6] Setting up Python virtualenv & dependencies"
if [[ ! -d "${APP_DIR}/.venv" ]]; then
  python3 -m venv "${APP_DIR}/.venv"
fi
"${APP_DIR}/.venv/bin/pip" install --quiet --upgrade pip
"${APP_DIR}/.venv/bin/pip" install --quiet -r "${APP_DIR}/backend/requirements.txt"

echo "==> [5/6] Installing systemd service (${SERVICE_NAME})"
sed -e "s|__APP_USER__|${APP_USER}|g" -e "s|__APP_DIR__|${APP_DIR}|g" \
  "${APP_DIR}/deploy/wedopt.service" | sudo tee "/etc/systemd/system/${SERVICE_NAME}.service" >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable "${SERVICE_NAME}" >/dev/null
sudo systemctl restart "${SERVICE_NAME}"

echo "==> [6/6] Configuring Nginx reverse proxy on port 80"
sudo cp "${APP_DIR}/deploy/nginx-wedopt.conf" "${NGINX_SITE}"
sudo ln -sf "${NGINX_SITE}" "/etc/nginx/sites-enabled/${SERVICE_NAME}"
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl enable nginx >/dev/null
sudo systemctl reload nginx

echo "==> Verifying http://127.0.0.1/health"
sleep 2
for attempt in 1 2 3 4 5; do
  if resp="$(curl -fsS http://127.0.0.1/health 2>/dev/null)"; then
    echo "    OK: ${resp}"
    exit 0
  fi
  sleep 1
done

echo "Health check failed. Recent logs:" >&2
sudo journalctl -u "${SERVICE_NAME}" -n 25 --no-pager >&2
exit 1
