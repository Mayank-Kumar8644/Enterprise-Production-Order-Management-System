import { fail, ok } from '@/lib/server/http';
import { loadState, saveState } from '@/lib/server/state';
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

    const state = await loadState({ stateId: SHOPIFY_CACHE_STATE_ID, skipSync: true, skipRelationalHydrate: true });
    const allowFirstLoginBootstrap = String(process.env.WEB_ADMIN_ALLOW_FIRST_LOGIN_BOOTSTRAP || '').trim() === '1';

    let user = email ? findUserByIdentifier(state.users, email) : null;
    if (!user && phone) {
      user = findUserByIdentifier(state.users, phone);
    }

    if (!user && decoded.uid) {
      const token = String(decoded.uid || '').trim();
      if (token) {
        user = findUserByIdentifier(state.users, token);
      }
    }

    if (!user && allowFirstLoginBootstrap && state.users.length === 0) {
      const nextUserId = 1;
      user = {
        id: nextUserId,
        name: 'Deepanshu',
        role: 'admin',
        phone: phone || undefined,
        email: email || undefined,
        employeeId: `ADM-${String(nextUserId).padStart(3, '0')}`,
        isActive: true,
      };

      await saveState({
        ...state,
        users: [user],
      }, { stateId: SHOPIFY_CACHE_STATE_ID });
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
