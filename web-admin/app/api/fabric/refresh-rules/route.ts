import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { refreshFabricRequirementsFromOrders } from '@/lib/server/normalizedDb';

// POST — manual backfill: pull `manufacturing.fabric_requirements` for products referenced by stored
// orders, recording requirements + auto-creating any unknown fabrics. Skips already-recorded products.
export async function POST(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager']);
  if (!auth.ok) return auth.response;

  try {
    const count = await refreshFabricRequirementsFromOrders();
    return ok({ count });
  } catch (error) {
    return fail('Unable to refresh fabric rules.', 500, (error as Error).message);
  }
}
