import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { syncShopifyPreviewPayloadToNormalized } from '../src/lib/server/normalizedDb';
import { SHOPIFY_PREVIEW_URL, SUPABASE_ANON_KEY } from '../src/lib/server/env';

const DEFAULT_START = '2016-01-01T00:00:00.000Z';
const DEFAULT_END = new Date().toISOString();
const BATCH_SIZE = Math.max(100, Number.parseInt(process.env.INDUBINDU_BULK_IMPORT_BATCH_SIZE || '500', 10) || 500);
const POLL_INTERVAL_MS = Math.max(5000, Number.parseInt(process.env.INDUBINDU_BULK_POLL_MS || '15000', 10) || 15000);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const previewHeaders = () => {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (SUPABASE_ANON_KEY) {
    headers.apikey = SUPABASE_ANON_KEY;
    headers.Authorization = `Bearer ${SUPABASE_ANON_KEY}`;
  }
  return headers;
};

const previewRequest = async (params: Record<string, string>) => {
  if (!SHOPIFY_PREVIEW_URL) throw new Error('SHOPIFY_PREVIEW_URL is not configured.');
  const url = new URL(SHOPIFY_PREVIEW_URL);
  Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));
  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: previewHeaders(),
    cache: 'no-store',
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.ok) {
    const message = payload?.message || payload?.userErrors?.map?.((entry: any) => entry.message).join(' | ') || `Preview request failed (${response.status})`;
    const error = new Error(message);
    (error as any).payload = payload;
    throw error;
  }
  return payload;
};

const startBulkOperation = async (orderQuery: string) => {
  return previewRequest({
    bulk: 'start',
    orderQuery,
    activeOnly: '0',
    ensureFreshToken: '1',
  });
};

const getBulkStatus = async () => {
  const payload = await previewRequest({
    bulk: 'status',
    ensureFreshToken: '1',
  });
  return payload?.bulkOperation || null;
};

const waitForBulkUrl = async () => {
  while (true) {
    const operation = await getBulkStatus();
    const status = String(operation?.status || '').toUpperCase();
    console.log(JSON.stringify({
      status,
      objectCount: operation?.objectCount || null,
      fileSize: operation?.fileSize || null,
      createdAt: operation?.createdAt || null,
      completedAt: operation?.completedAt || null,
    }));

    if (status === 'COMPLETED' && operation?.url) return String(operation.url);
    if (['FAILED', 'CANCELED', 'CANCELLED', 'EXPIRED'].includes(status)) {
      throw new Error(`Shopify bulk operation ${status}: ${operation?.errorCode || 'unknown error'}`);
    }
    await sleep(POLL_INTERVAL_MS);
  }
};

const normalizeImageUrl = (value: unknown) => {
  const text = String(value || '').trim();
  return /^https?:\/\//i.test(text) ? text : null;
};

const mapLineItem = (lineItem: any) => ({
  id: lineItem.id,
  title: lineItem.title,
  quantity: lineItem.quantity,
  sku: lineItem.sku,
  variantTitle: lineItem.variantTitle,
  originalUnitPriceSet: lineItem.originalUnitPriceSet || null,
  discountedUnitPriceSet: lineItem.discountedUnitPriceSet || null,
  discountedTotalSet: lineItem.discountedTotalSet || null,
  price: lineItem.originalUnitPriceSet?.shopMoney?.amount || lineItem.discountedUnitPriceSet?.shopMoney?.amount || lineItem.variant?.price || null,
  currencyCode: lineItem.originalUnitPriceSet?.shopMoney?.currencyCode || lineItem.discountedUnitPriceSet?.shopMoney?.currencyCode || null,
  customAttributes: Array.isArray(lineItem.customAttributes) ? lineItem.customAttributes : [],
  imageUrl: normalizeImageUrl(lineItem.variant?.image?.url || lineItem.variant?.product?.featuredImage?.url),
  altText: lineItem.variant?.image?.altText || lineItem.variant?.product?.featuredImage?.altText || null,
  productId: lineItem.variant?.product?.id || null,
  variantId: lineItem.variant?.id || null,
});

