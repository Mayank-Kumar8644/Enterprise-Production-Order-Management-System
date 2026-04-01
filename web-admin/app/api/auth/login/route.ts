import { fail, ok } from '@/lib/server/http';
import { loadState } from '@/lib/server/state';
import {
  createSessionCookieValue,
  sessionCookieHeader,
  type SessionActor,
} from '@/lib/server/session';
import { findUserByIdentifier, resolveWebInterfaceRole } from '@/lib/server/userAuth';

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const identifier = String(body?.identifier || '').trim();

    if (!identifier) {
      return fail('Phone number or email is required.', 400);
    }

    const state = await loadState();
    const user = findUserByIdentifier(state.users, identifier);

    if (!user || user.isActive === false) {
      return fail('User not found for provided phone/email.', 404);
    }

    const viewRole = resolveWebInterfaceRole(user.role);
    if (!viewRole) {
      return fail('This role does not have web dashboard access.', 403);
    }

    const actor: SessionActor = {
      userId: String(user.id),
      role: user.role,
      name: user.name,
      email: user.email,
    };

    const response = ok({
      user: {
        id: user.id,
        name: user.name,
        role: user.role,
        phone: user.phone,
        email: user.email,
        interface: viewRole,
      },
    });

    response.headers.append('Set-Cookie', sessionCookieHeader(createSessionCookieValue(actor)));
    return response;
  } catch (error) {
    return fail('Unable to log in.', 500, (error as Error).message);
  }
}
