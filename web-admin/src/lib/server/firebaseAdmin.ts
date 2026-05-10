import { cert, getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import {
  FIREBASE_API_KEY,
  FIREBASE_CLIENT_EMAIL,
  FIREBASE_PRIVATE_KEY,
  FIREBASE_PROJECT_ID,
  FIREBASE_SERVICE_ACCOUNT_JSON,
} from './env';

export type VerifiedFirebaseIdentity = {
  uid: string;
  email?: string;
  phone_number?: string;
  name?: string;
};

type ServiceAccountPayload = {
  project_id?: string;
  client_email?: string;
  private_key?: string;
};

function normalizePrivateKey(value: string) {
  return value.replace(/\\n/g, '\n').trim();
}

function parseServiceAccountFromJson(): ServiceAccountPayload | null {
  if (!FIREBASE_SERVICE_ACCOUNT_JSON) return null;

  try {
    const parsed = JSON.parse(FIREBASE_SERVICE_ACCOUNT_JSON) as ServiceAccountPayload;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON.');
  }
}

function resolveServiceAccount() {
  const fromJson = parseServiceAccountFromJson();

  const projectId = String(fromJson?.project_id || FIREBASE_PROJECT_ID || '').trim();
  const clientEmail = String(fromJson?.client_email || FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKey = normalizePrivateKey(String(fromJson?.private_key || FIREBASE_PRIVATE_KEY || ''));

  if (!projectId || !clientEmail || !privateKey) {
    throw new Error(
      'Firebase Admin is not configured. Set FIREBASE_SERVICE_ACCOUNT_JSON or FIREBASE_PROJECT_ID/FIREBASE_CLIENT_EMAIL/FIREBASE_PRIVATE_KEY.'
    );
  }

  return {
    projectId,
    clientEmail,
    privateKey,
  };
}

function getFirebaseAdminApp(): App {
  if (getApps().length) {
    return getApp();
  }

  const account = resolveServiceAccount();

  return initializeApp({
    credential: cert({
      projectId: account.projectId,
      clientEmail: account.clientEmail,
      privateKey: account.privateKey,
    }),
    projectId: account.projectId,
  });
}

function hasFirebaseAdminCredentials() {
  if (FIREBASE_SERVICE_ACCOUNT_JSON) return true;
  return !!(FIREBASE_PROJECT_ID && FIREBASE_CLIENT_EMAIL && FIREBASE_PRIVATE_KEY);
}

const FIREBASE_PUBLIC_KEYS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let _cachedKeys: Record<string, string> | null = null;
let _cacheExpiry = 0;

async function getFirebasePublicKeys(): Promise<Record<string, string>> {
  const now = Date.now();
  if (_cachedKeys && now < _cacheExpiry) return _cachedKeys;
  const resp = await fetch(FIREBASE_PUBLIC_KEYS_URL, { cache: 'no-store' });
  const keys = await resp.json() as Record<string, string>;
  const cc = resp.headers.get('cache-control') || '';
  const maxAge = Number((cc.match(/max-age=(\d+)/)?.[1]) || 3600);
  _cachedKeys = keys;
  _cacheExpiry = now + maxAge * 1000;
  return keys;
}

function base64urlToBase64(str: string) {
  return str.replace(/-/g, '+').replace(/_/g, '/') + '=='.slice((str.length + 2) % 3);
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  const parts = token.split('.');
  if (parts.length < 2) throw new Error('Invalid JWT structure.');
  return JSON.parse(Buffer.from(base64urlToBase64(parts[1]), 'base64').toString('utf8')) as Record<string, unknown>;
}

async function verifyJwtSignature(token: string, certPem: string): Promise<boolean> {
  try {
    const { createPublicKey, createVerify } = await import('crypto');
    const parts = token.split('.');
    const sig = Buffer.from(base64urlToBase64(parts[2]), 'base64');
    const key = createPublicKey(certPem);
    const verifier = createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`, 'utf8');
    return verifier.verify(key, sig);
  } catch {
    return false;
  }
}

async function verifyViaLocalJwt(idToken: string): Promise<VerifiedFirebaseIdentity | null> {
  try {
    const parts = idToken.split('.');
    if (parts.length !== 3) return null;
    const header = JSON.parse(Buffer.from(base64urlToBase64(parts[0]), 'base64').toString('utf8')) as { kid?: string; alg?: string };
    if (header.alg !== 'RS256' || !header.kid) return null;
    const keys = await getFirebasePublicKeys();
    const cert = keys[header.kid];
    if (!cert) return null;
    if (!(await verifyJwtSignature(idToken, cert))) return null;
    const payload = decodeJwtPayload(idToken) as { uid?: string; sub?: string; email?: string; phone_number?: string; name?: string; exp?: number; iat?: number };
    const now = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp < now) return null;
    const uid = String(payload.uid || payload.sub || '').trim();
    if (!uid) return null;
    return {
      uid,
      email: payload.email ? String(payload.email).trim().toLowerCase() : undefined,
      phone_number: payload.phone_number ? String(payload.phone_number).trim() : undefined,
      name: payload.name ? String(payload.name).trim() : undefined,
    };
  } catch {
    return null;
  }
}

async function verifyViaIdentityToolkit(idToken: string): Promise<VerifiedFirebaseIdentity> {
  if (!FIREBASE_API_KEY) throw new Error('Firebase server verification is not configured.');
  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_API_KEY)}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken }) }
  );
  const payload = await response.json().catch(() => null) as { users?: Array<{ localId?: string; email?: string; phoneNumber?: string; displayName?: string }>; error?: { message?: string } } | null;
  if (!response.ok) throw new Error(payload?.error?.message || 'Failed to verify Firebase token.');
  const user = Array.isArray(payload?.users) ? payload?.users[0] : null;
  if (!user?.localId) throw new Error('Firebase token verification did not return a valid user.');
  return {
    uid: String(user.localId),
    email: user.email ? String(user.email).trim().toLowerCase() : undefined,
    phone_number: user.phoneNumber ? String(user.phoneNumber).trim() : undefined,
    name: user.displayName ? String(user.displayName).trim() : undefined,
  };
}

function mapDecodedToken(decoded: DecodedIdToken): VerifiedFirebaseIdentity {
  return {
    uid: decoded.uid,
    email: decoded.email ? String(decoded.email).trim().toLowerCase() : undefined,
    phone_number: decoded.phone_number ? String(decoded.phone_number).trim() : undefined,
    name: decoded.name ? String(decoded.name).trim() : undefined,
  };
}

export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseIdentity> {
  const token = String(idToken || '').trim();
  if (!token) throw new Error('Firebase ID token is required.');

  // Fast path: Firebase Admin SDK (fully local)
  if (hasFirebaseAdminCredentials()) {
    const app = getFirebaseAdminApp();
    const decoded = await getAuth(app).verifyIdToken(token);
    return mapDecodedToken(decoded);
  }

  // Medium path: local RSA signature verification using Firebase's cached public keys (~10ms)
  const localResult = await verifyViaLocalJwt(token);
  if (localResult) return localResult;

  // Slow fallback: remote Identity Toolkit (~500–2000ms)
  return verifyViaIdentityToolkit(token);
}
