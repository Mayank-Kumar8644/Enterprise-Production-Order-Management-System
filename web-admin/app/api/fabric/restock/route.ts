import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { restockFabricInDb } from '@/lib/server/normalizedDb';

// POST { code, amount } — adds amount to BOTH total and current for the fabric.
export async function POST(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager']);
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json().catch(() => ({} as Record<string, unknown>));
    const code = String((body as any).code || '').trim();
    const amount = Number((body as any).amount);
    if (!code) return fail('Fabric code is required.', 400);
    if (!(amount > 0)) return fail('Restock amount must be greater than zero.', 400);
    const updated = await restockFabricInDb(code, amount);
    if (!updated) return fail('Fabric not found.', 404);
    return ok(updated);
  } catch (error) {
    const message = (error as Error).message || 'Unable to restock fabric.';
    return fail(message, /not found/i.test(message) ? 404 : 400);
  }
}
