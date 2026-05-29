import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { listTeamUsersFromDb, removeTeamUserInDb, updateTeamUserInDb } from '@/lib/server/normalizedDb';
import { listTeamUsers, removeTeamUser, updateTeamUser } from '@/lib/server/operations';
import { getStateIdFromRequest, mutateState } from '@/lib/server/state';
import { assertCanMutateTeamUser, toUserRole } from '@/lib/server/teamPermissions';

const ALLOWED_ROLES = ['admin', 'manager'] as const;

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
    if (!dbUsers) throw new Error('Database connection failed.');
    const dbTarget = dbUsers.find((entry) => Number(entry.id) === userId);
    if (!dbTarget) throw new Error('User not found.');
    const dbNextRole = payload?.role !== undefined ? toUserRole(payload.role) : dbTarget.role;
    if (!dbNextRole) throw new Error('Role is required and must be valid.');
    assertCanMutateTeamUser(auth.actor.role, dbTarget.role, dbNextRole);
    const nextUsers = await updateTeamUserInDb(userId, payload as Record<string, any>);
    if (!nextUsers) throw new Error('Failed to update user in database.');
    return ok(nextUsers);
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
    if (!dbUsers) throw new Error('Database connection failed.');
    const dbTarget = dbUsers.find((entry) => Number(entry.id) === userId);
    if (!dbTarget) throw new Error('User not found.');
    assertCanMutateTeamUser(auth.actor.role, dbTarget.role);
    const nextUsers = await removeTeamUserInDb(userId);
    if (!nextUsers) throw new Error('Failed to remove user from database.');
    return ok(nextUsers);
  } catch (error) {
    const message = (error as Error).message || 'Unable to remove user.';
    const status = /not found/i.test(message) ? 404 : 400;
    return fail(message, status);
  }
}
