import { fail, ok } from '@/lib/server/http';
import { loadState } from '@/lib/server/state';
import { getSessionFromRequest } from '@/lib/server/session';
import { resolveWebInterfaceRole } from '@/lib/server/userAuth';

export async function GET(request: Request) {
  try {
    const actor = getSessionFromRequest(request);
    if (!actor) {
      return fail('Unauthorized.', 401);
    }

    const state = await loadState({ skipSync: true }).catch(() => null);
    const user = state?.users.find((entry) => String(entry.id) === String(actor.userId)) || null;
    const role = user?.role || actor.role;
    const viewRole = resolveWebInterfaceRole(role);
    if (!viewRole) {
      return fail('This role does not have web dashboard access.', 403);
    }

    return ok({
      user: {
        id: user?.id || Number(actor.userId) || 0,
        name: user?.name || actor.name || 'Web User',
        role,
        phone: user?.phone,
        email: user?.email || actor.email,
        interface: viewRole,
      },
    });
  } catch (error) {
    return fail('Unable to resolve session.', 500, (error as Error).message);
  }
}
