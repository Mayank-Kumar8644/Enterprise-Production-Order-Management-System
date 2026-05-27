import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA';
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

// Extract parent SKU for dual sets (e.g. KS72J3038D)
const dualSetParentSkuForItem = (item) => {
  const raw = item?.raw && typeof item.raw === 'object' ? item.raw : {};
  const candidates = [
    item?.parentSku,
    item?.sku,
    raw.parentSku,
    raw.displaySku
  ];
  for (const val of candidates) {
    if (!val) continue;
    const match = String(val).toUpperCase().match(/(KS\d{1,3}[A-Z]\d{2,5}D)/);
    if (match) return match[1];
  }
  return null;
};

// Generate KK and KP production codes for a given parent SKU
const generateProductionCodes = (parentSku) => {
  const body = parentSku.replace(/^KS/i, '').replace(/D$/i, '');
  return [
    `${parentSku}-KK${body}`,
    `${parentSku}-KP${body}`
  ];
};

async function mergeMasterStateAndDb() {
  console.log('--- STARTING MASTER CONSOLIDATION ---');

  // 1. Fetch the master state shopify-cache
  console.log('Fetching master state shopify-cache from indubindu_app_state...');
  const { data: stateRow, error: fetchErr } = await supabase
    .from('indubindu_app_state')
    .select('payload')
    .eq('id', 'shopify-cache')
    .maybeSingle();

  if (fetchErr) {
    console.error('Fetch master state error:', fetchErr.message);
    return;
  }

  if (!stateRow || !stateRow.payload) {
    console.log('No state payload found.');
    return;
  }

  const payload = stateRow.payload;
  const items = payload.items || [];
  console.log(`Original items count in master state: ${items.length}`);

  // Group items by orderId, parentSku, and size
  const groups = new Map();
  const regularItems = [];

  for (const item of items) {
    const parentSku = dualSetParentSkuForItem(item);
    if (!parentSku) {
      regularItems.push(item);
      continue;
    }
    const groupKey = `${item.orderId}::${parentSku}::${String(item.size || '').trim().toUpperCase()}`;
    const list = groups.get(groupKey) || [];
    list.push(item);
    groups.set(groupKey, list);
  }

  console.log(`Grouped master state items into ${groups.size} distinct product/order/size combinations.`);

  const collapsedItems = [...regularItems];
  let masterUpdatedCount = 0;

  for (const [groupKey, groupItems] of groups.entries()) {
    const parentSku = groupKey.split('::')[1];
    if (groupItems.length === 1) {
      // If there is only one item, but its SKU is still split (e.g. has -KK or -KP), clean it up
      const item = groupItems[0];
      if (item.sku !== parentSku) {
        console.log(`- Fixing single split item in master state: ${item.sku} -> ${parentSku}`);
        item.sku = parentSku;
        item.parentSku = parentSku;
        item.childSku = parentSku;
        item.displaySku = parentSku;
        delete item.subItemLabel;
        item.productionCodes = generateProductionCodes(parentSku);
        masterUpdatedCount++;
      }
      collapsedItems.push(item);
      continue;
    }

    console.log(`- Merging group ${groupKey} with ${groupItems.length} items in master state:`);
    
    // Find KK item and KP items
    const kkItem = groupItems.find(item => String(item.sku).toUpperCase().includes('-KK')) || groupItems[0];
    const kpItems = groupItems.filter(item => item !== kkItem);

    // Determine final status
    const statuses = groupItems.map(item => item.workflowStatus || item.currentStage);
    let finalStatus = kkItem.workflowStatus || kkItem.currentStage || 'pendingConfirmation';

    if (statuses.includes('readyForRework')) {
      finalStatus = 'readyForRework';
    } else if (statuses.includes('inRework')) {
      finalStatus = 'inRework';
    } else if (statuses.includes('rework')) {
      finalStatus = 'rework';
    } else if (statuses.includes('readyForQc')) {
      finalStatus = 'readyForQc';
    } else {
      const nonDefault = statuses.find(s => s && s !== 'readyForCutting' && s !== 'pendingConfirmation');
      if (nonDefault) finalStatus = nonDefault;
    }

    console.log(`  -> Keep Item ID: ${kkItem.id} (Current SKU: ${kkItem.sku}, Status: ${kkItem.workflowStatus})`);
    console.log(`     -> Update to SKU: ${parentSku}, Status: ${finalStatus}`);
    kpItems.forEach(kp => {
      console.log(`  -> Delete Item ID: ${kp.id} (SKU: ${kp.sku}, Status: ${kp.workflowStatus})`);
    });

    // Update the kept item
    kkItem.sku = parentSku;
    kkItem.parentSku = parentSku;
    kkItem.childSku = parentSku;
    kkItem.displaySku = parentSku;
    kkItem.currentStage = finalStatus;
    kkItem.workflowStatus = finalStatus;
    delete kkItem.subItemLabel;
    kkItem.productionCodes = generateProductionCodes(parentSku);

    collapsedItems.push(kkItem);
    masterUpdatedCount++;
  }

  payload.items = collapsedItems;
  console.log(`New items count in master state: ${collapsedItems.length}`);

  // Save the master state back
  console.log('Saving master state back to Supabase...');
  const { error: saveErr } = await supabase
    .from('indubindu_app_state')
    .update({
      payload,
      updated_at: new Date().toISOString()
    })
    .eq('id', 'shopify-cache');

  if (saveErr) {
    console.error('Error saving master state:', saveErr.message);
    return;
  }
  console.log('Master state saved successfully!\n');

  // 2. Targeted clean up of the normalized indubindu_order_items table
  console.log('Querying split items from indubindu_order_items...');
  const { data: splitItems, error: splitErr } = await supabase
    .from('indubindu_order_items')
    .select('id, sku, order_id, workflow_status, size')
    .or('sku.ilike.%-KK%,sku.ilike.%-KP%');

  if (splitErr) {
    console.error('Error querying split items:', splitErr.message);
    return;
  }

  console.log(`Found ${splitItems.length} split items in database.`);
  if (splitItems.length === 0) {
    console.log('No split items found in the database. Cleanup complete!');
    return;
  }

  const uniqueOrderIds = Array.from(new Set(splitItems.map(item => item.order_id).filter(Boolean)));
  console.log(`These split items belong to ${uniqueOrderIds.length} unique orders.`);

  let dbUpdated = 0;
  let dbDeleted = 0;

  for (const orderId of uniqueOrderIds) {
    console.log(`\nProcessing Order ID: ${orderId}...`);
    const { data: dbItems, error: dbErr } = await supabase
      .from('indubindu_order_items')
      .select('*')
      .eq('order_id', orderId);

    if (dbErr) {
      console.error(`Error fetching items for order ${orderId}:`, dbErr.message);
      continue;
    }

    const dbGroups = new Map();
    const dbRegular = [];

    for (const item of dbItems) {
      const parentSku = dualSetParentSkuForItem(item);
      if (!parentSku) {
        dbRegular.push(item);
        continue;
      }
      const groupKey = `${orderId}::${parentSku}::${String(item.size || '').trim().toUpperCase()}`;
      const list = dbGroups.get(groupKey) || [];
      list.push(item);
      dbGroups.set(groupKey, list);
    }

    for (const [groupKey, groupItems] of dbGroups.entries()) {
      const parentSku = groupKey.split('::')[1];
      if (groupItems.length === 1) {
        const item = groupItems[0];
        if (item.sku !== parentSku) {
          console.log(`- Updating single split SKU in DB: ${item.sku} -> ${parentSku}`);
          const { error: updErr } = await supabase
            .from('indubindu_order_items')
            .update({
              sku: parentSku,
              product_code: parentSku,
              production_codes: generateProductionCodes(parentSku)
            })
            .eq('id', item.id);
          if (updErr) {
            console.error(`Error updating single item ${item.id}:`, updErr.message);
          } else {
            dbUpdated++;
          }
        }
        continue;
      }

      const kkItem = groupItems.find(item => String(item.sku).toUpperCase().includes('-KK')) || groupItems[0];
      const kpItems = groupItems.filter(item => item !== kkItem);

      const statuses = groupItems.map(item => item.workflow_status);
      let finalStatus = kkItem.workflow_status;

      if (statuses.includes('readyForRework')) {
        finalStatus = 'readyForRework';
      } else if (statuses.includes('inRework')) {
        finalStatus = 'inRework';
      } else if (statuses.includes('rework')) {
        finalStatus = 'rework';
      } else if (statuses.includes('readyForQc')) {
        finalStatus = 'readyForQc';
      } else {
        const nonDefault = statuses.find(s => s && s !== 'readyForCutting' && s !== 'pendingConfirmation');
        if (nonDefault) finalStatus = nonDefault;
      }

      console.log(`- Keeping DB item ${kkItem.id} (SKU: ${kkItem.sku}, Status: ${kkItem.workflow_status})`);
      console.log(`  -> Updating to SKU: ${parentSku}, Status: ${finalStatus}`);
      
      const { error: updErr } = await supabase
        .from('indubindu_order_items')
        .update({
          sku: parentSku,
          product_code: parentSku,
          workflow_status: finalStatus,
          production_codes: generateProductionCodes(parentSku)
        })
        .eq('id', kkItem.id);

      if (updErr) {
        console.error(`Error updating kept item ${kkItem.id}:`, updErr.message);
      } else {
        dbUpdated++;
      }

      // Delete other items in DB
      for (const kp of kpItems) {
        console.log(`  -> Deleting duplicate DB item ${kp.id} (SKU: ${kp.sku}, Status: ${kp.workflow_status})`);
        const { error: delErr } = await supabase
          .from('indubindu_order_items')
          .delete()
          .eq('id', kp.id);
        if (delErr) {
          console.error(`Error deleting item ${kp.id}:`, delErr.message);
        } else {
          dbDeleted++;
        }
      }
    }
  }

  console.log('\n--- MASTER CONSOLIDATION COMPLETED SUCCESSFULLY ---');
  console.log(`- Master state items updated: ${masterUpdatedCount}`);
  console.log(`- Database order items updated: ${dbUpdated}`);
  console.log(`- Database order items deleted: ${dbDeleted}`);
}

mergeMasterStateAndDb().catch(console.error);
