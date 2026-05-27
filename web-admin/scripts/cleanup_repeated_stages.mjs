#!/usr/bin/env node
// check_specific_orders.mjs — Verify the timeline for the specific orders mentioned

import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SUPABASE_SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA';
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

// Also re-run full cleanup with process.exit at end
const ALLOWED_TRANSITIONS = {
  confirmed:         new Set(['readyForCutting', 'readyForQc']),
  readyForCutting:   new Set(['inCutting']),
  inCutting:         new Set(['readyForStitching']),
  readyForStitching: new Set(['inStitching']),
  inStitching:       new Set(['readyForHandwork', 'readyForQc']),
  readyForHandwork:  new Set(['inHandwork']),
  inHandwork:        new Set(['readyForQc']),
  readyForQc:        new Set(['readyForShipping', 'readyForRework']),
  readyForRework:    new Set(['inRework']),
  inRework:          new Set(['readyForQc']),
  rework:            new Set(['inRework']),
  readyForShipping:  new Set(['shipped']),
  shipped:           new Set(['delivered']),
  delivered:         new Set(),
  cancelled:         new Set(),
};

function cleanTimeline(timeline) {
  if (!Array.isArray(timeline) || timeline.length === 0) return { clean: timeline, dirty: false };
  const sorted = [...timeline].sort((a, b) => {
    const ta = a.startedAt || a.completedAt || '';
    const tb = b.startedAt || b.completedAt || '';
    return ta.localeCompare(tb);
  });
  const kept = [];
  const stageSeen = {};
  for (const entry of sorted) {
    const stage = entry.stage;
    if (!stage) continue;
    stageSeen[stage] = (stageSeen[stage] || 0) + 1;
    const count = stageSeen[stage];
    if (count === 1) { kept.push(entry); continue; }
    if (stage === 'readyForQc' && count === 2) {
      const hadInRework = kept.some(e => e.stage === 'inRework');
      if (hadInRework) { kept.push(entry); continue; }
    }
    console.log(`    ↳ DROP duplicate stage="${stage}" (occurrence #${count})`);
  }
  return { clean: kept, dirty: kept.length !== timeline.length };
}

async function checkOrders(orderNumbers) {
  console.log(`\n📋 Checking specific orders: ${orderNumbers.join(', ')}\n`);
  for (const orderNum of orderNumbers) {
    // Try both with and without O- prefix
    const orderId = orderNum.startsWith('O-') ? orderNum : `O-${orderNum}`;
    const { data: items, error } = await supabase
      .from('indubindu_order_items')
      .select('id, order_id, workflow_status, raw, sku, product_name, size')
      .eq('order_id', orderId);
    if (error) { console.error(`  ❌ Error fetching ${orderId}:`, error.message); continue; }
    if (!items || items.length === 0) { console.log(`  ⚪ No items found for ${orderId}`); continue; }
    console.log(`  Order ${orderId}: ${items.length} item(s)`);
    for (const row of items) {
      const raw = row.raw && typeof row.raw === 'object' ? row.raw : {};
      const timeline = Array.isArray(raw.stageTimeline) ? raw.stageTimeline : [];
      const { clean, dirty } = cleanTimeline(timeline);
      if (dirty) {
        console.log(`  ⚠️  Item ${row.id} (SKU: ${row.sku || '?'}): ${timeline.length} → ${clean.length} entries`);
        for (const removed of timeline.filter(o => !clean.some(k =>
          k.stage === o.stage && (k.startedAt||'') === (o.startedAt||'') && (k.completedAt||'') === (o.completedAt||'')
        ))) {
          console.log(`       🗑  stage="${removed.stage}" startedAt="${removed.startedAt||''}"`);
        }
        const updatedRaw = { ...raw, stageTimeline: clean };
        const { error: updateError } = await supabase
          .from('indubindu_order_items')
          .update({ raw: updatedRaw, updated_at: new Date().toISOString() })
          .eq('id', row.id);
        if (updateError) console.error(`       ❌ Update failed: ${updateError.message}`);
        else console.log(`       ✅ Fixed.`);
      } else {
        console.log(`  ✅ Item ${row.id} (${row.sku||'?'}, stage: ${row.workflow_status}): timeline is clean (${timeline.length} entries)`);
        // Print the timeline for visibility
        for (const e of timeline) {
          console.log(`     → ${e.stage} at ${e.startedAt || e.completedAt || '?'}`);
        }
      }
    }
  }
}

async function fullScan() {
  let page = 0;
  const PAGE_SIZE = 200;
  let totalFound = 0, totalFixed = 0, totalErrors = 0;
  console.log('\n🔍 Full scan of all indubindu_order_items...');
  while (true) {
    const { data: rows, error } = await supabase
      .from('indubindu_order_items')
      .select('id, order_id, workflow_status, raw, sku')
      .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);
    if (error) { console.error('❌ Query error:', error.message); break; }
    if (!rows || rows.length === 0) break;
    for (const row of rows) {
      const raw = row.raw && typeof row.raw === 'object' ? row.raw : {};
      const timeline = Array.isArray(raw.stageTimeline) ? raw.stageTimeline : [];
      if (timeline.length === 0) continue;
      const { clean, dirty } = cleanTimeline(timeline);
      if (!dirty) continue;
      totalFound++;
      console.log(`\n⚠️  ${row.id} (Order: ${row.order_id}): ${timeline.length} → ${clean.length} entries`);
      const updatedRaw = { ...raw, stageTimeline: clean };
      const { error: updateError } = await supabase
        .from('indubindu_order_items')
        .update({ raw: updatedRaw, updated_at: new Date().toISOString() })
        .eq('id', row.id);
      if (updateError) { console.error(`  ❌ ${updateError.message}`); totalErrors++; }
      else { console.log(`  ✅ Fixed.`); totalFixed++; }
    }
    page++;
    if (rows.length < PAGE_SIZE) break;
  }
  console.log(`\n════════════════════════════════════════`);
  console.log(`Full scan complete: ${totalFound} dirty items, ${totalFixed} fixed, ${totalErrors} errors`);
}

async function run() {
  // First check the specific orders you mentioned
  await checkOrders(['900148917', '900148916', 'O-7170044297407']);
  // Then full scan for anything else
  await fullScan();
  console.log('\n✅ All done.');
  process.exit(0);
}

run().catch(err => { console.error('Fatal:', err); process.exit(1); });
