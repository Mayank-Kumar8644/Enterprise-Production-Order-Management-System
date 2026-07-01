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
data = resp.json()[0]['payload']

items = data.get('items', [])
stages = {}
for item in items:
    stage = item.get('currentStage', 'unknown')
    stages[stage] = stages.get(stage, 0) + 1

print("Total items:", len(items))
print("Stages:", stages)

print("Let's look for readyForStitching or readyForCutting items:")
for item in items:
    if item.get('currentStage') in ('readyForStitching', 'readyForCutting', 'inCutting', 'inStitching'):
        print(item.get('id'), item.get('currentStage'))

