#!/usr/bin/env bash
set -euo pipefail

RAID_HOST="${RAID_HOST:-10.36.16.97}"
RAID_USER="${RAID_USER:-raid}"
RAID_REMOTE_DIR="${RAID_REMOTE_DIR:-/home/raid/yash/InduBindu_App}"

remote_target="${RAID_USER}@${RAID_HOST}:${RAID_REMOTE_DIR}/"

ssh "${RAID_USER}@${RAID_HOST}" "mkdir -p $(printf '%q' "$RAID_REMOTE_DIR")"

rsync -az --delete \
  --exclude '.git' \
  --exclude 'node_modules' \
  --exclude '.expo' \
  --exclude 'dist' \
  --exclude 'web-build' \
  --exclude '*.log' \
  ./ "${remote_target}"
