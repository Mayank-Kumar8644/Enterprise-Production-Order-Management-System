import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { updateItemInDb } from '@/lib/server/normalizedDb';

export async function POST(request: Request, context: { params: { itemId: string } }) {
  const auth = await requireRoles(request, ['admin', 'manager', 'qc']);
  if (!auth.ok) return auth.response;

  try {
    const payload = await request.json().catch(() => ({}));
    const item = await updateItemInDb(context.params.itemId, {
      ...payload,
      action: 'qc',
      actorRole: payload.actorRole || auth.actor.role,
      inspectorId: payload.inspectorId || auth.actor.userId,
    });
    if (!item) throw new Error('Database connection failed while saving QC.');
    return ok(item);
  } catch (error) {
    const message = (error as Error).message || 'Unable to complete QC.';
    return fail(message, /not found/i.test(message) ? 404 : 400);
  }
}
