import requests

URL = "https://pxhotzevcvzqeapyxwig.supabase.co"
KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA"

headers = {"apikey": KEY, "Authorization": f"Bearer {KEY}", "Content-Profile": "public"}

# Get web_state
resp2 = requests.get(f"{URL}/rest/v1/indubindu_app_state?id=eq.shopify-cache", headers=headers)
web_data = resp2.json()[0]["payload"]["items"]
web_ids = {i["id"] for i in web_data}

# Get Postgres items
resp = requests.get(f"{URL}/rest/v1/indubindu_order_items?select=id", headers=headers)
pg_data = resp.json()
pg_ids = {i["id"] for i in pg_data}

missing_in_web = pg_ids - web_ids

print(f"Deleting {len(missing_in_web)} items from Postgres...")
deleted = 0
for item_id in missing_in_web:
    requests.delete(f"{URL}/rest/v1/indubindu_order_items?id=eq.{item_id}", headers=headers)
    deleted += 1

print(f"Deleted {deleted} items from indubindu_order_items.")

# Do the same for orders
web_orders = resp2.json()[0]["payload"]["orders"]
web_order_ids = {i["id"] for i in web_orders}

resp_o = requests.get(f"{URL}/rest/v1/indubindu_orders?select=id", headers=headers)
pg_orders = resp_o.json()
pg_order_ids = {i["id"] for i in pg_orders}

missing_orders = pg_order_ids - web_order_ids
print(f"Deleting {len(missing_orders)} orders from Postgres...")
del_o = 0
for oid in missing_orders:
    requests.delete(f"{URL}/rest/v1/indubindu_orders?id=eq.{oid}", headers=headers)
    del_o += 1

print(f"Deleted {del_o} orders from indubindu_orders.")
