import { fail, ok } from '@/lib/server/http';
import { loadState } from '@/lib/server/state';
import { SHOPIFY_CACHE_STATE_ID } from '@/lib/server/env';
import {
  createSessionCookieValue,
  sessionCookieHeader,
  type SessionActor,
} from '@/lib/server/session';
import { verifyFirebaseIdToken } from '@/lib/server/firebaseAdmin';
import { findUserByIdentifier, resolveWebInterfaceRole } from '@/lib/server/userAuth';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const idToken = String(body?.idToken || '').trim();

    if (!idToken) {
      return fail('Firebase ID token is required.', 400);
    }

    const decoded = await verifyFirebaseIdToken(idToken);
    const email = String(decoded.email || '').trim().toLowerCase();
    const phone = String(decoded.phone_number || '').trim();

    const state = await loadState({ stateId: SHOPIFY_CACHE_STATE_ID, skipSync: true });

    let user = email ? findUserByIdentifier(state.users, email) : null;
    if (!user && phone) {
      user = findUserByIdentifier(state.users, phone);
    }

    if (!user && decoded.uid) {
      const displayName = String(decoded.name || '').trim();
      const token = displayName || String(decoded.uid);
      if (token) {
        user = findUserByIdentifier(state.users, token);
      }
    }

    if (!user || user.isActive === false) {
      return fail('Firebase account is not registered in the production user list.', 404);
    }

    const viewRole = resolveWebInterfaceRole(user.role);
    if (!viewRole) {
      return fail('This role does not have web dashboard access.', 403);
    }

    const actor: SessionActor = {
      userId: String(user.id),
      role: user.role,
      name: user.name,
      email: user.email || email || undefined,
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
