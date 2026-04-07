import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { WEB_ADMIN_SESSION_COOKIE_NAME } from '@/lib/server/env';

export default function HomePage() {
  const hasSessionCookie = !!cookies().get(WEB_ADMIN_SESSION_COOKIE_NAME)?.value;
  redirect(hasSessionCookie ? '/dashboard' : '/login');
}
