'use client';

import { FormEvent, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { BrandMotion } from '@/components/BrandMotion';
import { apiGet, apiPost } from '@/lib/client/api';

type SessionProbe = {
  user: {
    id: number;
    name: string;
    role: string;
    interface: 'admin' | 'manager';
  };
};

export default function LoginPage() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);

    try {
      await apiPost('/api/auth/login', {
        identifier,
      });
      router.replace('/dashboard');
    } catch (err) {
      setError((err as Error).message || 'Login failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="page-shell login-shell">
      <div className="login-card">
        <BrandMotion />
        <h1>Sign in to Web Console</h1>
        <p>Use your registered admin or manager phone number or email.</p>

        <form onSubmit={submit} className="login-form">
          <label>
            Phone or Email
            <input
              placeholder="9034775740 or gemini4agi@gmail.com"
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              autoComplete="username"
              required
            />
          </label>

          {error ? <div className="error-banner">{error}</div> : null}

          <button className="solid-btn" type="submit" disabled={submitting}>
            {submitting ? 'Signing In...' : 'Sign In'}
          </button>
        </form>
      </div>
    </main>
  );
}
