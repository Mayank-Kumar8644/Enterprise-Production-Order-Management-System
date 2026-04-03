import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { updateOrder } from '@/lib/server/operations';
import { getStateIdFromRequest, isReadOnlyStateId, mutateState } from '@/lib/server/state';

export async function PATCH(
  request: Request,
  context: { params: { orderId: string } }
) {
  const auth = await requireRoles(request, ['admin', 'manager', 'manufacturing_manager', 'customer_support']);
  if (!auth.ok) return auth.response;

  try {
    const payload = await request.json().catch(() => ({}));
    const action = String((payload as Record<string, unknown>).action || '').trim();

    if (action === 'cancel' && auth.actor.role !== 'admin') {
      return fail('Only admin can cancel orders from web.', 403);
    }

    const orderId = String(context.params.orderId || '').trim();
    if (!orderId) {
      return fail('orderId is required.', 400);
    }

    const stateId = getStateIdFromRequest(request);
    if (isReadOnlyStateId(stateId)) {
      return fail('shopify-cache is read-only. Switch to factory mode to update orders.', 403);
    }

    const nextState = await mutateState(async (state) => {
      updateOrder(state, orderId, payload as Record<string, any>);
    }, { stateId });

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
