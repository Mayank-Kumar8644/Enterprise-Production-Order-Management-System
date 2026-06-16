import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { restockFabricInDb } from '@/lib/server/normalizedDb';

// POST { code, amount } — a positive amount adds to BOTH total and current for the fabric;
// a negative amount is a manual deduction applied to current ONLY (total untouched), for when
// an automatic deduction didn't land and the manager corrects it by hand.
export async function POST(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager']);
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json().catch(() => ({} as Record<string, unknown>));
    const code = String((body as any).code || '').trim();
    const amount = Number((body as any).amount);
    if (!code) return fail('Fabric code is required.', 400);
    if (!Number.isFinite(amount) || amount === 0) return fail('Adjustment amount must be a non-zero number.', 400);
    const updated = await restockFabricInDb(code, amount);
    if (!updated) return fail('Fabric not found.', 404);
    return ok(updated);
  } catch (error) {
    const message = (error as Error).message || 'Unable to restock fabric.';
    return fail(message, /not found/i.test(message) ? 404 : 400);
  }
}
