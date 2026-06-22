import { NextRequest } from 'next/server';
import { CRON_SECRET } from '@/lib/server/env';
import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { syncFabricsFromCollectionInDb } from '@/lib/server/normalizedDb';

export const maxDuration = 60;

// Incremental window (days) for the manual button and the nightly cron — bounded so each run is light.
const INCREMENTAL_DAYS = 7;

const isCronRequest = (request: NextRequest) => {
  const auth = String(request.headers.get('authorization') || '').trim();
  if (CRON_SECRET) return auth === `Bearer ${CRON_SECRET}`;
  return request.headers.has('x-vercel-cron');
};

// GET — nightly Vercel cron (1:00 AM IST). Incremental: only fabrics changed in the last week.
export async function GET(request: NextRequest) {
  if (!isCronRequest(request)) return fail('Unauthorized.', 401);
  try {
    const summary = await syncFabricsFromCollectionInDb({ sinceDays: INCREMENTAL_DAYS });
    return ok({ mode: 'incremental', ...summary });
  } catch (error) {
    return fail('Unable to sync fabrics from Shopify.', 500, (error as Error).message);
  }
}

// POST — manual "Sync fabrics" button (admin/manager). Incremental by default; `?full=1` runs the
// complete backfill (paginates the whole collection).
export async function POST(request: NextRequest) {
  const auth = await requireRoles(request, ['admin', 'manager']);
  if (!auth.ok) return auth.response;
  const full = new URL(request.url).searchParams.get('full') === '1';
  try {
    const summary = await syncFabricsFromCollectionInDb(full ? { full: true } : { sinceDays: INCREMENTAL_DAYS });
    return ok({ mode: full ? 'full' : 'incremental', ...summary });
  } catch (error) {
    return fail('Unable to sync fabrics from Shopify.', 500, (error as Error).message);
  }
}
