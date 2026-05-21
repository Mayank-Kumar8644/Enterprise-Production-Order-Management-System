import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA';
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

async function debugKs() {
  console.log('Fetching specific items...');
  const { data, error } = await supabase
    .from('indubindu_order_items')
    .select('id, order_id, sku, product_code, production_codes, workflow_status')
    .ilike('sku', '%KS73J3039D%');

  if (error) {
    console.error(error);
    return;
  }

  console.log('Results:');
  for (const r of data || []) {
    const baseId = String(r.id || '').replace(/-\d+$/, '');
    const key = `${r.order_id}::${baseId}`;
    console.log(`  id=${r.id} | baseId=${baseId} | key=${key} | sku=${r.sku} | product_code=${r.product_code} | status=${r.workflow_status}`);
  }
}

debugKs().catch(console.error);
