import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { updateItem } from '@/lib/server/operations';
import { getStateIdFromRequest, isReadOnlyStateId, mutateState } from '@/lib/server/state';

export async function PATCH(
  request: Request,
  context: { params: { itemId: string } }
) {
  const auth = await requireRoles(request, [
    'admin',
    'manager',
    'manufacturing_manager',
    'cutting',
    'tailor',
    'handwork',
    'qc',
    'packing',
  ]);
  if (!auth.ok) return auth.response;

  try {
    const payload = await request.json().catch(() => ({}));
    const action = String((payload as Record<string, unknown>).action || '').trim();

    if ((action === 'assign' || action === 'unassign') && auth.actor.role !== 'admin' && auth.actor.role !== 'manufacturing_manager') {
      return fail('Only admin or manufacturing manager can assign workers.', 403);
    }

    const itemId = String(context.params.itemId || '').trim();
    if (!itemId) {
      return fail('itemId is required.', 400);
    }

    const stateId = getStateIdFromRequest(request);
    if (isReadOnlyStateId(stateId)) {
      return fail('shopify-cache is read-only. Switch to factory mode to update items.', 403);
    }

    const nextState = await mutateState(async (state) => {
      updateItem(state, itemId, payload as Record<string, any>);
    }, { stateId });

    const item = nextState.items.find((entry) => entry.id === itemId || entry.barcode === itemId);
    return ok(item || null);
  } catch (error) {
    const message = (error as Error).message || 'Unable to update item.';
    const status = /not found/i.test(message) ? 404 : 400;
    return fail(message, status);
  }
}
