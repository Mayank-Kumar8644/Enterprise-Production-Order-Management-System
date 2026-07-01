import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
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
