import { requireRoles } from '@/lib/server/auth';
import { getDashboardPayload } from '@/lib/server/operations';
import { fail, ok } from '@/lib/server/http';
import { getStateIdFromRequest, loadState } from '@/lib/server/state';
import { FACTORY_STATE_ID, SHOPIFY_CACHE_STATE_ID } from '@/lib/server/env';

export async function GET(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager', 'manufacturing_manager', 'customer_support']);
  if (!auth.ok) return auth.response;

  const requestedStateId = getStateIdFromRequest(request);

  try {
    const state = await loadState({ stateId: requestedStateId });
    const payload = getDashboardPayload(state);

    if (requestedStateId === SHOPIFY_CACHE_STATE_ID && payload.allOrders.length === 0) {
      const factoryState = await loadState({ stateId: FACTORY_STATE_ID });
      const factoryPayload = getDashboardPayload(factoryState);
      if (factoryPayload.allOrders.length > 0) {
        return ok(factoryPayload);
      }
    }

    return ok(payload);
  } catch (error) {
    try {
      const factoryState = await loadState({ stateId: FACTORY_STATE_ID });
      return ok(getDashboardPayload(factoryState));
    } catch (fallbackError) {
      return fail('Unable to load dashboard data.', 500, (fallbackError as Error).message || (error as Error).message);
    }
  }
}
