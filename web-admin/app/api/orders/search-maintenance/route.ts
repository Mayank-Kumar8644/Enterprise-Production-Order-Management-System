import { NextRequest } from 'next/server';
import { CRON_SECRET } from '@/lib/server/env';
import { fail, ok } from '@/lib/server/http';
import { refreshRecentOrderSearchMaintenance } from '@/lib/server/normalizedDb';

const isAuthorizedMaintenanceRequest = (request: NextRequest) => {
  const auth = String(request.headers.get('authorization') || '').trim();
  if (CRON_SECRET) return auth === `Bearer ${CRON_SECRET}`;
  return request.headers.has('x-vercel-cron');
};

export async function GET(request: NextRequest) {
  if (!isAuthorizedMaintenanceRequest(request)) {
    return fail('Unauthorized.', 401);
  }

  try {
    await refreshRecentOrderSearchMaintenance();
    return ok({ refreshed: true, window: 'current-and-previous-calendar-month' });
  } catch (error) {
    return fail('Unable to refresh recent order search.', 500, (error as Error).message);
  }
}
