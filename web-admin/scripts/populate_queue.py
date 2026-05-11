import requests
import json
import datetime

URL = "https://pxhotzevcvzqeapyxwig.supabase.co"
KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA"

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
