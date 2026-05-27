import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA';
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

const STAGE_ORDER = [
  'pendingConfirmation', 'confirmed', 'readyForCutting', 'inCutting',
  'readyForStitching', 'inStitching', 'readyForRework', 'inRework',
  'readyForHandwork', 'inHandwork', 'readyForQc', 'inQc',
  'readyForPacking', 'readyForPackaging', 'inPacking', 'packed', 'shipped', 'delivered'
];

const stageRank = (s) => {
  const i = STAGE_ORDER.indexOf(String(s || ''));
  return i >= 0 ? i : 999; // unknown status goes to end
};

const baseId = (id) => String(id || '').trim().replace(/-\d+$/, '');

const extractParentKsSku = (val) => {
  if (!val) return null;
  const str = String(val).trim().toUpperCase();
  
  // Match standard KS...D pattern
  const ksMatch = str.match(/^KS([A-Z0-9]+)D(?:-.*)?$/);
  if (ksMatch) return `KS${ksMatch[1]}D`;
  
  // Match standard KK/KP... pattern
  const kkKpMatch = str.match(/^K[KP]([A-Z0-9]+)$/);
  if (kkKpMatch) return `KS${kkKpMatch[1]}D`;
  
  // Match compound pattern like KS...D-KK...
  const compoundMatch = str.match(/^(KS[A-Z0-9]+D)-K[KP]/);
  if (compoundMatch) return compoundMatch[1];
  
  // Generic match for K[KP] inside any string
  const generalKkKp = str.match(/K[KP]([A-Z0-9]+)/);
  if (generalKkKp) return `KS${generalKkKp[1]}D`;

  return null;
};

const isKk = (r) => {
  const c = String(r.product_code || '').toUpperCase();
  const s = String(r.sku || '').toUpperCase();
  return /^KK\d/.test(c) || /^KK\d/.test(s) || /-KK\d/.test(s);
};

const isKp = (r) => {
  const c = String(r.product_code || '').toUpperCase();
  const s = String(r.sku || '').toUpperCase();
  return /^KP\d/.test(c) || /^KP\d/.test(s) || /-KP\d/.test(s);
};

const isKs = (r) => {
  const c = String(r.product_code || '').toUpperCase();
  const s = String(r.sku || '').toUpperCase();
  return /^KS\d.*D$/.test(c) || (/^KS\d.*D$/.test(s) && !/-KK\d/.test(s) && !/-KP\d/.test(s));
};

async function fetchAllItems() {
  const all = [];
  let from = 0;
  const TERMINAL_STATUSES = '(shipped,delivered,cancelled)';
  while (true) {
    console.log(`Fetching items range ${from} to ${from + 999}...`);
    const { data, error } = await supabase
      .from('indubindu_order_items')
      .select('*')
      .not('workflow_status', 'in', TERMINAL_STATUSES)
      .or('sku.ilike.%kk%,sku.ilike.%kp%,product_code.ilike.%kk%,product_code.ilike.%kp%,sku.ilike.ks%d,product_code.ilike.ks%d')
      .order('id', { ascending: true })
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;
    all.push(...data);
    if (data.length < 1000) break;
    from += 1000;
  }
  return all;
}

