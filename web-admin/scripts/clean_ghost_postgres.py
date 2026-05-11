import requests

URL = "https://pxhotzevcvzqeapyxwig.supabase.co"
KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA"

headers = {
    "apikey": KEY,
    "Authorization": f"Bearer {KEY}",
    "Content-Profile": "public"
}

resp = requests.get(f"{URL}/rest/v1/indubindu_app_state?id=eq.shopify-cache", headers=headers)
state_items = resp.json()[0]['payload'].get('items', [])
valid_ids = {item['id'] for item in state_items}

# Fetch all postgres items
resp = requests.get(f"{URL}/rest/v1/indubindu_order_items?select=id", headers=headers)
pg_items = resp.json()

deleted = 0
for pg_item in pg_items:
    item_id = pg_item['id']
    if item_id not in valid_ids:
        requests.delete(f"{URL}/rest/v1/indubindu_order_items?id=eq.{item_id}", headers=headers)
        deleted += 1

print(f"Deleted {deleted} ghost items from Postgres.")
