import requests

URL = "https://pxhotzevcvzqeapyxwig.supabase.co"
KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA"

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

