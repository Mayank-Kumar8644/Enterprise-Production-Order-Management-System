import { createClient, type User as SupabaseUser } from '@supabase/supabase-js';
import type { NextResponse } from 'next/server';
import type { UserRole } from './domain';
import {
  SUPABASE_ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY,
  SUPABASE_URL,
  WEB_ADMIN_ALLOW_DEV_ROLE_HEADER,
  WEB_ADMIN_API_KEY,
  WEB_ADMIN_AUTH_REQUIRED,
  WEB_ADMIN_DEFAULT_ROLE,
  WEB_ADMIN_DEV_ROLE_HEADER,
} from './env';
import { verifyFirebaseIdToken } from './firebaseAdmin';
import { fail } from './http';
import { getCachedRole, setCachedRole } from './roleCache';
import { getSessionFromRequest } from './session';

type AuthSource = 'supabase-token' | 'api-key' | 'session' | 'dev-header' | 'env-default';

type Actor = {
  userId: string;
  email?: string;
  role: UserRole;
  source: AuthSource;
};

type AuthResult =
  | { ok: true; actor: Actor }
  | { ok: false; response: NextResponse };

const ROLES: UserRole[] = [
  'admin',
  'manager',
  'cutting',
  'tailor',
  'handwork',
  'qc',
  'packing',
];

const ROLE_SET = new Set(ROLES);

const authClient = SUPABASE_URL && (SUPABASE_SERVICE_ROLE_KEY || SUPABASE_ANON_KEY)
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY || SUPABASE_ANON_KEY, {
    auth: { persistSession: false }
  })
  : null;

function toRole(value: unknown): UserRole | null {
  const token = String(value || '').trim().toLowerCase();
  if (ROLE_SET.has(token as UserRole)) {
    return token as UserRole;
  }
  return null;
}

function parseBearerToken(request: Request): string | null {
  const header = String(request.headers.get('authorization') || '').trim();
  if (!header) return null;

  const [scheme, token] = header.split(/\s+/, 2);
  if (scheme?.toLowerCase() !== 'bearer' || !token) return null;
  return token;
}

function roleFromUser(user: SupabaseUser): UserRole | null {
  return (
    toRole(user.app_metadata?.role)
    || toRole(user.user_metadata?.role)
    || (Array.isArray(user.app_metadata?.roles) ? toRole(user.app_metadata.roles[0]) : null)
    || (Array.isArray(user.user_metadata?.roles) ? toRole(user.user_metadata.roles[0]) : null)
  );
}

function hasAnyRole(role: UserRole, allowedRoles: UserRole[]) {
  return allowedRoles.includes(role);
}

function resolveDefaultRole(): UserRole {
  return toRole(WEB_ADMIN_DEFAULT_ROLE) || 'manager';
}

async function actorFromFirebaseToken(token: string): Promise<Actor | null> {
  if (!authClient) return null;

  const identity = await verifyFirebaseIdToken(token).catch(() => null);
  if (!identity) return null;

  const email = String(identity.email || '').trim().toLowerCase();
  const phone = String(identity.phone_number || '').replace(/\D/g, '').slice(-10);
  if (!email && !phone) return null;

  // The Firebase token above is verified on every request; only the identity→role DB lookup is
  // cached (short TTL + busted on any team-user edit), so behaviour matches an uncached lookup.
  const cacheKey = `${email}|${phone}`;
  const cached = getCachedRole(cacheKey);
  if (cached) {
    return {
      userId: cached.userId,
      email: cached.email,
      role: cached.role as UserRole,
      source: 'supabase-token',
    };
  }

  let query = authClient
    .from('indubindu_team_users')
    .select('id, email, phone, role, is_active')
    .limit(1);

  if (email && phone) {
    query = query.or(`email.eq.${email},phone.ilike.%${phone}`);
  } else if (email) {
    query = query.eq('email', email);
  } else {
    query = query.ilike('phone', `%${phone}`);
  }

  const { data, error } = await query;
  if (error) return null;

  const row = data?.[0];
  if (!row || row.is_active === false) return null;

  const role = toRole(row.role);
  if (!role) return null;

  const resolvedEmail = email || String(row.email || '').trim().toLowerCase() || undefined;
  const userId = String(row.id || identity.uid);
  // Cache only successful (found + active) resolutions, so a not-yet-added or deactivated user is
  // never served from cache.
  setCachedRole(cacheKey, { userId, email: resolvedEmail, role });

  return {
    userId,
    email: resolvedEmail,
    role,
    source: 'supabase-token',
  };
}

