import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { listTeamUsersFromDb, removeTeamUserInDb, updateTeamUserInDb } from '@/lib/server/normalizedDb';
import { listTeamUsers, removeTeamUser, updateTeamUser } from '@/lib/server/operations';
import { getStateIdFromRequest, mutateState } from '@/lib/server/state';
import { assertCanMutateTeamUser, toUserRole } from '@/lib/server/teamPermissions';

const ALLOWED_ROLES = ['admin', 'manager', 'manufacturing_manager'] as const;

const parseUserId = (value: string) => {
  const id = Number(value);
  if (!Number.isFinite(id) || id <= 0) return null;
  return id;
};

export async function PATCH(
  request: Request,
  context: { params: { userId: string } }
) {
  const auth = await requireRoles(request, [...ALLOWED_ROLES]);
  if (!auth.ok) return auth.response;

  const userId = parseUserId(String(context.params.userId || '').trim());
  if (!userId) {
    return fail('Valid userId is required.', 400);
  }

  try {
    const payload = await request.json().catch(() => ({}));
    const dbUsers = await listTeamUsersFromDb();
    const dbTarget = dbUsers?.find((entry) => Number(entry.id) === userId);
    const dbNextRole = payload?.role !== undefined ? toUserRole(payload.role) : dbTarget?.role;
    if (dbTarget && dbNextRole) {
      assertCanMutateTeamUser(auth.actor.role, dbTarget.role, dbNextRole);
      const nextUsers = await updateTeamUserInDb(userId, payload as Record<string, any>);
      if (nextUsers) return ok(nextUsers);
    }

    const stateId = getStateIdFromRequest(request);
    let updatedUser: ReturnType<typeof updateTeamUser> | null = null;
    const nextState = await mutateState((state) => {
      const target = state.users.find((entry) => Number(entry.id) === userId);
      if (!target) throw new Error('User not found.');

      const nextRole = payload?.role !== undefined ? toUserRole(payload.role) : target.role;
      if (!nextRole) throw new Error('Role is required and must be valid.');

      assertCanMutateTeamUser(auth.actor.role, target.role, nextRole);
      updatedUser = updateTeamUser(state, userId, payload as Record<string, any>);
    }, { stateId, skipSync: true });

    return ok(listTeamUsers(nextState));
  } catch (error) {
    const message = (error as Error).message || 'Unable to update user.';
    const status = /not found/i.test(message) ? 404 : 400;
    return fail(message, status);
  }
}

export async function DELETE(
  request: Request,
  context: { params: { userId: string } }
) {
  const auth = await requireRoles(request, [...ALLOWED_ROLES]);
  if (!auth.ok) return auth.response;

  const userId = parseUserId(String(context.params.userId || '').trim());
  if (!userId) {
    return fail('Valid userId is required.', 400);
  }

  try {
    const dbUsers = await listTeamUsersFromDb();
    const dbTarget = dbUsers?.find((entry) => Number(entry.id) === userId);
    if (dbTarget) {
      assertCanMutateTeamUser(auth.actor.role, dbTarget.role);
      const nextUsers = await removeTeamUserInDb(userId);
      if (nextUsers) return ok(nextUsers);
    }

    const stateId = getStateIdFromRequest(request);
    const nextState = await mutateState((state) => {
      const target = state.users.find((entry) => Number(entry.id) === userId);
      if (!target) throw new Error('User not found.');
      assertCanMutateTeamUser(auth.actor.role, target.role);
      removeTeamUser(state, userId);
    }, { stateId, skipSync: true });

    return ok(listTeamUsers(nextState));
  } catch (error) {
    const message = (error as Error).message || 'Unable to remove user.';
    const status = /not found/i.test(message) ? 404 : 400;
    return fail(message, status);
  }
}
