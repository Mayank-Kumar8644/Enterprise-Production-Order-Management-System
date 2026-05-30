import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { bulkRouteItemsInDb } from '@/lib/server/normalizedDb';

const MAX_BATCH_ITEMS = 200;

const toArray = (value: unknown): Array<Record<string, unknown>> => (
  Array.isArray(value) ? value.filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object' && !Array.isArray(entry)) : []
);

export async function POST(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager']);
  if (!auth.ok) return auth.response;

  try {
    const payload = await request.json().catch(() => ({}));
    const action = String(payload?.action || '').trim();
    if (action !== 'bulk-route') {
      return fail('Unsupported batch action.', 400);
    }

    const items = toArray(payload?.items);
    if (!items.length) {
      return fail('Select at least one item to route.', 400);
    }
    if (items.length > MAX_BATCH_ITEMS) {
      return fail(`A maximum of ${MAX_BATCH_ITEMS} items can be routed at once.`, 400);
    }

    const routedItems = await bulkRouteItemsInDb(items);

    if (!routedItems) {
      throw new Error('Database connection failed while routing items.');
    }

    return ok({
      items: routedItems,
      count: routedItems.length,
    });
  } catch (error) {
    const message = (error as Error).message || 'Bulk routing failed.';
    return fail(message, 400);
  }
}
