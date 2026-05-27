import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA';
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

const normalizeSize = (value) => {
  const raw = String(value || '').trim().toUpperCase();
  const compact = raw.replace(/[^A-Z0-9]+/g, '');
  const FREE_SIZE_TOKENS = ['NA', 'N/A', 'FREE', 'FREE SIZE', 'FREESIZE', 'ONE SIZE'];
  if (FREE_SIZE_TOKENS.includes(raw) || FREE_SIZE_TOKENS.includes(compact)) return 'NA';
  const STANDARD_SIZES = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', '6XL', '7XL'];
  return STANDARD_SIZES.includes(compact) ? compact : (raw || 'NA');
};

const extractCatalogCode = (value) => {
  const token = String(value || '').trim();
  const matches = token.match(/\b[A-Z]{1,4}\d{1,3}[A-Z]\d{2,5}[A-Z]?\b/gi);
  return matches?.length ? String(matches[matches.length - 1]).toUpperCase() : '';
};

const productionCodesForCatalogCode = (value) => {
  const code = extractCatalogCode(value) || String(value || '').trim().toUpperCase();
  const match = code.match(/^KS(\d{1,3}[A-Z]\d{2,5})D$/);
  if (!match) return code ? [code] : [];
  const body = match[1];
  return [`${code}-KK${body}`, `${code}-KP${body}`];
};

