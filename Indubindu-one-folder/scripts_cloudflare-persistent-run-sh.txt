#!/usr/bin/env bash
set -euo pipefail

TUNNEL_NAME="${TUNNEL_NAME:-indubindu}"
HOME_CLOUDFLARE_DIR="${HOME_CLOUDFLARED_DIR:-$HOME/.cloudflared}"
CONFIG_FILE="$HOME_CLOUDFLARE_DIR/config.yml"

if ! command -v cloudflared >/dev/null 2>&1; then
  echo "cloudflared is not installed or not on PATH." >&2
  exit 1
fi

if [ ! -f "$CONFIG_FILE" ]; then
  echo "Missing config file: $CONFIG_FILE" >&2
  echo "Run: bash scripts/cloudflare-persistent-setup.sh" >&2
  exit 1
fi

exec cloudflared tunnel run "$TUNNEL_NAME"