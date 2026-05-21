import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA';
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

async function findHyphenSkus() {
  console.log('Querying Supabase for items with hyphenated or compound SKUs...');
  
  const { data, error } = await supabase
    .from('indubindu_order_items')
    .select('id, order_id, sku, product_code, production_codes, workflow_status, created_at, raw')
    .ilike('sku', '%-%');

  if (error) {
    console.error('Error querying database:', error);
    return;
  }

  console.log(`Found ${data?.length ?? 0} items where sku contains a hyphen:`);
  for (const item of data || []) {
    console.log(`\nID: ${item.id}`);
    console.log(`Order ID: ${item.order_id}`);
    console.log(`SKU: ${item.sku}`);
    console.log(`Product Code: ${item.product_code}`);
    console.log(`Production Codes: ${JSON.stringify(item.production_codes)}`);
    console.log(`Workflow Status: ${item.workflow_status}`);
    console.log(`Raw keys/displaySku: ${item.raw ? JSON.stringify({
      displaySku: item.raw.displaySku,
      parentSku: item.raw.parentSku,
      childSku: item.raw.childSku,
      dualQrCodes: item.raw.dualQrCodes
    }) : 'no raw'}`);
  }
}

findHyphenSkus().catch(err => console.error(err));
