import { requireRoles } from '@/lib/server/auth';
import { getDashboardPayload } from '@/lib/server/operations';
import { fail, ok } from '@/lib/server/http';
import { getDashboardPayloadFromDb, getDashboardStatsFromDb } from '@/lib/server/normalizedDb';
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
    const payload = await getDashboardPayloadFromDb(state) || getDashboardPayload(state);
    const dbStats = await getDashboardStatsFromDb();
    if (dbStats) {
      payload.stats = {
        ...payload.stats,
        ...dbStats,
      };
    }
    return ok(payload);
  } catch (error) {
    const details = (error as Error).message;
    console.error('[dashboard] state load failed:', details);
    return fail('Unable to load dashboard data.', 500, details);
  }
}
