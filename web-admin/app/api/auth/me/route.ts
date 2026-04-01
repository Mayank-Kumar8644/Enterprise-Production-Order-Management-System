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

    const state = await loadState();
    const user = state.users.find((entry) => String(entry.id) === String(actor.userId));
    if (!user || user.isActive === false) {
      return fail('User not found.', 401);
    }

    const viewRole = resolveWebInterfaceRole(user.role);
    if (!viewRole) {
      return fail('This role does not have web dashboard access.', 403);
    }

    return ok({
      user: {
        id: user.id,
        name: user.name,
        role: user.role,
        phone: user.phone,
        email: user.email,
        interface: viewRole,
      },
    });
  } catch (error) {
    return fail('Unable to resolve session.', 500, (error as Error).message);
  }
}
