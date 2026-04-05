import { requireRoles } from '@/lib/server/auth';
import { listOrders } from '@/lib/server/operations';
import { fail, ok } from '@/lib/server/http';
import { SHOPIFY_CACHE_STATE_ID, FACTORY_STATE_ID } from '@/lib/server/env';
import { buildShopifyPreviewState, fetchShopifyPreviewPayload, getStateIdFromRequest, loadState } from '@/lib/server/state';

export async function GET(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager', 'manufacturing_manager', 'customer_support']);
  if (!auth.ok) return auth.response;

  try {
    const url = new URL(request.url);
    const search = String(url.searchParams.get('search') || '').trim();
    const paymentType = String(url.searchParams.get('paymentType') || '').trim();
    const status = String(url.searchParams.get('status') || '').trim();

    const stateId = getStateIdFromRequest(request);
    const state = await loadState({ stateId });
    let orders = listOrders(state, {
      search,
      paymentType: paymentType || undefined,
      status: status || undefined,
    });

    if (stateId === SHOPIFY_CACHE_STATE_ID && search && orders.length === 0) {
      const previewPayload = await fetchShopifyPreviewPayload({ search });
      if (previewPayload?.ok) {
        const factoryState = await loadState({ stateId: FACTORY_STATE_ID });
        const temporaryState = buildShopifyPreviewState(previewPayload, factoryState, state);
        orders = listOrders(temporaryState, {
          search,
          paymentType: paymentType || undefined,
          status: status || undefined,
        });
      }
    }

    return ok(orders);
  } catch (error) {
    return fail('Unable to load orders.', 500, (error as Error).message);
  }
}
