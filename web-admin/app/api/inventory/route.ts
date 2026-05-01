import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { getReadyInventoryFromDb, updateInventoryInDb } from '@/lib/server/normalizedDb';
import { getStateIdFromRequest, loadState, mutateState } from '@/lib/server/state';

export async function GET(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager', 'manufacturing_manager', 'customer_support']);
  if (!auth.ok) return auth.response;

  try {
    const url = new URL(request.url);
    const sku = String(url.searchParams.get('sku') || '').trim();
    const size = String(url.searchParams.get('size') || '').trim();

    const normalizedRows = await getReadyInventoryFromDb();
    const state = normalizedRows ? null : await loadState({ stateId: getStateIdFromRequest(request), skipSync: true });
    let rows: any[] = normalizedRows ? [...normalizedRows] : [...(state?.inventory || [])];

    if (sku) {
      rows = rows.filter((entry) => entry.sku === sku);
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
  const auth = await requireRoles(request, ['admin', 'manager', 'manufacturing_manager']);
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
