import os
import requests
import json
import datetime

URL = "https://pxhotzevcvzqeapyxwig.supabase.co"
KEY = os.environ['SUPABASE_SERVICE_ROLE_KEY']

headers = {
    "apikey": KEY,
    "Authorization": f"Bearer {KEY}",
    "Content-Profile": "public"
}

resp = requests.get(f"{URL}/rest/v1/indubindu_app_state?id=eq.shopify-cache", headers=headers)
row = resp.json()[0]
payload = row['payload']

moved = 0
for item in payload.get('items', []):
    if item.get('currentStage') == 'pendingConfirmation' and moved < 10:
        item['currentStage'] = 'readyForCutting'
        item['workflowStatus'] = 'readyForCutting'
        item['stageTimeline'].append({'stage': 'readyForCutting', 'startedAt': datetime.datetime.utcnow().isoformat() + 'Z'})
        moved += 1

requests.patch(f"{URL}/rest/v1/indubindu_app_state?id=eq.shopify-cache", json={"payload": payload}, headers=headers)

# Also update Postgres for those 10
items_moved = [item['id'] for item in payload.get('items', []) if item.get('currentStage') == 'readyForCutting'][:10]
for item_id in items_moved:
    requests.patch(f"{URL}/rest/v1/indubindu_order_items?id=eq.{item_id}", json={"workflow_status": "readyForCutting"}, headers=headers)

print(f"Moved {moved} items to readyForCutting")
