import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA';
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

async function query() {
  console.log('Querying order 900148626...');
  const { data: order, error: orderError } = await supabase
    .from('indubindu_orders')
    .select('*')
    .eq('order_number', '900148626')
    .maybeSingle();

  if (orderError) {
    console.error('Order error:', orderError);
    return;
  }

  console.log('Order Details Raw:', JSON.stringify(order, null, 2));

  if (order) {
    const { data: items, error: itemsError } = await supabase
      .from('indubindu_order_items')
      .select('*')
      .eq('order_id', order.id);

    if (itemsError) {
      console.error('Items error:', itemsError);
      return;
    }

    console.log('Order Items Count:', items?.length);
    console.log('Order Items:', JSON.stringify(items, null, 2));
  }
}

query().catch(console.error);
