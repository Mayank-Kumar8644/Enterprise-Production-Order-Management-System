import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA';
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

async function query() {
  const orderNumbers = ['900147883', '900148646'];
  
  for (const num of orderNumbers) {
    console.log(`\n=================== ORDER ${num} ===================`);
    const { data: order, error: orderError } = await supabase
      .from('indubindu_orders')
      .select('*')
      .eq('order_number', num)
      .maybeSingle();

    if (orderError) {
      console.error(`Error querying order ${num}:`, orderError.message);
      continue;
    }

    if (!order) {
      console.log(`Order ${num} not found in database.`);
      continue;
    }

    console.log(`Order details:`, JSON.stringify(order, null, 2));

    const { data: items, error: itemsError } = await supabase
      .from('indubindu_order_items')
      .select('*')
      .eq('order_id', order.id);

    if (itemsError) {
      console.error(`Error querying items for order ${num}:`, itemsError.message);
    } else {
      console.log(`Items count: ${items.length}`);
      console.log(`Items:`, JSON.stringify(items, null, 2));
    }
  }
}

query().catch(console.error);
