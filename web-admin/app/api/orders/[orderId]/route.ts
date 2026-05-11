import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { getOrderDetailsFromDb, getReadyInventoryFromDb, updateOrderInDb } from '@/lib/server/normalizedDb';
import { updateOrder } from '@/lib/server/operations';
import { buildShopifyPreviewState, fetchShopifyPreviewPayload, getStateIdFromRequest, loadState, mutateState } from '@/lib/server/state';
import { getSessionFromRequest } from '@/lib/server/session';

export async function GET(
  request: Request,
  context: { params: { orderId: string } }
) {
  const auth = await requireRoles(request, ['admin', 'manager', 'manufacturing_manager', 'customer_support']);
  if (!auth.ok) return auth.response;

  try {
    const orderId = String(context.params.orderId || '').trim();
    if (!orderId) {
      return fail('orderId is required.', 400);
    }

    const stateId = getStateIdFromRequest(request);
    const normalizedDetails = await getOrderDetailsFromDb(orderId);
    if (normalizedDetails) {
      const readyInventory = await getReadyInventoryFromDb().catch(() => null);
      return ok({
        order: normalizedDetails.order,
        readyInventory: readyInventory || [],
      });
    }

    const state = await loadState({ stateId, skipSync: true });

    const order = state.orders.find((entry) => entry.id === orderId);
    if (!order) {
      const rawOrderId = orderId.replace(/^O-/, '');
      const preview = await fetchShopifyPreviewPayload({
        search: rawOrderId,
        timeoutMs: 12_000,
        allowSlowFallback: true,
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
      });
    }

    const items = state.items.filter((entry) => entry.orderId === orderId);
    return ok({
      order: {
        ...order,
        items,
      },
      readyInventory: state.inventory,
    });
  } catch (error) {
    return fail('Unable to load order.', 500, (error as Error).message);
  }
}

export async function PATCH(
  request: Request,
  context: { params: { orderId: string } }
) {
  const auth = await requireRoles(request, ['admin', 'manager', 'manufacturing_manager', 'customer_support']);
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
