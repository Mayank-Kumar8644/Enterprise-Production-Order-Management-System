import { NextRequest } from 'next/server';
import { requireAuthenticated, requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { flagItemNoFabricInDb, listNoFabricItemsFromDb } from '@/lib/server/normalizedDb';

export const maxDuration = 30;

// GET — the web "No Fabric" tab (admin/manager). Lists items ever flagged No Fabric, with their status.
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, ['admin', 'manager']);
  if (!auth.ok) return auth.response;
  try {
    const items = await listNoFabricItemsFromDb();
    return ok({ items: items || [] });
  } catch (error) {
    return fail('Unable to load No Fabric items.', 500, (error as Error).message);
  }
}

// POST — flag an item "No Fabric" from the app. Authorized for ANY signed-in account (same as the
// image-only scan): the view-only user who only sees the product picture presses this. Scoped to only
// set the No Fabric flag — no other mutation is possible through this route.
export async function POST(request: NextRequest) {
  const auth = await requireAuthenticated(request);
  if (!auth.ok) return auth.response;
  try {
    const body = await request.json().catch(() => ({}));
    const token = String(body?.token || body?.barcode || '').trim();
    if (!token) return fail('A scanned code is required.', 400);
    const actorLabel = String(auth.actor?.email || auth.actor?.userId || 'view-only');
    const item = await flagItemNoFabricInDb(token, actorLabel);
    return ok({ item });
  } catch (error) {
    return fail((error as Error).message || 'Unable to flag this item as No Fabric.', 400);
  }
}
