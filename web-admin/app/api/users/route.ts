import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { createTeamUserInDb, listTeamUsersFromDb } from '@/lib/server/normalizedDb';
import { createTeamUser, listTeamUsers } from '@/lib/server/operations';
import { getStateIdFromRequest, loadState, mutateState } from '@/lib/server/state';
import { assertCanCreateTeamUser, toUserRole } from '@/lib/server/teamPermissions';

const ALLOWED_ROLES = ['admin', 'manager', 'manufacturing_manager'] as const;

export async function GET(request: Request) {
  const auth = await requireRoles(request, [...ALLOWED_ROLES]);
  if (!auth.ok) return auth.response;

  try {
    const dbUsers = await listTeamUsersFromDb();
    if (dbUsers) return ok(dbUsers);

    const state = await loadState({ stateId: getStateIdFromRequest(request), skipSync: true });
    return ok(listTeamUsers(state));
  } catch (error) {
    return fail('Unable to load team users.', 500, (error as Error).message);
  }
}

export async function POST(request: Request) {
  const auth = await requireRoles(request, [...ALLOWED_ROLES]);
  if (!auth.ok) return auth.response;

  try {
    const payload = await request.json().catch(() => ({}));
    const requestedRole = payload?.role !== undefined
      ? toUserRole(payload.role)
      : 'manager';

    if (!requestedRole) {
      return fail('Role is required and must be valid.', 400);
    }

    assertCanCreateTeamUser(auth.actor.role, requestedRole);

    const dbUsers = await createTeamUserInDb(payload as Record<string, any>);
    if (dbUsers) {
      return ok(dbUsers);
    }

    const stateId = getStateIdFromRequest(request);
    let createdUser: ReturnType<typeof createTeamUser> | null = null;
    const nextState = await mutateState((state) => {
      createdUser = createTeamUser(state, payload as Record<string, any>);
    }, { stateId, skipSync: true });
    return ok(listTeamUsers(nextState));
  } catch (error) {
    const message = (error as Error).message || 'Unable to create user.';
    return fail(message, 400);
  }
}
