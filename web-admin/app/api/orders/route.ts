import { requireRoles } from '@/lib/server/auth';
import { listOrders } from '@/lib/server/operations';
import { fail, ok } from '@/lib/server/http';
import { listOrdersPageFromDb } from '@/lib/server/normalizedDb';
import { SHOPIFY_CACHE_STATE_ID } from '@/lib/server/env';
import { buildShopifyPreviewState, fetchShopifyPreviewPayload, getStateIdFromRequest, loadState } from '@/lib/server/state';

export async function GET(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager', 'manufacturing_manager', 'customer_support']);
  if (!auth.ok) return auth.response;

  try {
    const url = new URL(request.url);
    const search = String(url.searchParams.get('search') || '').trim();
    const paymentType = String(url.searchParams.get('paymentType') || '').trim();
    const status = String(url.searchParams.get('status') || '').trim();
    const fulfillmentStatus = String(url.searchParams.get('fulfillmentStatus') || '').trim();
    const dateFrom = String(url.searchParams.get('dateFrom') || '').trim();
    const dateTo = String(url.searchParams.get('dateTo') || '').trim();
    const page = Math.max(1, Number(url.searchParams.get('page') || 1));
    const pageSize = Math.max(1, Number(url.searchParams.get('pageSize') || 50));

    const stateId = getStateIdFromRequest(request);
    const pagedOrders = await listOrdersPageFromDb({
      search,
      paymentType: paymentType || undefined,
      status: status || undefined,
      fulfillmentStatus: fulfillmentStatus || undefined,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      page,
      pageSize,
    });
    if (pagedOrders) return ok(pagedOrders);

    const state = await loadState({ stateId, skipSync: true });
    let orders = listOrders(state, {
      search,
      paymentType: paymentType || undefined,
      status: status || undefined,
    });

    if (stateId === SHOPIFY_CACHE_STATE_ID && search && orders.length === 0) {
      const previewPayload = await fetchShopifyPreviewPayload({ search, allowSlowFallback: true });
      if (previewPayload?.ok) {
        const { state: temporaryState } = buildShopifyPreviewState(previewPayload, state, state);
        orders = listOrders(temporaryState, {
          search,
          paymentType: paymentType || undefined,
          status: status || undefined,
        });
      }
    }

    return ok({
      orders,
      total: orders.length,
      page: 1,
      pageSize: orders.length || pageSize,
      pageCount: 1,
    });
  } catch (error) {
    return fail('Unable to load orders.', 500, (error as Error).message);
  }
}
