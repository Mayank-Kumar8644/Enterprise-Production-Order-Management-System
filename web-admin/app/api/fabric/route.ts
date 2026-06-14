import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { listFabricsWithAggregatesFromDb, patchFabricInDb } from '@/lib/server/normalizedDb';

// GET — the Fabric Inventory list with read-computed Total Orders + Used By counts.
export async function GET(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager']);
  if (!auth.ok) return auth.response;

  try {
    const fabrics = await listFabricsWithAggregatesFromDb();
    if (fabrics === null) throw new Error('Database connection failed.');
    return ok({ fabrics });
  } catch (error) {
    return fail('Unable to load fabric inventory.', 500, (error as Error).message);
  }
}

// PATCH — manager edits: threshold (and optionally image / active). Never touches total/current.
export async function PATCH(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager']);
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json().catch(() => ({} as Record<string, unknown>));
    const code = String((body as any).code || '').trim();
    if (!code) return fail('Fabric code is required.', 400);
    const updated = await patchFabricInDb(code, {
      threshold: (body as any).threshold,
      imageUrl: (body as any).imageUrl,
      isActive: (body as any).isActive,
    });
    if (!updated) return fail('Fabric not found.', 404);
    return ok(updated);
  } catch (error) {
    return fail('Unable to update fabric.', 400, (error as Error).message);
  }
}
