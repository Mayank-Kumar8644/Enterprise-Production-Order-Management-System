import { requireRoles } from '@/lib/server/auth';
import { getDashboardPayload } from '@/lib/server/operations';
import { fail, ok } from '@/lib/server/http';
import { getStateIdFromRequest, loadState } from '@/lib/server/state';

export async function GET(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager', 'manufacturing_manager', 'customer_support']);
  if (!auth.ok) return auth.response;

  const requestedStateId = getStateIdFromRequest(request);
  const syncRequested = new URL(request.url).searchParams.get('sync') === '1';

  try {
    const state = await loadState({
      stateId: requestedStateId,
      forceSync: syncRequested,
      skipSync: !syncRequested,
    });
    return ok(getDashboardPayload(state));
  } catch (error) {
    const details = (error as Error).message;
    if (/supabase is not configured/i.test(details)) {
      return fail('Dashboard storage is not configured on the server. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.', 503, details);
    }
    return fail('Unable to load dashboard data.', 500, details);
  }
}
