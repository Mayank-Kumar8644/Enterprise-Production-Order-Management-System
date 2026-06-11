import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { updateItemInDb } from '@/lib/server/normalizedDb';

// "Cancel the scan" — reverts an item from its active in* stage back to the preceding readyFor*
// queue stage, removing the open in* timeline entry and unassigning the worker. Used by the worker
// app's Cancel button when a master/tailor/QC picked up a task and wants to release it again.
export async function POST(request: Request, context: { params: { itemId: string } }) {
  const auth = await requireRoles(request, ['admin', 'manager', 'cutting', 'tailor', 'handwork', 'qc', 'packing']);
  if (!auth.ok) return auth.response;

  try {
    const payload = await request.json().catch(() => ({}));
    const item = await updateItemInDb(context.params.itemId, {
      ...payload,
      action: 'undo-scan',
      actorRole: payload.actorRole || auth.actor.role,
      workerId: payload.workerId || auth.actor.userId,
    });
    if (!item) throw new Error('Database connection failed while cancelling item.');
    return ok(item);
  } catch (error) {
    const message = (error as Error).message || 'Unable to cancel item.';
    return fail(message, /not found/i.test(message) ? 404 : 400);
  }
}
