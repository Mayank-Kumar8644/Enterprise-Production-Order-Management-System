import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

async function check() {
  console.log('Querying all KS family items (KS%D, KK, KP) in the database...');
  const { count, error } = await supabase
    .from('indubindu_order_items')
    .select('id', { count: 'exact', head: true })
    .or('sku.ilike.%kk%,sku.ilike.%kp%,product_code.ilike.%kk%,product_code.ilike.%kp%,sku.ilike.ks%d,product_code.ilike.ks%d');

  if (error) {
    console.error('Error:', error);
    return;
  }

  console.log(`Total matching KS family items count: ${count}`);
}

check().catch(console.error);
