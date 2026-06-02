import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { listItemsFromDb } from '@/lib/server/normalizedDb';

export async function GET(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager', 'cutting', 'tailor', 'handwork', 'qc', 'packing']);
  if (!auth.ok) return auth.response;

  try {
    const url = new URL(request.url);
    const items = await listItemsFromDb({
      stage: url.searchParams.get('stage') || undefined,
      assignedTo: url.searchParams.get('assignedTo') || undefined,
      completedBy: url.searchParams.get('completedBy') || undefined,
      barcode: url.searchParams.get('barcode') || undefined,
      limit: Number(url.searchParams.get('limit') || 200),
    });

    if (!items) throw new Error('Database connection failed while loading items.');
    return ok(items);
  } catch (error) {
    return fail('Unable to load items.', 500, (error as Error).message);
  }
}
