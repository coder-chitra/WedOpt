#!/usr/bin/env bash
# Writes web/config.js from your deployed stack and zips the website for Amplify.
#   usage: scripts/make-config.sh [stack-name]      (default: shaadi-seating)
set -euo pipefail
STACK="${1:-shaadi-seating}"
get() { aws cloudformation describe-stacks --stack-name "$STACK" \
  --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }
cat > web/config.js <<CFG
window.APP_CONFIG = {
  mode: 'aws',
  apiUrl: '$(get ApiUrl)',
  region: '$(get Region)',
  clientId: '$(get UserPoolClientId)'
};
CFG
mkdir -p dist && rm -f dist/web.zip
(cd web && zip -qr ../dist/web.zip . -x '*.DS_Store')
echo "Done. Upload dist/web.zip in the Amplify console (deploy without Git)."
