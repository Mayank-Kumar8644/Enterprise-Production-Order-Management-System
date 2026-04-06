import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { getStateIdFromRequest, loadState } from '@/lib/server/state';

export async function GET(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager', 'manufacturing_manager', 'customer_support']);
  if (!auth.ok) return auth.response;

  try {
    const url = new URL(request.url);
    const sku = String(url.searchParams.get('sku') || '').trim();
    const size = String(url.searchParams.get('size') || '').trim();

    const state = await loadState({ stateId: getStateIdFromRequest(request), skipSync: true });
    let rows = [...state.inventory];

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
