import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { createTeamUser, listTeamUsers } from '@/lib/server/operations';
import { loadState, mutateState } from '@/lib/server/state';
import { assertCanCreateTeamUser, toUserRole } from '@/lib/server/teamPermissions';
import { FACTORY_STATE_ID, SHOPIFY_CACHE_STATE_ID } from '@/lib/server/env';

const ALLOWED_ROLES = ['admin', 'manager', 'manufacturing_manager'] as const;

export async function GET(request: Request) {
  const auth = await requireRoles(request, [...ALLOWED_ROLES]);
  if (!auth.ok) return auth.response;

  try {
    const state = await loadState({ stateId: FACTORY_STATE_ID });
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

    const nextState = await mutateState((state) => {
      createTeamUser(state, payload as Record<string, any>);
    }, { stateId: FACTORY_STATE_ID });

    await mutateState((state) => {
      state.users = JSON.parse(JSON.stringify(nextState.users));
    }, { stateId: SHOPIFY_CACHE_STATE_ID });

    return ok(listTeamUsers(nextState));
  } catch (error) {
    const message = (error as Error).message || 'Unable to create user.';
    return fail(message, 400);
  }
}