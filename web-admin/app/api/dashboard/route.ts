import { requireRoles } from '@/lib/server/auth';
import { getDashboardPayload } from '@/lib/server/operations';
import { fail, ok } from '@/lib/server/http';
import { getDashboardPayloadFromDb, getDashboardStatsFromDb, syncShopifyPreviewPayloadToNormalized } from '@/lib/server/normalizedDb';
import { fetchShopifyPreviewPayload, getStateIdFromRequest, loadState } from '@/lib/server/state';

export async function GET(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager', 'manufacturing_manager', 'customer_support']);
  if (!auth.ok) return auth.response;

  const requestedStateId = getStateIdFromRequest(request);
  const syncRequested = new URL(request.url).searchParams.get('sync') === '1';

  try {
    if (syncRequested) {
      try {
        const updatedSince = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString();
        const previewPayload = await fetchShopifyPreviewPayload({
          orderQuery: `updated_at:>=${updatedSince} status:any`,
          timeoutMs: 15_000,
          allowSlowFallback: true,
          ordersFirst: 200,
          ordersPageSize: 100,
          lineItemsFirst: 80,
          includeProducts: false,
          includeCustomerDetails: false,
          excludeTerminal: false,
        });
        if (previewPayload) {
          await syncShopifyPreviewPayloadToNormalized(previewPayload);
        }
      } catch (syncError) {
        console.warn('[dashboard] fast Shopify sync skipped:', (syncError as Error).message);
      }
    }

    const state = await loadState({
      stateId: requestedStateId,
      skipSync: true,
    });
    
    // FORCE FULL POSTGRES SYNC ON DASHBOARD LOAD
    try {
      const { syncNormalizedState } = await import('@/lib/server/normalizedDb');
      await syncNormalizedState(state);
    } catch (err) {
      console.warn("Forced sync failed", err);
    }

    const payload = await getDashboardPayloadFromDb(state) || getDashboardPayload(state);
    const dbStats = await getDashboardStatsFromDb();
    if (dbStats) {
      payload.stats = {
        ...payload.stats,
        ...dbStats,
      };
    }
    return ok(payload);
  } catch (error) {
    const details = (error as Error).message;
    console.error('[dashboard] state load failed:', details);
    return fail('Unable to load dashboard data.', 500, details);
  }
}
