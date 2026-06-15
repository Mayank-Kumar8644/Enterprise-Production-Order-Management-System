import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { getReadyInventoryFromDb, updateInventoryInDb } from '@/lib/server/normalizedDb';
import { getStateIdFromRequest, loadState, mutateState } from '@/lib/server/state';
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_URL } from '@/lib/server/env';

const supabaseKey = SUPABASE_SERVICE_ROLE_KEY || SUPABASE_ANON_KEY;
const supabase = SUPABASE_URL && supabaseKey ? createClient(SUPABASE_URL, supabaseKey, { auth: { persistSession: false } }) : null;

export async function GET(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager', 'cutting', 'tailor', 'handwork', 'qc', 'packing']);
  if (!auth.ok) return auth.response;

  try {
    const url = new URL(request.url);
    const sku = String(url.searchParams.get('sku') || '').trim();
    const size = String(url.searchParams.get('size') || '').trim();

    const normalizedRows = await getReadyInventoryFromDb(true);
    const state = normalizedRows ? null : await loadState({ stateId: getStateIdFromRequest(request), skipSync: true, skipRelationalHydrate: true });
    const baseRows = normalizedRows ? [...normalizedRows] : [...(state?.inventory || [])];
    const deduped = new Map<string, any>();
    baseRows.forEach((row) => {
      const key = `${String(row.sku || '').trim().toLowerCase()}::${String(row.size || '').trim().toLowerCase()}`;
      const existing = deduped.get(key);
      if (!existing) {
        deduped.set(key, row);
        return;
      }
      const winner = Number(row.quantity || 0) > Number(existing.quantity || 0) ? row : existing;
      const loser = winner === row ? existing : row;
      // Preserve the saved custom size onto the winning (higher-quantity) row — see the matching
      // note in getReadyInventoryFromDb; without this the size vanishes on the next dashboard reload.
      if (!String(winner.customSize || '').trim() && String(loser.customSize || '').trim()) {
        winner.customSize = loser.customSize;
      }
      deduped.set(key, winner);
    });
    let rows: any[] = Array.from(deduped.values());

    if (sku) {
      const skuToken = sku.toLowerCase();
      rows = rows.filter((entry) => String(entry.sku || '').trim().toLowerCase() === skuToken || String(entry.productTitle || '').toLowerCase().includes(skuToken));
      if (!rows.length && supabase) {
        const { data: orderItems, error } = await supabase
          .from('indubindu_order_items')
          .select('sku,size,product_name,product_code,product_id,product_type,product_vendor,image_url,online_store_url,inventory_status,workflow_status')
          .or(`sku.eq.${sku},product_code.eq.${sku}`)
          .limit(1000);
        if (error) throw error;
        const bySize = new Map<string, any>();
        (orderItems || []).forEach((item) => {
          const key = `${String(item.sku || sku).trim().toLowerCase()}::${String(item.size || 'NA').trim().toLowerCase()}`;
          const existing = bySize.get(key);
          const row = {
            id: `${String(item.product_id || item.product_code || sku)}-${String(item.size || 'NA')}`,
            sku: String(item.sku || item.product_code || sku).trim(),
            size: String(item.size || 'NA').trim() || 'NA',
            quantity: Math.max(0, Number(existing?.quantity || 0)) + 1,
            source: 'shopify',
            isManualQuantity: false,
            productId: String(item.product_id || '') || undefined,
            productTitle: String(item.product_name || sku),
            productVendor: String(item.product_vendor || '') || undefined,
            productType: String(item.product_type || '') || undefined,
            imageUrl: String(item.image_url || '') || undefined,
            onlineStoreUrl: String(item.online_store_url || '') || undefined,
          };
          bySize.set(key, row);
        });
        rows = Array.from(bySize.values());
      }
    }
    if (size) {
      rows = rows.filter((entry) => entry.size === size);
    }

    return ok(rows);
  } catch (error) {
    return fail('Unable to load ready inventory.', 500, (error as Error).message);
  }
}

export async function PATCH(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager']);
  if (!auth.ok) return auth.response;

  try {
    const payload = await request.json().catch(() => ({}));
    const action = String((payload as Record<string, unknown>).action || '').trim();
    if (!['adjust', 'set-quantity'].includes(action)) {
      return fail('Unsupported inventory action.', 400);
    }

    const stateId = getStateIdFromRequest(request);
    const delta = Math.floor(Number((payload as Record<string, unknown>).delta || 0));

    const inventoryId = String((payload as Record<string, unknown>).inventoryId || '').trim();
    const sku = String((payload as Record<string, unknown>).sku || '').trim();
    const size = String((payload as Record<string, unknown>).size || '').trim();

    const normalizedRow = await updateInventoryInDb(payload as Record<string, any>);
    if (normalizedRow) return ok(normalizedRow);

    const nextState = await mutateState((state) => {
      let entry = inventoryId
        ? state.inventory.find((row) => row.id === inventoryId)
        : state.inventory.find((row) => row.sku === sku && row.size === size);

      if (!entry) {
        entry = {
          id: inventoryId || `${sku || 'inventory'}-${size || 'NA'}`,
          sku: sku || 'inventory',
          size: size || 'NA',
          quantity: 0,
          source: 'shopify',
          isManualQuantity: true,
        } as typeof state.inventory[number];
        state.inventory.push(entry);
      }

      if (action === 'set-quantity') {
        const nextQtyRaw = Math.floor(Number((payload as Record<string, unknown>).quantity || 0));
        if (!Number.isFinite(nextQtyRaw) || nextQtyRaw < 0) {
          throw new Error('quantity must be a non-negative integer.');
        }
        entry.quantity = nextQtyRaw;
        entry.isManualQuantity = true;
        return;
      }

      if (!Number.isFinite(delta) || delta === 0) {
        throw new Error('delta must be a non-zero integer.');
      }

      const nextQty = Math.floor(Number(entry.quantity || 0)) + delta;
      if (nextQty < 0) {
        throw new Error('Inventory quantity cannot go below 0.');
      }
      entry.quantity = nextQty;
      entry.isManualQuantity = true;
    }, { stateId, skipSync: true });

    return ok(nextState.inventory);
  } catch (error) {
    const message = (error as Error).message || 'Unable to update inventory.';
    const status = /not found/i.test(message) ? 404 : 400;
    return fail(message, status);
  }
}
