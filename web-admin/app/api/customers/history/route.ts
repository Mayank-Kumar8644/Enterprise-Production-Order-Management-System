import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { fetchDirectShopifyPreviewPayload, fetchShopifyPreviewPayload } from '@/lib/server/state';

type CustomerHistoryOrder = {
  id: string;
  shopifyOrderId?: string;
  orderNumber: string;
  createdAt?: string;
  status: string;
  paymentType: string;
  fulfillmentStatus?: string;
  orderValue: number;
  totalItems: number;
  customer: string;
  phone?: string;
  customerEmail?: string;
  shippingMethod?: string;
  dueDate?: string;
  items: Array<{
    id: string;
    productName: string;
    sku: string;
    size: string;
    quantity: number;
    barcode: string;
    currentStage: string;
    unitPrice?: number;
    linePrice?: number;
  }>;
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
    shopifyOrderId: String(order?.id || '').trim() || undefined,
    orderNumber: formatOrderNumber(order?.name, `#${orderIndex + 1}`),
    createdAt: String(order?.createdAt || '').trim() || undefined,
    status: normalizedStatus,
    paymentType: String(order?.displayFinancialStatus || order?.financialStatus || 'unknown').trim() || 'unknown',
    fulfillmentStatus: String(order?.fulfillmentStatus || order?.displayFulfillmentStatus || '').trim() || undefined,
    orderValue,
    totalItems,
    customer: String(order?.customer?.displayName || order?.customer?.name || order?.shippingAddress?.name || '').trim() || 'Customer',
    phone: String(order?.customer?.phone || order?.shippingAddress?.phone || order?.phone || '').trim() || undefined,
    customerEmail: String(order?.customer?.email || order?.email || '').trim().toLowerCase() || undefined,
    shippingMethod: String(order?.shippingLine?.title || order?.shippingMethod?.title || '').trim() || undefined,
    dueDate: String(order?.createdAt || '').slice(0, 10) || undefined,
    items: items.map((lineItem: any, lineIndex: number) => {
      const quantity = Math.max(1, Number(lineItem?.quantity || 1));
      const linePrice = toNumber(lineItem?.currentTotalPrice || lineItem?.priceSet?.shopMoney?.amount || lineItem?.price || 0);
      return {
        id: String(lineItem?.id || `${orderIndex + 1}-${lineIndex + 1}`),
        productName: String(lineItem?.title || 'Shopify Item'),
        sku: String(lineItem?.sku || '').trim() || 'N/A',
        size: String(lineItem?.variantTitle || 'N/A'),
        quantity,
        barcode: String(lineItem?.barcode || '').trim() || 'N/A',
        currentStage: normalizedStatus,
        unitPrice: quantity > 0 ? linePrice / quantity : linePrice,
        linePrice,
      };
    }),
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
  if (emailToken) return `email:${emailToken} status:any`;
  if (digitToken.length >= 8) return `phone:${digitToken} status:any`;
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

    const direct = await fetchDirectShopifyPreviewPayload({
      orderQuery: buildShopifyOrderQuery(customerKey),
      maxOrders: 10000,
      includeProducts: false,
    }).catch(() => null);

    const preview = direct || await fetchShopifyPreviewPayload({
      timeoutMs: 12_000,
      allowSlowFallback: true,
      history: true,
    });
    if (!preview) {
      return fail('Unable to load customer history from Shopify.', 503);
    }

    let orders = filterCustomerOrders(Array.isArray(preview.orders) ? preview.orders : [], customerKey);
    if (direct && orders.length < 25) {
      const broadDirect = await fetchDirectShopifyPreviewPayload({
        orderQuery: 'status:any',
        maxOrders: 10000,
        includeProducts: false,
      }).catch(() => null);
      if (broadDirect) {
        const broadOrders = filterCustomerOrders(Array.isArray(broadDirect.orders) ? broadDirect.orders : [], customerKey);
        if (broadOrders.length > orders.length) orders = broadOrders;
      }
    }

    const historyOrders: CustomerHistoryOrder[] = orders.map((order: any, index: number) => buildHistoryOrder(order, index));
    return ok({
      totalOrders: historyOrders.length,
      deliveredOrders: historyOrders.filter((entry: CustomerHistoryOrder) => entry.status === 'delivered').length,
      rtoOrders: historyOrders.filter((entry: CustomerHistoryOrder) => entry.status === 'cancelled').length,
      cancelledOrders: historyOrders.filter((entry: CustomerHistoryOrder) => entry.status === 'cancelled').length,
      previousProducts: [...new Set(historyOrders.flatMap((entry: CustomerHistoryOrder) => entry.items.map((item) => item.productName)))],
      orders: historyOrders,
    });
  } catch (error) {
    return fail('Unable to load customer history.', 500, (error as Error).message);
  }
}
