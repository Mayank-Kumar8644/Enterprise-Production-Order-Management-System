import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { fetchShopifyPreviewPayload } from '@/lib/server/state';

type CustomerHistoryOrder = {
  id: string;
  orderNumber: string;
  createdAt?: string;
  status: string;
  fulfillmentStatus?: string;
  orderValue: number;
  totalItems: number;
  productNames: string[];
};

const toNumber = (value: unknown) => Number.isFinite(Number(value)) ? Number(value) : 0;

const normalizeToken = (value: unknown) => String(value || '').trim().toLowerCase();
const normalizeDigits = (value: unknown) => String(value || '').replace(/\D/g, '');

const formatOrderNumber = (value: unknown, fallback: string) => {
  const token = String(value || '').trim();
  if (!token) return fallback;
  return token.startsWith('#') ? token : `#${token}`;
};

const buildHistoryOrder = (order: any, orderIndex: number): CustomerHistoryOrder => {
  const items = Array.isArray(order?.lineItems) ? order.lineItems : [];
  const totalItems = items.reduce((sum: number, lineItem: any) => sum + Math.max(1, Number(lineItem?.quantity || 1)), 0);
  const rawFulfillment = String(order?.displayFulfillmentStatus || order?.fulfillmentStatus || '').trim().toLowerCase();
  const normalizedStatus = order?.cancelledAt
    ? 'cancelled'
    : rawFulfillment === 'fulfilled'
      ? 'delivered'
      : rawFulfillment || 'unknown';
  const orderValue = items.reduce((sum: number, lineItem: any) => {
    const line = toNumber(lineItem?.currentTotalPrice || lineItem?.priceSet?.shopMoney?.amount || lineItem?.price || 0);
    const quantity = Math.max(1, Number(lineItem?.quantity || 1));
    if (line > 0) return sum + line;
    const unit = toNumber(lineItem?.variant?.price || lineItem?.priceSet?.shopMoney?.amount || 0);
    return sum + (unit * quantity);
  }, 0);

  return {
    id: String(order?.id || `shopify-history-${orderIndex + 1}`).replace(/^gid:\/\/shopify\/Order\//, ''),
    orderNumber: formatOrderNumber(order?.name, `#${orderIndex + 1}`),
    createdAt: String(order?.createdAt || '').trim() || undefined,
    status: normalizedStatus,
    fulfillmentStatus: String(order?.fulfillmentStatus || order?.displayFulfillmentStatus || '').trim() || undefined,
    orderValue,
    totalItems,
    productNames: Array.from(new Set<string>(
      items
        .map((lineItem: any) => String(lineItem?.title || '').trim())
        .filter((title: string): title is string => Boolean(title))
    )),
  };
};

const filterCustomerOrders = (ordersRaw: any[], customerKey: string) => {
  const tokens = customerKey
    .split(/[\s|,]+/)
    .map((entry) => normalizeToken(entry))
    .filter((entry) => entry.length >= 3);
  const digitToken = normalizeDigits(customerKey);
  const emailToken = customerKey.match(/[^\s,|]+@[^\s,|]+/)?.[0]?.toLowerCase() || '';

  return ordersRaw
    .filter((order: any) => {
      const haystackParts = [
        order?.customer?.displayName,
        order?.customer?.name,
        order?.customer?.email,
        order?.email,
        order?.customer?.phone,
        order?.shippingAddress?.phone,
        order?.shippingAddress?.name,
        order?.phone,
      ];
      const haystack = haystackParts.join(' ').toLowerCase();
      const haystackDigits = normalizeDigits(haystackParts.join(' '));
      if (emailToken && haystack.includes(emailToken)) return true;
      if (digitToken.length >= 8 && haystackDigits.includes(digitToken.slice(-10))) return true;
      return tokens.length ? tokens.every((token) => haystack.includes(token)) || tokens.some((token) => token.length >= 6 && haystack.includes(token)) : false;
    })
    .sort((a: any, b: any) => Date.parse(String(b?.createdAt || '')) - Date.parse(String(a?.createdAt || '')));
};

const buildShopifyOrderQuery = (customerKey: string) => {
  const emailToken = customerKey.match(/[^\s,|]+@[^\s,|]+/)?.[0]?.toLowerCase() || '';
  const digitToken = normalizeDigits(customerKey).slice(-10);
  const nameToken = customerKey
    .replace(/[^\s,|]+@[^\s,|]+/g, ' ')
    .replace(/\d+/g, ' ')
    .split(/[\s|,]+/)
    .map((entry) => normalizeToken(entry))
    .filter((entry) => entry.length >= 3)
    .slice(0, 4)
    .join(' ');
  if (emailToken) return `email:${emailToken} status:any`;
  if (nameToken) return `customer_name:${nameToken} status:any`;
  if (digitToken.length >= 8) return 'status:any';
  return 'status:any';
};

export async function GET(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager', 'manufacturing_manager', 'customer_support']);
  if (!auth.ok) return auth.response;

  try {
    const url = new URL(request.url);
    const customerKey = String(url.searchParams.get('q') || '').trim();
    if (!customerKey) {
      return fail('Query parameter q is required.', 400);
    }

    const orderQuery = buildShopifyOrderQuery(customerKey);
    const preview = await fetchShopifyPreviewPayload({
      orderQuery,
      ordersFirst: 250,
      includeProducts: false,
      includeCustomerDetails: true,
      timeoutMs: 10_000,
      allowSlowFallback: false,
    });
    if (!preview) {
      return fail('Unable to load customer history from Shopify.', 503);
    }

    let orders = filterCustomerOrders(Array.isArray(preview.orders) ? preview.orders : [], customerKey);
    if (!orders.length && !/@/.test(customerKey) && normalizeDigits(customerKey).length < 8) {
      const broadPreview = await fetchShopifyPreviewPayload({
        ordersFirst: 500,
        includeProducts: false,
        includeCustomerDetails: true,
        timeoutMs: 10_000,
        allowSlowFallback: false,
        history: true,
      }).catch(() => null);
      if (broadPreview) {
        orders = filterCustomerOrders(Array.isArray(broadPreview.orders) ? broadPreview.orders : [], customerKey);
      }
    }

    const recentOrders: CustomerHistoryOrder[] = orders
      .slice(0, 5)
      .map((order: any, index: number) => buildHistoryOrder(order, index));

    const previousProducts = Array.from(new Set<string>(
      orders.flatMap((order: any) =>
        (Array.isArray(order?.lineItems) ? order.lineItems : [])
          .map((lineItem: any) => String(lineItem?.title || '').trim())
          .filter((title: string): title is string => Boolean(title))
      )
    )).slice(0, 8);

    const deliveredOrders = orders.filter((order: any) => {
      const rawFulfillment = String(order?.displayFulfillmentStatus || order?.fulfillmentStatus || '').trim().toLowerCase();
      return !order?.cancelledAt && rawFulfillment === 'fulfilled';
    }).length;
    const cancelledOrders = orders.filter((order: any) => !!order?.cancelledAt).length;

    return ok({
      totalOrders: orders.length,
      deliveredOrders,
      rtoOrders: cancelledOrders,
      cancelledOrders,
      previousProducts,
      orders: recentOrders,
    });
  } catch (error) {
    return fail('Unable to load customer history.', 500, (error as Error).message);
  }
}
