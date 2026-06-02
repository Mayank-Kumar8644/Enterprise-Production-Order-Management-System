import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { updateItemInDb } from '@/lib/server/normalizedDb';

export async function POST(request: Request, context: { params: { itemId: string } }) {
  const auth = await requireRoles(request, ['admin', 'manager', 'cutting', 'tailor', 'handwork', 'qc', 'packing']);
  if (!auth.ok) return auth.response;

  try {
    const payload = await request.json().catch(() => ({}));
    const item = await updateItemInDb(context.params.itemId, {
      ...payload,
      action: 'inventory-decision',
      actorRole: payload.actorRole || auth.actor.role,
    });
    if (!item) throw new Error('Database connection failed while saving inventory decision.');
    return ok(item);
  } catch (error) {
    const message = (error as Error).message || 'Unable to save inventory decision.';
    return fail(message, /not found/i.test(message) ? 404 : 400);
  }
}
