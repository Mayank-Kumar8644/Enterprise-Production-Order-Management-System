import type { User, UserRole } from './domain';

export type WebInterfaceRole = 'admin' | 'manager';

const MANAGER_ROLES = new Set<UserRole>(['manager', 'manufacturing_manager', 'customer_support']);

function normalizeEmail(value: string | undefined | null) {
  return String(value || '').trim().toLowerCase();
}

function normalizePhoneLast10(value: string | undefined | null) {
  return String(value || '').replace(/\D/g, '').slice(-10);
}

export function findUserByIdentifier(users: User[], identifier: string) {
  const token = String(identifier || '').trim();
  if (!token) return null;

  const email = normalizeEmail(token);
  const phone = normalizePhoneLast10(token);

  return users.find((user) => {
    const userEmail = normalizeEmail(user.email);
    const userPhone = normalizePhoneLast10(user.phone);

    if (email && userEmail && userEmail === email) return true;
    if (phone && userPhone && userPhone === phone) return true;
    return false;
  }) || null;
}

export function resolveWebInterfaceRole(role: UserRole): WebInterfaceRole | null {
  if (role === 'admin') return 'admin';
  if (MANAGER_ROLES.has(role)) return 'manager';
  return null;
}
