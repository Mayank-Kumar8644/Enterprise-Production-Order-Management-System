import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { createTeamUser, listTeamUsers } from '@/lib/server/operations';
import { getStateIdFromRequest, isReadOnlyStateId, loadState, mutateState } from '@/lib/server/state';
import { assertCanCreateTeamUser, toUserRole } from '@/lib/server/teamPermissions';

const ALLOWED_ROLES = ['admin', 'manager', 'manufacturing_manager'] as const;

export async function GET(request: Request) {
  const auth = await requireRoles(request, [...ALLOWED_ROLES]);
  if (!auth.ok) return auth.response;

  try {
    const state = await loadState({ stateId: getStateIdFromRequest(request) });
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

    const stateId = getStateIdFromRequest(request);
    if (isReadOnlyStateId(stateId)) {
      return fail('shopify-cache is read-only. Switch to factory mode to manage users.', 403);
    }

    const nextState = await mutateState((state) => {
      createTeamUser(state, payload as Record<string, any>);
    }, { stateId });
    return ok(listTeamUsers(nextState));
  } catch (error) {
    const message = (error as Error).message || 'Unable to create user.';
    return fail(message, 400);
  }
}