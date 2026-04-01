import { createHmac, timingSafeEqual } from 'node:crypto';
import type { UserRole } from './domain';
import {
  WEB_ADMIN_SESSION_COOKIE_NAME,
  WEB_ADMIN_SESSION_SECRET,
  WEB_ADMIN_SESSION_TTL_HOURS,
} from './env';

type SessionPayload = {
  sub: string;
  role: UserRole;
  name?: string;
  email?: string;
  exp: number;
};

export type SessionActor = {
  userId: string;
  role: UserRole;
  name?: string;
  email?: string;
};

const encoder = new TextEncoder();

function base64UrlEncode(text: string) {
  return Buffer.from(text, 'utf8').toString('base64url');
}

function base64UrlDecode(value: string) {
  return Buffer.from(value, 'base64url').toString('utf8');
}

function sign(payloadB64: string) {
  return createHmac('sha256', WEB_ADMIN_SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');
}

function parseCookieValue(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null;

  const chunks = cookieHeader.split(';').map((entry) => entry.trim());
  const prefix = `${WEB_ADMIN_SESSION_COOKIE_NAME}=`;
  const row = chunks.find((entry) => entry.startsWith(prefix));
  if (!row) return null;

  return row.slice(prefix.length) || null;
}

function verifyToken(rawToken: string): SessionPayload | null {
  const [payloadB64, signature] = rawToken.split('.', 2);
  if (!payloadB64 || !signature) return null;

  const expected = sign(payloadB64);
  const left = encoder.encode(signature);
  const right = encoder.encode(expected);

  if (left.length !== right.length) return null;
  if (!timingSafeEqual(left, right)) return null;

  try {
    const payload = JSON.parse(base64UrlDecode(payloadB64)) as SessionPayload;
    if (!payload?.sub || !payload?.role || !payload?.exp) return null;
    if (Date.now() >= payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

export function getSessionFromRequest(request: Request): SessionActor | null {
  const token = parseCookieValue(request.headers.get('cookie'));
  if (!token) return null;

  const payload = verifyToken(token);
  if (!payload) return null;

  return {
    userId: payload.sub,
    role: payload.role,
    name: payload.name,
    email: payload.email,
  };
}

export function createSessionCookieValue(actor: SessionActor) {
  const payload: SessionPayload = {
    sub: String(actor.userId),
    role: actor.role,
    name: actor.name,
    email: actor.email,
    exp: Date.now() + WEB_ADMIN_SESSION_TTL_HOURS * 60 * 60 * 1000,
  };

  const payloadB64 = base64UrlEncode(JSON.stringify(payload));
  const signature = sign(payloadB64);
  return `${payloadB64}.${signature}`;
}

export function sessionCookieHeader(value: string) {
  const maxAge = Math.floor(WEB_ADMIN_SESSION_TTL_HOURS * 60 * 60);
  const secureFlag = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${WEB_ADMIN_SESSION_COOKIE_NAME}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secureFlag}`;
}

export function clearSessionCookieHeader() {
  const secureFlag = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${WEB_ADMIN_SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`;
}
