#!/usr/bin/env bash
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_ENV_FILE="$PROJECT_ROOT/app/.env"
BACKEND_URL="${BACKEND_URL:-http://127.0.0.1:3000}"
PUBLIC_HOSTNAME="${CLOUDFLARE_HOSTNAME:-${PUBLIC_HOSTNAME:-}}"
NODE_BIN="${NODE_BIN:-/home/raid/jdks/node-v20.19.4-linux-x64/bin/node}"
JAVA_HOME="${JAVA_HOME:-/home/raid/jdks/jdk-21}"
ANDROID_SDK_ROOT="${ANDROID_SDK_ROOT:-/home/raid/Android/Sdk}"

if [ ! -x "$NODE_BIN" ]; then
  echo "Node 20 executable not found at $NODE_BIN." >&2
  exit 1
fi

if [ ! -f "$APP_ENV_FILE" ]; then
  echo "Missing app env file: $APP_ENV_FILE" >&2
  exit 1
fi

if [ -z "$PUBLIC_HOSTNAME" ] && ! command -v cloudflared >/dev/null 2>&1; then
  echo "cloudflared is not installed or not on PATH." >&2
  echo "Either install cloudflared or set CLOUDFLARE_HOSTNAME to a fixed hostname." >&2
  exit 1
fi

if [ -n "$PUBLIC_HOSTNAME" ]; then
  api_url="https://${PUBLIC_HOSTNAME#https://}"
  echo "Using fixed Cloudflare hostname: $api_url"
else
  echo "Starting Cloudflare tunnel to $BACKEND_URL..."
  tmp_log="$(mktemp)"

  cloudflared tunnel --url "$BACKEND_URL" --no-autoupdate >"$tmp_log" 2>&1 &
  tunnel_pid=$!

  cleanup() {
    kill "$tunnel_pid" >/dev/null 2>&1 || true
    rm -f "$tmp_log"
  }
  trap cleanup EXIT

  api_url=""
  for _ in $(seq 1 60); do
    candidate="$(grep -Eo 'https://[-[:alnum:]]+\.trycloudflare\.com' "$tmp_log" | tail -n 1 || true)"
    if [ -n "$candidate" ]; then
      api_url="$candidate"
      break
    fi
    sleep 1
  done

  if [ -z "$api_url" ]; then
    echo "Could not read Cloudflare tunnel URL from output." >&2
    cat "$tmp_log" >&2
    exit 1
  fi
fi

python3 - <<'PY' "$APP_ENV_FILE" "$api_url"
from pathlib import Path
import sys

path = Path(sys.argv[1])
api_url = sys.argv[2]
lines = path.read_text().splitlines()
updated = False
out = []
for line in lines:
    if line.startswith('EXPO_PUBLIC_API_URL='):
        out.append(f'EXPO_PUBLIC_API_URL="{api_url}"')
        updated = True
    else:
        out.append(line)
if not updated:
    out.append(f'EXPO_PUBLIC_API_URL="{api_url}"')
path.write_text("\n".join(out) + "\n")
PY

echo "Using Cloudflare API URL: $api_url"
echo "Rebuilding Android release APK..."

export ANDROID_SDK_ROOT="$ANDROID_SDK_ROOT"
export ANDROID_HOME="$ANDROID_SDK_ROOT"
export JAVA_HOME="$JAVA_HOME"
export PATH="$(dirname "$NODE_BIN"):$JAVA_HOME/bin:$ANDROID_SDK_ROOT/platform-tools:$PATH"

cd "$PROJECT_ROOT/app/android"
./gradlew --no-daemon assembleRelease

cd "$PROJECT_ROOT"
./sendapk.sh release