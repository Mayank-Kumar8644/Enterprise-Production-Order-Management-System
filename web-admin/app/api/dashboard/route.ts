import { requireRoles } from '@/lib/server/auth';
import { getDashboardPayload } from '@/lib/server/operations';
import { fail, ok } from '@/lib/server/http';
import { getDashboardPayloadFromDb, getDashboardStatsFromDb, syncShopifyPreviewPayloadToNormalized, broadcastRefreshSignal } from '@/lib/server/normalizedDb';
import { fetchShopifyPreviewPayload, getStateIdFromRequest, loadState } from '@/lib/server/state';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '@/lib/server/env';

export async function GET(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager']);
  if (!auth.ok) return auth.response;

  const requestedStateId = getStateIdFromRequest(request);
  const syncRequested = new URL(request.url).searchParams.get('sync') === '1';

  try {
    if (syncRequested) {
      try {
        // Start the incremental sync window at IST midnight (not the Vercel host's UTC midnight,
        // which setHours(0,0,0,0) would give — that shifted the window 5.5h and could miss/re-pull
        // orders near the day boundary).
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
          // Broadcast to other open dashboards that sync is complete
          await broadcastRefreshSignal().catch((err) => {
            console.warn('[dashboard] broadcast signal failed:', err.message);
          });
        }
      } catch (syncError) {
        console.warn('[dashboard] fast Shopify sync skipped:', (syncError as Error).message);
      }
    }

    const state = await loadState({
      stateId: requestedStateId,
      skipSync: true,
      skipRelationalHydrate: true,
    });

    const payload: any = await getDashboardPayloadFromDb(state) || getDashboardPayload(state);
    const dbStats = await getDashboardStatsFromDb().catch((statsError) => {
      console.warn('[dashboard] stats refresh skipped:', (statsError as Error).message);
      return null;
    });
    if (dbStats) {
      payload.stats = {
        ...payload.stats,
        ...dbStats,
      };
    }
    
    // Pass minimal supabase config to client so it can establish real-time connection
    payload._supabase = {
      url: SUPABASE_URL,
      anonKey: SUPABASE_ANON_KEY
    };
    
    return ok(payload);
  } catch (error) {
    const details = (error as Error).message;
    console.error('[dashboard] state load failed:', details);
    return fail('Unable to load dashboard data.', 500, details);
  }
}
