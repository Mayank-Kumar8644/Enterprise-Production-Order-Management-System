import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA';
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

async function query() {
  const { data, error } = await supabase
    .from('indubindu_app_state')
    .select('payload')
    .eq('id', 'shopify-cache')
    .maybeSingle();

  if (error) {
    console.error(error);
    return;
  }

  const payload = data.payload;
  const order = payload.orders?.find(o => o.orderNumber === '900148646' || o.id === 'O-7163829944511');
  const items = payload.items?.filter(item => item.orderNumber === '900148646' || item.orderId === 'O-7163829944511');

  console.log('Order from shopify-cache:', JSON.stringify(order, null, 2));
  console.log('Items count from shopify-cache:', items?.length);
  console.log('Items from shopify-cache:', JSON.stringify(items, null, 2));
}

query().catch(console.error);
