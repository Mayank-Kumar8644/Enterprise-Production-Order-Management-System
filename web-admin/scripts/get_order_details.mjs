import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

async function run() {
  const { data, error } = await supabase
    .from('indubindu_order_items')
    .select('*')
    .eq('order_id', 'O-7134652301503');

  if (error) {
    console.error('Error:', error.message);
    return;
  }

  console.log(JSON.stringify(data, null, 2));
}

run();
