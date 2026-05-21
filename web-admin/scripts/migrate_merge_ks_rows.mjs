/**
 * DB Migration v4: Merge KK+KP queue rows into single KS rows.
 * Fetches ONLY active queue items, groups KK+KP pairs by order_id+baseItemId,
 * updates KK row to KS sku, deletes KP row.
 */
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA';
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

const QUEUE_STAGES = [
  'confirmed','readyForCutting','inCutting',
  'readyForStitching','inStitching','readyForRework','inRework',
  'readyForHandwork','inHandwork','readyForQc','inQc',
  'readyForPacking','inPacking','pendingConfirmation'
];

const STAGE_ORDER = [
  'pendingConfirmation','confirmed','readyForCutting','inCutting',
  'readyForStitching','inStitching','readyForRework','inRework',
  'readyForHandwork','inHandwork','readyForQc','inQc',
  'readyForPacking','inPacking','packed','shipped','delivered',
];
const stageRank = (s) => { const i = STAGE_ORDER.indexOf(String(s||'')); return i >= 0 ? i : -1; };
const baseId = (id) => String(id || '').replace(/-\d+$/, '');

/** Derive parent KS sku from product_code or sku. */
const parentKsSku = (row) => {
  for (const val of [row.product_code, row.sku]) {
    const t = String(val || '').trim().toUpperCase();
    const child = t.match(/^K[KP](\d{1,3}[A-Z]\d{2,5})$/);
    if (child) return `KS${child[1]}D`;
    const compound = t.match(/^(KS\d{1,3}[A-Z]\d{2,5}D)-K[KP]/);
    if (compound) return compound[1];
  }
  return null;
};

const isKk = (r) => {
  const c = String(r.product_code||'').toUpperCase();
  const s = String(r.sku||'').toUpperCase();
  return /^KK\d/.test(c) || /^KK\d/.test(s) || /-KK\d/.test(s);
};
const isKp = (r) => {
  const c = String(r.product_code||'').toUpperCase();
  const s = String(r.sku||'').toUpperCase();
  return /^KP\d/.test(c) || /^KP\d/.test(s) || /-KP\d/.test(s);
};

async function fetchQueue() {
  const all = [];
  let from = 0;
  while (true) {
    const { data, error } = await supabase
      .from('indubindu_order_items')
      .select('id, order_id, sku, product_code, production_codes, item_notes, raw, workflow_status, barcode, inventory_status, inventory_used, inventory_quantity_used, size, created_at')
      .in('workflow_status', QUEUE_STAGES)
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;
    all.push(...data);
    if (data.length < 1000) break;
    from += 1000;
  }
  return all;
}

async function migrate() {
  console.log('Fetching all active queue items (paginated)...');
  const items = await fetchQueue();
  console.log(`Queue items fetched: ${items.length}`);

  // Group by (order_id, baseId)
  const groups = new Map();
  for (const item of items || []) {
    const ps = parentKsSku(item);
    if (!ps) continue; // non-KS item
    const key = `${item.order_id}::${baseId(item.id)}`;
    const bucket = groups.get(key) || [];
    bucket.push({ ...item, _parentKsSku: ps });
    groups.set(key, bucket);
  }

  const pairs = Array.from(groups.values()).filter(rows => rows.length > 1);
  console.log(`Multi-row KS groups: ${pairs.length}`);

  let merged = 0, errors = 0;
  const toDelete = [];

  for (const rows of pairs) {
    const ps = rows[0]._parentKsSku;
    const kkRows = rows.filter(isKk).sort((a,b) => a.id.localeCompare(b.id));
    const kpRows = rows.filter(isKp).sort((a,b) => a.id.localeCompare(b.id));

    if (!kkRows.length || !kpRows.length) {
      console.warn(`  Skipping group (can't split KK/KP): ${rows.map(r=>r.id).join(', ')}`);
      continue;
    }

    const childCodes = (() => {
      const m = ps.match(/^KS(\d{1,3}[A-Z]\d{2,5})D$/i);
      return m ? [`KK${m[1]}`, `KP${m[1]}`] : [];
    })();

    const pairCount = Math.min(kkRows.length, kpRows.length);
    for (let i = 0; i < pairCount; i++) {
      const kk = kkRows[i];
      const kp = kpRows[i];
      const bestStatus = stageRank(kk.workflow_status) >= stageRank(kp.workflow_status) ? kk.workflow_status : kp.workflow_status;

      const kkRaw = (kk.raw && typeof kk.raw === 'object' ? kk.raw : {});
      const kpRaw = (kp.raw && typeof kp.raw === 'object' ? kp.raw : {});
      const kkTl = Array.isArray(kkRaw.stageTimeline) ? kkRaw.stageTimeline : [];
      const kpTl = Array.isArray(kpRaw.stageTimeline) ? kpRaw.stageTimeline : [];
      const timeline = [...kkTl];
      for (const e of kpTl) { if (!timeline.some(x => x.stage === e.stage)) timeline.push(e); }
      const note = [kk.item_notes, kp.item_notes].find(n => String(n||'').trim()) || null;

      const mergedRaw = {
        ...kkRaw,
        displaySku: ps, parentSku: ps, childSku: ps,
        splitPieceIndex: 1, splitPieceCount: 1,
        dualQrCodes: childCodes,
        stageTimeline: timeline.length ? timeline : undefined,
      };
      delete mergedRaw.subItemLabel;
      if (note) { mergedRaw.itemNotes = note; mergedRaw.adminNote = note; mergedRaw.sharedInstructions = note; }
      else { delete mergedRaw.itemNotes; delete mergedRaw.adminNote; delete mergedRaw.sharedInstructions; }

      const { error: updErr } = await supabase
        .from('indubindu_order_items')
        .update({ sku: ps, product_code: ps, production_codes: childCodes, item_notes: note, raw: mergedRaw, workflow_status: bestStatus })
        .eq('id', kk.id);

      if (updErr) { console.error(`  ✗ Update ${kk.id}: ${updErr.message}`); errors++; continue; }
      toDelete.push(kp.id);
      merged++;
      console.log(`  ✓ ${kk.id} + ${kp.id} → ${ps}`);
    }
    for (let i = pairCount; i < kpRows.length; i++) toDelete.push(kpRows[i].id);
  }

  if (toDelete.length) {
    console.log(`\nDeleting ${toDelete.length} merged KP row(s)...`);
    for (let i = 0; i < toDelete.length; i += 100) {
      const batch = toDelete.slice(i, i + 100);
      const { error: delErr } = await supabase.from('indubindu_order_items').delete().in('id', batch);
      if (delErr) { console.error(`Delete error: ${delErr.message}`); errors++; }
    }
    console.log('  Done.');
  }

  console.log('\n=== Migration v4 complete ===');
  console.log(`  Merged:  ${merged}`);
  console.log(`  Errors:  ${errors}`);
  console.log(`  Deleted: ${toDelete.length}`);
}

migrate().catch(err => { console.error('Fatal:', err); process.exit(1); });