async function run() {
  const isCommit = process.argv.includes('--commit');
  console.log(`=== KS MERGE SCRIPT V3 (BUG-FREE QUANTITY MERGING) ===`);
  console.log(`Mode: ${isCommit ? 'COMMIT CHANGES TO DATABASE' : 'DRY RUN (no changes made)'}\n`);

  console.log('Fetching all KS family order items with stable sorting...');
  const allItems = await fetchAllItems();
  console.log(`Fetched ${allItems.length} total items.`);

  // Group by (order_id, baseId, parentKsSku, bundleIndex)
  const groups = new Map();
  for (const item of allItems) {
    const parentSku = extractParentKsSku(item.sku) || extractParentKsSku(item.product_code);
    if (!parentSku) continue; // non-KS item

    const bId = baseId(item.id);
    
    // Parse suffix to determine bundle index correctly
    const suffixMatch = String(item.id || '').match(/-(\d+)$/);
    const suffix = suffixMatch ? parseInt(suffixMatch[1], 10) : 1;
    let bundleIndex = 0;
    if (isKk(item) || isKp(item)) {
      bundleIndex = Math.floor((suffix - 1) / 2);
    } else {
      bundleIndex = suffix - 1;
    }

    const key = `${item.order_id}::${bId}::${parentSku}::${bundleIndex}`;
    
    const bucket = groups.get(key) || [];
    bucket.push({ ...item, _parentKsSku: parentSku, _bundleIndex: bundleIndex });
    groups.set(key, bucket);
  }

  console.log(`Found ${groups.size} distinct KS item groups (grouped by bundleIndex).\n`);

  let processedCount = 0;
  let singleRowUpdates = 0;
  let multiRowMerges = 0;
  let deletedRowsCount = 0;

  for (const [key, rows] of groups.entries()) {
    const [orderId, bId, pSku, bundleIdx] = key.split('::');
    const childCodes = (() => {
      const m = pSku.match(/^KS([A-Z0-9]+)D$/i);
      return m ? [`KK${m[1]}`, `KP${m[1]}`] : [];
    })();

    if (rows.length === 1) {
      // Single leftover KK or KP row (or already merged but needs check)
      const item = rows[0];
      
      const needsUpdate = 
        item.sku !== pSku ||
        item.product_code !== pSku ||
        !item.production_codes ||
        item.production_codes.length !== childCodes.length ||
        !item.production_codes.includes(childCodes[0]) ||
        item.raw?.displaySku !== pSku ||
        item.raw?.parentSku !== pSku ||
        item.raw?.childSku !== pSku ||
        item.raw?.workflowStatus !== item.workflow_status ||
        item.raw?.currentStage !== item.workflow_status;

      if (needsUpdate) {
        singleRowUpdates++;
        console.log(`[SINGLE] Group ${key} has 1 item (${item.id}) that needs formatting to clean KS:`);
        console.log(`  Current: SKU=${item.sku} | PC=${item.product_code} | DB_Status=${item.workflow_status} | RAW_Status=${item.raw?.workflowStatus}`);
        
        const mergedRaw = {
          ...(item.raw && typeof item.raw === 'object' ? item.raw : {}),
          displaySku: pSku,
          parentSku: pSku,
          childSku: pSku,
          splitPieceIndex: 1,
          splitPieceCount: 1,
          dualQrCodes: childCodes,
          workflowStatus: item.workflow_status,
          currentStage: item.workflow_status,
        };
        delete mergedRaw.subItemLabel;

        if (isCommit) {
          const { error } = await supabase
            .from('indubindu_order_items')
            .update({
              sku: pSku,
              product_code: pSku,
              production_codes: childCodes,
              raw: mergedRaw
            })
            .eq('id', item.id);
          if (error) {
            console.error(`  ✗ Error updating ${item.id}: ${error.message}`);
          } else {
            console.log(`  ✓ Successfully updated to clean KS`);
          }
        } else {
          console.log(`  -> Plan to update to SKU=${pSku}, PC=${pSku}, raw updated.`);
        }
      }
    } else {
      // Multi-row group (e.g. KK + KP, KS + KP, KS + KK)
      // Choose master row
      let master = rows.find(isKs);
      if (!master) master = rows.find(isKk);
      if (!master) master = rows.find(isKp);
      if (!master) master = rows[0];

      const secondaries = rows.filter(r => r.id !== master.id);

      multiRowMerges++;
      console.log(`[MERGE] Group ${key} has ${rows.length} items to merge:`);
      for (const r of rows) {
        console.log(`  - ID=${r.id} | SKU=${r.sku} | PC=${r.product_code} | DB_Status=${r.workflow_status} | RAW_Status=${r.raw?.workflowStatus}`);
      }

      // Resolve status: MINIMUM rank (earliest stage) wins!
      let statuses = rows.map(r => {
        const sList = [];
        if (r.workflow_status) sList.push(r.workflow_status);
        if (r.raw?.workflowStatus) sList.push(r.raw.workflowStatus);
        if (r.raw?.currentStage) sList.push(r.raw.currentStage);
        return sList;
      }).flat().filter(Boolean);

      // Dedup statuses
      statuses = Array.from(new Set(statuses));

      // Sort by rank ascending (earlier stage first)
      statuses.sort((a, b) => stageRank(a) - stageRank(b));
      const chosenStatus = statuses[0] || master.workflow_status || 'confirmed';

      console.log(`  -> Selected Master: ${master.id}`);
      console.log(`  -> Candidate statuses: ${statuses.join(', ')} | Chosen Status: ${chosenStatus}`);

      // Merge timelines
      const combinedTimeline = [];
      for (const r of rows) {
        const tl = Array.isArray(r.raw?.stageTimeline) ? r.raw.stageTimeline : [];
        for (const entry of tl) {
          if (!combinedTimeline.some(x => x.stage === entry.stage)) {
            combinedTimeline.push(entry);
          }
        }
      }

      // Merge notes
      const notes = Array.from(new Set(rows.map(r => r.item_notes).filter(Boolean)));
      const mergedNotes = notes.length > 0 ? notes.join(' | ') : null;

      // Merge QC Decision
      const qcDecisions = rows.map(r => r.raw?.qcDecision).filter(Boolean);
      qcDecisions.sort((a, b) => {
        if (a.approved !== b.approved) return a.approved ? 1 : -1; // rejected first
        return new Date(b.inspectedAt) - new Date(a.inspectedAt); // latest first
      });
      const chosenQcDecision = qcDecisions[0] || null;

      // Merge other properties
      const inventoryUsed = rows.some(r => r.inventory_used);
      const inventoryStatus = rows.some(r => r.inventory_status === 'in_stock') ? 'in_stock' : master.inventory_status;

      const mergedRaw = {
        ...(master.raw && typeof master.raw === 'object' ? master.raw : {}),
        displaySku: pSku,
        parentSku: pSku,
        childSku: pSku,
        splitPieceIndex: 1,
        splitPieceCount: 1,
        dualQrCodes: childCodes,
        workflowStatus: chosenStatus,
        currentStage: chosenStatus,
        stageTimeline: combinedTimeline.length ? combinedTimeline : undefined,
        qcDecision: chosenQcDecision || undefined,
        inventoryUsed,
        inventoryStatus,
      };
      delete mergedRaw.subItemLabel;
      if (mergedNotes) {
        mergedRaw.itemNotes = mergedNotes;
        mergedRaw.adminNote = mergedNotes;
        mergedRaw.sharedInstructions = mergedNotes;
      }

      if (isCommit) {
        // Update master
        const { error: masterErr } = await supabase
          .from('indubindu_order_items')
          .update({
            sku: pSku,
            product_code: pSku,
            production_codes: childCodes,
            item_notes: mergedNotes,
            workflow_status: chosenStatus,
            inventory_used: inventoryUsed,
            inventory_status: inventoryStatus,
            raw: mergedRaw
          })
          .eq('id', master.id);

        if (masterErr) {
          console.error(`  ✗ Error updating master ${master.id}: ${masterErr.message}`);
          continue;
        }
        console.log(`  ✓ Successfully updated master ${master.id}`);

        // Delete secondaries
        for (const sec of secondaries) {
          const { error: delErr } = await supabase
            .from('indubindu_order_items')
            .delete()
            .eq('id', sec.id);
          if (delErr) {
            console.error(`  ✗ Error deleting redundant row ${sec.id}: ${delErr.message}`);
          } else {
            console.log(`  ✓ Deleted redundant row ${sec.id}`);
            deletedRowsCount++;
          }
        }
      } else {
        console.log(`  -> Plan to update master ${master.id} and delete secondaries: ${secondaries.map(s => s.id).join(', ')}`);
      }
    }
    processedCount++;
  }

  console.log(`\n=== Migration Summary ===`);
  console.log(`  Processed Groups:      ${processedCount}`);
  console.log(`  Single-row formatting: ${singleRowUpdates}`);
  console.log(`  Multi-row merges:      ${multiRowMerges}`);
  console.log(`  Deleted redundant:     ${deletedRowsCount}`);
}

run().catch(err => {
  console.error('Fatal:', err);
  process.exit(1);
});
