import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA';
const supabase = createClient(SUPABASE_URL, SERVICE_KEY);

async function test() {
  console.log('Querying all items with order_number = 900147883...');
  const { data: itemsByNum, error: err1 } = await supabase
    .from('indubindu_order_items')
    .select('*')
    .eq('order_number', '900147883');
  
  if (err1) console.error(err1);
  console.log(`Found ${itemsByNum?.length || 0} items by order_number:`);
  console.log(JSON.stringify(itemsByNum, null, 2));

  console.log('\nQuerying all orders with order_number = 900147883...');
  const { data: ordersByNum, error: err2 } = await supabase
    .from('indubindu_orders')
    .select('*')
    .eq('order_number', '900147883');
  
  if (err2) console.error(err2);
  console.log(`Found ${ordersByNum?.length || 0} orders:`);
  console.log(JSON.stringify(ordersByNum, null, 2));
}

test().catch(console.error);
