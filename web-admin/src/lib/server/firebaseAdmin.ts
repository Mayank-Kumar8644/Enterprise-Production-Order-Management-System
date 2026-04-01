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

async function verifyViaIdentityToolkit(idToken: string): Promise<VerifiedFirebaseIdentity> {
  if (!FIREBASE_API_KEY) {
    throw new Error(
      'Firebase server verification is not configured. Set Firebase Admin credentials or FIREBASE_API_KEY for local fallback verification.'
    );
  }

  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_API_KEY)}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ idToken }),
    }
  );

  const payload = await response.json().catch(() => null) as {
    users?: Array<{
      localId?: string;
      email?: string;
      phoneNumber?: string;
      displayName?: string;
    }>;
    error?: { message?: string };
  } | null;

  if (!response.ok) {
    throw new Error(payload?.error?.message || 'Failed to verify Firebase token.');
  }

  const user = Array.isArray(payload?.users) ? payload?.users[0] : null;
  if (!user?.localId) {
    throw new Error('Firebase token verification did not return a valid user.');
  }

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
  if (!token) {
    throw new Error('Firebase ID token is required.');
  }

  if (hasFirebaseAdminCredentials()) {
    const app = getFirebaseAdminApp();
    const decoded = await getAuth(app).verifyIdToken(token);
    return mapDecodedToken(decoded);
  }

  return verifyViaIdentityToolkit(token);
}
