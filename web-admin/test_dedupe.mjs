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
  const rawLineId = (rawId.startsWith('gid://shopify/LineItem/') ? rawId.replace(/^gid:\/\/shopify\/LineItem\//, '') : '')
    || rawId.match(/(?:MI-SH-|^O-)\d+-(\d+)-\d+$/)?.[1]
    || itemId.match(/(?:MI-SH-|^O-)\d+-(\d+)-\d+$/)?.[1]
    || '';
  if (rawLineId) return `${normalizeText(item.order_id)}:${rawLineId}:${rawChildSku || rawDisplaySku || normalizeText(item.sku)}:${normalizeSize(item.size)}`;
  return `${normalizeText(item.order_id)}:${normalizeText(item.variant_id)}:${normalizeText(item.sku)}:${normalizeSize(item.size)}:${normalizeText(item.product_name)}`;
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
    if (!parentSku) {
      regularItems.push(item);
      continue;
    }
    const groupKey = `${normalizeText(item.order_id)}:${parentSku}:${normalizeSize(item.size)}:${baseLineItemToken(item)}`;
    const bucket = mergedDualGroups.get(groupKey) || [];
    bucket.push(item);
    mergedDualGroups.set(groupKey, bucket);
  }

  console.log('mergedDualGroups keys:', Array.from(mergedDualGroups.keys()));
  for (const [key, val] of mergedDualGroups.entries()) {
    console.log(`Group ${key} has ${val.length} items:`, val.map(v => ({ id: v.id, status: v.workflow_status })));
  }

  const collapsedItems = [
    ...regularItems,
    ...Array.from(mergedDualGroups.values()).map((rows) => {
      const ranked = [...rows].sort((a, b) => itemRank(b) - itemRank(a));
      return ranked[0];
    }).filter(Boolean),
  ];
  
  console.log('collapsedItems:', collapsedItems.map(c => ({ id: c.id, status: c.workflow_status })));

  const bestByKey = new Map();
  for (const item of collapsedItems) {
    const key = lineItemDedupeKey(item);
    console.log(`Dedupe key for ${item.id}:`, key);
    const existing = bestByKey.get(key);
    if (!existing || itemRank(item) > itemRank(existing)) {
      bestByKey.set(key, item);
    }
  }
  return Array.from(bestByKey.values());
};

async function test() {
  const { data: items } = await supabase
    .from('indubindu_order_items')
    .select('*')
    .eq('order_id', 'O-7078650675391');

  console.log('Fetched items:', items.map(i => ({ id: i.id, status: i.workflow_status, sku: i.sku })));
  const deduped = dedupeDbItems(items);
  console.log('Deduped output:', deduped.map(d => ({ id: d.id, status: d.workflow_status })));
}

test().catch(console.error);
