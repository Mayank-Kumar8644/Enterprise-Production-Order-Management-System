import { requireRoles } from '@/lib/server/auth';
import { listOrders } from '@/lib/server/operations';
import { fail, ok } from '@/lib/server/http';
import { listOrdersPageFromDb, syncShopifyPreviewPayloadToNormalized } from '@/lib/server/normalizedDb';
import { SHOPIFY_CACHE_STATE_ID } from '@/lib/server/env';
import { buildShopifyPreviewState, fetchShopifyPreviewPayload, getStateIdFromRequest, loadState } from '@/lib/server/state';

export async function GET(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager', 'cutting', 'tailor', 'handwork', 'qc', 'packing']);
  if (!auth.ok) return auth.response;

  try {
    const url = new URL(request.url);
    const search = String(url.searchParams.get('search') || '').trim();
    const searchLane = String(url.searchParams.get('searchLane') || '').trim();
    const paymentType = String(url.searchParams.get('paymentType') || '').trim();
    const status = String(url.searchParams.get('status') || '').trim();
    const fulfillmentStatus = String(url.searchParams.get('fulfillmentStatus') || '').trim();
    const dateFrom = String(url.searchParams.get('dateFrom') || '').trim();
    const dateTo = String(url.searchParams.get('dateTo') || '').trim();
    const syncRequested = url.searchParams.get('sync') === '1';
    const page = Math.max(1, Number(url.searchParams.get('page') || 1));
    const pageSize = Math.max(1, Number(url.searchParams.get('pageSize') || 50));

    const stateId = getStateIdFromRequest(request);
    if (syncRequested && page === 1) {
      try {
        // IST midnight, not the Vercel host's UTC midnight (see app/api/dashboard/route.ts).
        const istNow = new Date(Date.now() + 19800000);
        const updatedSince = new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()) - 19800000);
        const previewPayload = await fetchShopifyPreviewPayload({
          orderQuery: `updated_at:>=${updatedSince.toISOString()} status:any`,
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
      } catch (syncError) {
        console.warn('[orders] fast Shopify sync skipped:', (syncError as Error).message);
      }
    }

    const pagedOrders = await listOrdersPageFromDb({
      search,
      searchLane: searchLane === 'recent' || searchLane === 'older' ? searchLane : 'all',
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
