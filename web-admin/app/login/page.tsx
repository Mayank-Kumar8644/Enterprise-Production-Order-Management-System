'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  GoogleAuthProvider,
  signInWithPopup,
} from 'firebase/auth';
import { BrandMotion } from '@/components/BrandMotion';
import { apiGet, apiPost } from '@/lib/client/api';
import { getFirebaseClientAuth } from '@/lib/client/firebase';

type SessionProbe = {
  user: {
    id: number;
    name: string;
    role: string;
    interface: 'admin' | 'manager';
  };
};

function authErrorMessage(error: unknown) {
  const value = String((error as { message?: string })?.message || 'Unable to sign in.').trim();
  const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
  const low = value.toLowerCase();

  if (low.includes('auth/unauthorized-domain') || low.includes('not authorized for oauth operations')) {
    return `This domain (${host}) is not authorized in Firebase Auth. Add it in Firebase Console -> Authentication -> Settings -> Authorized domains, then retry.`;
  }
  if (low.includes('auth/operation-not-allowed')) {
    return 'The requested sign-in provider is disabled in Firebase Auth. Enable Google provider in Authentication -> Sign-in method.';
  }
  if (low.includes('auth/invalid-api-key')) {
    return 'Firebase API key is invalid for this deployment. Check NEXT_PUBLIC_FIREBASE_API_KEY in Vercel environment variables.';
  }
  if (low.includes('popup')) {
    return 'Google sign-in popup was blocked or closed. Please try again.';
  }
  return value;
}

export default function LoginPage() {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const checkSession = async () => {
      try {
        await apiGet<SessionProbe>('/api/auth/me');
        router.replace('/dashboard');
      } catch {
        // No active session
      }
    };
    void checkSession();
  }, [router]);

  const finishFirebaseLogin = async (idToken: string) => {
    await apiPost('/api/auth/login', { idToken });
    router.replace('/dashboard');
  };

  const handleGoogleLogin = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const auth = getFirebaseClientAuth();
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const credential = await signInWithPopup(auth, provider);
      const idToken = await credential.user.getIdToken();
      await finishFirebaseLogin(idToken);
    } catch (err) {
      setError(authErrorMessage(err));
      setSubmitting(false);
    }
  };

  return (
    <main className="page-shell login-shell">
      <section className="login-card">
        <BrandMotion />
        <h1>Sign In</h1>
        <p>Use your authorized staff account to continue</p>

        {error ? <div className="error-banner">{error}</div> : null}

        <div className="login-actions" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <button
            onClick={handleGoogleLogin}
            disabled={submitting}
            className="ghost-btn login-google"
            style={{ width: '100%' }}
          >
            {submitting ? 'Signing In...' : 'Sign in with Google'}
          </button>
        </div>

        <p>Secured by Google Firebase</p>
      </section>
    </main>
  );
}
