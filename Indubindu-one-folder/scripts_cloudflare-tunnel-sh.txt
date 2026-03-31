#!/usr/bin/env bash
set -euo pipefail

BACKEND_URL="${BACKEND_URL:-http://127.0.0.1:3000}"
TUNNEL_NAME="${TUNNEL_NAME:-indubindu}"

if ! command -v cloudflared >/dev/null 2>&1; then
  echo "cloudflared is not installed or not on PATH." >&2
  echo "Install it, authenticate with Cloudflare, then rerun this script." >&2
  exit 1
fi

echo "Starting Cloudflare Tunnel for ${BACKEND_URL}..."
cloudflared tunnel --url "$BACKEND_URL" --no-autoupdate