#!/usr/bin/env bash
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TUNNEL_NAME="${TUNNEL_NAME:-indubindu}"
HOSTNAME="${CLOUDFLARE_HOSTNAME:-api.indubindu.com}"
BACKEND_URL="${BACKEND_URL:-http://127.0.0.1:3000}"
HOME_CLOUDFLARE_DIR="${HOME_CLOUDFLARED_DIR:-$HOME/.cloudflared}"
STATE_FILE="$HOME_CLOUDFLARE_DIR/${TUNNEL_NAME}.env"
CONFIG_FILE="$HOME_CLOUDFLARE_DIR/config.yml"

if ! command -v cloudflared >/dev/null 2>&1; then
  echo "cloudflared is not installed or not on PATH." >&2
  exit 1
fi

mkdir -p "$HOME_CLOUDFLARE_DIR"

if [ ! -f "$HOME_CLOUDFLARE_DIR/cert.pem" ]; then
  echo "Cloudflare login is required first. A browser window will open." >&2
  cloudflared tunnel login
fi

if [ -f "$STATE_FILE" ]; then
  # shellcheck disable=SC1090
  source "$STATE_FILE"
fi

if [ -z "${TUNNEL_UUID:-}" ] || [ ! -f "${CREDENTIALS_FILE:-}" ]; then
  create_output="$(cloudflared tunnel create "$TUNNEL_NAME" 2>&1)"
  TUNNEL_UUID="$(printf '%s\n' "$create_output" | grep -Eo '[0-9a-f-]{36}' | head -n 1 || true)"
  if [ -z "$TUNNEL_UUID" ]; then
    echo "$create_output" >&2
    echo "Could not determine tunnel UUID from cloudflared output." >&2
    exit 1
  fi
  CREDENTIALS_FILE="$HOME_CLOUDFLARE_DIR/${TUNNEL_UUID}.json"
  cat > "$STATE_FILE" <<EOF
TUNNEL_NAME=$TUNNEL_NAME
TUNNEL_UUID=$TUNNEL_UUID
CREDENTIALS_FILE=$CREDENTIALS_FILE
HOSTNAME=$HOSTNAME
BACKEND_URL=$BACKEND_URL
EOF
fi

cat > "$CONFIG_FILE" <<EOF
tunnel: $TUNNEL_UUID
credentials-file: $CREDENTIALS_FILE

ingress:
  - hostname: $HOSTNAME
    service: $BACKEND_URL
  - service: http_status:404
EOF

cloudflared tunnel route dns "$TUNNEL_NAME" "$HOSTNAME"

cat <<EOF
Persistent tunnel configured.

Tunnel name: $TUNNEL_NAME
Hostname: https://$HOSTNAME
Config: $CONFIG_FILE

Next:
  1. Start the backend: cd mock-server && npm run start
  2. Run the tunnel: bash scripts/cloudflare-persistent-run.sh
  3. Set app/.env EXPO_PUBLIC_API_URL=https://$HOSTNAME
  4. Rebuild the APK or use: CLOUDFLARE_HOSTNAME=$HOSTNAME bash scripts/cloudflare-release.sh
EOF