import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

async function check() {
  const { data: itemsBySku, error: errorSku } = await supabase
    .from('indubindu_order_items')
    .select('id, sku, workflow_status, product_code, production_codes, order_id, order_number')
    .ilike('sku', '%KP72J3038%');

  console.log('Items by SKU contains KP72J3038:', itemsBySku);
}

check().catch(console.error);
