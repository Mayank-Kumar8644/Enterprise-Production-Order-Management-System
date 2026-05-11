#!/usr/bin/env python3
"""
Backfill missing address/pincode from shopify-cache web state into indubindu_orders postgres table.
"""
import requests, json, sys

URL = 'https://pxhotzevcvzqeapyxwig.supabase.co'
KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA'
HEADERS = {'apikey': KEY, 'Authorization': f'Bearer {KEY}', 'Content-Type': 'application/json', 'Prefer': 'return=minimal'}

print("Loading shopify-cache web state...")
resp = requests.get(f'{URL}/rest/v1/indubindu_app_state?id=eq.shopify-cache', headers=HEADERS)
resp.raise_for_status()
state = resp.json()[0]['payload']
orders_in_state = state.get('orders', [])
print(f"Total orders in web state: {len(orders_in_state)}")

# Build lookup by order ID
state_by_id = {}
for o in orders_in_state:
    oid = str(o.get('id', '')).strip()
    if oid:
        state_by_id[oid] = o

# Fetch all postgres orders missing address
print("Fetching postgres orders missing address...")
offset = 0
all_missing = []
while True:
    r = requests.get(
        f'{URL}/rest/v1/indubindu_orders?select=id,address,pincode,customer_phone&address=is.null&limit=1000&offset={offset}',
        headers=HEADERS
    )
    batch = r.json()
    if not batch:
        break
    all_missing.extend(batch)
    offset += len(batch)
    if len(batch) < 1000:
        break

print(f"Orders missing address in Postgres: {len(all_missing)}")

updated = 0
skipped = 0
for row in all_missing:
    oid = str(row.get('id', '')).strip()
    state_order = state_by_id.get(oid)
    if not state_order:
        skipped += 1
        continue

    address = str(state_order.get('address') or '').strip() or None
    pincode = str(state_order.get('pincode') or '').strip() or None
    phone = str(state_order.get('phone') or '').strip() or None

    if not address and not pincode and not phone:
        skipped += 1
        continue

    patch = {}
    if address:
        patch['address'] = address
    if pincode:
        patch['pincode'] = pincode
    if phone and not row.get('customer_phone'):
        patch['customer_phone'] = phone

    r2 = requests.patch(
        f'{URL}/rest/v1/indubindu_orders?id=eq.{oid}',
        headers=HEADERS,
        json=patch
    )
    if r2.status_code in (200, 204):
        updated += 1
    else:
        print(f"FAILED {oid}: {r2.status_code} {r2.text[:100]}")

print(f"\nDone. Updated: {updated}, Skipped (no data): {skipped}")
