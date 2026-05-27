import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA';
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

const normalizeText = (val) => String(val || '').trim();
const normalizeSize = (val) => String(val || '').trim().toUpperCase();

const dualSetParentSkuForItem = (item) => {
  const raw = item?.raw && typeof item.raw === 'object' ? item.raw : {};
  return normalizeText(item.sku).toUpperCase();
};

const lineItemDedupeKey = (item) => {
  const raw = item?.raw && typeof item.raw === 'object' ? item.raw : {};
  const itemId = normalizeText(item.id);
  const rawId = normalizeText(raw.id);
  const rawChildSku = normalizeText(raw.childSku);
  const rawDisplaySku = normalizeText(raw.displaySku);
  
  const pieceSuffix = itemId.match(/-(\d+)$/)?.[1]
    || rawId.match(/-(\d+)$/)?.[1]
    || '';

  const rawLineId = (rawId.startsWith('gid://shopify/LineItem/') ? rawId.replace(/^gid:\/\/shopify\/LineItem\//, '') : '')
    || rawId.match(/(?:MI-SH-|^O-)\d+-(\d+)-\d+$/)?.[1]
    || itemId.match(/(?:MI-SH-|^O-)\d+-(\d+)-\d+$/)?.[1]
    || '';
  
  const suffixPart = pieceSuffix ? `:${pieceSuffix}` : '';
  if (rawLineId) return `${normalizeText(item.order_id)}:${rawLineId}:${rawChildSku || rawDisplaySku || normalizeText(item.sku)}:${normalizeSize(item.size)}${suffixPart}`;
  return `${normalizeText(item.order_id)}:${normalizeText(item.variant_id)}:${normalizeText(item.sku)}:${normalizeSize(item.size)}:${normalizeText(item.product_name)}${suffixPart}`;
};

const dedupeDbItems = (items = []) => {
  const mergedDualGroups = new Map();
  const regularItems = [];

  for (const item of items) {
    const parentSku = dualSetParentSkuForItem(item);
    const isSplit = parentSku && (String(item.sku).toUpperCase().includes('-KK') || String(item.sku).toUpperCase().includes('-KP'));
    if (!isSplit) {
      regularItems.push(item);
      continue;
    }
  }

  const collapsedItems = [
    ...regularItems,
  ];
  
  const bestByKey = new Map();
  for (const item of collapsedItems) {
    const key = lineItemDedupeKey(item);
    console.log(`Dedupe key for ${item.id} (${item.sku}):`, key);
    const existing = bestByKey.get(key);
    if (!existing) {
      bestByKey.set(key, item);
    }
  }
  return Array.from(bestByKey.values());
};

async function test() {
  const { data: items } = await supabase
    .from('indubindu_order_items')
    .select('*')
    .eq('order_id', 'O-7163829944511');

  console.log(`Fetched ${items.length} items from DB.`);
  const output = dedupeDbItems(items);
  console.log(`After dedupe: ${output.length} items.`);
}

test().catch(console.error);
