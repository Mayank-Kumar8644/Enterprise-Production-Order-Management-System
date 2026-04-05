import { requireRoles } from '@/lib/server/auth';
import { getDashboardPayload } from '@/lib/server/operations';
import { fail, ok } from '@/lib/server/http';
import { getStateIdFromRequest, loadState } from '@/lib/server/state';

export async function GET(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager', 'manufacturing_manager', 'customer_support']);
  if (!auth.ok) return auth.response;

  const requestedStateId = getStateIdFromRequest(request);

  try {
    const state = await loadState({ stateId: requestedStateId });
    return ok(getDashboardPayload(state));
  } catch (error) {
    return fail('Unable to load dashboard data.', 500, (error as Error).message);
  }
}
