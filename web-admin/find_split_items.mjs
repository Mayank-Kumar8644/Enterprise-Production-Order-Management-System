import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA';
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

async function query() {
  console.log('Searching for database items containing -KK or -KP in their SKU...');
  
  const { data: items, error } = await supabase
    .from('indubindu_order_items')
    .select('id, order_number, sku, workflow_status, product_name')
    .or('sku.ilike.%-kk%,sku.ilike.%-kp%');

  if (error) {
    console.error('Error querying split items:', error.message);
    return;
  }

  console.log(`Found ${items.length} items with -KK or -KP in SKU:`);
  items.forEach(item => {
    console.log(`- Order: ${item.order_number}, ID: ${item.id}, SKU: ${item.sku}, Status: ${item.workflow_status}, Product: ${item.product_name}`);
  });
}

query().catch(console.error);
