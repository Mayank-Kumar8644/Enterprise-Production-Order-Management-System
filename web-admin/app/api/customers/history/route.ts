import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { getOrderHistoryForCustomer } from '@/lib/server/operations';
import { getStateIdFromRequest, loadState } from '@/lib/server/state';

export async function GET(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager', 'manufacturing_manager', 'customer_support']);
  if (!auth.ok) return auth.response;

  try {
    const url = new URL(request.url);
    const customerKey = String(url.searchParams.get('q') || '').trim();
    if (!customerKey) {
      return fail('Query parameter q is required.', 400);
    }

    const state = await loadState({ stateId: getStateIdFromRequest(request), skipSync: true });
    return ok(getOrderHistoryForCustomer(state, customerKey));
  } catch (error) {
    return fail('Unable to load customer history.', 500, (error as Error).message);
  }
}
