import os
import requests

URL = "https://pxhotzevcvzqeapyxwig.supabase.co"
KEY = os.environ['SUPABASE_SERVICE_ROLE_KEY']

headers = {
    "apikey": KEY,
    "Authorization": f"Bearer {KEY}",
    "Content-Profile": "public"
}

resp = requests.get(f"{URL}/rest/v1/indubindu_app_state?id=eq.shopify-cache", headers=headers)
data = resp.json()[0]["payload"]

synced = 0
for item in data.get("items", []):
    item_id = item["id"]
    stage = item.get("currentStage")
    requests.patch(f"{URL}/rest/v1/indubindu_order_items?id=eq.{item_id}", json={"workflow_status": stage}, headers=headers)
    synced += 1

print(f"Force synced {synced} items to Postgres from web_state")
