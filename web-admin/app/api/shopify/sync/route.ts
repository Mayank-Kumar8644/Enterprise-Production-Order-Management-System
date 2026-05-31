import { fail, ok } from '@/lib/server/http';
import { WEB_ADMIN_API_KEY, SHOPIFY_CACHE_STATE_ID } from '@/lib/server/env';
import { fetchShopifyPreviewPayload } from '@/lib/server/state';
import { broadcastRefreshSignal, syncShopifyPreviewPayloadToNormalized } from '@/lib/server/normalizedDb';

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
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const previewPayload = await fetchShopifyPreviewPayload({
      orderQuery: `updated_at:>=${today.toISOString()} status:any`,
      timeoutMs: 8_000,
      allowSlowFallback: false,
      ordersFirst: 250,
      ordersPageSize: 100,
      lineItemsFirst: 80,
      includeProducts: false,
      includeCustomerDetails: true,
      excludeTerminal: false,
    });
    if (previewPayload) {
      await syncShopifyPreviewPayloadToNormalized(previewPayload);
    }
    void broadcastRefreshSignal();
    return ok({
      stateId: SHOPIFY_CACHE_STATE_ID,
      orders: Array.isArray(previewPayload?.orders) ? previewPayload.orders.length : 0,
      items: Array.isArray(previewPayload?.orders)
        ? previewPayload.orders.reduce((sum: number, order: any) => sum + (Array.isArray(order?.lineItems) ? order.lineItems.length : 0), 0)
        : 0,
      syncedAt: new Date().toISOString(),
    });
  } catch (error) {
    return fail('Unable to sync Shopify cache.', 500, (error as Error).message);
  }
}
