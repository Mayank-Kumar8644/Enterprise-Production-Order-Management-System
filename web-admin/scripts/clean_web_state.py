import requests
import json
import re

URL = "https://pxhotzevcvzqeapyxwig.supabase.co"
KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA"

headers = {
    "apikey": KEY,
    "Authorization": f"Bearer {KEY}",
    "Content-Profile": "public"
}

resp = requests.get(f"{URL}/rest/v1/indubindu_app_state?id=eq.shopify-cache", headers=headers)
data = resp.json()
if not data:
    print("No state found")
    exit()

row = data[0]
payload = row['payload']

original_items = len(payload.get('items', []))
cleaned_items = []
for item in payload.get('items', []):
    item_id = item.get('id', '')
    if not (re.search(r"-\d+-\d+$", item_id) and not re.search(r"-\d{4,}-\d+$", item_id)):
        cleaned_items.append(item)

payload['items'] = cleaned_items
print(f"Removed {original_items - len(cleaned_items)} items from web_state")

resp = requests.patch(f"{URL}/rest/v1/indubindu_app_state?id=eq.shopify-cache", json={"payload": payload}, headers=headers)
print("Updated web_state:", resp.status_code)
