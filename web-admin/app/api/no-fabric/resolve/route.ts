import { NextRequest } from 'next/server';
import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { dismissNoFabricListItemsInDb, resolveNoFabricItemInDb } from '@/lib/server/normalizedDb';

export const maxDuration = 30;

// POST — resolve No Fabric items (admin/manager, web only).
//   { action: 'remove',  itemId }            → remove the item (treated as if it never existed)
//   { action: 'replace', itemId, newSku }    → replace with a fresh item for newSku (→ inventory check)
//   { action: 'clear',   itemIds: [...] }    → clear resolved rows from the No Fabric tab (view-level)
export async function POST(request: NextRequest) {
  const auth = await requireRoles(request, ['admin', 'manager']);
  if (!auth.ok) return auth.response;
  try {
    const body = await request.json().catch(() => ({}));
    const action = String(body?.action || '').trim();

    if (action === 'clear') {
      const itemIds = Array.isArray(body?.itemIds) ? body.itemIds.map((x: unknown) => String(x)) : [];
      const cleared = await dismissNoFabricListItemsInDb(itemIds);
      return ok({ cleared: cleared || [] });
    }

    if (action === 'remove' || action === 'replace') {
      const itemId = String(body?.itemId || '').trim();
      if (!itemId) return fail('Item id is required.', 400);
      const result = await resolveNoFabricItemInDb(
        itemId,
        action,
        action === 'replace' ? { newSku: String(body?.newSku || '').trim() } : undefined,
      );
      return ok(result);
    }

    return fail('Unknown action.', 400);
  } catch (error) {
    return fail((error as Error).message || 'Unable to process this request.', 400);
  }
}
