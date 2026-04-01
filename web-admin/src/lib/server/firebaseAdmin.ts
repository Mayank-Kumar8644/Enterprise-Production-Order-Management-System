import { cert, getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import {
  FIREBASE_CLIENT_EMAIL,
  FIREBASE_PRIVATE_KEY,
  FIREBASE_PROJECT_ID,
  FIREBASE_SERVICE_ACCOUNT_JSON,
} from './env';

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

export async function verifyFirebaseIdToken(idToken: string): Promise<DecodedIdToken> {
  const token = String(idToken || '').trim();
  if (!token) {
    throw new Error('Firebase ID token is required.');
  }

  const app = getFirebaseAdminApp();
  return getAuth(app).verifyIdToken(token);
}
