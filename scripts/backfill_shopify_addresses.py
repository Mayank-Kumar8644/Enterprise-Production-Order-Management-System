#!/usr/bin/env python3
"""
Paginated backfill: fetch addresses for ALL orders by querying different time windows
using the shopify-preview edge function (since cursor pagination doesn't work).
"""
import requests, json, time
from datetime import datetime, timedelta, timezone

SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co'
SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA'
PREVIEW_URL = f'{SUPABASE_URL}/functions/v1/shopify-preview'
PREVIEW_HEADERS = {'Authorization': f'Bearer {SERVICE_KEY}'}

DB_HEADERS = {
    'apikey': SERVICE_KEY,
    'Authorization': f'Bearer {SERVICE_KEY}',
    'Content-Type': 'application/json',
    'Prefer': 'return=minimal',
}

def shopify_gid_to_db_id(gid: str) -> str:
    return f"O-{gid.split('/')[-1]}"

def build_address(sa: dict) -> str | None:
    if not sa:
        return None
    parts = [sa.get('address1'), sa.get('address2'), sa.get('city'),
             sa.get('province'), sa.get('zip'), sa.get('country')]
    filtered = [str(p).strip() for p in parts if p and str(p).strip()]
    return ', '.join(filtered) if filtered else None

# 1. Fetch all postgres orders missing address
print("Fetching orders missing address from Postgres...")
missing_ids = set()
offset = 0
while True:
    r = requests.get(
        f'{SUPABASE_URL}/rest/v1/indubindu_orders?select=id&address=is.null&limit=1000&offset={offset}',
        headers=DB_HEADERS
    )
    batch = r.json()
    if not batch:
        break
    for row in batch:
        missing_ids.add(str(row['id']))
    offset += len(batch)
    if len(batch) < 1000:
        break

print(f"Orders missing address: {len(missing_ids)}")
if not missing_ids:
    print("Nothing to do!")
    exit(0)

# 2. Query each 60-day window going back 730 days
updated_ids = set()
total_seen = 0
now = datetime.now(timezone.utc)
window_days = 60
total_updated = 0

# Create 60-day windows from now back to 730 days ago
windows = []
end = now
while True:
    start = end - timedelta(days=window_days)
    windows.append((start, end))
    end = start
    if (now - end).days >= 730:
        break

print(f"Processing {len(windows)} time windows of {window_days} days each...")

for i, (start, end) in enumerate(windows):
    still_missing = missing_ids - updated_ids
    if not still_missing:
        print("All orders updated!")
        break

    start_str = start.strftime('%Y-%m-%dT%H:%M:%SZ')
    end_str = end.strftime('%Y-%m-%dT%H:%M:%SZ')
    order_query = f'created_at:>={start_str} created_at:<={end_str}'

    url = (f'{PREVIEW_URL}?ordersFirst=50&includeCustomerDetails=1&excludeTerminal=0&includeProducts=0&lineItemsFirst=10'
           f'&orderQuery={requests.utils.quote(order_query)}')

    resp = requests.get(url, headers=PREVIEW_HEADERS, timeout=60)
    if resp.status_code != 200:
        print(f"  Window {i+1} error {resp.status_code}: {resp.text[:100]}")
        time.sleep(2)
        continue

    data = resp.json()
    if not data.get('ok'):
        print(f"  Window {i+1} not ok: {data.get('message', '')[:100]}")
        time.sleep(2)
        continue

    orders = data.get('orders', [])
    total_seen += len(orders)
    window_updated = 0

    for order in orders:
        gid = order.get('id', '')
        db_id = shopify_gid_to_db_id(gid)
        if db_id not in still_missing:
            continue

        sa = order.get('shippingAddress') or {}
        address = build_address(sa)
        pincode = sa.get('zip') or sa.get('postalCode') or None
        customer = order.get('customer') or {}
        phone = order.get('phone') or (customer.get('phone') if isinstance(customer, dict) else None)
        phone = str(phone or '').strip() or None

        patch = {}
        if address:
            patch['address'] = address
        if pincode:
            patch['pincode'] = str(pincode)
        if phone:
            patch['customer_phone'] = phone

        if not patch:
            continue

        r2 = requests.patch(
            f'{SUPABASE_URL}/rest/v1/indubindu_orders?id=eq.{db_id}',
            headers=DB_HEADERS, json=patch
        )
        if r2.status_code in (200, 204):
            window_updated += 1
            total_updated += 1
            updated_ids.add(db_id)
        else:
            print(f"  FAILED {db_id}: {r2.status_code} {r2.text[:60]}")

    remaining = len(missing_ids) - len(updated_ids)
    print(f"Window {i+1}/{len(windows)} [{start_str[:10]}..{end_str[:10]}]: {len(orders)} orders, +{window_updated} updated, remaining={remaining}")
    time.sleep(0.8)

print(f"\nDone. Total Shopify orders fetched={total_seen}, Postgres rows updated={total_updated}")
print(f"Still missing: {len(missing_ids) - len(updated_ids)}")
