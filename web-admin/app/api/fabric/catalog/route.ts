import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { upsertFabricsInDb } from '@/lib/server/normalizedDb';

// POST { fabrics: [{ code, imageUrl?, total?, current?, threshold? }] }
// Excel master import: upsert the fabric catalog (code + image, optionally seed stock). Re-import
// does NOT clobber existing total/current unless the row explicitly provides them.
export async function POST(request: Request) {
  const auth = await requireRoles(request, ['admin']);
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json().catch(() => ({} as Record<string, unknown>));
    const fabrics = Array.isArray((body as any).fabrics) ? (body as any).fabrics : [];
    if (!fabrics.length) return fail('No fabrics provided.', 400);
    const count = await upsertFabricsInDb(fabrics);
    return ok({ count });
  } catch (error) {
    return fail('Unable to import fabrics.', 400, (error as Error).message);
  }
}
