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

    console.log(`Order Fields:`);
    console.log(`- ID: ${order.id}`);
    console.log(`- Order Value (total): ${order.order_value}`);
    console.log(`- Status: ${order.status}`);
    console.log(`- Fulfillment Status: ${order.fulfillment_status}`);
    console.log(`- Raw Total/Subtotal/etc from raw order:`, JSON.stringify({
      totalPrice: order.raw?.totalPrice,
      subtotalPrice: order.raw?.subtotalPrice,
      totalDiscounts: order.raw?.totalDiscounts
    }));

    const { data: items, error: itemsError } = await supabase
      .from('indubindu_order_items')
      .select('*')
      .eq('order_id', order.id);

    if (itemsError) {
      console.error(`Error querying items for order ${num}:`, itemsError.message);
    } else {
      console.log(`Items count in DB: ${items.length}`);
      items.forEach((item, idx) => {
        console.log(`[Item ${idx + 1}] ID: ${item.id}`);
        console.log(`  - SKU: ${item.sku}`);
        console.log(`  - Size: ${item.size}`);
        console.log(`  - Quantity: ${item.quantity}`);
        console.log(`  - Unit Price: ${item.unit_price}`);
        console.log(`  - Line Price: ${item.line_price}`);
        console.log(`  - Workflow Status: ${item.workflow_status}`);
        console.log(`  - Production Codes:`, item.production_codes);
        console.log(`  - Raw lineItem details:`, JSON.stringify({
          quantity: item.raw?.quantity,
          price: item.raw?.price,
          discountedTotal: item.raw?.discountedTotalSet?.shopMoney?.amount
        }));
      });
    }
  }
}

query().catch(console.error);
