#!/usr/bin/env bash
set -euo pipefail

cd /home/raid/yash/InduBindu_App/web-admin
set -a
source .env.production.local
set +a
exec npx tsx scripts/backfill-normalized-history.ts 2021-04-01 2026-05-01
