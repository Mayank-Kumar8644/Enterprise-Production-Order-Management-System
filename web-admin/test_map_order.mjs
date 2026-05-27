import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA';
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

// We'll dynamically import mapDbOrderRow from the server normalizedDb
import { getOrderDetailsFromDb } from './src/lib/server/normalizedDb.js';

async function test() {
  console.log('Fetching order details from DB using getOrderDetailsFromDb...');
  const details = await getOrderDetailsFromDb('O-7163829944511');
  if (!details) {
    console.log('Order details not found.');
    return;
  }
  
  console.log('Order fields:', {
    id: details.order.id,
    orderNumber: details.order.orderNumber,
    orderValue: details.order.orderValue,
    totalItems: details.order.totalItems,
    itemsCount: details.order.items?.length
  });

  console.log('Items in mapped order:');
  details.order.items.forEach((item, idx) => {
    console.log(`[Item ${idx + 1}] ID: ${item.id}, SKU: ${item.sku}, Size: ${item.size}, Qty: ${item.quantity}, Price: ${item.unitPrice}`);
  });
}

test().catch(console.error);
