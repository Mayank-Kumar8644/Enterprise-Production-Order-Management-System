/**
 * Diagnostic: check current state of KS items in the active queue.
 * Shows what's actually in the DB for in-progress orders.
 */
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA';

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

const QUEUE_STAGES = [
  'confirmed','readyForCutting','inCutting',
  'readyForStitching','inStitching','readyForRework','inRework',
  'readyForHandwork','inHandwork','readyForQc','inQc',
  'readyForPacking','inPacking'
];

async function diagnose() {
  // Fetch ALL items in the active queue (not just KS)
  const { data: queueItems, error } = await supabase
    .from('indubindu_order_items')
    .select('id, order_id, sku, product_code, workflow_status')
    .in('workflow_status', QUEUE_STAGES);

  if (error) { console.error('Error:', error.message); return; }

  console.log(`Total queue items: ${queueItems?.length ?? 0}`);

  // Group by (order_id, baseId) - find rows with same base item id
  const baseId = (id) => String(id || '').replace(/-\d+$/, '');
  const groups = new Map();
  for (const item of queueItems || []) {
    const key = `${item.order_id}::${baseId(item.id)}`;
    const bucket = groups.get(key) || [];
    bucket.push(item);
    groups.set(key, bucket);
  }

  // Find groups with more than 1 row
  const multiRowGroups = Array.from(groups.entries()).filter(([, rows]) => rows.length > 1);
  console.log(`\nGroups with >1 row (potential KK+KP pairs): ${multiRowGroups.length}`);

  for (const [key, rows] of multiRowGroups.slice(0, 20)) {
    console.log(`\nGroup: ${key} (${rows.length} rows):`);
    for (const r of rows) {
      console.log(`  id=${r.id} | product_code=${r.product_code} | sku=${r.sku} | status=${r.workflow_status}`);
    }
  }

  // Summarise SKU patterns
  const skuPatterns = { ksParent: 0, kkChild: 0, kpChild: 0, compound_kk: 0, compound_kp: 0, other: 0 };
  for (const item of queueItems || []) {
    const pc = String(item.product_code || '').toUpperCase();
    const s = String(item.sku || '').toUpperCase();
    if (/^KS\d{1,3}[A-Z]\d{2,5}D$/.test(pc)) skuPatterns.ksParent++;
    else if (/^KK\d/.test(pc)) skuPatterns.kkChild++;
    else if (/^KP\d/.test(pc)) skuPatterns.kpChild++;
    else if (/^KS.*-KK\d/.test(s)) skuPatterns.compound_kk++;
    else if (/^KS.*-KP\d/.test(s)) skuPatterns.compound_kp++;
    else skuPatterns.other++;
  }
  console.log('\nQueue items by sku pattern:');
  console.log('  KS parent sku (merged):   ', skuPatterns.ksParent);
  console.log('  KK child product_code:     ', skuPatterns.kkChild);
  console.log('  KP child product_code:     ', skuPatterns.kpChild);
  console.log('  Compound KS-KK sku:        ', skuPatterns.compound_kk);
  console.log('  Compound KS-KP sku:        ', skuPatterns.compound_kp);
  console.log('  Other (non-KS):            ', skuPatterns.other);
}

diagnose().catch(err => { console.error('Fatal:', err); process.exit(1); });
