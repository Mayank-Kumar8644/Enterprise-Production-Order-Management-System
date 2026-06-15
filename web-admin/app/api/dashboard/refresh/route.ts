import { ok, fail } from '@/lib/server/http';
import { broadcastRefreshSignal, getDashboardRefreshSignal } from '@/lib/server/normalizedDb';

const withTimeout = async <T,>(task: Promise<T>, fallback: T, label: string, timeoutMs = 2000): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      task,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => {
          console.warn(`[refresh] ${label} timed out after ${timeoutMs}ms`);
          resolve(fallback);
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
};

export async function POST(request: Request) {
  try {
    await withTimeout(broadcastRefreshSignal(), undefined, 'broadcast');
    return ok({ success: true, message: 'Refresh signal broadcasted successfully.' });
  } catch (error) {
    const details = (error as Error).message;
    console.error('[refresh] broadcast failed:', details);
    return fail('Failed to broadcast refresh signal.', 500, details);
  }
}

export async function GET(request: Request) {
  try {
    return ok(await withTimeout(
      getDashboardRefreshSignal(),
      { version: 0, updatedAt: new Date().toISOString() },
      'signal read',
    ));
  } catch (error) {
    const details = (error as Error).message;
    console.error('[refresh] signal read failed:', details);
    return ok({ version: 0, updatedAt: new Date().toISOString(), warning: details });
  }
}
