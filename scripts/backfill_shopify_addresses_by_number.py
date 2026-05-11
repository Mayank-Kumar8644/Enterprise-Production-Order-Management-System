#!/usr/bin/env python3
"""
Backfill addresses by searching for Order Numbers in Shopify.
Queries Shopify for each order number missing address.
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

def shopify_gid_to_db_id(gid: str) -> str:
    return f"O-{gid.split('/')[-1]}"

def build_address(sa: dict) -> str | None:
    if not sa: return None
    parts = [sa.get('address1'), sa.get('address2'), sa.get('city'),
             sa.get('province'), sa.get('zip'), sa.get('country')]
    filtered = [str(p).strip() for p in parts if p and str(p).strip()]
    return ', '.join(filtered) if filtered else None

# 1. Fetch orders missing address from Postgres
print("Fetching orders missing address from Postgres...")
missing_orders = []
offset = 0
while True:
    # Fetch id and order_number
    r = requests.get(
        f'{SUPABASE_URL}/rest/v1/indubindu_orders?select=id,order_number&address=is.null&limit=1000&offset={offset}',
        headers=DB_HEADERS
    )
    batch = r.json()
    if not batch: break
    missing_orders.extend(batch)
    offset += len(batch)
    if len(batch) < 1000: break

print(f"Orders missing address: {len(missing_orders)}")
if not missing_orders:
    print("Nothing to do!")
    exit(0)

# 2. Process one by one (safer for search) or small batches
total_updated = 0

for i, order_data in enumerate(missing_orders):
    db_id = order_data['id']
    order_num = order_data['order_number']
    if not order_num: continue
    
    # Remove # prefix if any
    search_term = str(order_num).replace('#', '').strip()
    
    url = (f'{PREVIEW_URL}?search={search_term}&includeCustomerDetails=1&includeProducts=0&lineItemsFirst=1')

    try:
        resp = requests.get(url, headers=PREVIEW_HEADERS, timeout=30)
        if resp.status_code != 200:
            print(f"  [{i+1}] Error {resp.status_code} for {order_num}")
            time.sleep(0.5)
            continue
            
        data = resp.json()
        if not data.get('ok'):
            # print(f"  [{i+1}] Not ok for {order_num}")
            time.sleep(0.2)
            continue

        orders = data.get('orders', [])
        found = False
        for shopify_order in orders:
            gid = shopify_order.get('id', '')
            this_db_id = shopify_gid_to_db_id(gid)
            
            # Verify it's the right order if possible
            # shopify_num = str(shopify_order.get('name', '')).replace('#', '')
            
            sa = shopify_order.get('shippingAddress') or {}
            address = build_address(sa)
            pincode = sa.get('zip') or sa.get('postalCode') or None
            customer = shopify_order.get('customer') or {}
            phone = shopify_order.get('phone') or (customer.get('phone') if isinstance(customer, dict) else None)
            phone = str(phone or '').strip() or None

            patch = {}
            if address: patch['address'] = address
            if pincode: patch['pincode'] = str(pincode)
            if phone: patch['customer_phone'] = phone

            if not patch: continue

            r2 = requests.patch(
                f'{SUPABASE_URL}/rest/v1/indubindu_orders?id=eq.{this_db_id}',
                headers=DB_HEADERS, json=patch
            )
            if r2.status_code in (200, 204):
                if this_db_id == db_id: found = True
                total_updated += 1
            else:
                print(f"  FAILED {this_db_id}: {r2.status_code}")

        if found:
            print(f"[{i+1}/{len(missing_orders)}] Updated {order_num}: total={total_updated}")
        
        time.sleep(0.2)
    except Exception as e:
        print(f"  [{i+1}] Exception for {order_num}: {str(e)}")
        time.sleep(1)

print(f"\nDone. Total Postgres rows updated: {total_updated}")
