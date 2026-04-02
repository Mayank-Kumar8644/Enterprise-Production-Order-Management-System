import { requireRoles } from '@/lib/server/auth';
import { listOrders } from '@/lib/server/operations';
import { fail, ok } from '@/lib/server/http';
import { getStateIdFromRequest, loadState } from '@/lib/server/state';

export async function GET(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager', 'manufacturing_manager', 'customer_support']);
  if (!auth.ok) return auth.response;

  try {
    const url = new URL(request.url);
    const search = String(url.searchParams.get('search') || '').trim();
    const paymentType = String(url.searchParams.get('paymentType') || '').trim();
    const status = String(url.searchParams.get('status') || '').trim();

    const state = await loadState({ stateId: getStateIdFromRequest(request) });
    const orders = listOrders(state, {
      search,
      paymentType: paymentType || undefined,
      status: status || undefined,
    });

    return ok(orders);
  } catch (error) {
    return fail('Unable to load orders.', 500, (error as Error).message);
  }
}
