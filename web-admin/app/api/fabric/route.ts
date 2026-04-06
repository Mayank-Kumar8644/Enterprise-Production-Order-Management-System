import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { getStateIdFromRequest, loadState } from '@/lib/server/state';

export async function GET(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager', 'manufacturing_manager', 'customer_support']);
  if (!auth.ok) return auth.response;

  try {
    const state = await loadState({ stateId: getStateIdFromRequest(request), skipSync: true });
    return ok(state.fabricInventory);
  } catch (error) {
    return fail('Unable to load fabric inventory.', 500, (error as Error).message);
  }
}
