import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { updateItemInDb } from '@/lib/server/normalizedDb';
import { updateItem } from '@/lib/server/operations';
import { getStateIdFromRequest, loadState, mutateState } from '@/lib/server/state';

const MANAGE_ASSIGNMENT_ROLES = new Set(['admin', 'manager', 'manufacturing_manager']);
const WORKER_REQUIRED_STAGES = new Set(['inCutting', 'inStitching', 'inHandwork', 'inPackaging', 'inRework', 'rework']);

const toRecord = (value: unknown): Record<string, unknown> | null => {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
};

const stripDualQrSuffix = (value: unknown) => String(value || '').trim().replace(/(?:::|-)(?:KK|KP)$/i, '');

const applyBatchItemUpdate = (
  state: Parameters<typeof updateItem>[0],
  itemId: string,
  batch: Record<string, unknown>
) => {
  if (batch.size !== undefined) {
    updateItem(state, itemId, { size: batch.size });
  }

  const nextStage = String(batch.nextStage || '').trim();
  const assignmentAction = String(batch.assignmentAction || '').trim();
  const workerId = batch.workerId;

  if (nextStage.startsWith('readyFor') && assignmentAction === 'assign') {
    throw new Error(`Worker cannot be assigned when stage is ${nextStage}. Move to in-stage first.`);
  }

  if (WORKER_REQUIRED_STAGES.has(nextStage) && assignmentAction !== 'assign') {
    const item = state.items.find((entry) => entry.id === itemId || entry.barcode === itemId);
    if (!item?.assignedWorkerId) {
      throw new Error(`Selecting a worker is required when moving to ${nextStage}.`);
    }
  }

  if (nextStage) {
    updateItem(state, itemId, {
      action: 'transition',
      nextStage,
      workerId: assignmentAction === 'assign' ? workerId : undefined,
    });
  }

  if (assignmentAction === 'assign' && !nextStage) {
    updateItem(state, itemId, {
      action: 'assign',
      workerId,
    });
  } else if (assignmentAction === 'unassign') {
    updateItem(state, itemId, {
      action: 'unassign',
    });
  }

  if (batch.itemNotes !== undefined) {
    updateItem(state, itemId, { itemNotes: batch.itemNotes });
  }
};

export async function GET(
  request: Request,
  context: { params: { itemId: string } }
) {
  const auth = await requireRoles(request, [
    'admin',
    'manager',
    'manufacturing_manager',
    'customer_support',
    'cutting',
    'tailor',
    'handwork',
    'qc',
    'packing',
  ]);
  if (!auth.ok) return auth.response;

  try {
    const itemId = stripDualQrSuffix(context.params.itemId);
    if (!itemId) {
      return fail('itemId is required.', 400);
    }

    const stateId = getStateIdFromRequest(request);
    const state = await loadState({ stateId, skipSync: true });
    const item = state.items.find((entry) => entry.id === itemId || entry.barcode === itemId);
    if (!item) {
      return fail('Item not found.', 404);
    }

    const order = state.orders.find((entry) => entry.id === item.orderId);
    if (!order) {
      return fail('Order not found for this item.', 404);
    }

    const orderItems = state.items.filter((entry) => entry.orderId === order.id);
    return ok({
      order: {
        ...order,
        items: orderItems,
      },
      item,
    });
  } catch (error) {
    return fail('Unable to load item.', 500, (error as Error).message);
  }
}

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
    const payloadRecord = toRecord(payload) || {};
    const action = String((payload as Record<string, unknown>).action || '').trim();
    const batch = toRecord(payloadRecord.batch);
    const batchAssignmentAction = String(batch?.assignmentAction || '').trim();

    const assignmentRequested = action === 'assign' || action === 'unassign' || batchAssignmentAction === 'assign' || batchAssignmentAction === 'unassign';
    if (assignmentRequested && !MANAGE_ASSIGNMENT_ROLES.has(auth.actor.role)) {
      return fail('Only admin, manager, or manufacturing manager can assign workers.', 403);
    }

    const itemId = stripDualQrSuffix(context.params.itemId);
    if (!itemId) {
      return fail('itemId is required.', 400);
    }

    const stateId = getStateIdFromRequest(request);
    const normalizedItem = await updateItemInDb(itemId, payloadRecord as Record<string, any>);

    const nextState = await mutateState(async (state) => {
      if (batch) {
        applyBatchItemUpdate(state, itemId, batch);
        return;
      }
      updateItem(state, itemId, payloadRecord as Record<string, any>);
    }, { stateId, skipSync: true });

    if (normalizedItem) return ok(normalizedItem);

    const item = nextState.items.find((entry) => entry.id === itemId || entry.barcode === itemId);
    return ok(item || null);
  } catch (error) {
    const message = (error as Error).message || 'Unable to update item.';
    const status = /not found/i.test(message) ? 404 : 400;
    return fail(message, status);
  }
}
