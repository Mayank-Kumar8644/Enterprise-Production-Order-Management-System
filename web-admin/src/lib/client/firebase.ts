import { initializeApp, getApp, getApps } from 'firebase/app';
import { getAuth } from 'firebase/auth';

const firebaseConfig = {
  apiKey: String(process.env.NEXT_PUBLIC_FIREBASE_API_KEY || '').trim(),
  authDomain: String(process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || '').trim(),
  projectId: String(process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || '').trim(),
  appId: String(process.env.NEXT_PUBLIC_FIREBASE_APP_ID || '').trim(),
  messagingSenderId: String(process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || '').trim(),
};

function validateFirebaseWebConfig() {
  const missing: string[] = [];

  if (!firebaseConfig.apiKey) missing.push('NEXT_PUBLIC_FIREBASE_API_KEY');
  if (!firebaseConfig.authDomain) missing.push('NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN');
  if (!firebaseConfig.projectId) missing.push('NEXT_PUBLIC_FIREBASE_PROJECT_ID');
  if (!firebaseConfig.appId) missing.push('NEXT_PUBLIC_FIREBASE_APP_ID');

  if (missing.length) {
    throw new Error(`Missing Firebase web config: ${missing.join(', ')}`);
  }
}

export function getFirebaseClientAuth() {
  validateFirebaseWebConfig();
  const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
  return getAuth(app);
}
