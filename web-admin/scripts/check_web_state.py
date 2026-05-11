import requests
import json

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
print("Total orders in web_state:", len(payload.get('orders', [])))
print("Total items in web_state:", len(payload.get('items', [])))

statuses = {}
for item in payload.get('items', []):
    stage = item.get('currentStage', 'Unknown')
    statuses[stage] = statuses.get(stage, 0) + 1

print("Items by stage in web_state:", statuses)
