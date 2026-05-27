import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA';
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

async function find() {
  console.log('Finding orders with mixed/duplicate items...');
  const { data: items, error } = await supabase
    .from('indubindu_order_items')
    .select('id, order_id, order_number, sku, product_code, workflow_status')
    .not('workflow_status', 'in', '(shipped,delivered,cancelled)');

  if (error) {
    console.error(error);
    return;
  }

  // Group items by order_id
  const orderGroups = {};
  for (const item of items) {
    if (!orderGroups[item.order_id]) {
      orderGroups[item.order_id] = [];
    }
    orderGroups[item.order_id].push(item);
  }

  // Find orders that have a KS SKU and a KK or KP SKU
  for (const [orderId, group] of Object.entries(orderGroups)) {
    const skus = group.map(x => String(x.sku).toUpperCase());
    const hasKs = skus.some(sku => /^KS\d/.test(sku));
    const hasKk = skus.some(sku => /^KK\d/.test(sku));
    const hasKp = skus.some(sku => /^KP\d/.test(sku));

    if (hasKs && (hasKk || hasKp)) {
      console.log(`Order ID: ${orderId}, Order Number: ${group[0].order_number}`);
      console.log('Items:', group.map(x => ({ id: x.id, sku: x.sku, status: x.workflow_status })));
      console.log('-----------------------------');
    }
  }
}

find().catch(console.error);