export async function requireRoles(request: Request, allowedRoles: UserRole[]): Promise<AuthResult> {
  if (!allowedRoles.length) {
    return {
      ok: false,
      response: fail('Server route has no role policy configured.', 500),
    };
  }

  const apiKey = String(request.headers.get('x-indubindu-api-key') || '').trim();
  if (WEB_ADMIN_API_KEY && apiKey && apiKey === WEB_ADMIN_API_KEY) {
    const role: UserRole = 'admin';
    if (!hasAnyRole(role, allowedRoles)) {
      return {
        ok: false,
        response: fail('Forbidden.', 403),
      };
    }

    return {
      ok: true,
      actor: {
        userId: 'api-key',
        role,
        source: 'api-key',
      },
    };
  }

  const sessionActor = getSessionFromRequest(request);
  if (sessionActor) {
    if (!hasAnyRole(sessionActor.role, allowedRoles)) {
      return {
        ok: false,
        response: fail('Forbidden.', 403),
      };
    }

    return {
      ok: true,
      actor: {
        userId: sessionActor.userId,
        email: sessionActor.email,
        role: sessionActor.role,
        source: 'session',
      },
    };
  }

  const token = parseBearerToken(request);
  if (token) {
    if (!authClient) {
      return {
        ok: false,
        response: fail('Auth is not configured on the server.', 500),
      };
    }

    const { data, error } = await authClient.auth.getUser(token);
    if (error || !data.user) {
      const firebaseActor = await actorFromFirebaseToken(token);
      if (firebaseActor && hasAnyRole(firebaseActor.role, allowedRoles)) {
        return { ok: true, actor: firebaseActor };
      }

      return { ok: false, response: fail('Unauthorized.', 401) };
    }

    const role = roleFromUser(data.user);
    if (!role) {
      return {
        ok: false,
        response: fail('Role missing or unsupported for this user.', 403),
      };
    }

    if (!hasAnyRole(role, allowedRoles)) {
      return {
        ok: false,
        response: fail('Forbidden.', 403),
      };
    }

    return {
      ok: true,
      actor: {
        userId: data.user.id,
        email: data.user.email || undefined,
        role,
        source: 'supabase-token',
      },
    };
  }

  if (!WEB_ADMIN_AUTH_REQUIRED) {
    const headerRole = WEB_ADMIN_ALLOW_DEV_ROLE_HEADER
      ? toRole(request.headers.get(WEB_ADMIN_DEV_ROLE_HEADER))
      : null;
    const role = headerRole || resolveDefaultRole();

    if (!hasAnyRole(role, allowedRoles)) {
      return {
        ok: false,
        response: fail('Forbidden for configured default role.', 403),
      };
    }

    return {
      ok: true,
      actor: {
        userId: 'env-default',
        role,
        source: headerRole ? 'dev-header' : 'env-default',
      },
    };
  }

  return {
    ok: false,
    response: fail('Unauthorized.', 401),
  };
}

// Authorizes ANY validly signed-in user — including a Google account that is NOT in team_users
// (and admins/managers). Team membership and role are NOT required. This is intentionally narrow:
// it powers the mobile app's read-only "scan a QR → view the product image" mode for staff who are
// not production workers. Routes using this MUST be read-only and MUST NOT return customer/order PII.
export async function requireAuthenticated(request: Request): Promise<AuthResult> {
  const apiKey = String(request.headers.get('x-indubindu-api-key') || '').trim();
  if (WEB_ADMIN_API_KEY && apiKey && apiKey === WEB_ADMIN_API_KEY) {
    return { ok: true, actor: { userId: 'api-key', role: 'admin', source: 'api-key' } };
  }

  const sessionActor = getSessionFromRequest(request);
  if (sessionActor) {
    return {
      ok: true,
      actor: { userId: sessionActor.userId, email: sessionActor.email, role: sessionActor.role, source: 'session' },
    };
  }

  const token = parseBearerToken(request);
  if (token) {
    const identity = await verifyFirebaseIdToken(token).catch(() => null);
    if (identity && (identity.email || identity.uid)) {
      return {
        ok: true,
        actor: {
          userId: String(identity.uid || identity.email),
          email: identity.email ? String(identity.email).trim().toLowerCase() : undefined,
          // Not a real team role — these users have no production permissions. Role is unused by
          // read-only callers; the cast keeps the shared Actor shape without widening UserRole.
          role: 'viewer' as unknown as UserRole,
          source: 'supabase-token',
        },
      };
    }
    if (authClient) {
      const { data } = await authClient.auth.getUser(token);
      if (data?.user) {
        return {
          ok: true,
          actor: {
            userId: data.user.id,
            email: data.user.email || undefined,
            role: roleFromUser(data.user) || ('viewer' as unknown as UserRole),
            source: 'supabase-token',
          },
        };
      }
    }
  }

  if (!WEB_ADMIN_AUTH_REQUIRED) {
    return { ok: true, actor: { userId: 'env-default', role: resolveDefaultRole(), source: 'env-default' } };
  }

  return { ok: false, response: fail('Unauthorized.', 401) };
}
