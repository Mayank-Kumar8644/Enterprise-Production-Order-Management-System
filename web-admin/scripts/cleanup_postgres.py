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

resp = requests.get(f"{URL}/rest/v1/indubindu_order_items?select=id", headers=headers)
items = resp.json()

deleted = 0
for item in items:
    item_id = item['id']
    if re.search(r"-\d+-\d+$", item_id) and not re.search(r"-\d{4,}-\d+$", item_id):
        print("Deleting", item_id)
        requests.delete(f"{URL}/rest/v1/indubindu_order_items?id=eq.{item_id}", headers=headers)
        deleted += 1

print(f"Deleted {deleted} bad items.")
