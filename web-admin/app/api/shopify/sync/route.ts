import { fail, ok } from '@/lib/server/http';
import { WEB_ADMIN_API_KEY, SHOPIFY_CACHE_STATE_ID } from '@/lib/server/env';
import { loadState } from '@/lib/server/state';
import { broadcastRefreshSignal } from '@/lib/server/normalizedDb';

const hasValidSyncKey = (request: Request) => {
  if (!WEB_ADMIN_API_KEY) return true;
  const provided = String(request.headers.get('x-indubindu-api-key') || '').trim();
  return !!provided && provided === WEB_ADMIN_API_KEY;
};

export async function GET(request: Request) {
  if (!hasValidSyncKey(request)) {
    return fail('Unauthorized.', 401);
  }

  try {
    const state = await loadState({ stateId: SHOPIFY_CACHE_STATE_ID, forceSync: true });
    await broadcastRefreshSignal();
    return ok({
      stateId: SHOPIFY_CACHE_STATE_ID,
      orders: state.orders.length,
      items: state.items.length,
      syncedAt: new Date().toISOString(),
    });
  } catch (error) {
    return fail('Unable to sync Shopify cache.', 500, (error as Error).message);
  }
}
