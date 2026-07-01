import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

async function query() {
  console.log('Querying all states in indubindu_app_state...');
  const { data, error } = await supabase
    .from('indubindu_app_state')
    .select('id, updated_at');

  if (error) {
    console.error(error);
    return;
  }

  console.log('States:', data);
}

query().catch(console.error);
