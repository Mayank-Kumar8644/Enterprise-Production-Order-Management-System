import { fail, ok } from '@/lib/server/http';
import { getSessionFromRequest } from '@/lib/server/session';
import { resolveWebInterfaceRole } from '@/lib/server/userAuth';

export async function GET(request: Request) {
  try {
    const actor = getSessionFromRequest(request);
    if (!actor) {
      return fail('Unauthorized.', 401);
    }

    const role = actor.role;
    const viewRole = resolveWebInterfaceRole(role);
    if (!viewRole) {
      return fail('This role does not have web dashboard access.', 403);
    }

    return ok({
      user: {
        id: Number(actor.userId) || 0,
        name: actor.name || 'Web User',
        role,
        phone: undefined,
        email: actor.email,
        interface: viewRole,
      },
    });
  } catch (error) {
    return fail('Unable to resolve session.', 500, (error as Error).message);
  }
}
