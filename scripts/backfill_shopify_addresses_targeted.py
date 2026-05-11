#!/usr/bin/env python3
"""
Backfill addresses for SPECIFIC order IDs missing them in Postgres.
Queries Shopify in batches of 10 IDs using the shopify-preview edge function.
"""
import requests, json, time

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

def db_id_to_shopify_id(db_id: str) -> str:
    """O-123 -> 123"""
    return db_id.replace('O-', '')

def shopify_gid_to_db_id(gid: str) -> str:
    return f"O-{gid.split('/')[-1]}"

def build_address(sa: dict) -> str | None:
    if not sa: return None
    parts = [sa.get('address1'), sa.get('address2'), sa.get('city'),
             sa.get('province'), sa.get('zip'), sa.get('country')]
    filtered = [str(p).strip() for p in parts if p and str(p).strip()]
    return ', '.join(filtered) if filtered else None

# 1. Fetch all postgres orders missing address
print("Fetching orders missing address from Postgres...")
missing_ids = []
offset = 0
while True:
    r = requests.get(
        f'{SUPABASE_URL}/rest/v1/indubindu_orders?select=id&address=is.null&limit=1000&offset={offset}',
        headers=DB_HEADERS
    )
    batch = r.json()
    if not batch: break
    for row in batch:
        missing_ids.append(str(row['id']))
    offset += len(batch)
    if len(batch) < 1000: break

print(f"Orders missing address: {len(missing_ids)}")
if not missing_ids:
    print("Nothing to do!")
    exit(0)

# 2. Process in batches of 10 IDs
batch_size = 10
total_updated = 0

for i in range(0, len(missing_ids), batch_size):
    batch = missing_ids[i:i+batch_size]
    # Build query like "id:123 OR id:456 ..."
    id_queries = [f"id:{db_id_to_shopify_id(db_id)}" for db_id in batch]
    search_query = " OR ".join(id_queries)
    
    url = (f'{PREVIEW_URL}?ordersFirst={len(batch)}&includeCustomerDetails=1&includeProducts=0&lineItemsFirst=1'
           f'&search={requests.utils.quote(search_query)}')

    try:
        resp = requests.get(url, headers=PREVIEW_HEADERS, timeout=30)
        if resp.status_code != 200:
            print(f"  Batch {i//batch_size + 1} error {resp.status_code}")
            time.sleep(1)
            continue
            
        data = resp.json()
        if not data.get('ok'):
            print(f"  Batch {i//batch_size + 1} not ok: {data.get('message', '')[:50]}")
            time.sleep(1)
            continue

        orders = data.get('orders', [])
        for order in orders:
            gid = order.get('id', '')
            db_id = shopify_gid_to_db_id(gid)
            
            sa = order.get('shippingAddress') or {}
            address = build_address(sa)
            pincode = sa.get('zip') or sa.get('postalCode') or None
            customer = order.get('customer') or {}
            phone = order.get('phone') or (customer.get('phone') if isinstance(customer, dict) else None)
            phone = str(phone or '').strip() or None

            patch = {}
            if address: patch['address'] = address
            if pincode: patch['pincode'] = str(pincode)
            if phone: patch['customer_phone'] = phone

            if not patch: continue

            r2 = requests.patch(
                f'{SUPABASE_URL}/rest/v1/indubindu_orders?id=eq.{db_id}',
                headers=DB_HEADERS, json=patch
            )
            if r2.status_code in (200, 204):
                total_updated += 1
            else:
                print(f"  FAILED {db_id}: {r2.status_code}")

        print(f"Processed batch {i//batch_size + 1}/{len(missing_ids)//batch_size + 1}, total updated: {total_updated}")
        time.sleep(0.5)
    except Exception as e:
        print(f"  Batch {i//batch_size + 1} exception: {str(e)}")
        time.sleep(1)

print(f"\nDone. Total Postgres rows updated: {total_updated}")
