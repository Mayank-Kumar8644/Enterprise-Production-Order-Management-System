import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { upsertProductFabricRequirementsInDb } from '@/lib/server/normalizedDb';

// POST { requirements: [{ product_code, product_title?, image_url?, product_id?,
//                         requirements: [{ fabric_code, meters_per_piece }] }] }
// Backfill / metafield import: upsert per-product fabric requirements (keyed by catalog code).
export async function POST(request: Request) {
  const auth = await requireRoles(request, ['admin']);
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json().catch(() => ({} as Record<string, unknown>));
    const rows = Array.isArray((body as any).requirements) ? (body as any).requirements : [];
    if (!rows.length) return fail('No requirements provided.', 400);
    const count = await upsertProductFabricRequirementsInDb(rows);
    return ok({ count });
  } catch (error) {
    return fail('Unable to import fabric requirements.', 400, (error as Error).message);
  }
}
