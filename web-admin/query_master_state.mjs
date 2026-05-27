import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA';
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

async function query() {
  console.log('Querying master shopify-cache state payload...');
  const { data, error } = await supabase
    .from('indubindu_app_state')
    .select('payload')
    .eq('id', 'shopify-cache')
    .maybeSingle();

  if (error) {
    console.error(error);
    return;
  }

  if (!data || !data.payload) {
    console.log('No payload found.');
    return;
  }

  const payload = data.payload;
  console.log('Total items in master payload:', payload.items?.length);
  console.log('Total orders in master payload:', payload.orders?.length);

  const matchedItems = (payload.items || []).filter(item => item.orderNumber === '900147883');
  console.log('Matched items in payload for 900147883:', JSON.stringify(matchedItems, null, 2));
}

query().catch(console.error);
