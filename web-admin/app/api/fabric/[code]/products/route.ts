import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { getFabricUsedByProductsFromDb } from '@/lib/server/normalizedDb';

// GET — the "Used By" products page for a fabric: distinct products that require this fabric code.
export async function GET(request: Request, { params }: { params: { code: string } }) {
  const auth = await requireRoles(request, ['admin', 'manager']);
  if (!auth.ok) return auth.response;

  try {
    const code = decodeURIComponent(String(params?.code || '')).trim();
    if (!code) return fail('Fabric code is required.', 400);
    const products = await getFabricUsedByProductsFromDb(code);
    if (products === null) throw new Error('Database connection failed.');
    return ok({ products });
  } catch (error) {
    return fail('Unable to load products for this fabric.', 500, (error as Error).message);
  }
}
