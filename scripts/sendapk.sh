#!/usr/bin/env bash
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ANTIGRAVITY_ENV="$PROJECT_ROOT/../antigravity-server-control/.env"

if [ -f "$ANTIGRAVITY_ENV" ]; then
  set -a
  # shellcheck disable=SC1090
  source "$ANTIGRAVITY_ENV"
  set +a
fi

BOT_TOKEN="${BOT_TOKEN:-${TELEGRAM_BOT_TOKEN:-}}"
CHAT_ID="${AUTHORIZED_CHAT_ID:-${TELEGRAM_CHAT_ID:-}}"

if [ -z "$BOT_TOKEN" ]; then
  echo "BOT_TOKEN is not set. Expected it in $ANTIGRAVITY_ENV or the current environment." >&2
  exit 1
fi

if [ -z "$CHAT_ID" ]; then
  echo "AUTHORIZED_CHAT_ID is not set. Expected it in $ANTIGRAVITY_ENV or the current environment." >&2
  exit 1
fi

variant="release"
if [ "$#" -gt 0 ]; then
  variant="$1"
fi

case "$variant" in
  release)
    apk_path="$PROJECT_ROOT/app/android/app/build/outputs/apk/release/app-release.apk"
    ;;
  debug)
    apk_path="$PROJECT_ROOT/app/android/app/build/outputs/apk/debug/app-debug.apk"
    ;;
  *)
    echo "Usage: sendapk [release|debug]" >&2
    exit 1
    ;;
esac

if [ ! -f "$apk_path" ]; then
  echo "APK not found: $apk_path" >&2
  echo "Build it first with: cd $PROJECT_ROOT/app/android && ./gradlew assemble${variant^}" >&2
  exit 1
fi

apk_name="$(basename "$apk_path")"
caption="InduBindu ${variant} APK"

curl -fsS \
  -F "chat_id=$CHAT_ID" \
  -F "caption=$caption" \
  -F "document=@$apk_path;filename=$apk_name" \
  "https://api.telegram.org/bot${BOT_TOKEN}/sendDocument" >/dev/null

echo "Sent $apk_name to Telegram chat $CHAT_ID."
