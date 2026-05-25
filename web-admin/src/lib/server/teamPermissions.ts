import type { UserRole } from './domain';

const MANAGER_TARGET_ROLES: UserRole[] = ['manager', 'cutting', 'tailor', 'handwork', 'qc', 'packing'];
const ALL_ROLES: UserRole[] = [
  'admin',
  'manager',
  'cutting',
  'tailor',
  'handwork',
  'qc',
  'packing',
];

export function toUserRole(value: unknown): UserRole | null {
  const token = String(value || '').trim().toLowerCase();
  return (ALL_ROLES.includes(token as UserRole) ? token : null) as UserRole | null;
}

export function assertCanCreateTeamUser(actorRole: UserRole, nextRole: UserRole) {
  if (nextRole === 'admin') {
    throw new Error('Admin users cannot be created from this panel.');
  }

  if (actorRole === 'admin') return;

  if (actorRole === 'manager') {
    if (!MANAGER_TARGET_ROLES.includes(nextRole)) {
      throw new Error('Managers can create manager and worker roles only.');
    }
    return;
  }

  throw new Error('You do not have permission to create team users.');
}

export function assertCanMutateTeamUser(actorRole: UserRole, targetRole: UserRole, nextRole?: UserRole) {
  if (targetRole === 'admin') {
    throw new Error('Admin users cannot be changed from this panel.');
  }

  if (nextRole === 'admin') {
    throw new Error('Admin role is not supported in this panel.');
  }

  if (actorRole === 'admin') return;

  if (actorRole === 'manager') {
    if (!MANAGER_TARGET_ROLES.includes(targetRole)) {
      throw new Error('Managers can only change manager and worker users.');
    }
    if (nextRole && !MANAGER_TARGET_ROLES.includes(nextRole)) {
      throw new Error('Managers cannot promote users outside manager and worker roles.');
    }
    return;
  }

  throw new Error('You do not have permission to modify team users.');
}
