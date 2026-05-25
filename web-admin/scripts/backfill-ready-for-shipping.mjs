import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL;
const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!url || !serviceRole) {
  console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}

const supabase = createClient(url, serviceRole, { auth: { persistSession: false } });

const normalizeStage = (stage) => {
  const token = String(stage || '').trim();
  if (token === 'readyForPackaging' || token === 'inPackaging') return 'readyForShipping';
  return token;
};

const normalizeRaw = (raw) => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const next = { ...raw };
  if (next.currentStage === 'readyForPackaging' || next.currentStage === 'inPackaging') {
    next.currentStage = 'readyForShipping';
  }
  if (next.workflowStatus === 'readyForPackaging' || next.workflowStatus === 'inPackaging') {
    next.workflowStatus = 'readyForShipping';
  }
  if (Array.isArray(next.stageTimeline)) {
    next.stageTimeline = next.stageTimeline.map((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
      const stage = String(entry.stage || '').trim();
      if (stage === 'readyForPackaging' || stage === 'inPackaging') {
        return { ...entry, stage: 'readyForShipping' };
      }
      return entry;
    });
  }
  return next;
};

const patchRows = async (table, rows, buildPatch) => {
  let updated = 0;
  for (const row of rows) {
    const patch = buildPatch(row);
    if (!patch) continue;
    const { error } = await supabase.from(table).update(patch).eq('id', row.id);
    if (error) throw error;
    updated += 1;
  }
  return updated;
};

const { data: itemRows, error: itemError } = await supabase
  .from('indubindu_order_items')
  .select('id, workflow_status, raw')
  .in('workflow_status', ['readyForPackaging', 'inPackaging']);

if (itemError) throw itemError;

const updatedItems = await patchRows('indubindu_order_items', itemRows || [], (row) => {
  const nextStage = normalizeStage(row.workflow_status);
  if (nextStage === row.workflow_status) return null;
  return {
    workflow_status: nextStage,
    raw: normalizeRaw(row.raw),
  };
});

const { data: orderRows, error: orderError } = await supabase
  .from('indubindu_orders')
  .select('id, status')
  .eq('status', 'readyForPackaging');

if (orderError) throw orderError;

const updatedOrders = await patchRows('indubindu_orders', orderRows || [], (row) => {
  if (row.status !== 'readyForPackaging') return null;
  return { status: 'readyForShipping' };
});

console.log(JSON.stringify({
  updatedItems,
  updatedOrders,
  itemCandidates: itemRows?.length || 0,
  orderCandidates: orderRows?.length || 0,
}, null, 2));
