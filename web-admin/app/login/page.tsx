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
  if (value.toLowerCase().includes('invalid-app-credential')) {
    return 'OTP is unavailable on localhost due to restricted Android API keys. Please use Google Login instead.';
  }
  if (value.toLowerCase().includes('recaptcha')) {
    return 'Verification is required before OTP can be sent. Please try again.';
  }
  if (value.toLowerCase().includes('popup')) {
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

  const otpDigits = useMemo(() => {
    const digits = otp.slice(0, 6).split('');
    while (digits.length < 6) digits.push('');
    return digits;
  }, [otp]);

  useEffect(() => {
    const checkSession = async () => {
      try {
        await apiGet<SessionProbe>('/api/auth/me');
        router.replace('/dashboard');
      } catch {
        // No active session, stay on login page.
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
    } catch {
      // Firebase config validation errors will surface during login attempt.
    }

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
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestOtp = async () => {
    const normalized = normalizeIndianPhone(phoneNumber);
    if (!normalized) {
      setError('Please enter a valid 10-digit phone number.');
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const auth = getFirebaseClientAuth();
      const verifier = recaptchaRef.current || new RecaptchaVerifier(auth, 'login-recaptcha-container', {
        size: 'invisible',
      });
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

  const handleVerifyOtp = async () => {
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
    } finally {
      setSubmitting(false);
    }
  };

  const handleBackToOptions = () => {
    setStep('choice');
    setPhoneNumber('');
    setOtp('');
    setConfirmation(null);
    setError(null);
  };

  const submitPhoneStep = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!submitting) {
      void handleRequestOtp();
    }
  };

  const submitOtpStep = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!submitting) {
      void handleVerifyOtp();
    }
  };

  return (
    <main className="page-shell login-shell">
      <div className="login-card">
        <BrandMotion />
        <h1>Sign in to Web Console</h1>
        <p>Use Google or OTP with the same registered account used in the app.</p>

        {step === 'choice' ? (
          <div className="login-actions">
            <button className="solid-btn login-google" type="button" onClick={handleGoogleLogin} disabled={submitting}>
              {submitting ? 'Signing In...' : 'Sign in with Google'}
            </button>
            <button
              className="ghost-btn"
              type="button"
              onClick={() => {
                setError(null);
                setStep('phone');
              }}
              disabled={submitting}
            >
              Sign in with OTP
            </button>
          </div>
        ) : null}

        {step === 'phone' ? (
          <form className="login-form" onSubmit={submitPhoneStep}>
            <label>
              Registered Phone Number
              <div className="phone-input-wrap">
                <span>+91</span>
                <input
                  placeholder="9034775740"
                  value={phoneNumber}
                  onChange={(event) => setPhoneNumber(event.target.value.replace(/\D/g, '').slice(0, 10))}
                  autoComplete="tel"
                  inputMode="numeric"
                  enterKeyHint="send"
                  required
                />
              </div>
            </label>

            <button className="solid-btn" type="submit" disabled={submitting}>
              {submitting ? 'Sending OTP...' : 'Send OTP'}
            </button>
            <button className="ghost-btn" type="button" onClick={handleBackToOptions} disabled={submitting}>
              Back
            </button>
          </form>
        ) : null}

        {step === 'otp' ? (
          <form className="login-form" onSubmit={submitOtpStep}>
            <label>
              Enter OTP
              <input
                placeholder="6-digit code"
                value={otp}
                onChange={(event) => setOtp(event.target.value.replace(/\D/g, '').slice(0, 6))}
                autoComplete="one-time-code"
                inputMode="numeric"
                enterKeyHint="done"
                required
              />
            </label>

            <div className="otp-preview" aria-hidden="true">
              {otpDigits.map((digit, index) => (
                <span key={`otp-${index}`}>{digit || '•'}</span>
              ))}
            </div>

            <button className="solid-btn" type="submit" disabled={submitting}>
              {submitting ? 'Verifying...' : 'Verify OTP & Sign In'}
            </button>
            <button className="ghost-btn" type="button" onClick={() => setStep('phone')} disabled={submitting}>
              Change Number
            </button>
          </form>
        ) : null}

        {error ? <div className="error-banner">{error}</div> : null}

        <div id="login-recaptcha-container" className="recaptcha-mount" />
      </div>
    </main>
  );
}
