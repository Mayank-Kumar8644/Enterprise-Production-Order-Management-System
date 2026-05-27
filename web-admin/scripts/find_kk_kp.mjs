import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA';
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

async function find() {
  console.log('Finding KK/KP items...');
  const { data: items, error } = await supabase
    .from('indubindu_order_items')
    .select('id, order_id, order_number, sku, product_code, workflow_status')
    .or('sku.ilike.%kk%,sku.ilike.%kp%,product_code.ilike.%kk%,product_code.ilike.%kp%');

  if (error) {
    console.error(error);
    return;
  }

  console.log(`Found ${items?.length} items with KK/KP in SKU/product_code.`);
  if (items && items.length > 0) {
    console.log('Sample KK/KP items (first 20):');
    console.log(items.slice(0, 20));
  }
}

find().catch(console.error);
