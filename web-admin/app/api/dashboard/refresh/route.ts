import { ok, fail } from '@/lib/server/http';
import { broadcastRefreshSignal, getDashboardRefreshSignal } from '@/lib/server/normalizedDb';

export async function POST(request: Request) {
  try {
    await broadcastRefreshSignal();
    return ok({ success: true, message: 'Refresh signal broadcasted successfully.' });
  } catch (error) {
    const details = (error as Error).message;
    console.error('[refresh] broadcast failed:', details);
    return fail('Failed to broadcast refresh signal.', 500, details);
  }
}

export async function GET(request: Request) {
  try {
    return ok(await getDashboardRefreshSignal());
  } catch (error) {
    const details = (error as Error).message;
    console.error('[refresh] signal read failed:', details);
    return fail('Failed to read refresh signal.', 500, details);
  }
}