const mapOrder = (order: any, lineItems: any[]) => {
  const customerName = order.customer?.displayName || [order.customer?.firstName, order.customer?.lastName].filter(Boolean).join(' ') || null;
  const shippingAddress = order.shippingAddress || null;
  const billingAddress = order.billingAddress || null;
  const customerEmail = order.customer?.email || order.email || billingAddress?.email || shippingAddress?.email || null;
  const customerPhone = order.customer?.phone || shippingAddress?.phone || billingAddress?.phone || order.phone || null;
  const customerDisplayName = customerName || shippingAddress?.name || billingAddress?.name || customerEmail || null;

  return {
    id: order.id,
    name: order.name,
    note: order.note || null,
    financialStatus: order.displayFinancialStatus,
    fulfillmentStatus: order.displayFulfillmentStatus,
    cancelledAt: order.cancelledAt || null,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    totalPriceSet: order.totalPriceSet || null,
    totalPrice: order.totalPriceSet?.shopMoney || null,
    orderValue: Number(order.totalPriceSet?.shopMoney?.amount || 0) || 0,
    email: order.email || null,
    phone: order.phone || customerPhone || null,
    customer: customerDisplayName || customerEmail || customerPhone ? {
      displayName: customerDisplayName,
      name: customerDisplayName,
      email: customerEmail,
      phone: customerPhone,
    } : null,
    shippingAddress,
    billingAddress,
    lineItems: lineItems.map(mapLineItem),
  };
};

const flushOrders = async (orders: any[]) => {
  if (!orders.length) return;
  await syncShopifyPreviewPayloadToNormalized({ ok: true, orders });
  console.log(JSON.stringify({ imported: orders.length }));
};

const importJsonl = async (url: string, savePath?: string) => {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`Could not download Shopify bulk JSONL (${response.status}).`);

  let fileWriter: ReturnType<typeof createWriteStream> | null = null;
  let fileClosed = false;
  if (savePath) {
    await mkdir(dirname(savePath), { recursive: true });
    fileWriter = createWriteStream(savePath, { encoding: 'utf8' });
  }

  const orders = new Map<string, any>();
  const children = new Map<string, any[]>();
  const stream = Readable.fromWeb(response.body as any);
  const lines = createInterface({ input: stream, crlfDelay: Infinity });

  for await (const line of lines) {
    const text = String(line || '').trim();
    if (!text) continue;
    if (fileWriter) fileWriter.write(text + '\n');
    const entry = JSON.parse(text);
    const id = String(entry?.id || '').trim();
    const parentId = String(entry?.__parentId || '').trim();
    if (parentId) {
      const list = children.get(parentId) || [];
      list.push(entry);
      children.set(parentId, list);
    } else if (id) {
      orders.set(id, entry);
    }
  }
  if (fileWriter && !fileClosed) {
    await new Promise<void>((resolve, reject) => {
      fileWriter!.end(() => resolve());
      fileWriter!.on('error', reject);
    });
    fileClosed = true;
  }

  let batch: any[] = [];
  let total = 0;
  for (const [orderId, order] of orders.entries()) {
    batch.push(mapOrder(order, children.get(orderId) || []));
    if (batch.length >= BATCH_SIZE) {
      await flushOrders(batch);
      total += batch.length;
      batch = [];
    }
  }
  await flushOrders(batch);
  total += batch.length;
  console.log(JSON.stringify({ done: true, importedOrders: total }));
};

const run = async () => {
  const start = new Date(process.argv[2] || DEFAULT_START);
  const end = new Date(process.argv[3] || DEFAULT_END);
  const directUrl = String(process.env.INDUBINDU_BULK_DOWNLOAD_URL || '').trim();
  const directUrlFile = String(process.env.INDUBINDU_BULK_DOWNLOAD_URL_FILE || '').trim();
  const savePath = String(process.env.INDUBINDU_BULK_JSONL_PATH || '').trim();
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start >= end) {
    throw new Error('Usage: tsx scripts/backfill-shopify-bulk-history.ts [start-iso-date] [end-iso-date]');
  }

  if (directUrl || directUrlFile) {
    const resolvedUrl = directUrl || String(await import('node:fs/promises').then((fs) => fs.readFile(directUrlFile, 'utf8'))).trim();
    if (!resolvedUrl) throw new Error('Bulk download URL was provided but empty.');
    await importJsonl(resolvedUrl, savePath || undefined);
    return;
  }

  const orderQuery = `created_at:>=${start.toISOString()} created_at:<${end.toISOString()} status:any`;
  try {
    const started = await startBulkOperation(orderQuery);
    console.log(JSON.stringify({ started: started.bulkOperation || null, orderQuery }));
  } catch (error) {
    console.log(JSON.stringify({ startSkipped: true, message: (error as Error).message }));
  }

  const downloadUrl = await waitForBulkUrl();
  await importJsonl(downloadUrl, savePath || undefined);
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
