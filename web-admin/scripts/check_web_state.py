import os
import requests
import json

URL = "https://pxhotzevcvzqeapyxwig.supabase.co"
KEY = os.environ['SUPABASE_SERVICE_ROLE_KEY']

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
