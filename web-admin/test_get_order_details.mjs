import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA';
const supabase = createClient(SUPABASE_URL, SERVICE_KEY);

const DUAL_SET_PATTERN = /^KS\d{1,3}[A-Z]\d{2,5}D$/;
const isDualSetSku = (value) => DUAL_SET_PATTERN.test(normalizeText(value).toUpperCase());
const normalizeText = (val) => String(val || '').trim();
const normalizeSize = (val) => String(val || '').trim().toUpperCase();

const dualSetParentSkuForItem = (item) => {
  const raw = item?.raw && typeof item.raw === 'object' ? item.raw : {};
  const candidates = [
    raw.parentSku,
    item?.product_code,
    raw.displaySku,
    item?.sku
  ];
  for (const val of candidates) {
    const clean = normalizeText(val);
    if (clean && isDualSetSku(clean)) return clean.toUpperCase();
  }
  return null;
};

const baseLineItemToken = (item) => {
  const raw = item?.raw && typeof item.raw === 'object' ? item.raw : {};
  const itemId = normalizeText(item.id);
  const rawId = normalizeText(raw.id);
  return (rawId.startsWith('gid://shopify/LineItem/') ? rawId.replace(/^gid:\/\/shopify\/LineItem\//, '') : '')
    || rawId.match(/(?:MI-SH-|^O-)\d+-(\d+)-\d+$/)?.[1]
    || itemId.match(/(?:MI-SH-|^O-)\d+-(\d+)-\d+$/)?.[1]
    || normalizeText(item.variant_id)
    || itemId;
};

const lineItemDedupeKey = (item) => {
  const raw = item?.raw && typeof item.raw === 'object' ? item.raw : {};
  const itemId = normalizeText(item.id);
  const rawId = normalizeText(raw.id);
  const rawChildSku = normalizeText(raw.childSku);
  const rawDisplaySku = normalizeText(raw.displaySku);
  
  // Extract unique piece suffix (e.g. -1, -2) from database ID or raw ID to preserve separate garments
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

const stageScore = (value) => {
  const stage = normalizeText(value);
  const table = new Map([
    ['pendingConfirmation', 0],
    ['confirmed', 10],
    ['readyForQc', 20],
    ['readyForCutting', 30],
    ['inCutting', 40],
    ['readyForStitching', 50],
    ['inStitching', 60],
    ['readyForHandwork', 70],
    ['inHandwork', 80],
    ['readyForRework', 90],
    ['inRework', 100],
    ['readyForPackaging', 110],
    ['inPackaging', 120],
    ['readyForShipping', 140],
    ['shipped', 150],
    ['delivered', 160],
    ['cancelled', -10],
  ]);
  return table.get(stage) ?? 0;
};

const itemRank = (item) => {
  let score = 0;
  const id = normalizeText(item.id);
  const stage = normalizeText(item.workflow_status);
  if (id.startsWith('MI-SH-')) score += 20;
  if (stage && stage !== 'pendingConfirmation') score += 100;
  score += stageScore(stage);
  if (normalizeText(item.inventory_status)) score += 50;
  if (Number(item.unit_price || 0) > 0 || Number(item.line_price || 0) > 0) score += 10;
  return score;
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
    const groupKey = `${normalizeText(item.order_id)}:${parentSku}:${normalizeSize(item.size)}:${baseLineItemToken(item)}`;
    const bucket = mergedDualGroups.get(groupKey) || [];
    bucket.push(item);
    mergedDualGroups.set(groupKey, bucket);
  }

  const collapsedItems = [
    ...regularItems,
    ...Array.from(mergedDualGroups.values()).map((rows) => rows[0]).filter(Boolean),
  ];
  
  const bestByKey = new Map();
  for (const item of collapsedItems) {
    const key = lineItemDedupeKey(item);
    const existing = bestByKey.get(key);
    if (!existing || itemRank(item) > itemRank(existing)) {
      bestByKey.set(key, item);
    }
  }
  return Array.from(bestByKey.values());
};

async function test() {
  const orderId = 'O-7163829944511';
  const { data: order } = await supabase
    .from('indubindu_orders')
    .select('*')
    .eq('id', orderId)
    .maybeSingle();

  const { data: items } = await supabase
    .from('indubindu_order_items')
    .select('*')
    .eq('order_id', orderId);

  const fallbackUnitPrice = Math.max(0, Number(order.order_value || 0)) / Math.max(1, Number(order.total_items || (items || []).length || 0));

  const mappedItems = dedupeDbItems(items || []).map((item) => ({
    id: item.id,
    quantity: item.quantity,
    unitPrice: item.unit_price,
    linePrice: item.line_price,
    rawQuantity: item.raw?.quantity,
  }));

  console.log('Mapped Items:', JSON.stringify(mappedItems, null, 2));
}

test().catch(console.error);
