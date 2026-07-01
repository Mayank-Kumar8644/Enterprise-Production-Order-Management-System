import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

async function findActiveKkKp() {
  console.log('Finding active KK/KP items in the database...');
  const { data: items, error } = await supabase
    .from('indubindu_order_items')
    .select('id, order_id, order_number, sku, product_code, workflow_status')
    .not('workflow_status', 'in', '(shipped,delivered,cancelled)')
    .or('sku.ilike.%kk%,sku.ilike.%kp%,product_code.ilike.%kk%,product_code.ilike.%kp%');

  if (error) {
    console.error(error);
    return;
  }

  console.log(`Found ${items?.length} active KK/KP items.`);
  if (items && items.length > 0) {
    console.log('List of active KK/KP items:');
    console.log(items);
  }
}

findActiveKkKp().catch(console.error);
