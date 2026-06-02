import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { updateOrderInDb } from '@/lib/server/normalizedDb';

export async function POST(request: Request, context: { params: { orderId: string } }) {
  const auth = await requireRoles(request, ['admin', 'manager', 'packing']);
  if (!auth.ok) return auth.response;

  try {
    const payload = await request.json().catch(() => ({}));
    const details = await updateOrderInDb(context.params.orderId, {
      ...payload,
      action: 'ship',
      shippingMethod: payload.shippingMethod || 'Shiprocket',
    });
    if (!details) throw new Error('Database connection failed while creating shipment.');
    return ok(details.order || details);
  } catch (error) {
    const message = (error as Error).message || 'Unable to create shipment.';
    return fail(message, /not found/i.test(message) ? 404 : 400);
  }
}
