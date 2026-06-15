import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { getOrderDetailsFromDb, getReadyInventoryFromDb, getShopifyCustomerSummaryForOrder, listTeamUsersFromDb, updateOrderInDb } from '@/lib/server/normalizedDb';
import { updateOrder } from '@/lib/server/operations';
import { buildShopifyPreviewState, fetchShopifyPreviewPayload, getStateIdFromRequest, loadState, mutateState } from '@/lib/server/state';
import { getSessionFromRequest } from '@/lib/server/session';

const optionalWithTimeout = async <T,>(
  label: string,
  task: Promise<T>,
  fallback: T,
  timeoutMs = 2500,
): Promise<T> => {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      task,
      new Promise<T>((resolve) => {
        timeout = setTimeout(() => {
          console.warn(`[orders] optional ${label} lookup timed out after ${timeoutMs}ms`);
          resolve(fallback);
        }, timeoutMs);
      }),
    ]);
  } catch (error) {
    console.warn(`[orders] optional ${label} lookup skipped:`, (error as Error).message);
    return fallback;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
};

export async function GET(
  request: Request,
  context: { params: { orderId: string } }
) {
  const auth = await requireRoles(request, ['admin', 'manager', 'cutting', 'tailor', 'handwork', 'qc', 'packing']);
  if (!auth.ok) return auth.response;

  try {
    const orderId = String(context.params.orderId || '').trim();
    if (!orderId) {
      return fail('orderId is required.', 400);
    }

    const stateId = getStateIdFromRequest(request);
    const normalizedDetails = await getOrderDetailsFromDb(orderId);
    if (normalizedDetails) {
      const [readyInventory, dbUsers, customerSummary] = await Promise.all([
        optionalWithTimeout('ready inventory', getReadyInventoryFromDb(), []),
        optionalWithTimeout('team users', listTeamUsersFromDb(), []),
        optionalWithTimeout(
          'shopify customer summary',
          getShopifyCustomerSummaryForOrder(normalizedDetails.order),
          null,
          2500,
        ),
      ]);
      const compactWorkers = (dbUsers || []).map((user: any) => ({
        id: Number(user.id || 0),
        name: String(user.name || '').trim(),
        role: String(user.role || '').trim(),
      })).filter((user: any) => user.id && user.name);
      return ok({
        order: customerSummary ? {
          ...normalizedDetails.order,
          customerOrderCount: customerSummary.totalOrders,
          shopifyCustomerUrl: customerSummary.shopifyAdminUrl,
        } : normalizedDetails.order,
        readyInventory: readyInventory || [],
        workers: compactWorkers,
      });
    }

    const state = await loadState({ stateId, skipSync: true });

    const order = state.orders.find((entry) => entry.id === orderId);
    if (!order) {
      const rawOrderId = orderId.replace(/^O-/, '');
      const preview = await fetchShopifyPreviewPayload({
        search: rawOrderId,
        timeoutMs: 3_000,
        allowSlowFallback: false,
      });
      if (!preview) {
        return fail('Order not found.', 404);
      }

      const { state: previewState } = buildShopifyPreviewState(preview, state, state);
      const resolvedOrder = previewState.orders.find((entry) => {
        const candidateId = String(entry.id || '').trim();
        const shopifyId = String(entry.shopifyOrderId || '').trim();
        const numberToken = String(entry.orderNumber || '').replace(/^#/, '').trim();
        return candidateId === orderId || shopifyId === rawOrderId || shopifyId === orderId || numberToken === rawOrderId;
      });

      if (!resolvedOrder) {
        return fail('Order not found.', 404);
      }

      return ok({
        order: {
          ...resolvedOrder,
          items: previewState.items.filter((entry) => entry.orderId === resolvedOrder.id),
        },
        readyInventory: previewState.inventory,
        workers: previewState.users.map((user: any) => ({ id: user.id, name: user.name, role: user.role })),
      });
    }

    const items = state.items.filter((entry) => entry.orderId === orderId);
    return ok({
      order: {
        ...order,
        items,
      },
      readyInventory: state.inventory,
      workers: state.users.map((user: any) => ({ id: user.id, name: user.name, role: user.role })),
    });
  } catch (error) {
    return fail('Unable to load order.', 500, (error as Error).message);
  }
}

export async function PATCH(
  request: Request,
  context: { params: { orderId: string } }
) {
  const auth = await requireRoles(request, ['admin', 'manager']);
  if (!auth.ok) return auth.response;

  try {
    const payload = await request.json().catch(() => ({}));
    const action = String((payload as Record<string, unknown>).action || '').trim();
    const sessionActor = getSessionFromRequest(request);
    const commentPayload = {
      ...payload,
      commentAuthorName: sessionActor?.name || auth.actor.email || auth.actor.role,
      commentAuthorId: sessionActor?.userId || auth.actor.userId,
      commentAuthorRole: auth.actor.role,
    };

    const orderId = String(context.params.orderId || '').trim();
    if (!orderId) {
      return fail('orderId is required.', 400);
    }

    const stateId = getStateIdFromRequest(request);
    const normalizedUpdate = await updateOrderInDb(orderId, action === 'comment' ? commentPayload as Record<string, any> : payload as Record<string, any>);
    if (normalizedUpdate) {
      return ok(normalizedUpdate);
    }

    const nextState = await mutateState(async (state) => {
      updateOrder(state, orderId, action === 'comment' ? commentPayload as Record<string, any> : payload as Record<string, any>);
    }, { stateId, skipSync: true });

    const updated = nextState.orders.find((entry) => entry.id === orderId);
    return ok({
      order: updated || null,
      items: nextState.items.filter((item) => item.orderId === orderId),
    });
  } catch (error) {
    const message = (error as Error).message || 'Unable to update order.';
    const status = /not found/i.test(message) ? 404 : 400;
    return fail(message, status);
  }
}
