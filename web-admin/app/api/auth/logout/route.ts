import { ok } from '@/lib/server/http';
import { clearSessionCookieHeader } from '@/lib/server/session';

export async function POST() {
  const response = ok({ loggedOut: true });
  response.headers.append('Set-Cookie', clearSessionCookieHeader());
  return response;
}
