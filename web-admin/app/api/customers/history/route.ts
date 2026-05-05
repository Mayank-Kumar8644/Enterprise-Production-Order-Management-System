import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { getCustomerHistoryFromDb } from '@/lib/server/normalizedDb';

export async function GET(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager', 'manufacturing_manager', 'customer_support']);
  if (!auth.ok) return auth.response;

  try {
    const url = new URL(request.url);
    const customerKey = String(url.searchParams.get('q') || '').trim();
    const page = Math.max(1, Number(url.searchParams.get('page') || 1));
    const pageSize = Math.max(1, Number(url.searchParams.get('pageSize') || 20));
    if (!customerKey) {
      return fail('Query parameter q is required.', 400);
    }

    const dbHistory = await getCustomerHistoryFromDb(customerKey, { page, pageSize });
    if (dbHistory && Number(dbHistory.totalOrders || 0) > 0) return ok(dbHistory);
    return fail('Customer history not found in Supabase.', 404);
  } catch (error) {
    return fail('Unable to load customer history.', 500, (error as Error).message);
  }
}
