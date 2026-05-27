import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA';
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

const normalizeText = (val) => String(val || '').trim();

async function listOrdersPageFromDb(options) {
  const search = normalizeText(options?.search);
  const paymentType = normalizeText(options?.paymentType).toLowerCase();
  const status = normalizeText(options?.status);
  const fulfillmentStatus = normalizeText(options?.fulfillmentStatus);
  const dateFrom = normalizeText(options?.dateFrom);
  const dateTo = normalizeText(options?.dateTo);
  const page = Math.max(1, Number(options?.page || 1));
  const pageSize = Math.min(100, Math.max(1, Number(options?.pageSize || 50)));
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let matchingOrderIds = null;
  const isNumeric = /^\d+$/.test(search);
  if (search && !isNumeric) {
    const { data: matchedItems, error: matchedItemsError } = await supabase
      .from('indubindu_order_items')
      .select('order_id')
      .or(`product_name.ilike.%${search}%,sku.ilike.%${search}%,barcode.ilike.%${search}%`)
      .limit(1000);
    if (matchedItemsError) throw new Error(matchedItemsError.message);
    matchingOrderIds = Array.from(new Set((matchedItems || []).map((item) => normalizeText(item.order_id)).filter(Boolean)));
    console.log('matchingOrderIds for search:', search, matchingOrderIds);
  } else if (search && isNumeric) {
    console.log('Skipping items scan for purely numeric search:', search);
  }

  let query = supabase
    .from('indubindu_orders')
    .select('id, shopify_order_id, order_number, customer_name, customer_phone, customer_email, payment_type, financial_status, fulfillment_status, order_value, status, total_items, created_at', { count: 'exact' })
    .order('created_at', { ascending: false });

  if (paymentType) query = query.eq('payment_type', paymentType);
  if (status) query = query.eq('status', status);
  if (fulfillmentStatus) query = query.eq('fulfillment_status', fulfillmentStatus);
  if (dateFrom) query = query.gte('created_at', dateFrom);
  if (dateTo) query = query.lte('created_at', dateTo);
  if (search) {
    if (isNumeric) {
      // Purely numeric search matches order number exactly or phone substring
      query = query.or(`order_number.eq.${search},customer_phone.ilike.%${search}%`);
    } else {
      const orderSearch = `order_number.ilike.%${search}%,customer_name.ilike.%${search}%,customer_email.ilike.%${search}%`;
      query = matchingOrderIds?.length
        ? query.or(`${orderSearch},id.in.(${matchingOrderIds.map(id => `"${id}"`).join(',')})`)
        : query.or(orderSearch);
    }
  }

  const { data, error, count } = await query.range(from, to);
  if (error) {
    throw new Error(error.message);
  }

  return { orders: data, count };
}

async function runTests() {
  try {
    console.log('Testing search for 900147883...');
    const res1 = await listOrdersPageFromDb({ search: '900147883' });
    console.log('Result 1:', JSON.stringify(res1, null, 2));
  } catch (err) {
    console.error('Error 1:', err);
  }

  try {
    console.log('\nTesting search for 900148646...');
    const res2 = await listOrdersPageFromDb({ search: '900148646' });
    console.log('Result 2:', JSON.stringify(res2, null, 2));
  } catch (err) {
    console.error('Error 2:', err);
  }
}

runTests().catch(console.error);
