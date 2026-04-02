'use client';

import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  GoogleAuthProvider,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signInWithPopup,
  type ConfirmationResult,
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

type LoginStep = 'choice' | 'phone' | 'otp';

function normalizeIndianPhone(phone: string) {
  const digits = String(phone || '').replace(/\D/g, '').slice(-10);
  if (digits.length !== 10) return null;
  return `+91${digits}`;
}

function authErrorMessage(error: unknown) {
  const value = String((error as { message?: string })?.message || 'Unable to sign in.').trim();
  const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
  const low = value.toLowerCase();

  if (low.includes('auth/unauthorized-domain') || low.includes('not authorized for oauth operations')) {
    return `This domain (${host}) is not authorized in Firebase Auth. Add it in Firebase Console -> Authentication -> Settings -> Authorized domains, then retry.`;
  }
  if (low.includes('auth/operation-not-allowed')) {
    return 'The requested sign-in provider is disabled in Firebase Auth. Enable Google and/or Phone provider in Authentication -> Sign-in method.';
  }
  if (low.includes('auth/invalid-api-key')) {
    return 'Firebase API key is invalid for this deployment. Check NEXT_PUBLIC_FIREBASE_API_KEY in Vercel environment variables.';
  }
  if (value.toLowerCase().includes('invalid-app-credential')) {
    return 'OTP app credential is rejected for this host. Use Google sign-in for web, or allow this web origin in Firebase auth settings.';
  }
  if (low.includes('recaptcha')) {
    return 'Verification is required before OTP can be sent. Please try again.';
  }
  if (low.includes('popup')) {
    return 'Google sign-in popup was blocked or closed. Please try again.';
  }
  return value;
}

export default function LoginPage() {
  const router = useRouter();
  const [step, setStep] = useState<LoginStep>('choice');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [otp, setOtp] = useState('');
  const [confirmation, setConfirmation] = useState<ConfirmationResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recaptchaRef = useRef<RecaptchaVerifier | null>(null);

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

  useEffect(() => {
    try {
      const auth = getFirebaseClientAuth();
      recaptchaRef.current = new RecaptchaVerifier(auth, 'login-recaptcha-container', {
        size: 'invisible',
      });
    } catch {}
    return () => {
      if (recaptchaRef.current) {
        recaptchaRef.current.clear();
        recaptchaRef.current = null;
      }
    };
  }, []);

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

  const handleRequestOtp = async (e?: FormEvent) => {
    e?.preventDefault();
    const normalized = normalizeIndianPhone(phoneNumber);
    if (!normalized) {
      setError('Please enter a valid 10-digit phone number.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const auth = getFirebaseClientAuth();
      const verifier = recaptchaRef.current || new RecaptchaVerifier(auth, 'login-recaptcha-container', { size: 'invisible' });
      recaptchaRef.current = verifier;
      const result = await signInWithPhoneNumber(auth, normalized, verifier);
      setConfirmation(result);
      setOtp('');
      setStep('otp');
    } catch (err) {
      setError(authErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyOtp = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!confirmation) {
      setError('OTP session expired. Please request a new code.');
      setStep('phone');
      return;
    }
    if (otp.length !== 6) {
      setError('Please enter the 6-digit OTP.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const credential = await confirmation.confirm(otp);
      const idToken = await credential.user.getIdToken();
      await finishFirebaseLogin(idToken);
    } catch (err) {
      setError(authErrorMessage(err));
      setSubmitting(false);
    }
  };

  return (
    <main className="page-shell login-shell">
      <div id="login-recaptcha-container" className="recaptcha-mount"></div>

      <section className="login-card">
        <BrandMotion />
        <h1>Sign In</h1>
        <p>Use your authorized staff account to continue</p>

        {error ? <div className="error-banner">{error}</div> : null}

        {step === 'choice' ? (
          <div className="login-actions">
            <button
              onClick={handleGoogleLogin}
              disabled={submitting}
              className="ghost-btn login-google"
            >
              {submitting ? 'Signing In...' : 'Sign in with Google'}
            </button>
            <button
              onClick={() => {
                setError(null);
                setStep('phone');
              }}
              disabled={submitting}
              className="solid-btn"
            >
              Sign in with OTP
            </button>
          </div>
        ) : null}

        {step === 'phone' ? (
          <form onSubmit={handleRequestOtp} className="login-form">
            <label>
              Phone Number
              <div className="phone-input-wrap">
                <span>+91</span>
                <input
                  type="tel"
                  required
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  placeholder="9876501234"
                />
              </div>
            </label>

            <div className="action-row">
              <button type="button" onClick={() => setStep('choice')} disabled={submitting} className="ghost-btn">Back</button>
              <button type="submit" disabled={submitting} className="solid-btn">{submitting ? 'Sending...' : 'Send OTP'}</button>
            </div>
          </form>
        ) : null}

        {step === 'otp' ? (
          <form onSubmit={handleVerifyOtp} className="login-form">
            <label>
              Enter 6-digit OTP
              <input
                type="text"
                maxLength={6}
                required
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="******"
              />
            </label>
            <div className="otp-preview" aria-hidden>
              {Array.from({ length: 6 }).map((_, index) => (
                <span key={index}>{otp[index] || ''}</span>
              ))}
            </div>
            <p>Code sent to +91 {phoneNumber}</p>

            <div className="action-row">
              <button type="button" onClick={() => setStep('choice')} disabled={submitting} className="ghost-btn">Cancel</button>
              <button type="submit" disabled={submitting} className="solid-btn">{submitting ? 'Verifying...' : 'Verify OTP'}</button>
            </div>
          </form>
        ) : null}

        <p>Secured by Google Firebase</p>
      </section>
    </main>
  );
}
