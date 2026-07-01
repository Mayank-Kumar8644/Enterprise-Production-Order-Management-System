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

resp = requests.get(f"{URL}/rest/v1/indubindu_order_items?select=id,workflow_status", headers=headers)
items = resp.json()

statuses = {}
for item in items:
    stage = item.get('workflow_status', 'Unknown')
    statuses[stage] = statuses.get(stage, 0) + 1

print("Total items in Postgres:", len(items))
print("Items by stage in Postgres:", statuses)