const stableManufacturingItemId = (orderId, rawOrderId, lineItemId, quantityIndex) => {
  const rawLineItemId = String(lineItemId || '').trim().replace(/^gid:\/\/shopify\/LineItem\//, '');
  const rawId = rawLineItemId || `${orderId}-${quantityIndex + 1}`;
  return `MI-SH-${rawOrderId || orderId.replace(/^O-/, '')}-${rawId}-${quantityIndex + 1}`;
};

const extractParentKsSku = (val) => {
  if (!val) return null;
  const str = String(val).trim().toUpperCase();
  const ksMatch = str.match(/^KS([A-Z0-9]+)D(?:-.*)?$/);
  if (ksMatch) return `KS${ksMatch[1]}D`;
  const kkKpMatch = str.match(/^K[KP]([A-Z0-9]+)$/);
  if (kkKpMatch) return `KS${kkKpMatch[1]}D`;
  const compoundMatch = str.match(/^(KS[A-Z0-9]+D)-K[KP]/);
  if (compoundMatch) return compoundMatch[1];
  const generalKkKp = str.match(/K[KP]([A-Z0-9]+)/);
  if (generalKkKp) return `KS${generalKkKp[1]}D`;
  return null;
};

const previewLineItemUnitPrice = (lineItem) => {
  const prices = [
    lineItem?.discountedUnitPriceSet?.shopMoney?.amount,
    lineItem?.originalUnitPriceSet?.shopMoney?.amount,
    lineItem?.variant?.price,
    lineItem?.priceSet?.shopMoney?.amount,
    lineItem?.originalUnitPrice,
    lineItem?.discountedUnitPrice,
    lineItem?.price
  ];
  for (const value of prices) {
    const parsed = Number(String(value ?? '').replace(/[^0-9.-]+/g, ''));
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
};

async function fetchAllOrders() {
  const all = [];
  let from = 0;
  const TERMINAL_STATUSES = '(shipped,delivered,cancelled)';
  while (true) {
    console.log(`Fetching orders range ${from} to ${from + 999}...`);
    const { data, error } = await supabase
      .from('indubindu_orders')
      .select('*')
      .not('status', 'in', TERMINAL_STATUSES)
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

async function recover() {
  const isCommit = process.argv.includes('--commit');
  console.log(`=== MULTI-QUANTITY RECOVERY SCRIPT ===`);
  console.log(`Mode: ${isCommit ? 'COMMIT CHANGES' : 'DRY RUN'}\n`);

  console.log('Fetching active, unfulfilled, or non-terminal orders...');
  let orders = [];
  try {
    orders = await fetchAllOrders();
  } catch (err) {
    console.error('Error fetching orders:', err);
    return;
  }

  console.log(`Fetched ${orders.length} active orders to inspect.`);

  console.log('Fetching existing order items in batches...');
  const orderItemsMap = new Map();
  const batchSize = 200;
  for (let i = 0; i < orders.length; i += batchSize) {
    const batchOrderIds = orders.slice(i, i + batchSize).map(o => o.id);
    const { data, error } = await supabase
      .from('indubindu_order_items')
      .select('*')
      .in('order_id', batchOrderIds);
    if (error) {
      throw new Error(`Error fetching order items batch: ${error.message}`);
    }
    for (const item of (data || [])) {
      if (!orderItemsMap.has(item.order_id)) {
        orderItemsMap.set(item.order_id, []);
      }
      orderItemsMap.get(item.order_id).push(item);
    }
    console.log(`Fetched items for batch ${i} to ${Math.min(orders.length, i + batchSize)} of ${orders.length}`);
  }

  let ordersInspected = 0;
  let itemsRestoredCount = 0;
  const restorationQueue = [];

  for (const order of orders) {
    ordersInspected++;
    if (!order.raw || typeof order.raw !== 'object') continue;

    const lineItems = Array.isArray(order.raw.lineItems) ? order.raw.lineItems : [];
    if (lineItems.length === 0) continue;

    const existingItems = orderItemsMap.get(order.id) || [];
    const existingMap = new Map(existingItems.map(item => [item.id, item]));

    // Find the first existing item in the order to copy its status/notes/workflow state
    const prototypeItem = existingItems[0];

    const rawId = String(order.shopify_order_id || '').trim();

    for (const lineItem of lineItems) {
      const parentSku = extractParentKsSku(lineItem.sku) || extractParentKsSku(lineItem.title);
      if (!parentSku) continue; // Not a KS family item

      const quantity = Math.max(1, Number(lineItem.quantity || 1));
      if (quantity <= 1) continue; // Only process multi-quantity items

      const childCodes = productionCodesForCatalogCode(parentSku);

      // Verify each quantity index
      for (let qtyIndex = 0; qtyIndex < quantity; qtyIndex++) {
        const lineItemId = String(lineItem.id || '').trim();
        const expectedId = stableManufacturingItemId(order.id, rawId, lineItemId, qtyIndex);

        if (!existingMap.has(expectedId)) {
          // Missing! Let's reconstruct it!
          console.log(`[RESTORE] Order ${order.order_number}: Missing expected item ${expectedId} (Qty Index ${qtyIndex} of ${quantity})`);

          const unitPrice = previewLineItemUnitPrice(lineItem);
          const workflowStatus = prototypeItem?.workflow_status || order.status || 'confirmed';
          const itemNotes = prototypeItem?.item_notes || null;
          const inventoryStatus = prototypeItem?.inventory_status || null;
          const inventoryUsed = prototypeItem?.inventory_used ?? false;

          const mergedRaw = {
            ...(lineItem && typeof lineItem === 'object' ? lineItem : {}),
            displaySku: parentSku,
            parentSku: parentSku,
            childSku: parentSku,
            splitPieceIndex: 1,
            splitPieceCount: 1,
            dualQrCodes: childCodes,
            workflowStatus: workflowStatus,
            currentStage: workflowStatus,
            stageTimeline: prototypeItem?.raw?.stageTimeline || [
              { stage: 'confirmed', startedAt: order.created_at }
            ],
            inventoryUsed,
            inventoryStatus,
            itemNotes: itemNotes,
            adminNote: itemNotes,
            sharedInstructions: itemNotes,
          };

          restorationQueue.push({
            id: expectedId,
            order_id: order.id,
            order_number: order.order_number,
            product_name: lineItem.title || 'Shopify Item',
            product_code: parentSku,
            production_codes: childCodes,
            sku: parentSku,
            size: normalizeSize(lineItem.variantTitle || lineItem.variant?.title),
            quantity: 1,
            unit_price: unitPrice,
            line_price: unitPrice,
            image_url: lineItem.imageUrl || null,
            variant_id: lineItem.variantId ? String(lineItem.variantId).replace(/^gid:\/\/shopify\/ProductVariant\//, '') : null,
            barcode: `${order.id}-${expectedId}`,
            workflow_status: workflowStatus,
            inventory_status: inventoryStatus,
            inventory_used: inventoryUsed,
            inventory_quantity_used: 0,
            item_notes: itemNotes,
            created_at: order.created_at,
            due_date: order.due_date || order.created_at.slice(0, 10),
            raw: mergedRaw
          });
        }
      }
    }
  }

  console.log(`\nScan complete. Inspected ${ordersInspected} active orders.`);
  console.log(`Found ${restorationQueue.length} missing items to restore.`);

  if (restorationQueue.length === 0) {
    console.log('No missing items found! Database is fully consistent.');
    return;
  }

  if (isCommit) {
    console.log(`Restoring ${restorationQueue.length} rows in database...`);
    for (const item of restorationQueue) {
      const { error } = await supabase
        .from('indubindu_order_items')
        .insert(item);

      if (error) {
        console.error(`  ✗ Error restoring item ${item.id}: ${error.message}`);
      } else {
        console.log(`  ✓ Successfully restored ${item.id} for Order ${item.order_number}`);
        itemsRestoredCount++;
      }
    }
    console.log(`\nRestoration complete: Successfully restored ${itemsRestoredCount} of ${restorationQueue.length} items.`);
  } else {
    console.log('--- Plan of items to restore (DRY RUN) ---');
    for (const item of restorationQueue) {
      console.log(`  Order: ${item.order_number} | ID: ${item.id} | SKU: ${item.sku} | Size: ${item.size} | Status: ${item.workflow_status}`);
    }
    console.log('\nRun script with --commit flag to apply changes.');
  }
}

recover().catch(console.error);
