import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA';
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

async function mergeSplitItems() {
  console.log('Fetching all database items containing -KK or -KP in their SKU...');
  
  const { data: items, error } = await supabase
    .from('indubindu_order_items')
    .select('*')
    .or('sku.ilike.%-kk%,sku.ilike.%-kp%');

  if (error) {
    console.error('Error fetching split items:', error.message);
    return;
  }

  console.log(`Found ${items.length} split items in database.`);

  // Group items by order_id and base SKU
  const groups = new Map();

  for (const item of items) {
    const parts = item.sku.split('-');
    const baseSku = parts[0].toUpperCase();
    const groupKey = `${item.order_id}::${baseSku}::${item.size}`;
    
    const list = groups.get(groupKey) || [];
    list.push(item);
    groups.set(groupKey, list);
  }

  console.log(`Grouped into ${groups.size} distinct product/order/size combinations.`);

  let updatedCount = 0;
  let deletedCount = 0;

  for (const [groupKey, groupItems] of groups.entries()) {
    console.log(`\nProcessing group: ${groupKey}`);
    
    // Find the KK item (to keep and update) and KP items (to delete)
    const kkItem = groupItems.find(item => item.sku.toUpperCase().includes('-KK'));
    const kpItems = groupItems.filter(item => item.sku.toUpperCase().includes('-KP'));

    if (!kkItem) {
      console.log(`Warning: No -KK item found for group ${groupKey}. Skipping.`);
      continue;
    }

    const baseSku = groupKey.split('::')[1];

    // Determine the workflow status to keep.
    // If any item is readyForRework, inRework, or rework, use that.
    // Otherwise, prefer readyForQc, inStitching, etc. Let's look at the ranks.
    const statuses = groupItems.map(item => item.workflow_status);
    let finalStatus = kkItem.workflow_status;

    if (statuses.includes('readyForRework')) {
      finalStatus = 'readyForRework';
    } else if (statuses.includes('inRework')) {
      finalStatus = 'inRework';
    } else if (statuses.includes('rework')) {
      finalStatus = 'rework';
    } else {
      // Find status of the KP item, if it's different and KK is just readyForCutting/pendingConfirmation
      const kpStatus = kpItems[0]?.workflow_status;
      if (kpStatus && kkItem.workflow_status === 'readyForCutting' && kpStatus !== 'readyForCutting') {
        finalStatus = kpStatus;
      }
    }

    console.log(`- Keep Item ID: ${kkItem.id} (Current SKU: ${kkItem.sku}, Status: ${kkItem.workflow_status})`);
    console.log(`  -> Will update to SKU: ${baseSku}, Status: ${finalStatus}`);
    
    kpItems.forEach(kp => {
      console.log(`- Delete Item ID: ${kp.id} (SKU: ${kp.sku}, Status: ${kp.workflow_status})`);
    });

    // 1. Update the KK item to have baseSku as its sku and product_code, and finalStatus
    const { error: updateError } = await supabase
      .from('indubindu_order_items')
      .update({
        sku: baseSku,
        product_code: baseSku,
        workflow_status: finalStatus,
        production_codes: kkItem.production_codes && kkItem.production_codes.length > 0 ? kkItem.production_codes : [
          `${baseSku}-KK${baseSku.replace(/^KS/, '').replace(/D$/, '')}`,
          `${baseSku}-KP${baseSku.replace(/^KS/, '').replace(/D$/, '')}`
        ]
      })
      .eq('id', kkItem.id);

    if (updateError) {
      console.error(`Error updating item ${kkItem.id}:`, updateError.message);
      continue;
    }
    updatedCount++;

    // 2. Delete the KP items
    for (const kp of kpItems) {
      const { error: deleteError } = await supabase
        .from('indubindu_order_items')
        .delete()
        .eq('id', kp.id);

      if (deleteError) {
        console.error(`Error deleting item ${kp.id}:`, deleteError.message);
      } else {
        deletedCount++;
      }
    }
  }

  console.log(`\nMigration completed successfully!`);
  console.log(`- Updated (kept) items: ${updatedCount}`);
  console.log(`- Deleted items: ${deletedCount}`);
}

mergeSplitItems().catch(console.error);
