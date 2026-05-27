const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = "https://pxhotzevcvzqeapyxwig.supabase.co";
const supabaseKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA";

const supabase = createClient(supabaseUrl, supabaseKey);

async function checkOrder() {
  console.log("Searching orders for 900147883...");
  const { data: orders, error: orderErr } = await supabase
    .from('indubindu_orders')
    .select('*')
    .or('order_number.eq.900147883,customer_phone.ilike.%900147883%');

  if (orderErr) {
    console.error('Error fetching order:', orderErr);
    return;
  }

  console.log('Orders found:', orders);

  if (orders && orders.length > 0) {
    const orderId = orders[0].id;
    console.log(`Fetching items for order_id: ${orderId}...`);
    const { data: items, error: itemsErr } = await supabase
      .from('indubindu_order_items')
      .select('*')
      .eq('order_id', orderId);

    if (itemsErr) {
      console.error('Error fetching items:', itemsErr);
      return;
    }

    console.log('Items found:');
    items.forEach(item => {
      console.log(`ID: ${item.id} | SKU: ${item.sku} | Name: ${item.product_name} | Qty: ${item.quantity} | Status: ${item.status} | Mfg Stage: ${item.manufacturing_stage} | SkuGroup: ${item.sku_group_id}`);
      console.log('  State History:', JSON.stringify(item.state_history));
      console.log('  Timeline:', JSON.stringify(item.stage_timeline));
    });
  }
}

checkOrder();
