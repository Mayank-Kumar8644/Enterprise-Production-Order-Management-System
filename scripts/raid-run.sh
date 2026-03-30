#!/usr/bin/env bash
set -euo pipefail

RAID_HOST="${RAID_HOST:-10.36.16.97}"
RAID_USER="${RAID_USER:-raid}"
RAID_REMOTE_DIR="${RAID_REMOTE_DIR:-/home/raid/yash/InduBindu_App}"

if [ "$#" -eq 0 ]; then
  echo "Usage: $0 <command> [args...]" >&2
  echo "Example: $0 'cd app && npm start'" >&2
  exit 1
fi

remote_dir_quoted=$(printf '%q' "$RAID_REMOTE_DIR")
remote_cmd="$*"

ssh "${RAID_USER}@${RAID_HOST}" "cd ${remote_dir_quoted} && bash -lc $(printf '%q' "$remote_cmd")"
