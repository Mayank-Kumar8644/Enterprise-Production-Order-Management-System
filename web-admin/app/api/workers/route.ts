import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { listTeamUsersFromDb } from '@/lib/server/normalizedDb';
import { listWorkers } from '@/lib/server/operations';
import { getStateIdFromRequest, loadState } from '@/lib/server/state';

export async function GET(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager', 'cutting', 'tailor', 'handwork', 'qc', 'packing']);
  if (!auth.ok) return auth.response;

  try {
    const dbUsers = await listTeamUsersFromDb().catch(() => null);
    if (dbUsers) return ok(dbUsers);

    const state = await loadState({ stateId: getStateIdFromRequest(request), skipSync: true, skipRelationalHydrate: true });
    return ok(listWorkers(state));
  } catch (error) {
    return fail('Unable to load workers.', 500, (error as Error).message);
  }
}
