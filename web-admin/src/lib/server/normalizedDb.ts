import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { FABRIC_COLLECTION_ID, SHOPIFY_ADMIN_ACCESS_TOKEN, SHOPIFY_API_VERSION, SHOPIFY_SHOP_DOMAIN, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_URL } from './env';
import type { AppState, DashboardStats, FabricStock, FabricUsedByProduct, Order, ReadyInventory, User } from './domain';
import { createTeamUser, listTeamUsers, listWorkers, removeTeamUser, updateTeamUser } from './operations';
import { normalizeScannedItemToken } from '../shared/itemIdentity';
import { extractScanTokens, parseOrderItemScan } from './scanTokens';
import { getWorkerItemEarningRate } from './state';
import { canonicalProductType } from './productType';
import { clearRoleCache } from './roleCache';

const supabaseKey = SUPABASE_SERVICE_ROLE_KEY || SUPABASE_ANON_KEY;
export let supabase: SupabaseClient | null = null;

export const getSupabase = (): SupabaseClient | null => {
  if (supabase) return supabase;
  const key = SUPABASE_SERVICE_ROLE_KEY || SUPABASE_ANON_KEY;
  if (SUPABASE_URL && key) {
    supabase = createClient(SUPABASE_URL, key, { auth: { persistSession: false } });
  }
  return supabase;
};

// Initial best-effort try
getSupabase();

const STANDARD_SIZES = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', '6XL', '7XL'];
const FREE_SIZE_TOKENS = ['NA', 'N/A', 'FREE', 'FREE SIZE', 'FREESIZE', 'ONE SIZE'];

export const hasNormalizedDb = () => !!getSupabase();

const DASHBOARD_REFRESH_SIGNAL_ID = 'global';
const RECENT_ORDER_SEARCH_WINDOW_MONTHS = 2;
const DASHBOARD_PENDING_CONFIRMATION_WINDOW_DAYS = Math.max(
  1,
  Number(process.env.DASHBOARD_PENDING_CONFIRMATION_WINDOW_DAYS || 31),
);

const recentOrderSearchCutoffIso = () => {
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const now = new Date();
  const istNow = new Date(now.getTime() + istOffsetMs);
  const cutoffUtcMs = Date.UTC(
    istNow.getUTCFullYear(),
    istNow.getUTCMonth() - (RECENT_ORDER_SEARCH_WINDOW_MONTHS - 1),
    1,
  ) - istOffsetMs;
  return new Date(cutoffUtcMs).toISOString();
};

const dashboardPendingConfirmationCutoffIso = () => {
  const cutoff = new Date();
  cutoff.setUTCDate(cutoff.getUTCDate() - DASHBOARD_PENDING_CONFIRMATION_WINDOW_DAYS);
  return cutoff.toISOString();
};

export async function getDashboardRefreshSignal() {
  getSupabase();
  if (!supabase) return { version: 0, updatedAt: new Date().toISOString() };
  const { data, error } = await supabase
    .from('indubindu_dashboard_refresh_signals')
    .select('version, updated_at, reason')
    .eq('id', DASHBOARD_REFRESH_SIGNAL_ID)
    .maybeSingle();
  if (error) {
    if (okTableMissing(error)) return { version: 0, updatedAt: new Date().toISOString() };
    throw new Error(error.message);
  }
  return {
    version: Number(data?.version || 0),
    updatedAt: normalizeText(data?.updated_at) || new Date().toISOString(),
    reason: normalizeText(data?.reason) || undefined,
  };
}

export async function publishDashboardRefreshSignal(reason = 'data-change', payload?: Record<string, unknown> | null) {
  getSupabase();
  if (!supabase) return;
  try {
    // Atomic increment (UPDATE ... version = version + 1) via RPC so two concurrent
    // mutations can never read the same version and both write version+1 (which would
    // drop a refresh). The optional payload names exactly what changed so the client
    // can do a scoped/selective refresh instead of refetching the whole dashboard.
    const { error } = await supabase.rpc('indubindu_bump_dashboard_refresh_signal', {
      p_reason: reason,
      p_payload: payload ?? null,
    });
    if (!error) return;
    if (okTableMissing(error)) return;
    // Fallback for environments where the bump RPC migration has not been applied yet.
    const current = await getDashboardRefreshSignal();
    const { error: upsertError } = await supabase
      .from('indubindu_dashboard_refresh_signals')
      .upsert({
        id: DASHBOARD_REFRESH_SIGNAL_ID,
        version: Math.max(0, Number(current.version || 0)) + 1,
        reason,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'id' });
    if (upsertError && !okTableMissing(upsertError)) throw new Error(upsertError.message);
  } catch (err) {
    console.warn('[refresh-signal] Failed to publish dashboard version:', (err as Error).message);
  }
}

export async function broadcastRefreshSignal(options?: { publish?: boolean; reason?: string; payload?: Record<string, unknown> | null }) {
  // Realtime delivery now rides entirely on the postgres_changes subscription to
  // indubindu_dashboard_refresh_signals (the web client listens to row changes on
  // that table). We deliberately no longer open a per-call ephemeral broadcast
  // channel: it was slow (subscribe→send→teardown each call) and, because callers
  // fired it without awaiting, it frequently never completed before Vercel froze
  // the serverless function — the root cause of "the signal sometimes doesn't reach
  // the web and it waits for the poll". Bumping the row is one cheap awaited write.
  if (options?.publish === false) return;
  await publishDashboardRefreshSignal(options?.reason ?? 'data-change', options?.payload ?? null);
}

const notifyDashboardRefresh = async (reason = 'data-change', payload?: Record<string, unknown> | null) => {
  await publishDashboardRefreshSignal(reason, payload);
};

const refreshRecentOrderSearchIndex = async (orderIds?: string[]) => {
  getSupabase();
  if (!supabase) return;
  try {
    const uniqueOrderIds = Array.from(new Set((orderIds || []).map((id) => normalizeText(id)).filter(Boolean)));
    if (uniqueOrderIds.length) {
      // 1. Fast pruning of any orders that have fallen outside the 2-calendar-month IST cutoff window
      const cutoff = recentOrderSearchCutoffIso();
      const { error: delError } = await supabase
        .from('indubindu_order_search_recent')
        .delete()
        .lt('created_at', cutoff);
      if (delError) console.warn('[order-search] Fast pruning stale entries failed:', delError.message);

      // 2. Upsert the updated order rows
      const { error } = await supabase.rpc('indubindu_upsert_order_search_recent', {
        p_order_ids: uniqueOrderIds,
        p_window_months: RECENT_ORDER_SEARCH_WINDOW_MONTHS,
      });
      if (error && !okTableMissing(error)) throw new Error(error.message);
      return;
    }
    const { error } = await supabase.rpc('indubindu_refresh_order_search_recent', {
      p_window_months: RECENT_ORDER_SEARCH_WINDOW_MONTHS,
    });
    if (error && !okTableMissing(error)) throw new Error(error.message);
  } catch (err) {
    console.warn('[order-search] Failed to refresh recent search index:', (err as Error).message);
  }
};

export const refreshRecentOrderSearchMaintenance = async () => {
  await refreshRecentOrderSearchIndex();
};

const chunk = <T,>(rows: T[], size = 500) => {
  const chunks: T[][] = [];
  for (let index = 0; index < rows.length; index += size) chunks.push(rows.slice(index, index + size));
  return chunks;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const optionalQueryWithTimeout = async <T,>(
  label: string,
  task: Promise<T>,
  fallback: T,
  timeoutMs = 4000,
): Promise<T> => {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      task,
      new Promise<T>((resolve) => {
        timeout = setTimeout(() => {
          console.warn(`[normalized-db] optional ${label} timed out after ${timeoutMs}ms`);
          resolve(fallback);
        }, timeoutMs);
      }),
    ]);
  } catch (error) {
    console.warn(`[normalized-db] optional ${label} skipped:`, (error as Error).message);
    return fallback;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
};

const digits = (value: unknown) => String(value || '').replace(/\D/g, '');

const normalizeText = (value: unknown) => String(value || '').trim();

const normalizeEmail = (value: unknown) => normalizeText(value).toLowerCase();

const escapePostgrestFilter = (value: string) => value.replace(/["'(),]/g, ' ').replace(/\s+/g, ' ').trim();

const orderLookupTokens = (value: unknown) => {
  const id = normalizeText(value);
  const cleanHashNumber = id.replace(/^#/, '').trim();
  const cleanShopifyId = id.replace(/^(O-shopify-|O-|gid:\/\/shopify\/Order\/)/, '').trim();
  const idCandidates = Array.from(new Set([
    id,
    cleanShopifyId ? `O-${cleanShopifyId}` : '',
  ].filter(Boolean)));
  const shopifyCandidates = Array.from(new Set([
    cleanShopifyId,
    id.replace(/^gid:\/\/shopify\/Order\//, '').trim(),
  ].filter(Boolean)));
  const numberCandidates = Array.from(new Set([
    cleanHashNumber,
    id.startsWith('O-') ? '' : cleanShopifyId,
  ].filter(Boolean)));
  return { id, idCandidates, shopifyCandidates, numberCandidates };
};

const lookupOrderRow = async (value: unknown) => {
  getSupabase();
  if (!supabase) return null;

  const tokens = orderLookupTokens(value);
  if (!tokens.id) return null;

  const queries: Array<() => PromiseLike<{ data: any[] | null; error: any }>> = [];
  const rawDigits = digits(tokens.id);
  const looksLikeOrderNumber = /^#?\d{6,10}$/.test(tokens.id);
  const looksLikeShopifyId = rawDigits.length >= 12;

  const addIdQueries = () => {
    if (tokens.idCandidates.length) {
      queries.push(() => supabase!.from('indubindu_orders').select('*').in('id', tokens.idCandidates).limit(1));
    }
  };
  const addShopifyQueries = () => {
    for (const shopifyId of tokens.shopifyCandidates) {
      queries.push(() => supabase!.from('indubindu_orders').select('*').eq('shopify_order_id', shopifyId).limit(1));
    }
  };
  const addOrderNumberQueries = () => {
    for (const orderNumber of tokens.numberCandidates) {
      queries.push(() => supabase!.from('indubindu_orders').select('*').eq('order_number', orderNumber).limit(1));
    }
  };

  if (looksLikeOrderNumber) {
    addOrderNumberQueries();
    addIdQueries();
    addShopifyQueries();
  } else if (looksLikeShopifyId) {
    addShopifyQueries();
    addIdQueries();
    addOrderNumberQueries();
  } else {
    addIdQueries();
    addShopifyQueries();
    addOrderNumberQueries();
  }

  for (const runQuery of queries) {
    const { data, error } = await runQuery();
    if (error) {
      if (okTableMissing(error)) return null;
      throw new Error(error.message);
    }
    if (data?.[0]) return data[0];
  }

  return null;
};

const mergeRaw = (raw: unknown, patch: Record<string, any>) => ({
  ...(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, any> : {}),
  ...patch,
});

type WorkerWageDailyRow = {
  worker_id: number | string;
  work_date: string;
  completed_items: number | string | null;
  earnings: number | string | null;
};

// getIstNow() returns an instant shifted +5:30 so that reading it with UTC getters yields the IST
// wall-clock. We deliberately use getUTC*/setUTC* below (not getFullYear/getDate) so the day keys are
// correct regardless of the host's TZ — previously this only happened to work because Vercel runs in
// UTC. Result is identical on Vercel; it just no longer depends on that.
const getIstNow = () => new Date(Date.now() + 19800000);

const dateKey = (date: Date) => {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const rollingTwoMonthKeys = () => {
  const today = getIstNow();
  const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1));
  const keys: string[] = [];
  for (const cursor = new Date(start); cursor <= today; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    keys.push(dateKey(cursor));
  }
  return keys;
};

async function getWorkerWageDailyRowsFromDb(fromDate: string, toDate: string): Promise<WorkerWageDailyRow[]> {
  getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('indubindu_worker_daily_wages')
    .select('worker_id, work_date, completed_items, earnings')
    .gte('work_date', fromDate)
    .lte('work_date', toDate)
    .order('work_date', { ascending: true })
    .limit(10000);
  if (error) {
    if (okTableMissing(error)) return [];
    throw new Error(error.message);
  }
  return data || [];
}

export const extractCatalogCode = (value: unknown) => {
  const token = normalizeText(value);
  const matches = token.match(/\b[A-Z]{1,4}\d{1,3}[A-Z]\d{2,5}[A-Z]?\b/gi);
  return matches?.length ? String(matches[matches.length - 1]).toUpperCase() : '';
};

export const productionCodesForCatalogCode = (value: unknown) => {
  const code = extractCatalogCode(value) || normalizeText(value).toUpperCase();
  return code ? [code] : [];
};

const DUAL_SET_PATTERN = /^KS\d{1,3}[A-Z]\d{2,5}D$/;

const buildCanonicalBarcode = (orderId: string, itemId: string) => {
  const orderToken = normalizeText(orderId).toUpperCase();
  const itemToken = normalizeText(itemId).toUpperCase();
  if (!orderToken || !itemToken) return '';
  return `${orderToken}-${itemToken}`;
};

const splitProductionPiecesForCatalogCode = (value: unknown) => {
  const sourceSku = extractCatalogCode(value) || normalizeText(value).toUpperCase();
  // KS dual-SKU items are now kept as a single production piece in the database.
  // Dual QR card generation (Kurta / Pants) is handled at the dashboard print layer.
  return sourceSku
    ? [{ sourceSku, childSku: sourceSku, displaySku: sourceSku, pieceIndex: 0, pieceCount: 1 }]
    : [];
};

const subItemLabelForSku = (value: unknown) => {
  void value;
  return '';
};

const isDualSetSku = (value: unknown) => DUAL_SET_PATTERN.test(normalizeText(value).toUpperCase());

export const productCodeForInventory = (row: Pick<ReadyInventory, 'sku' | 'productTitle'>) => {
  return extractCatalogCode(row.sku) || extractCatalogCode(row.productTitle) || normalizeText(row.sku).toUpperCase();
};

const normalizeSize = (value: unknown) => {
  const raw = normalizeText(value).toUpperCase();
  const compact = raw.replace(/[^A-Z0-9]+/g, '');
  if (FREE_SIZE_TOKENS.includes(raw) || FREE_SIZE_TOKENS.includes(compact)) return 'NA';
  return STANDARD_SIZES.includes(compact) ? compact : (raw || 'NA');
};

const shouldUseSizedInventory = (product: any) => {
  const title = normalizeText(product?.title);
  const type = normalizeText(product?.product_type || product?.productType);
  const haystack = `${title} ${type}`.toLowerCase();
  if (/\bfabric\b|\bsaree\b/.test(haystack)) return false;
  if (/\bdupatta\b/.test(haystack) && !/\b(kurta|pants|salwar|set|coord|co-ord)\b/.test(haystack)) return false;
  return true;
};

const inventorySizeListForProduct = (product: any) => shouldUseSizedInventory(product) ? STANDARD_SIZES : ['NA'];

const orderCustomerId = (order: Pick<Order, 'customerEmail' | 'phone' | 'customer'>) => {
  const email = normalizeEmail(order.customerEmail);
  if (email) return `email:${email}`;
  const phone = digits(order.phone).slice(-10);
  if (phone) return `phone:${phone}`;
  return `name:${normalizeText(order.customer).toLowerCase().replace(/\s+/g, '-') || 'unknown'}`;
};

const previewCustomerId = (order: any) => {
  const email = normalizeEmail(order?.customer?.email || order?.email);
  if (email) return `email:${email}`;
  const phone = digits(order?.customer?.phone || order?.shippingAddress?.phone || order?.phone).slice(-10);
  if (phone) return `phone:${phone}`;
  const name = normalizeText(order?.customer?.displayName || order?.customer?.name || order?.shippingAddress?.name || order?.billingAddress?.name);
  return `name:${name.toLowerCase().replace(/\s+/g, '-') || 'unknown'}`;
};

const normalizeShopifyOrderId = (value: unknown, fallback: string) => {
  const raw = normalizeText(value).replace(/^gid:\/\/shopify\/Order\//, '');
  return raw ? `O-${raw}` : fallback;
};

const previewOrderStatus = (order: any) => {
  const fulfillment = normalizeText(order?.displayFulfillmentStatus || order?.fulfillmentStatus).toLowerCase();
  if (order?.cancelledAt) return 'cancelled';
  if (fulfillment === 'fulfilled') return 'delivered';
  if (fulfillment === 'unfulfilled') return 'pendingConfirmation';
  return fulfillment || 'pendingConfirmation';
};

const previewPaymentType = (order: any) => {
  const financial = normalizeText(order?.financialStatus || order?.displayFinancialStatus).toLowerCase();
  const gateway = normalizeText(order?.paymentGatewayNames?.join?.(' ') || order?.gateway).toLowerCase();
  return financial.includes('pending') || gateway.includes('cod') ? 'cod' : 'prepaid';
};

const previewMoney = (...values: unknown[]) => {
  for (const value of values) {
    const parsed = Number(String(value ?? '').replace(/[^0-9.-]+/g, ''));
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
};

const getRawObject = (row: any) => (row?.raw && typeof row.raw === 'object' && !Array.isArray(row.raw) ? row.raw : {});

const getShippingAddressObject = (row: any) => {
  const raw = getRawObject(row);
  const nested = raw.shippingAddress || raw.shipping_address || row.shippingAddress || row.shipping_address || {};
  return nested && typeof nested === 'object' && !Array.isArray(nested) ? nested : {};
};

const getOrderAddress = (row: any) => {
  const shipping = getShippingAddressObject(row);
  return normalizeText(row.address || row.shipping_address || [
    shipping.address1,
    shipping.address2,
    shipping.city,
    shipping.province,
    shipping.zip || shipping.postalCode || shipping.postal_code,
    shipping.country,
  ].filter(Boolean).join(', ')) || undefined;
};

const getOrderPincode = (row: any) => {
  const shipping = getShippingAddressObject(row);
  return normalizeText(row.pincode || row.postal_code || shipping.zip || shipping.postalCode || shipping.postal_code) || undefined;
};

const previewLineItemUnitPrice = (lineItem: any) => previewMoney(
  lineItem?.discountedUnitPriceSet?.shopMoney?.amount,
  lineItem?.originalUnitPriceSet?.shopMoney?.amount,
  lineItem?.priceSet?.shopMoney?.amount,
  lineItem?.price_set?.shop_money?.amount,
  lineItem?.price_set?.shopMoney?.amount,
  lineItem?.originalUnitPrice,
  lineItem?.original_unit_price,
  lineItem?.discountedUnitPrice,
  lineItem?.discounted_unit_price,
  lineItem?.unitPrice,
  lineItem?.unit_price,
  lineItem?.variant?.price,
  lineItem?.price
);

const previewLineItemLinePrice = (lineItem: any) => previewMoney(
  lineItem?.discountedTotalSet?.shopMoney?.amount,
  lineItem?.currentTotalPriceSet?.shopMoney?.amount,
  lineItem?.currentTotalPrice,
  lineItem?.current_total_price,
  lineItem?.originalTotalSet?.shopMoney?.amount,
  lineItem?.originalTotal,
  lineItem?.original_total,
  lineItem?.discountedTotal,
  lineItem?.discounted_total,
  lineItem?.linePrice,
  lineItem?.line_price,
  previewLineItemUnitPrice(lineItem) * Math.max(1, Number(lineItem?.quantity || 1))
);

const READY_STAGE_TO_ACTIVE_STAGE: Record<string, string> = {
  readyForCutting: 'inCutting',
  readyForStitching: 'inStitching',
  readyForRework: 'inRework',
  readyForHandwork: 'inHandwork',
  readyForPackaging: 'inPackaging',
  readyForQc: 'inQualityCheck',
};

const ACTIVE_STAGE_TO_READY_STAGE = Object.entries(READY_STAGE_TO_ACTIVE_STAGE).reduce((acc, [ready, active]) => {
  acc[active] = ready;
  return acc;
}, {} as Record<string, string>);

// Forward-only workflow DAG. Every stage maps to its only valid successors.
// The sole permitted re-entry is inRework → readyForQc (QC loop after rework).
// Manager/admin actions bypass this guard (they have override authority).
const WORKFLOW_ALLOWED_TRANSITIONS: Record<string, Set<string>> = {
  confirmed:         new Set(['readyForCutting', 'readyForQc']),
  readyForCutting:   new Set(['inCutting']),
  inCutting:         new Set(['readyForStitching']),
  readyForStitching: new Set(['inStitching']),
  inStitching:       new Set(['readyForHandwork', 'readyForQc']),
  readyForHandwork:  new Set(['inHandwork']),
  inHandwork:        new Set(['readyForQc']),
  readyForQc:        new Set(['inQualityCheck']),
  inQualityCheck:    new Set(['readyForShipping', 'readyForRework', 'inRework']),
  readyForRework:    new Set(['inRework']),
  inRework:          new Set(['readyForQc']),
  rework:            new Set(['inRework']),
  readyForShipping:  new Set(['shipped']),
  shipped:           new Set(['delivered']),
  delivered:         new Set(),
  cancelled:         new Set(),
};

const normalizeShipmentStage = (stage: string) => {
  if (stage === 'readyForPackaging' || stage === 'inPackaging') return 'readyForShipping';
  return stage;
};

const stableManufacturingItemId = (orderId: string, rawOrderId: string, lineItemId: string, quantityIndex: number) => {
  const rawLineItemId = normalizeText(lineItemId).replace(/^gid:\/\/shopify\/LineItem\//, '');
  const rawId = rawLineItemId || `${orderId}-${quantityIndex + 1}`;
  return `MI-SH-${rawOrderId || orderId.replace(/^O-/, '')}-${rawId}-${quantityIndex + 1}`;
};

const getRawLineItems = (order: any) => {
  const raw = getRawObject(order);
  if (Array.isArray(raw.lineItems)) return raw.lineItems;
  if (Array.isArray(raw.items)) return raw.items;
  if (Array.isArray(raw.line_items)) return raw.line_items;
  if (Array.isArray(raw.lineItems?.nodes)) return raw.lineItems.nodes;
  if (Array.isArray(raw.line_items?.nodes)) return raw.line_items.nodes;
  return [];
};

const buildOrderItemRowsFromRawOrder = (order: any) => {
  const orderId = normalizeText(order?.id);
  if (!orderId) return [];
  const raw = getRawObject(order);
  const rawOrderId = normalizeText(order?.shopify_order_id || raw.id).replace(/^gid:\/\/shopify\/Order\//, '');
  const orderNumber = normalizeText(order?.order_number || raw.name) || `#${rawOrderId || orderId}`;
  const createdAt = normalizeText(order?.created_at || raw.createdAt) || new Date().toISOString();
  const dueDate = normalizeText(order?.due_date).slice(0, 10) || createdAt.slice(0, 10) || null;
  const status = normalizeText(order?.status) || previewOrderStatus(raw);
  const lineItems = getRawLineItems(order);
  const lineItemsSubtotal = lineItems.reduce((sum: number, item: any) => {
    const qty = Math.max(1, Number(item?.quantity || 1));
    return sum + (previewLineItemLinePrice(item) || (previewLineItemUnitPrice(item) * qty));
  }, 0);
  const orderValue = previewMoney(order?.order_value, raw.orderValue, raw.totalPriceSet?.shopMoney?.amount, raw.totalPrice) || lineItemsSubtotal;
  const orderPriceRatio = orderValue > 0 && lineItemsSubtotal > 0 ? Math.min(1, orderValue / lineItemsSubtotal) : 1;
  const rows: Record<string, any>[] = [];

  lineItems.forEach((lineItem: any, lineIndex: number) => {
    const quantity = Math.max(1, Number(lineItem?.quantity || 1));
    const productCode = extractCatalogCode(lineItem?.sku) || extractCatalogCode(lineItem?.title);
    const productionPieces = splitProductionPiecesForCatalogCode(productCode || lineItem?.sku);
    const productionCodes = productionCodesForCatalogCode(productCode || normalizeText(lineItem?.sku));
    const pieceCount = Math.max(1, productionPieces.length);
    for (let qtyIndex = 0; qtyIndex < quantity; qtyIndex += 1) {
      for (let pieceIndex = 0; pieceIndex < pieceCount; pieceIndex += 1) {
        const piece = productionPieces[pieceIndex] || productionPieces[0];
        const pieceCode = piece?.childSku || productCode || normalizeText(lineItem?.sku) || null;
        const displaySku = piece?.displaySku || pieceCode;
        const rawLineItemId = normalizeText(lineItem?.id).replace(/^gid:\/\/shopify\/LineItem\//, '') || `${orderId}-${lineIndex + 1}`;
        const stableItemId = stableManufacturingItemId(orderId, rawOrderId, rawLineItemId, (qtyIndex * pieceCount) + pieceIndex);
        const sourceLinePrice = previewLineItemLinePrice(lineItem) || (previewLineItemUnitPrice(lineItem) * quantity);
        const allocatedLinePrice = sourceLinePrice * orderPriceRatio;
        const unitPrice = Number((allocatedLinePrice / quantity).toFixed(2)) || previewLineItemUnitPrice(lineItem);
        const linePrice = quantity > 1 ? unitPrice : Number(allocatedLinePrice.toFixed(2));
        const productName = normalizeText(lineItem?.title) || 'Shopify Item';
        // Wage category comes from the Shopify product type ONLY (never SKU/name).
        // canonicalProductType folds messy casing into a stable key and returns
        // '__misc__' only when Shopify genuinely has no product type for the item.
        const shopifyProductType = normalizeText(lineItem?.productType || lineItem?.product_type);
        const inferredProductType = canonicalProductType(shopifyProductType);

        rows.push({
          id: stableItemId,
          order_id: orderId,
          order_number: orderNumber,
          product_name: productName,
          product_type: inferredProductType,
          product_code: productCode || null,
          production_codes: productionCodes,
          sku: pieceCode || normalizeText(lineItem?.sku) || null,
          size: normalizeSize(lineItem?.variantTitle || lineItem?.variant?.title),
          quantity: 1,
          unit_price: unitPrice,
          line_price: linePrice,
          image_url: normalizeText(lineItem?.imageUrl) || null,
          variant_id: normalizeText(lineItem?.variantId).replace(/^gid:\/\/shopify\/ProductVariant\//, '') || null,
          barcode: `${orderId}-${stableItemId}`,
          workflow_status: status,
          inventory_status: null,
          inventory_used: null,
          inventory_quantity_used: 0,
          item_notes: null,
          created_at: createdAt,
          due_date: dueDate,
          raw: mergeRaw(lineItem, {
            productType: inferredProductType,
            // Original, un-canonicalized Shopify product type — surfaced as the wage
            // category label so admins see exactly what Shopify sent (e.g. "KURTASET").
            shopifyProductType: shopifyProductType || undefined,
            displaySku,
            parentSku: productCode || piece?.sourceSku || undefined,
            childSku: pieceCode || undefined,
            splitPieceIndex: piece ? piece.pieceIndex + 1 : 1,
            splitPieceCount: piece?.pieceCount || 1,
          }),
        });
      }
    }
  });

  return rows;
};

const ensureOrderItemsFromRawOrder = async (order: any) => {
  if (!supabase) return [] as Record<string, any>[];
  const orderId = normalizeText(order?.id);
  if (!orderId) return [];
  const generatedRows = buildOrderItemRowsFromRawOrder(order);
  if (!generatedRows.length) return [];
  await safeUpsert('indubindu_order_items', generatedRows, 'id');
  return generatedRows;
};

const orderStatusForCounts = (order: Order) => {
  const status = normalizeText(order.status).toLowerCase();
  const fulfillment = normalizeText(order.fulfillmentStatus).toLowerCase();
  if (status === 'cancelled' || order.cancelledAt) return 'cancelled';
  if (status === 'delivered' || fulfillment === 'fulfilled') return 'delivered';
  return status || 'unknown';
};

const TERMINAL_SYNC_STATUSES = new Set(['cancelled', 'shipped', 'delivered']);
const LOCAL_MANUFACTURING_STAGES = [
  'confirmed',
  'readyForQc',
  'readyForCutting',
  'inCutting',
  'readyForStitching',
  'inStitching',
  'readyForRework',
  'inRework',
  'rework',
  'readyForHandwork',
  'inHandwork',
  'readyForPackaging',
  'inPackaging',
  'readyForShipping',
];
const ORDER_STATUS_FROM_ITEM_STAGES = new Set(LOCAL_MANUFACTURING_STAGES.filter((stage) => stage !== 'confirmed'));
const READY_TO_SHIP_ITEM_STAGES = new Set(['readyForShipping', 'shipped', 'delivered']);
const ITEM_PROGRESS_ORDER_STATUS_GUARD = new Set(['confirmed', 'inManufacturing', 'readyForShipping', 'readyForPackaging']);
const LOCAL_WORKFLOW_FIELDS = [
  'workflow_status',
  'inventory_status',
  'inventory_used',
  'inventory_quantity_used',
  'item_notes',
] as const;

const shouldPreserveLocalWorkflow = (existingStatus: unknown, incomingStatus: unknown) => {
  const existing = normalizeText(existingStatus);
  const incoming = normalizeText(incomingStatus);
  const existingKey = existing.toLowerCase();
  const incomingKey = incoming.toLowerCase();
  return existing
    && existing !== 'pendingConfirmation'
    && !TERMINAL_SYNC_STATUSES.has(existingKey)
    && !TERMINAL_SYNC_STATUSES.has(incomingKey);
};

const selectRowsByIds = async (table: string, ids: string[], columns: string) => {
  if (!supabase || !ids.length) return [];
  const rows: any[] = [];
  for (const idChunk of chunk(ids, 100)) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        const { data, error } = await supabase
          .from(table)
          .select(columns)
          .in('id', idChunk);
        if (!error) {
          rows.push(...(data || []));
          break;
        }
        if (okTableMissing(error)) return [];
        if (isTransientNetworkError(error) && attempt < 4) {
          await sleep(500 * (attempt + 1));
          continue;
        }
        throw new Error(error.message);
      } catch (error) {
        if (isTransientNetworkError(error) && attempt < 4) {
          await sleep(500 * (attempt + 1));
          continue;
        }
        throw error;
      }
    }
  }
  return rows;
};

const reconcileOrderStatusAfterItemProgress = async (orderIds: string[], timestamp = new Date().toISOString()) => {
  getSupabase();
  if (!supabase) return;
  const ids = Array.from(new Set(orderIds.map(normalizeText).filter(Boolean)));
  if (!ids.length) return;

  for (const idChunk of chunk(ids, 100)) {
    const [ordersResult, itemsResult] = await Promise.all([
      supabase
        .from('indubindu_orders')
        .select('id, status')
        .in('id', idChunk),
      supabase
        .from('indubindu_order_items')
        .select('order_id, workflow_status')
        .in('order_id', idChunk),
    ]);
    if (ordersResult.error && !okTableMissing(ordersResult.error)) throw new Error(ordersResult.error.message);
    if (itemsResult.error && !okTableMissing(itemsResult.error)) throw new Error(itemsResult.error.message);

    const stagesByOrder = new Map<string, string[]>();
    (itemsResult.data || []).forEach((item: any) => {
      const orderId = normalizeText(item.order_id);
      if (!orderId) return;
      const stage = normalizeShipmentStage(normalizeText(item.workflow_status) || 'confirmed');
      // Removed/replaced items are out of production — ignore them so the order can still advance to
      // readyForShipping/delivered on the strength of its remaining live items. (noFabric is kept: an
      // unresolved no-fabric item legitimately blocks the order from shipping until it is handled.)
      if (stage === 'removed') return;
      const bucket = stagesByOrder.get(orderId) || [];
      bucket.push(stage);
      stagesByOrder.set(orderId, bucket);
    });

    for (const order of ordersResult.data || []) {
      const orderId = normalizeText(order.id);
      const currentStatus = normalizeText(order.status);
      if (!orderId || !ITEM_PROGRESS_ORDER_STATUS_GUARD.has(currentStatus)) continue;

      const stages = stagesByOrder.get(orderId) || [];
      if (!stages.length) continue;

      let nextStatus = currentStatus;
      const allReadyToShip = stages.every((stage) => READY_TO_SHIP_ITEM_STAGES.has(stage));
      const hasManufacturingProgress = stages.some((stage) => ORDER_STATUS_FROM_ITEM_STAGES.has(stage));
      if (allReadyToShip) {
        nextStatus = 'readyForShipping';
      } else if (hasManufacturingProgress) {
        nextStatus = 'inManufacturing';
      } else if (currentStatus === 'inManufacturing') {
        nextStatus = 'confirmed';
      }

      if (nextStatus === currentStatus) continue;
      const { error } = await supabase
        .from('indubindu_orders')
        .update({ status: nextStatus, updated_at: timestamp })
        .eq('id', orderId);
      if (error && !okTableMissing(error)) throw new Error(error.message);
    }
  }
};

const mergeOrderRowsForShopifySync = async (orders: Record<string, any>[]) => {
  if (!supabase || !orders.length) return orders;
  const ids = orders.map((order) => normalizeText(order.id)).filter(Boolean);
  const existingById = new Map<string, any>();
  const existingRows = await selectRowsByIds('indubindu_orders', ids, 'id, status, updated_at');
  existingRows.forEach((row: any) => existingById.set(normalizeText(row.id), row));

  return orders.map((order) => {
    const existing = existingById.get(normalizeText(order.id));
    if (!existing) return order;
    if (!shouldPreserveLocalWorkflow(existing.status, order.status)) return order;
    return {
      ...order,
      status: existing.status,
      updated_at: existing.updated_at || order.updated_at,
    };
  });
};

const mergeItemRowsForShopifySync = async (items: Record<string, any>[]) => {
  if (!supabase || !items.length) return items;
  const legacyIdForItem = (id: unknown) => {
    const token = normalizeText(id);
    const match = token.match(/^MI-SH-(\d+)-(\d+)-(\d+)$/);
    return match ? `O-${match[1]}-${match[2]}-${match[3]}` : '';
  };
  const ids = Array.from(new Set(items.flatMap((item) => {
    const id = normalizeText(item.id);
    const legacyId = legacyIdForItem(id);
    return [id, legacyId].filter(Boolean);
  })));
  const existingById = new Map<string, any>();
  const existingRows = await selectRowsByIds(
    'indubindu_order_items',
    ids,
    'id, workflow_status, inventory_status, inventory_used, inventory_quantity_used, item_notes, raw'
  );
  existingRows.forEach((row: any) => existingById.set(normalizeText(row.id), row));

  return items.map((item) => {
    const itemId = normalizeText(item.id);
    const existing = existingById.get(itemId) || existingById.get(legacyIdForItem(itemId));
    if (!existing || !shouldPreserveLocalWorkflow(existing.workflow_status, item.workflow_status)) return item;
    const next: Record<string, any> = {
      ...item,
      raw: mergeRaw(existing.raw || {}, item.raw),
    };
    LOCAL_WORKFLOW_FIELDS.forEach((field) => {
      next[field] = existing[field];
    });
    return next;
  });
};

const okTableMissing = (error: any) => {
  const message = String(error?.message || '');
  return error?.code === '42P01' || /does not exist|schema cache/i.test(message);
};

const isTransientNetworkError = (error: any) => {
  const message = String(error?.message || '').toLowerCase();
  return (
    message.includes('fetch failed')
    || message.includes('network')
    || message.includes('econnreset')
    || message.includes('etimedout')
    || message.includes('socket hang up')
    || message.includes('terminated')
  );
};

const isRetryableDbWriteError = (error: any) => {
  const message = String(error?.message || '').toLowerCase();
  return (
    error?.code === '57014'
    || error?.code === '40P01'
    || message.includes('statement timeout')
    || message.includes('deadlock detected')
    || isTransientNetworkError(error)
  );
};

const safeUpsert = async (table: string, rows: Record<string, any>[], onConflict: string) => {
  if (!supabase || rows.length === 0) return true;
  for (const part of chunk(rows)) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const { error } = await supabase.from(table).upsert(part, { onConflict });
      if (!error) break;
      if (okTableMissing(error)) return false;
      if (isRetryableDbWriteError(error) && attempt < 4) {
        await sleep(1000 * (attempt + 1));
        continue;
      }
      throw new Error(`${table} upsert failed: ${error.message}`);
    }
  }
  return true;
};

const safeInsertIgnore = async (table: string, rows: Record<string, any>[]) => {
  if (!supabase || rows.length === 0) return true;
  for (const row of rows) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const { error } = await supabase.from(table).insert(row);
      if (!error) break;
      if (okTableMissing(error)) return false;
      if (error.code === '23505') break;
      if (isTransientNetworkError(error) && attempt < 4) {
        await sleep(500 * (attempt + 1));
        continue;
      }
      throw new Error(`${table} insert failed: ${error.message}`);
    }
  }
  return true;
};

export async function syncNormalizedState(state: AppState, options?: { affectedOrderIds?: string[] }) {
  if (!supabase) return false;
  const now = new Date().toISOString();
  
  const affectedSet = options?.affectedOrderIds ? new Set(options.affectedOrderIds) : null;
  const ordersToProcess = affectedSet 
    ? (state.orders || []).filter(o => affectedSet.has(String(o.id || '')))
    : (state.orders || []);

  if (affectedSet && ordersToProcess.length === 0) {
    // If we only wanted specific orders and none matched, we still might need to update customer stats
    // but for background syncs, skipping is usually fine unless customer data is critical.
    // However, to be safe, if it's a background sync, we might just return early.
    // Let's proceed but only with these orders.
  }

  const customers = new Map<string, any>();
  // Note: Customer stats usually need the full state to be accurate.
  // If we are doing a partial sync, we might skip customer aggregation or use a more clever approach.
  // For now, let's only aggregate customers if we are doing a full sync (no affectedOrderIds).
  if (!affectedSet) {
    for (const order of state.orders) {
      const id = orderCustomerId(order);
      const existing = customers.get(id) || {
        id,
        name: normalizeText(order.customer),
        email: normalizeEmail(order.customerEmail) || null,
        phone: normalizeText(order.phone) || null,
        phone_digits: digits(order.phone).slice(-10) || null,
        total_orders: 0,
        delivered_orders: 0,
        cancelled_orders: 0,
        rto_orders: 0,
        total_spent: 0,
        last_order_at: null,
        updated_at: now,
      };
      const createdAt = normalizeText(order.createdAt);
      existing.total_orders += 1;
      existing.total_spent += Number(order.orderValue || 0);
      if (!existing.last_order_at || Date.parse(createdAt) > Date.parse(existing.last_order_at)) existing.last_order_at = createdAt || null;
      const countStatus = orderStatusForCounts(order);
      if (countStatus === 'delivered') existing.delivered_orders += 1;
      if (countStatus === 'cancelled') {
        existing.cancelled_orders += 1;
        existing.rto_orders += 1;
      }
      customers.set(id, existing);
    }
  }

  const orders = ordersToProcess.map((order) => ({
    id: order.id,
    shopify_order_id: normalizeText(order.shopifyOrderId) || null,
    order_number: order.orderNumber,
    customer_id: orderCustomerId(order),
    customer_name: normalizeText(order.customer),
    customer_email: normalizeEmail(order.customerEmail) || null,
    customer_phone: normalizeText(order.phone) || null,
    customer_phone_digits: digits(order.phone).slice(-10) || null,
    status: order.status,
    fulfillment_status: normalizeText(order.fulfillmentStatus) || null,
    payment_type: order.paymentType,
    financial_status: normalizeText(order.financialStatus) || null,
    order_value: Number(order.orderValue || 0),
    total_items: Math.max(0, Number(order.totalItems || 0)),
    order_notes: normalizeText(order.orderNotes || order.customerNote) || null,
    address: normalizeText(order.address) || null,
    pincode: normalizeText(order.pincode) || null,
    shipping_method: normalizeText(order.shippingMethod) || null,
    awb_number: normalizeText(order.awbNumber) || null,
    created_at: normalizeText(order.createdAt) || now,
    updated_at: normalizeText(order.updatedAt) || now,
    due_date: normalizeText(order.dueDate).slice(0, 10) || null,
    raw: order,
  }));

  const items = (state.items || [])
    .filter(item => !affectedSet || affectedSet.has(String(item.orderId || '')))
    .map((item) => {
      const sourceSku = normalizeText(item.parentSku || item.displaySku || item.sku);
      const productCode = extractCatalogCode(sourceSku) || extractCatalogCode(item.productName);
      const rawPatch = {
        displaySku: item.displaySku || normalizeText(item.sku) || productCode || undefined,
        parentSku: item.parentSku || productCode || undefined,
        childSku: item.childSku || normalizeText(item.sku) || undefined,
      };
      return {
        id: item.id,
        order_id: item.orderId,
        order_number: item.orderNumber,
        product_name: normalizeText(item.productName),
        product_code: productCode || null,
        production_codes: productionCodesForCatalogCode(productCode),
        sku: normalizeText(item.sku) || null,
        size: normalizeSize(item.size),
        quantity: Math.max(1, Number(item.quantity || 1)),
        unit_price: Number(item.unitPrice || 0),
        line_price: Number(item.linePrice || 0),
        image_url: normalizeText(item.productImage) || null,
        variant_id: normalizeText(item.variantId) || null,
        barcode: normalizeText(item.barcode) || null,
        workflow_status: item.currentStage || item.workflowStatus || 'pendingConfirmation',
        inventory_status: item.inventoryStatus || null,
        inventory_used: typeof item.inventoryUsed === 'boolean' ? item.inventoryUsed : null,
        inventory_quantity_used: Math.max(0, Number(item.inventoryQuantityUsed || 0)),
        item_notes: normalizeText(item.itemNotes) || null,
        created_at: normalizeText(item.createdAt) || now,
        due_date: normalizeText(item.dueDate).slice(0, 10) || null,
        raw: mergeRaw(item, rawPatch),
      };
    });

  const inventoryByProduct = new Map<string, ReadyInventory[]>();
  for (const row of state.inventory) {
    const productCode = productCodeForInventory(row);
    if (!productCode) continue;
    const bucket = inventoryByProduct.get(productCode) || [];
    bucket.push(row);
    inventoryByProduct.set(productCode, bucket);
  }

  const products: Record<string, any>[] = [];
  const variants: Record<string, any>[] = [];
  for (const [productCode, rows] of inventoryByProduct.entries()) {
    const seed = rows[0];
    const hasSize = rows.some((row) => STANDARD_SIZES.includes(normalizeSize(row.size)));
    const isSized = hasSize || shouldUseSizedInventory({ title: seed.productTitle, product_type: seed.productType });
    const sizeList = isSized ? STANDARD_SIZES : ['NA'];
    const qtyBySize = new Map(rows.map((row) => [normalizeSize(row.size), row]));
    const total = sizeList.reduce((sum, size) => sum + Math.max(0, Number(qtyBySize.get(size)?.quantity || 0)), 0);
    const productId = normalizeText(seed.productId) || productCode;
    products.push({
      id: productId,
      product_code: productCode,
      title: normalizeText(seed.productTitle) || productCode,
      handle: normalizeText(seed.productHandle) || null,
      image_url: normalizeText(seed.imageUrl) || null,
      online_store_url: normalizeText(seed.onlineStoreUrl) || null,
      // Canonical wage-category key so inventory product types match order_items
      // and feed the same auto-discovered wage sections. Null when Shopify has none.
      product_type: normalizeText(seed.productType) ? canonicalProductType(seed.productType) : null,
      vendor: normalizeText(seed.productVendor) || null,
      total_quantity: total,
      is_sized: isSized,
      updated_at: now,
    });
    for (const size of sizeList) {
      const existing = qtyBySize.get(size);
      variants.push({
        id: `${productId}-${size}`,
        product_id: productId,
        product_code: productCode,
        size,
        quantity: Math.max(0, Number(existing?.quantity || 0)),
        source: normalizeText(existing?.source) || 'manual',
        is_manual_quantity: !!existing?.isManualQuantity,
        updated_at: now,
      });
    }
  }

  const users = state.users.map((user) => ({
    id: Number(user.id),
    name: normalizeText(user.name),
    role: user.role,
    phone: normalizeText(user.phone) || null,
    email: normalizeEmail(user.email) || null,
    employee_id: normalizeText(user.employeeId) || null,
    is_active: user.isActive !== false,
    updated_at: now,
  }));

  const comments = state.orders.flatMap((order) => (order.timelineComments || []).map((comment) => ({
    id: comment.id,
    order_id: order.id,
    author_id: normalizeText(comment.authorId) || null,
    author_name: normalizeText(comment.authorName),
    author_role: normalizeText(comment.authorRole) || null,
    message: normalizeText(comment.message),
    created_at: normalizeText(comment.createdAt) || now,
  }))).filter((comment) => comment.message);

  const syncedCustomers = await safeInsertIgnore('indubindu_customers', Array.from(customers.values()));
  if (!syncedCustomers) return false;
  const mergedOrders = await mergeOrderRowsForShopifySync(orders);
  const mergedItems = await mergeItemRowsForShopifySync(items);
  await safeUpsert('indubindu_orders', mergedOrders, 'id');
  await safeUpsert('indubindu_order_items', mergedItems, 'id');
  await safeUpsert('indubindu_inventory_products', products, 'id');
  await safeUpsert('indubindu_timeline_comments', comments, 'id');
  return true;
}

export async function syncShopifyPreviewPayloadToNormalized(previewPayload: any) {
  if (!supabase) return false;
  const ordersRaw = Array.isArray(previewPayload?.orders) ? previewPayload.orders : [];
  if (!ordersRaw.length) return true;
  const now = new Date().toISOString();
  const customers = new Map<string, any>();
  const orders: Record<string, any>[] = [];
  const items: Record<string, any>[] = [];
  // catalog code -> Shopify product gid, for the order-driven fabric-requirement backfill (below).
  const productCandidates = new Map<string, string>();

  ordersRaw.forEach((order: any, orderIndex: number) => {
    const rawId = normalizeText(order?.id).replace(/^gid:\/\/shopify\/Order\//, '');
    const orderId = normalizeShopifyOrderId(order?.id, `O-shopify-history-${orderIndex + 1}`);
    const lineItems = Array.isArray(order?.lineItems) ? order.lineItems
      : Array.isArray(order?.items) ? order.items
      : [];
    const customerName = normalizeText(
      order?.customer?.displayName
      || order?.customer?.name
      || order?.shippingAddress?.name
      || order?.billingAddress?.name
    );
    const customerEmail = normalizeEmail(order?.customer?.email || order?.email) || null;
    const customerPhone = normalizeText(order?.customer?.phone || order?.shippingAddress?.phone || order?.phone) || null;
    const customerPhoneDigits = digits(customerPhone).slice(-10) || null;
    const customerId = previewCustomerId(order);
    const createdAt = normalizeText(order?.createdAt) || now;
    const status = previewOrderStatus(order);
    const totalItems = lineItems.reduce((sum: number, item: any) => sum + Math.max(1, Number(item?.quantity || 1)), 0);
    const orderValue = previewMoney(
      order?.orderValue,
      order?.order_value,
      order?.currentTotalPriceSet?.shopMoney?.amount,
      order?.totalPriceSet?.shopMoney?.amount,
      order?.totalPrice,
      order?.total_price,
      order?.current_total_price,
      lineItems.reduce((sum: number, item: any) => {
        const qty = Math.max(1, Number(item?.quantity || 1));
        const linePrice = previewLineItemLinePrice(item) || (previewLineItemUnitPrice(item) * qty);
        return sum + linePrice;
      }, 0)
    );
    const lineItemsSubtotal = lineItems.reduce((sum: number, item: any) => {
      const qty = Math.max(1, Number(item?.quantity || 1));
      return sum + (previewLineItemLinePrice(item) || (previewLineItemUnitPrice(item) * qty));
    }, 0);
    const orderPriceRatio = orderValue > 0 && lineItemsSubtotal > 0
      ? Math.min(1, orderValue / lineItemsSubtotal)
      : 1;

    const customer = customers.get(customerId) || {
      id: customerId,
      name: customerName,
      email: customerEmail,
      phone: customerPhone,
      phone_digits: customerPhoneDigits,
      total_orders: 0,
      delivered_orders: 0,
      cancelled_orders: 0,
      rto_orders: 0,
      total_spent: 0,
      last_order_at: null,
      updated_at: now,
    };
    customer.total_orders += 1;
    customer.total_spent += orderValue;
    if (!customer.last_order_at || Date.parse(createdAt) > Date.parse(customer.last_order_at)) customer.last_order_at = createdAt;
    if (status === 'delivered') customer.delivered_orders += 1;
    if (status === 'cancelled') {
      customer.cancelled_orders += 1;
      customer.rto_orders += 1;
    }
    customers.set(customerId, customer);

    orders.push({
      id: orderId,
      shopify_order_id: rawId || null,
      order_number: normalizeText(order?.name) || `#${rawId || orderIndex + 1}`,
      customer_id: customerId,
      customer_name: customerName,
      customer_email: customerEmail,
      customer_phone: customerPhone,
      customer_phone_digits: customerPhoneDigits,
      status,
      fulfillment_status: normalizeText(order?.displayFulfillmentStatus || order?.fulfillmentStatus) || null,
      payment_type: previewPaymentType(order),
      financial_status: normalizeText(order?.financialStatus || order?.displayFinancialStatus) || null,
      order_value: orderValue,
      total_items: totalItems,
      order_notes: normalizeText(order?.note) || null,
      address: normalizeText([
        order?.shippingAddress?.address1,
        order?.shippingAddress?.address2,
        order?.shippingAddress?.city,
        order?.shippingAddress?.province,
        order?.shippingAddress?.zip,
        order?.shippingAddress?.country,
      ].filter(Boolean).join(', ')) || null,
      pincode: normalizeText(order?.shippingAddress?.zip) || null,
      shipping_method: normalizeText(order?.shippingLine?.title || order?.shippingLines?.[0]?.title) || 'Shopify',
      awb_number: null,
      created_at: createdAt,
      updated_at: now,
      due_date: createdAt.slice(0, 10) || null,
      raw: order,
    });

    lineItems.forEach((lineItem: any, lineIndex: number) => {
      const quantity = Math.max(1, Number(lineItem?.quantity || 1));
      const productCode = extractCatalogCode(lineItem?.sku) || extractCatalogCode(lineItem?.title);
      const productGid = normalizeText(lineItem?.productId);
      if (productCode) {
        const existing = productCandidates.get(productCode);
        // Record the code even without a gid (SKU-search fallback handles it); prefer a gid if found.
        if (existing === undefined || (!existing && productGid)) productCandidates.set(productCode, productGid);
      }
      const productionPieces = splitProductionPiecesForCatalogCode(productCode || lineItem?.sku);
      const productionCodes = productionPieces.map(piece => piece.displaySku);
      const pieceCount = Math.max(1, productionPieces.length);
      const totalPieces = quantity * pieceCount;
      for (let qtyIndex = 0; qtyIndex < quantity; qtyIndex += 1) {
        for (let pieceIndex = 0; pieceIndex < pieceCount; pieceIndex += 1) {
        const piece = productionPieces[pieceIndex] || splitProductionPiecesForCatalogCode(productCode || lineItem?.sku)[0];
        const pieceCode = piece?.childSku || productCode || normalizeText(lineItem?.sku) || null;
        const displaySku = piece?.displaySku || pieceCode;
        const itemId = normalizeText(lineItem?.id).replace(/^gid:\/\/shopify\/LineItem\//, '') || `${orderId}-${lineIndex + 1}`;
        const stableItemId = stableManufacturingItemId(orderId, rawId, itemId, (qtyIndex * pieceCount) + pieceIndex);
        const sourceLinePrice = previewLineItemLinePrice(lineItem) || (previewLineItemUnitPrice(lineItem) * quantity);
        const allocatedLinePrice = sourceLinePrice * orderPriceRatio;
        const unitPrice = Number((allocatedLinePrice / quantity).toFixed(2)) || previewLineItemUnitPrice(lineItem);
        const linePrice = quantity > 1 ? unitPrice : Number(allocatedLinePrice.toFixed(2));
        // Wage category from the Shopify product type ONLY (see productType.ts).
        const rawShopifyProductType = normalizeText(lineItem?.productType || lineItem?.product_type);
        const resolvedProductType = canonicalProductType(rawShopifyProductType);
        items.push({
          id: stableItemId,
          order_id: orderId,
          order_number: normalizeText(order?.name) || `#${rawId || orderIndex + 1}`,
          product_name: normalizeText(lineItem?.title) || 'Shopify Item',
          product_type: resolvedProductType,
          product_code: productCode || null,
          production_codes: productionCodesForCatalogCode(productCode || pieceCode),
          sku: pieceCode || normalizeText(lineItem?.sku) || null,
          size: normalizeSize(lineItem?.variantTitle || lineItem?.variant?.title),
          quantity: 1,
          unit_price: unitPrice,
          line_price: linePrice,
          image_url: normalizeText(lineItem?.imageUrl) || null,
          variant_id: normalizeText(lineItem?.variantId).replace(/^gid:\/\/shopify\/ProductVariant\//, '') || null,
          barcode: `${orderId}-${stableItemId}`,
          workflow_status: status,
          inventory_status: null,
          inventory_used: null,
          inventory_quantity_used: 0,
          item_notes: null,
          created_at: createdAt,
          due_date: createdAt.slice(0, 10) || null,
          raw: mergeRaw(lineItem, {
            productType: resolvedProductType,
            shopifyProductType: rawShopifyProductType || undefined,
            displaySku,
            parentSku: productCode || piece?.sourceSku || undefined,
            childSku: pieceCode || undefined,
            splitPieceIndex: piece ? piece.pieceIndex + 1 : 1,
            splitPieceCount: piece?.pieceCount || 1,
          }),
        });
        }
      }
    });
  });

  const syncedCustomers = await safeUpsert('indubindu_customers', Array.from(customers.values()), 'id');
  if (!syncedCustomers) return false;
  const mergedOrders = await mergeOrderRowsForShopifySync(orders);
  const mergedItems = await mergeItemRowsForShopifySync(items);
  await safeUpsert('indubindu_orders', mergedOrders, 'id');
  await safeUpsert('indubindu_order_items', mergedItems, 'id');
  await refreshRecentOrderSearchIndex(mergedOrders.map((order) => normalizeText(order.id)));
  // Order-driven fabric-requirement backfill: for products newly seen in this sync, pull their
  // `manufacturing.fabric_requirements` metafield and record it (auto-creating any unknown fabric).
  // Fully isolated + best-effort — it runs AFTER all order/item writes and can never throw, so it
  // cannot affect order ingestion or any existing behaviour.
  await syncFabricRequirementsForProducts(productCandidates).catch(() => undefined);
  await notifyDashboardRefresh('shopify-sync');
  return true;
}

export async function recomputeCustomerSummariesFromOrders() {
  if (!supabase) return false;

  const allOrders: any[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabase
      .from('indubindu_orders')
      .select('customer_id, customer_name, customer_email, customer_phone, customer_phone_digits, status, fulfillment_status, order_value, created_at')
      .range(from, from + pageSize - 1)
      .order('created_at', { ascending: true });

    if (error) {
      if (okTableMissing(error)) return false;
      throw new Error(error.message);
    }

    const rows = data || [];
    allOrders.push(...rows);
    if (rows.length < pageSize) break;
    from += pageSize;
  }

  const now = new Date().toISOString();
  const summaries = new Map<string, any>();

  for (const order of allOrders) {
    const customerId = normalizeText(order.customer_id);
    if (!customerId) continue;
    const entry = summaries.get(customerId) || {
      id: customerId,
      name: normalizeText(order.customer_name),
      email: normalizeEmail(order.customer_email) || null,
      phone: normalizeText(order.customer_phone) || null,
      phone_digits: normalizeText(order.customer_phone_digits) || null,
      total_orders: 0,
      delivered_orders: 0,
      cancelled_orders: 0,
      rto_orders: 0,
      total_spent: 0,
      last_order_at: null,
      updated_at: now,
    };

    entry.total_orders += 1;
    entry.total_spent += Number(order.order_value || 0);
    const createdAt = normalizeText(order.created_at);
    if (!entry.last_order_at || Date.parse(createdAt) > Date.parse(entry.last_order_at)) entry.last_order_at = createdAt || null;

    const fulfillment = normalizeText(order.fulfillment_status).toLowerCase();
    const status = normalizeText(order.status).toLowerCase();
    if (status === 'cancelled') {
      entry.cancelled_orders += 1;
      entry.rto_orders += 1;
    } else if (status === 'delivered' || fulfillment === 'fulfilled') {
      entry.delivered_orders += 1;
    }

    summaries.set(customerId, entry);
  }

  const ok = await safeUpsert('indubindu_customers', Array.from(summaries.values()), 'id');
  return ok;
}

export async function getCustomerHistoryFromDb(customerKey: string, options?: { page?: number; pageSize?: number }) {
  if (!supabase) return null;
  const token = normalizeText(customerKey);
  const email = token.match(/[^\s,|]+@[^\s,|]+/)?.[0]?.toLowerCase() || '';
  const phone = digits(token).slice(-10);
  const name = token
    .replace(/[^\s,|]+@[^\s,|]+/g, ' ')
    .replace(/\d+/g, ' ')
    .split(/[\s|,]+/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 3)
    .join(' ');

  const page = Math.max(1, Math.floor(Number(options?.page || 1)));
  const pageSize = Math.max(1, Math.min(100, Math.floor(Number(options?.pageSize || 20))));
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let query = supabase.from('indubindu_customers').select('*').limit(1);
  if (email) query = query.eq('email', email);
  else if (phone.length >= 8) query = query.eq('phone_digits', phone);
  else if (name) query = query.ilike('name', `%${name}%`);
  else return null;

  const { data: customer, error } = await query.maybeSingle();
  if (error) {
    if (okTableMissing(error)) return null;
    throw new Error(error.message);
  }
  const orderMatchFilters: string[] = [];
  const customerIds = new Set<string>();
  if (customer?.id) customerIds.add(normalizeText(customer.id));
  if (email) {
    orderMatchFilters.push(`customer_email.eq.${email}`);
    customerIds.add(`email:${email}`);
  }
  if (phone.length >= 8) {
    orderMatchFilters.push(`customer_phone_digits.eq.${phone}`);
    customerIds.add(`phone:${phone}`);
  }
  if (name) {
    orderMatchFilters.push(`customer_name.ilike.%${name}%`);
  }
  customerIds.forEach((id) => {
    if (id) orderMatchFilters.push(`customer_id.eq.${id}`);
  });
  if (!orderMatchFilters.length) return null;

  const baseOrderSelect = 'id, order_number, created_at, status, fulfillment_status, order_value, total_items, customer_name, customer_email, customer_phone, customer_phone_digits, customer_id, payment_type';
  const { data: allOrders, error: allOrdersError, count } = await supabase
    .from('indubindu_orders')
    .select(baseOrderSelect, { count: 'exact' })
    .or(orderMatchFilters.join(','))
    .order('created_at', { ascending: false })
    .range(from, to);
  if (allOrdersError) throw new Error(allOrdersError.message);

  const { data: allMatchedOrders, error: matchedOrdersError } = await supabase
    .from('indubindu_orders')
    .select(baseOrderSelect)
    .or(orderMatchFilters.join(','))
    .order('created_at', { ascending: false });
  if (matchedOrdersError) throw new Error(matchedOrdersError.message);

  const orders = allOrders || [];
  const matchedOrders = allMatchedOrders || [];
  const totalOrders = Number(count ?? matchedOrders.length);
  const deliveredOrders = matchedOrders.filter((order: any) => {
    const status = normalizeText(order.status).toLowerCase();
    const fulfillment = normalizeText(order.fulfillment_status).toLowerCase();
    return status === 'delivered' || fulfillment === 'fulfilled';
  }).length;
  const cancelledOrders = matchedOrders.filter((order: any) => normalizeText(order.status).toLowerCase() === 'cancelled').length;

  const orderIds = (orders || []).map((order: any) => String(order.id || '')).filter(Boolean);
  const recentOrderIds = matchedOrders.slice(0, 25).map((order: any) => String(order.id || '')).filter(Boolean);
  let productNamesByOrderId = new Map<string, string[]>();
  let previousProducts: string[] = [];
  if (orderIds.length || recentOrderIds.length) {
    const { data: items, error: itemsError } = await supabase
      .from('indubindu_order_items')
      .select('order_id, product_name')
      .in('order_id', Array.from(new Set([...orderIds, ...recentOrderIds])));
    if (itemsError) throw new Error(itemsError.message);
    productNamesByOrderId = (items || []).reduce((map: Map<string, string[]>, item: any) => {
      const orderId = String(item.order_id || '');
      const bucket = map.get(orderId) || [];
      const productName = normalizeText(item.product_name);
      if (productName && !bucket.includes(productName)) bucket.push(productName);
      map.set(orderId, bucket);
      return map;
    }, new Map<string, string[]>());
    previousProducts = Array.from(new Set(
      (items || [])
        .map((item: any) => normalizeText(item.product_name))
        .filter(Boolean)
    )).slice(0, 8);
  }

  const orderRows = (orders || []).map((order: any) => ({
    id: String(order.id || ''),
    orderNumber: String(order.order_number || ''),
    createdAt: String(order.created_at || ''),
    status: String(order.status || ''),
    fulfillmentStatus: String(order.fulfillment_status || ''),
    orderValue: Number(order.order_value || 0),
    totalItems: Number(order.total_items || 0),
    productNames: productNamesByOrderId.get(String(order.id || '')) || [],
    paymentType: String(order.payment_type || ''),
  }));

  return {
    customer: {
      id: normalizeText(customer?.id) || normalizeText(matchedOrders[0]?.customer_id),
      name: normalizeText(customer?.name) || normalizeText(matchedOrders[0]?.customer_name),
      email: normalizeEmail(customer?.email) || normalizeEmail(matchedOrders[0]?.customer_email) || undefined,
      phone: normalizeText(customer?.phone) || normalizeText(matchedOrders[0]?.customer_phone) || undefined,
    },
    totalOrders,
    deliveredOrders,
    rtoOrders: cancelledOrders,
    cancelledOrders,
    totalSpent: matchedOrders.reduce((sum: number, order: any) => sum + Number(order.order_value || 0), 0),
    orders: orderRows,
    previousProducts,
    page,
    pageSize,
    pageCount: Math.max(1, Math.ceil(totalOrders / pageSize)),
    source: 'supabase',
  };
}

export async function getOrderDetailsFromDb(orderId: string) {
  if (!supabase) return null;
  const id = normalizeText(orderId);
  if (!id) return null;

  const order = await lookupOrderRow(id);
  if (!order) return null;
  const resolvedOrderId = normalizeText(order.id) || id;

  const { data: storedItems, error: itemsError } = await supabase
    .from('indubindu_order_items')
    .select('*')
    .eq('order_id', resolvedOrderId)
    .order('created_at', { ascending: true });
  if (itemsError) throw new Error(itemsError.message);

  let items = storedItems || [];
  if (!items.length) {
    items = await ensureOrderItemsFromRawOrder(order);
  }

  const { data: comments, error: commentsError } = await supabase
    .from('indubindu_timeline_comments')
    .select('*')
    .eq('order_id', resolvedOrderId)
    .order('created_at', { ascending: true });
  if (commentsError && !okTableMissing(commentsError)) throw new Error(commentsError.message);

  const fallbackUnitPrice = Math.max(0, Number(order.order_value || 0)) / Math.max(1, Number(order.total_items || (items || []).length || 0));

  const mappedItems = dedupeDbItems(items || []).map((item: any) => ({
    ...mapDbItem(item, resolvedOrderId, fallbackUnitPrice),
    orderNumber: normalizeText(item.order_number) || normalizeText(order.order_number),
    createdAt: normalizeText(item.created_at) || normalizeText(order.created_at),
    dueDate: normalizeText(item.due_date) || normalizeText(order.due_date),
  }));

  const rawObj = (order.raw && typeof order.raw === 'object' && !Array.isArray(order.raw)) ? (order.raw as Record<string, any>) : {};
  const trackingFallback = rawObj.fulfillments?.find((f: any) => f?.tracking_number || f?.trackingNumber)?.tracking_number 
    || rawObj.fulfillments?.find((f: any) => f?.tracking_number || f?.trackingNumber)?.trackingNumber 
    || undefined;
  const finalAwbNumber = normalizeText(order.awb_number) || trackingFallback || undefined;

  const orderStatus = normalizeText(order.status).toLowerCase();
  // Removed/replaced items behave as if they don't exist for fulfillment, so the order can still be
  // considered fully delivered when every NON-removed item is delivered.
  const liveItems = mappedItems.filter((item: any) => !item.removed && item.currentStage !== 'removed');
  const allItemsDelivered = liveItems.length > 0 && liveItems.every((item: any) => item.currentStage === 'delivered');
  const finalStatus = (orderStatus !== 'cancelled' && allItemsDelivered) ? 'delivered' : order.status;
  const finalFulfillment = (orderStatus !== 'cancelled' && allItemsDelivered) ? 'fulfilled' : (normalizeText(order.fulfillment_status) || undefined);

  return {
    order: {
      id: String(order.id || ''),
      shopifyOrderId: normalizeText(order.shopify_order_id) || undefined,
      orderNumber: normalizeText(order.order_number),
      customer: normalizeText(order.customer_name),
      phone: normalizeText(order.customer_phone) || undefined,
      customerEmail: normalizeEmail(order.customer_email) || undefined,
      address: getOrderAddress(order),
      pincode: getOrderPincode(order),
      paymentType: normalizeText(order.payment_type) as 'cod' | 'prepaid',
      financialStatus: normalizeText(order.financial_status) || undefined,
      fulfillmentStatus: finalFulfillment,
      orderValue: Number(order.order_value || 0),
      status: finalStatus as any,
      orderNotes: normalizeText(order.order_notes) || undefined,
      timelineComments: (comments || []).map((comment: any) => ({
        id: String(comment.id || ''),
        authorId: normalizeText(comment.author_id) || undefined,
        authorName: normalizeText(comment.author_name) || 'User',
        authorRole: normalizeText(comment.author_role) || undefined,
        message: normalizeText(comment.message),
        createdAt: normalizeText(comment.created_at) || new Date().toISOString(),
      })),
      totalItems: Math.max(0, Number(order.total_items || mappedItems.length)),
      createdAt: normalizeText(order.created_at) || new Date().toISOString(),
      updatedAt: normalizeText(order.updated_at) || normalizeText(order.created_at) || new Date().toISOString(),
      dueDate: normalizeText(order.due_date) || normalizeText(order.created_at).slice(0, 10),
      shippingMethod: normalizeText(order.shipping_method) || undefined,
      awbNumber: finalAwbNumber,
      cancelReason: normalizeText(rawObj.cancelReason) || undefined,
      cancelledAt: normalizeText(order.cancelled_at) || undefined,
      items: mappedItems,
    },
  };
}

export async function listOrdersPageFromDb(options?: {
  search?: string;
  searchLane?: 'recent' | 'older' | 'all';
  paymentType?: string;
  status?: string;
  fulfillmentStatus?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
}) {
  if (!supabase) return null;

  const search = escapePostgrestFilter(normalizeText(options?.search));
  const searchLane = ['recent', 'older', 'all'].includes(normalizeText(options?.searchLane))
    ? normalizeText(options?.searchLane) as 'recent' | 'older' | 'all'
    : 'all';
  const paymentType = normalizeText(options?.paymentType).toLowerCase();
  const status = normalizeText(options?.status);
  const fulfillmentStatus = normalizeText(options?.fulfillmentStatus);
  const dateFrom = normalizeText(options?.dateFrom);
  const dateTo = normalizeText(options?.dateTo);
  const effectiveDateFrom = dateFrom
    || (['cod', 'prepaid'].includes(paymentType) && status === 'pendingConfirmation'
      ? dashboardPendingConfirmationCutoffIso()
      : '');
  const page = Math.max(1, Number(options?.page || 1));
  const pageSize = Math.min(100, Math.max(1, Number(options?.pageSize || 50)));
  const recentSearchCutoffIso = recentOrderSearchCutoffIso();

  let matchingOrderIds: string[] | null = null;
  const orderNumberToken = search.replace(/^#/, '').trim();
  const isNumeric = /^\d+$/.test(orderNumberToken);
  const shouldUseEstimatedSearchPaging = !!search;
  if (search && searchLane === 'recent') {
    let recentQuery = supabase
      .from('indubindu_order_search_recent')
      .select('order_id, shopify_order_id, order_number, customer_name, customer_email, customer_phone, customer_phone_digits, payment_type, status, fulfillment_status, order_value, total_items, created_at')
      .order('created_at', { ascending: false });

    if (paymentType) recentQuery = recentQuery.eq('payment_type', paymentType);
    if (status) recentQuery = recentQuery.eq('status', status);
    if (fulfillmentStatus) recentQuery = recentQuery.eq('fulfillment_status', fulfillmentStatus);
    if (effectiveDateFrom) recentQuery = recentQuery.gte('created_at', effectiveDateFrom);
    if (dateTo) recentQuery = recentQuery.lte('created_at', dateTo);
    if (isNumeric) {
      const numericFilters = [`order_number.ilike.${orderNumberToken}%`];
      if (orderNumberToken.length >= 8) numericFilters.push(`shopify_order_id.ilike.${orderNumberToken}%`);
      if (orderNumberToken.length >= 4) numericFilters.push(`customer_phone_digits.ilike.%${orderNumberToken}%`);
      recentQuery = recentQuery.or(numericFilters.join(','));
    } else {
      recentQuery = recentQuery.or(`search_text.ilike.%${search}%,item_search_text.ilike.%${search}%`);
    }

    const from = (page - 1) * pageSize;
    const { data, error } = await recentQuery.range(from, from + pageSize);
    if (error) {
      if (okTableMissing(error)) return null;
      throw new Error(error.message);
    }
    const rawRows = data || [];
    const visibleRows = rawRows.slice(0, pageSize);
    const hasMore = rawRows.length > pageSize;
    return {
      orders: visibleRows.map((order: any) => ({
        id: String(order.order_id || ''),
        shopifyOrderId: normalizeText(order.shopify_order_id) || undefined,
        orderNumber: normalizeText(order.order_number),
        customer: normalizeText(order.customer_name),
        phone: normalizeText(order.customer_phone) || normalizeText(order.customer_phone_digits) || undefined,
        customerEmail: normalizeEmail(order.customer_email) || undefined,
        paymentType: normalizeText(order.payment_type),
        financialStatus: undefined,
        fulfillmentStatus: normalizeText(order.fulfillment_status) || undefined,
        orderValue: Number(order.order_value || 0),
        status: normalizeText(order.status),
        totalItems: Math.max(0, Number(order.total_items || 0)),
        createdAt: normalizeText(order.created_at) || undefined,
        items: [],
      })),
      total: from + visibleRows.length + (hasMore ? 1 : 0),
      page,
      pageSize,
      pageCount: hasMore ? page + 1 : Math.max(1, page),
    };
  }

  if (search && !isNumeric) {
    const { data: matchedItems, error: matchedItemsError } = await supabase
      .from('indubindu_order_items')
      .select('order_id')
      .or(`product_name.ilike.%${search}%,sku.ilike.%${search}%,barcode.ilike.%${search}%`)
      .limit(1000);
    if (matchedItemsError && !okTableMissing(matchedItemsError)) throw new Error(matchedItemsError.message);
    matchingOrderIds = Array.from(new Set((matchedItems || []).map((item: any) => normalizeText(item.order_id)).filter(Boolean))).slice(0, 100);
  }

  const applyFilters = (baseQuery: any) => {
    let query = baseQuery;
    if (paymentType) query = query.eq('payment_type', paymentType);
    if (status) query = query.eq('status', status);
    if (fulfillmentStatus) query = query.eq('fulfillment_status', fulfillmentStatus);
    if (effectiveDateFrom) query = query.gte('created_at', effectiveDateFrom);
    if (dateTo) query = query.lte('created_at', dateTo);
    if (search && searchLane === 'older') query = query.lt('created_at', recentSearchCutoffIso);
    if (search) {
      if (isNumeric) {
        const numericFilters = [
          `order_number.ilike.${orderNumberToken}%`,
        ];
        if (orderNumberToken.length >= 8) {
          numericFilters.push(`shopify_order_id.ilike.${orderNumberToken}%`);
        }
        if (orderNumberToken.length >= 4) {
          numericFilters.push(`customer_phone_digits.ilike.%${orderNumberToken}%`);
        }
        query = query.or(numericFilters.join(','));
      } else {
        const orderSearch = `order_number.ilike.%${search}%,customer_name.ilike.%${search}%,customer_email.ilike.%${search}%`;
        query = matchingOrderIds?.length
          ? query.or(`${orderSearch},id.in.(${matchingOrderIds.map(id => `"${id}"`).join(',')})`)
          : query.or(orderSearch);
      }
    }
    return query;
  };

  let total = 0;
  let pageCount = 1;
  let safePage = page;
  if (!shouldUseEstimatedSearchPaging) {
    const countQuery = applyFilters(
      supabase
        .from('indubindu_orders')
        .select('id', { count: 'exact', head: true })
    );
    const { error: countError, count } = await countQuery;
    if (countError) {
      if (okTableMissing(countError)) return null;
      throw new Error(countError.message);
    }

    total = Number(count || 0);
    pageCount = Math.max(1, Math.ceil(total / pageSize));
    safePage = Math.min(page, pageCount);
  }
  const from = (safePage - 1) * pageSize;
  const to = from + pageSize - 1;

  const query = applyFilters(
    supabase
      .from('indubindu_orders')
      .select('id, shopify_order_id, order_number, customer_name, customer_phone, customer_email, payment_type, financial_status, fulfillment_status, order_value, status, total_items, created_at')
      .order('created_at', { ascending: false })
  );

  const { data, error } = await query.range(from, shouldUseEstimatedSearchPaging ? to + 1 : to);
  if (error) {
    if (okTableMissing(error)) return null;
    throw new Error(error.message);
  }

  const rawRows = data || [];
  const hasMoreSearchRows = shouldUseEstimatedSearchPaging && rawRows.length > pageSize;
  const visibleRows = hasMoreSearchRows ? rawRows.slice(0, pageSize) : rawRows;
  if (shouldUseEstimatedSearchPaging) {
    total = from + visibleRows.length + (hasMoreSearchRows ? 1 : 0);
    pageCount = hasMoreSearchRows ? safePage + 1 : Math.max(1, safePage);
  }

  return {
    orders: visibleRows.map((order: any) => ({
      id: String(order.id || ''),
      shopifyOrderId: normalizeText(order.shopify_order_id) || undefined,
      orderNumber: normalizeText(order.order_number),
      customer: normalizeText(order.customer_name),
      phone: normalizeText(order.customer_phone) || undefined,
      customerEmail: normalizeEmail(order.customer_email) || undefined,
      paymentType: normalizeText(order.payment_type),
      financialStatus: normalizeText(order.financial_status) || undefined,
      fulfillmentStatus: normalizeText(order.fulfillment_status) || undefined,
      orderValue: Number(order.order_value || 0),
      status: normalizeText(order.status),
      totalItems: Math.max(0, Number(order.total_items || 0)),
      createdAt: normalizeText(order.created_at) || undefined,
      items: [],
    })),
    total,
    page: safePage,
    pageSize,
    pageCount,
  };
}

export async function getDashboardStatsFromDb() {
  if (!supabase) return null;
  const pendingCutoff = dashboardPendingConfirmationCutoffIso();

  const [
    totalResult,
    codPendingResult,
    prepaidPendingResult,
    manufacturingResult,
    readyToShipResult,
    shippedResult,
    deliveredResult,
    cancelledResult,
  ] = await Promise.all([
    supabase.from('indubindu_orders').select('id', { count: 'exact', head: true }),
    supabase.from('indubindu_orders').select('id', { count: 'exact', head: true }).eq('payment_type', 'cod').eq('status', 'pendingConfirmation').gte('created_at', pendingCutoff),
    supabase.from('indubindu_orders').select('id', { count: 'exact', head: true }).eq('payment_type', 'prepaid').eq('status', 'pendingConfirmation').gte('created_at', pendingCutoff),
    supabase.from('indubindu_orders').select('id', { count: 'exact', head: true }).eq('status', 'inManufacturing'),
    supabase.from('indubindu_orders').select('id', { count: 'exact', head: true }).in('status', ['readyForShipping', 'readyForPackaging']),
    supabase.from('indubindu_orders').select('id', { count: 'exact', head: true }).eq('status', 'shipped'),
    supabase.from('indubindu_orders').select('id', { count: 'exact', head: true }).eq('status', 'delivered'),
    supabase.from('indubindu_orders').select('id', { count: 'exact', head: true }).eq('status', 'cancelled'),
  ]);

  const results = [
    totalResult,
    codPendingResult,
    prepaidPendingResult,
    manufacturingResult,
    readyToShipResult,
    shippedResult,
    deliveredResult,
    cancelledResult,
  ];
  const error = results.find((result) => result.error)?.error;
  if (error) {
    if (okTableMissing(error)) return null;
    throw new Error(error.message);
  }

  return {
    totalOrders: Number(totalResult.count || 0),
    codPending: Number(codPendingResult.count || 0),
    prepaidPending: Number(prepaidPendingResult.count || 0),
    inManufacturing: Number(manufacturingResult.count || 0),
    readyToShip: Number(readyToShipResult.count || 0),
    shipped: Number(shippedResult.count || 0),
    delivered: Number(deliveredResult.count || 0),
    cancelled: Number(cancelledResult.count || 0),
  } satisfies Partial<DashboardStats>;
}

export const mapDbOrderRow = (order: any, items: any[] = []) => ({
  id: String(order.id || ''),
  shopifyOrderId: normalizeText(order.shopify_order_id) || undefined,
  orderNumber: normalizeText(order.order_number),
  customer: normalizeText(order.customer_name),
  phone: normalizeText(order.customer_phone) || undefined,
  customerEmail: normalizeEmail(order.customer_email) || undefined,
  address: getOrderAddress(order),
  pincode: getOrderPincode(order),
  paymentType: normalizeText(order.payment_type) as any,
  financialStatus: normalizeText(order.financial_status) || undefined,
  fulfillmentStatus: normalizeText(order.fulfillment_status) || undefined,
  orderValue: Number(order.order_value || 0),
  status: normalizeText(order.status) as any,
  orderNotes: normalizeText(order.order_notes) || undefined,
  totalItems: Math.max(0, Number(order.total_items || items.length)),
  dueDate: normalizeText(order.due_date) || normalizeText(order.created_at).slice(0, 10),
  createdAt: normalizeText(order.created_at) || new Date().toISOString(),
  updatedAt: normalizeText(order.updated_at) || new Date().toISOString(),
  shippingMethod: normalizeText(order.shipping_method) || undefined,
  awbNumber: normalizeText(order.awb_number) || undefined,
  cancelReason: normalizeText((order.raw && typeof order.raw === 'object' && !Array.isArray(order.raw) ? (order.raw as Record<string, any>).cancelReason : '')) || undefined,
  cancelledAt: normalizeText(order.cancelled_at) || undefined,
  items: (() => {
    const fallbackUnitPrice = Math.max(0, Number(order.order_value || 0)) / Math.max(1, Number(order.total_items || items.length || 0));
    return dedupeDbItems(items).map((item) => ({
      ...mapDbItem(item, String(order.id || ''), fallbackUnitPrice),
    orderNumber: normalizeText(item.order_number) || normalizeText(order.order_number),
    createdAt: normalizeText(item.created_at) || normalizeText(order.created_at),
    dueDate: normalizeText(item.due_date) || normalizeText(order.due_date),
  }));
})(),
});

const lineItemDedupeKey = (item: any) => {
  const raw = item?.raw && typeof item.raw === 'object' ? item.raw : {};
  const itemId = normalizeText(item.id);
  const rawId = normalizeText(raw.id);
  const rawChildSku = normalizeText(raw.childSku);
  const rawDisplaySku = normalizeText(raw.displaySku);
  
  // Extract unique piece suffix (e.g. -1, -2) from database ID or raw ID to preserve separate garments
  const pieceSuffix = itemId.match(/-(\d+)$/)?.[1]
    || rawId.match(/-(\d+)$/)?.[1]
    || '';

  const rawLineId = (rawId.startsWith('gid://shopify/LineItem/') ? rawId.replace(/^gid:\/\/shopify\/LineItem\//, '') : '')
    || rawId.match(/(?:MI-SH-|^O-)\d+-(\d+)-\d+$/)?.[1]
    || itemId.match(/(?:MI-SH-|^O-)\d+-(\d+)-\d+$/)?.[1]
    || '';
  
  const suffixPart = pieceSuffix ? `:${pieceSuffix}` : '';
  if (rawLineId) return `${normalizeText(item.order_id)}:${rawLineId}:${rawChildSku || rawDisplaySku || normalizeText(item.sku)}:${normalizeSize(item.size)}${suffixPart}`;
  return `${normalizeText(item.order_id)}:${normalizeText(item.variant_id)}:${normalizeText(item.sku)}:${normalizeSize(item.size)}:${normalizeText(item.product_name)}${suffixPart}`;
};

const dualSetParentSkuForItem = (item: any) => {
  const raw = item?.raw && typeof item.raw === 'object' ? item.raw : {};
  const candidates = [
    raw.parentSku,
    item?.product_code,
    extractCatalogCode(raw.parentSku),
    extractCatalogCode(item?.product_code),
    extractCatalogCode(item?.sku),
    extractCatalogCode(raw.displaySku),
  ];
  return candidates
    .map((candidate) => normalizeText(candidate).toUpperCase())
    .find((candidate) => isDualSetSku(candidate)) || '';
};

const baseLineItemToken = (item: any) => {
  const raw = item?.raw && typeof item.raw === 'object' ? item.raw : {};
  const itemId = normalizeText(item.id);
  const rawId = normalizeText(raw.id);
  return (rawId.startsWith('gid://shopify/LineItem/') ? rawId.replace(/^gid:\/\/shopify\/LineItem\//, '') : '')
    || rawId.match(/(?:MI-SH-|^O-)\d+-(\d+)-\d+$/)?.[1]
    || itemId.match(/(?:MI-SH-|^O-)\d+-(\d+)-\d+$/)?.[1]
    || normalizeText(item.variant_id)
    || itemId;
};

const stageScore = (value: unknown) => {
  const stage = normalizeShipmentStage(normalizeText(value));
  const table = new Map<string, number>([
    ['pendingConfirmation', 0],
    ['confirmed', 10],
    ['readyForQc', 20],
    ['readyForCutting', 30],
    ['inCutting', 40],
    ['readyForStitching', 50],
    ['inStitching', 60],
    ['readyForHandwork', 70],
    ['inHandwork', 80],
    ['readyForRework', 90],
    ['inRework', 100],
    ['rework', 110],
    ['readyForShipping', 120],
    ['shipped', 130],
    ['delivered', 140],
    ['cancelled', -10],
  ]);
  return table.get(stage) ?? 0;
};

const itemRank = (item: any) => {
  let score = 0;
  const id = normalizeText(item.id);
  const stage = normalizeText(item.workflow_status);
  if (id.startsWith('MI-SH-')) score += 20;
  if (stage && stage !== 'pendingConfirmation') score += 100;
  score += stageScore(stage);
  if (normalizeText(item.inventory_status)) score += 50;
  if (Number(item.unit_price || 0) > 0 || Number(item.line_price || 0) > 0) score += 10;
  return score;
};

const mergedTimelineFromRows = (rows: any[]) => {
  const seen = new Set<string>();
  return rows
    .flatMap((row) => {
      const raw = row?.raw && typeof row.raw === 'object' ? row.raw : {};
      return Array.isArray(raw.stageTimeline) ? raw.stageTimeline : [];
    })
    .filter((entry) => entry && typeof entry === 'object')
    .map((entry: any) => ({
      ...entry,
      stage: normalizeText(entry.stage),
      startedAt: normalizeText(entry.startedAt),
      completedAt: normalizeText(entry.completedAt) || undefined,
      workerId: entry.workerId,
      workerName: normalizeText(entry.workerName) || undefined,
    }))
    .filter((entry) => entry.stage && entry.startedAt)
    .sort((a, b) => (Date.parse(a.startedAt) || 0) - (Date.parse(b.startedAt) || 0))
    .filter((entry) => {
      const key = `${entry.stage}::${entry.startedAt}::${entry.completedAt || ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
};

const mergeLegacyDualSetRows = (rows: any[]) => {
  const ranked = [...rows].sort((a, b) => itemRank(b) - itemRank(a) || normalizeText(a.id).localeCompare(normalizeText(b.id)));
  const best = ranked[0];
  if (!best) return null;
  const parentSku = dualSetParentSkuForItem(best);
  if (!parentSku) return best;

  const bestRaw = best.raw && typeof best.raw === 'object' && !Array.isArray(best.raw) ? best.raw as Record<string, any> : {};
  const mergedNote = rows
    .map((row) => normalizeText(row.item_notes))
    .find(Boolean) || normalizeText(bestRaw.itemNotes) || normalizeText(bestRaw.adminNote) || '';
  const mergedTimeline = mergedTimelineFromRows(rows);
  const mergedCodes = Array.from(new Set(
    rows.flatMap((row) => Array.isArray(row.production_codes) ? row.production_codes : [])
      .concat(productionCodesForCatalogCode(parentSku))
      .map((code) => normalizeText(code))
      .filter(Boolean)
  ));
  const inventoryWinner = ranked.find((row) => typeof row.inventory_used === 'boolean' || normalizeText(row.inventory_status)) || best;

  const mergedRaw: Record<string, any> = {
    ...bestRaw,
    displaySku: parentSku,
    parentSku: parentSku,
    childSku: parentSku,
    splitPieceIndex: 1,
    splitPieceCount: 1,
    stageTimeline: mergedTimeline,
  };
  delete mergedRaw.subItemLabel;

  if (mergedNote) {
    mergedRaw.itemNotes = mergedNote;
    mergedRaw.adminNote = mergedNote;
  } else {
    delete mergedRaw.itemNotes;
    delete mergedRaw.adminNote;
  }

  return {
    ...best,
    sku: parentSku,
    product_code: parentSku,
    production_codes: mergedCodes,
    quantity: Math.max(...rows.map((row) => Math.max(1, Number(row.quantity || 1)))),
    unit_price: Math.max(...rows.map((row) => Number(row.unit_price || 0))),
    line_price: Math.max(...rows.map((row) => Number(row.line_price || 0))),
    barcode: normalizeText(best.barcode) || normalizeText(rows.find((row) => normalizeText(row.barcode))?.barcode) || null,
    workflow_status: normalizeText(best.workflow_status) || 'pendingConfirmation',
    inventory_status: normalizeText(inventoryWinner.inventory_status) || null,
    inventory_used: typeof inventoryWinner.inventory_used === 'boolean' ? inventoryWinner.inventory_used : null,
    inventory_quantity_used: Math.max(...rows.map((row) => Math.max(0, Number(row.inventory_quantity_used || 0)))),
    item_notes: mergedNote || null,
    raw: mergedRaw,
  };
};

const dedupeDbItems = (items: any[] = []) => {
  const mergedDualGroups = new Map<string, any[]>();
  const regularItems: any[] = [];

  for (const item of items) {
    const parentSku = dualSetParentSkuForItem(item);
    const isSplit = parentSku && (String(item.sku).toUpperCase().includes('-KK') || String(item.sku).toUpperCase().includes('-KP'));
    if (!isSplit) {
      regularItems.push(item);
      continue;
    }
    const groupKey = `${normalizeText(item.order_id)}:${parentSku}:${normalizeSize(item.size)}:${baseLineItemToken(item)}`;
    const bucket = mergedDualGroups.get(groupKey) || [];
    bucket.push(item);
    mergedDualGroups.set(groupKey, bucket);
  }

  const collapsedItems = [
    ...regularItems,
    ...Array.from(mergedDualGroups.values()).map((rows) => mergeLegacyDualSetRows(rows)).filter(Boolean),
  ];
  const bestByKey = new Map<string, any>();
  const authoritativeItems: any[] = [];
  for (const item of collapsedItems) {
    if (normalizeText(item.id).startsWith('MI-SH-')) {
      authoritativeItems.push(item);
      continue;
    }
    const key = lineItemDedupeKey(item);
    const existing = bestByKey.get(key);
    if (!existing || itemRank(item) > itemRank(existing)) {
      bestByKey.set(key, item);
    }
  }
  return [...authoritativeItems, ...Array.from(bestByKey.values())].sort((a, b) => {
    const timeDiff = (Date.parse(normalizeText(a.created_at)) || 0) - (Date.parse(normalizeText(b.created_at)) || 0);
    if (timeDiff) return timeDiff;
    return normalizeText(a.id).localeCompare(normalizeText(b.id));
  });
};

const collectOrderDerivedInventoryRows = async () => {
  if (!supabase) return [];
  const grouped = new Map<string, any>();
  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabase
      .from('indubindu_order_items')
      .select('sku, size, product_name, product_code, image_url, variant_id, product_id, product_type, product_vendor')
      .not('sku', 'is', null)
      .range(from, from + pageSize - 1);
    if (error) {
      if (okTableMissing(error)) return [];
      throw new Error(error.message);
    }
    for (const row of data || []) {
      const sku = normalizeText(row.sku);
      if (!sku) continue;
      const code = extractCatalogCode(row.product_code) || extractCatalogCode(sku) || sku;
      const entry = grouped.get(code) || {
        id: `derived-${code}`,
        sku: code,
        sizeRows: new Map<string, number>(),
        productId: normalizeText(row.product_id) || undefined,
        productHandle: undefined,
        productTitle: normalizeText(row.product_name) || code,
        productVendor: normalizeText(row.product_vendor) || undefined,
        productType: normalizeText(row.product_type) || undefined,
        imageUrl: normalizeText(row.image_url) || undefined,
        onlineStoreUrl: undefined,
      };
      const size = normalizeSize(row.size);
      entry.sizeRows.set(size, 0);
      grouped.set(code, entry);
    }
    if (!data || data.length < pageSize) break;
    from += pageSize;
  }

  return Array.from(grouped.values()).flatMap((entry) => {
    const sizes = Array.from(entry.sizeRows.entries() as IterableIterator<[string, number]>).map(([size, quantity]) => ({
      id: `${entry.id}-${size}`,
      sku: entry.sku,
      size,
      quantity,
      source: 'orders' as const,
      isManualQuantity: false,
      productId: entry.productId,
      productHandle: entry.productHandle,
      productTitle: entry.productTitle,
      productVendor: entry.productVendor,
      productType: entry.productType,
      imageUrl: entry.imageUrl,
      onlineStoreUrl: entry.onlineStoreUrl,
    }));
    return sizes.length ? sizes : [{
      id: `${entry.id}-NA`,
      sku: entry.sku,
      size: 'NA',
      quantity: 0,
      source: 'orders' as const,
      isManualQuantity: false,
      productId: entry.productId,
      productHandle: entry.productHandle,
      productTitle: entry.productTitle,
      productVendor: entry.productVendor,
      productType: entry.productType,
      imageUrl: entry.imageUrl,
      onlineStoreUrl: entry.onlineStoreUrl,
    }];
  });
};

export const getOrderDerivedInventoryRowsFromDb = collectOrderDerivedInventoryRows;

// Fetch every row of a table in pages. A plain `.select('*')` is capped by PostgREST's default
// limit (1000 rows), which silently dropped variants once the catalog grew past ~1000 variant rows
// — products whose variants fell beyond the cap then read as quantity 0 even though the value was
// saved (the "I save 10, it shows 0" inventory bug). Always page through the full set.
async function fetchAllRows(table: string, orderColumn: string) {
  if (!supabase) return { data: [] as any[], error: null as any };
  const pageSize = 1000;
  const all: any[] = [];
  let from = 0;
  while (true) {
    const { data, error } = await supabase
      .from(table)
      .select('*')
      .order(orderColumn, { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) return { data: all, error };
    all.push(...(data || []));
    if (!data || data.length < pageSize) break;
    from += pageSize;
  }
  return { data: all, error: null as any };
}

export async function getReadyInventoryFromDb(includeOrderDerived = false) {
  if (!supabase) return null;

  const [{ data: products, error: productsError }, { data: variants, error: variantsError }] = await Promise.all([
    fetchAllRows('indubindu_inventory_products', 'title'),
    fetchAllRows('indubindu_inventory_variants', 'id'),
  ]);
  if (productsError) {
    if (okTableMissing(productsError)) return null;
    throw new Error(productsError.message);
  }
  if (variantsError) {
    if (okTableMissing(variantsError)) return null;
    throw new Error(variantsError.message);
  }
  const orderDerivedRows = includeOrderDerived
    ? await collectOrderDerivedInventoryRows().catch((error) => {
      console.warn('[inventory] order-derived inventory skipped:', (error as Error).message);
      return [];
    })
    : [];

  // Inventory ignores Shopify's own stock entirely — ready-stock comes only from
  // order-derived SKUs + manual manager entries. Any legacy source='shopify' row is
  // skipped here so it can never contribute a (duplicate) quantity to the list.
  const variantsByProductSize = new Map<string, any>();
  (variants || []).forEach((variant: any) => {
    if (normalizeText(variant.source) === 'shopify') return;
    variantsByProductSize.set(`${normalizeText(variant.product_id)}::${normalizeSize(variant.size)}`, variant);
  });

  const productRows = (products || []).flatMap((product: any) => {
    const productId = normalizeText(product.id);
    const productCode = extractCatalogCode(product.product_code) || extractCatalogCode(product.title) || normalizeText(product.product_code) || productId;
    return inventorySizeListForProduct(product).map((size) => {
      const variant = variantsByProductSize.get(`${productId}::${size}`);
      return {
        id: normalizeText(variant?.id) || `${productId}-${size}`,
        sku: productCode,
        size,
        quantity: Math.max(0, Number(variant?.quantity || 0)),
        source: normalizeText(variant?.source) || 'manual',
        customSize: normalizeText(variant?.custom_size) || undefined,
        isManualQuantity: variant ? variant.is_manual_quantity !== false : true,
        productId,
        productHandle: normalizeText(product.handle) || undefined,
        productTitle: normalizeText(product.title) || productCode,
        productVendor: normalizeText(product.vendor) || undefined,
        productType: normalizeText(product.product_type) || undefined,
        imageUrl: normalizeText(product.image_url) || undefined,
        onlineStoreUrl: normalizeText(product.online_store_url) || undefined,
      };
    });
  });

  const mergedByKey = new Map<string, any>();
  [...productRows, ...orderDerivedRows].forEach((row) => {
    const key = `${normalizeText(row.sku)}::${normalizeSize(row.size)}`;
    const existing = mergedByKey.get(key);
    if (!existing) {
      mergedByKey.set(key, row);
      return;
    }
    const preferNew = (existing.source === 'orders' && row.source !== 'orders')
      || Number(row.quantity || 0) > Number(existing.quantity || 0);
    const winner = preferNew ? row : existing;
    const loser = preferNew ? existing : row;
    // The custom (manual) size lives only on the variant-backed row; the order-derived row never
    // carries one. Whichever row wins on source/quantity, keep the saved custom size — otherwise a
    // higher order-derived quantity silently wipes the admin's entered size on the next reload.
    if (!normalizeText(winner.customSize) && normalizeText(loser.customSize)) {
      winner.customSize = loser.customSize;
    }
    mergedByKey.set(key, winner);
  });

  return Array.from(mergedByKey.values());
}

export async function getDashboardPayloadFromDb(fallbackState: AppState) {
  if (!supabase) return null;

  const { data: manufacturingItems, error: manufacturingItemsError } = await supabase
    .from('indubindu_order_items')
    .select('order_id, created_at')
    .in('workflow_status', LOCAL_MANUFACTURING_STAGES)
    .order('created_at', { ascending: false })
    .limit(10000);
  if (manufacturingItemsError) {
    if (okTableMissing(manufacturingItemsError)) return null;
    throw new Error(manufacturingItemsError.message);
  }

  const { data: locallyConfirmedOrders, error: locallyConfirmedOrdersError } = await supabase
    .from('indubindu_orders')
    .select('id, status, updated_at')
    .in('status', ['confirmed', 'inManufacturing', 'readyForShipping', 'shipped', 'onHold'])
    .order('created_at', { ascending: false })
    .limit(2000);
  if (locallyConfirmedOrdersError) throw new Error(locallyConfirmedOrdersError.message);

  const manufacturingOrderIds = Array.from(new Set([
    ...(manufacturingItems || []).map((item: any) => normalizeText(item.order_id)),
    ...(locallyConfirmedOrders || []).map((order: any) => normalizeText(order.id)),
  ]
    .filter(Boolean)));

  const { data: pendingOrders, error: pendingOrdersError } = await supabase
    .from('indubindu_orders')
    .select('*')
    .eq('status', 'pendingConfirmation')
    .gte('created_at', dashboardPendingConfirmationCutoffIso())
    .order('created_at', { ascending: false })
    .limit(200);
  if (pendingOrdersError) throw new Error(pendingOrdersError.message);

  const manufacturingOrders: any[] = [];
  for (const idChunk of chunk(manufacturingOrderIds, 500)) {
    const { data, error } = await supabase
      .from('indubindu_orders')
      .select('*')
      .in('id', idChunk);
    if (error) throw new Error(error.message);
    manufacturingOrders.push(...(data || []));
  }

  const orderById = new Map<string, any>();
  [...manufacturingOrders, ...(pendingOrders || [])].forEach((order: any) => {
    const id = normalizeText(order.id);
    if (id) orderById.set(id, order);
  });
  const activeOrders = Array.from(orderById.values()).sort((a, b) => {
    const diff = (Date.parse(normalizeText(b.created_at)) || 0) - (Date.parse(normalizeText(a.created_at)) || 0);
    if (diff) return diff;
    return normalizeText(b.order_number).localeCompare(normalizeText(a.order_number));
  });

  const orderIds = activeOrders.map((order) => normalizeText(order.id)).filter(Boolean);
  const itemsByOrder = new Map<string, any[]>();
  for (const idChunk of chunk(orderIds, 500)) {
    let from = 0;
    const pageSize = 1000;
    while (true) {
      const { data: items, error } = await supabase
        .from('indubindu_order_items')
        .select('*')
        .in('order_id', idChunk)
        .order('created_at', { ascending: true })
        .range(from, from + pageSize - 1);
      if (error) throw new Error(error.message);
      (items || []).forEach((item: any) => {
        // noFabric/removed items ride along in the payload (like any item) so the No Fabric tab can read
        // them from the dashboard payload — instant, like the Hold tab, and so a flag from the app moves
        // the item live via the normal scoped-signal patch. The client tab filters keep them out of the
        // other manufacturing stage tabs (their stage isn't in MANUFACTURING_ALL_STAGES and their QR is
        // cleared, so the "All" tab excludes them too).
        const orderId = normalizeText(item.order_id);
        const bucket = itemsByOrder.get(orderId) || [];
        bucket.push(item);
        itemsByOrder.set(orderId, bucket);
      });
      if (!items || items.length < pageSize) break;
      from += pageSize;
    }
  }

  const orders = activeOrders.map((order) => mapDbOrderRow(order, itemsByOrder.get(normalizeText(order.id)) || []));
  const [stats, readyInventory, dbTeamUsers] = await Promise.all([
    optionalQueryWithTimeout('dashboard stats', getDashboardStatsFromDb(), null, 4000),
    optionalQueryWithTimeout('dashboard inventory', getReadyInventoryFromDb(true), [], 5000),
    optionalQueryWithTimeout('dashboard team users', listTeamUsersFromDb(), null, 3000),
  ]);
  const workerSourceState = {
    ...fallbackState,
    users: dbTeamUsers || fallbackState.users || [],
    orders,
    items: orders.flatMap((order) => order.items || []),
  } as AppState;
  const orderDerivedInventory = new Map<string, any>();
  orders.forEach((order) => {
    order.items.forEach((item: any) => {
      const sku = normalizeText(item.sku);
      if (!sku) return;
      const key = `${sku}::${normalizeSize(item.size)}`;
      const row = {
        id: `${sku}-${normalizeSize(item.size)}`,
        sku,
        size: normalizeSize(item.size),
        quantity: 0,
        source: 'orders' as const,
        isManualQuantity: false,
        productTitle: normalizeText(item.productName) || sku,
        productVendor: undefined,
        productType: undefined,
        imageUrl: normalizeText(item.productImage) || undefined,
        onlineStoreUrl: undefined,
      };
      orderDerivedInventory.set(key, row);
    });
  });
  const mergedReadyInventory = new Map<string, any>();
  [...(readyInventory || []), ...Array.from(orderDerivedInventory.values())].forEach((row) => {
    const key = `${normalizeText(row.sku)}::${normalizeSize(row.size)}`;
    const existing = mergedReadyInventory.get(key);
    if (!existing || (existing.source === 'orders' && row.source !== 'orders') || Number(row.quantity || 0) > Number(existing.quantity || 0)) {
      mergedReadyInventory.set(key, row);
    }
  });

  const baseWorkers = listWorkers(workerSourceState);
  const wageKeys = rollingTwoMonthKeys();
  
  // Fetch active wages rates
  let dbRates: any = [];
  try {
    if (supabase) {
      const { data } = await supabase.from('indubindu_wages_rates').select('item_category, rate');
      dbRates = data || [];
    }
  } catch (err) {
    console.warn('Failed to load wages rates in listDashboardMetricsFromDb:', err);
  }
  const ratesMap: Record<string, number> = {};
  dbRates.forEach((row: any) => {
    ratesMap[row.item_category] = Number(row.rate || 0);
  });

  // Fetch worker wage events for the rolling 2-month window
  let wageEvents: any[] = [];
  if (wageKeys.length && supabase) {
    try {
      const { data } = await supabase
        .from('indubindu_worker_wage_events')
        .select('worker_id, item_id, work_date, stage, event_kind')
        .gte('work_date', wageKeys[0])
        .lte('work_date', wageKeys[wageKeys.length - 1])
        .limit(10000);
      wageEvents = data || [];
    } catch (err) {
      console.warn('Failed to load wage events in listDashboardMetricsFromDb:', err);
    }
  }

  // Cancellation compensation lives only in the notices table (never in the wage-
  // events ledger), so it must be folded in here too — otherwise a worker's
  // earnings on the Wages tab would omit pay for items cancelled mid-work. We use
  // the stored compensation_earnings (kept current by the rate rebuild), matching
  // the per-worker detail page. DB ledger stays untouched, so the app — which adds
  // cancellations separately on top of the ledger — does not double-count.
  let cancellationNotices: any[] = [];
  if (wageKeys.length && supabase) {
    try {
      const { data } = await supabase
        .from('indubindu_worker_cancellation_notices')
        .select('worker_id, item_id, compensation_earnings, cancelled_at')
        .gte('cancelled_at', wageKeys[0])
        .limit(5000);
      cancellationNotices = data || [];
    } catch (err) {
      console.warn('Failed to load cancellation notices in listDashboardMetricsFromDb:', err);
    }
  }
  // Product types for the cancelled items, so compensation can be recomputed from
  // CURRENT rates (matching the mobile app) instead of the stored — possibly stale —
  // compensation_earnings.
  const noticeItemIds = [...new Set(cancellationNotices.map((n: any) => String(n.item_id || '').trim()))].filter(Boolean);
  let noticeItems: any[] = [];
  if (noticeItemIds.length > 0) {
    try {
      noticeItems = await selectRowsByIds('indubindu_order_items', noticeItemIds, 'id, product_type, raw');
    } catch (err) {
      console.warn('Failed to load cancelled-item product types in listDashboardMetricsFromDb:', err);
    }
  }
  const noticeItemTypeById = new Map(noticeItems.map((item: any) => [String(item.id || '').trim(), item.product_type || item.raw?.productType || undefined]));

  // Get unique item details for these events to look up product types
  const eventItemIds = [...new Set(wageEvents.map((e: any) => String(e.item_id || '').trim()))].filter(Boolean);
  let eventItems: any[] = [];
  if (eventItemIds.length > 0) {
    try {
      eventItems = await selectRowsByIds('indubindu_order_items', eventItemIds, 'id, product_type, product_name, sku, raw');
    } catch (err) {
      console.warn('Failed to load order items in listDashboardMetricsFromDb:', err);
    }
  }
  const eventItemMap = new Map(eventItems.map((item: any) => [String(item.id || '').trim(), item]));

  // Build mapping of workerId to their role
  const workerRoleById = new Map<number, string>();
  baseWorkers.forEach((w: any) => {
    workerRoleById.set(Number(w.id), w.role || '');
  });

  // A cancelled-mid-work item closes its active stage with a `completedAt`, so the
  // wage-rebuild trigger emits a normal wage-ledger event for it ON TOP of its
  // cancellation notice (same worker + item + amount). To avoid double-counting the
  // item and its pay, drop the ledger event whenever a cancellation notice exists
  // for the same worker+item — the cancellation fold below counts it exactly once.
  const cancelledWorkerItemKeys = new Set(
    cancellationNotices
      .map((n: any) => `${Number(n.worker_id || 0)}|${String(n.item_id || '').trim()}`)
      .filter((k: string) => !k.startsWith('0|') && !k.endsWith('|')),
  );

  // Single global rejection wage (migration 20260613120000): a flat +rate QC incentive on every
  // rejection and a flat -rate tailor penalty on every rework. Recomputed on read from the current
  // rate (matching the normal per-item recompute below).
  const rejectionRate = Number(ratesMap['rejection'] || 0);

  const wageRowsByWorker = new Map<number, Map<string, { completedItems: number; earnings: number }>>();
  wageEvents.forEach((event: any) => {
    const workerId = Number(event.worker_id || 0);
    const workDate = String(event.work_date || '').slice(0, 10);
    if (!workerId || !workDate) return;
    if (cancelledWorkerItemKeys.has(`${workerId}|${String(event.item_id || '').trim()}`)) return;

    const eventKind = String(event.event_kind || 'stage');
    const isAdjustment = eventKind === 'qc_rejection' || eventKind === 'rework_penalty';
    let earnings: number;
    if (eventKind === 'qc_rejection') {
      earnings = rejectionRate;
    } else if (eventKind === 'rework_penalty') {
      earnings = -rejectionRate;
    } else {
      const workerRole = workerRoleById.get(workerId) || '';
      const dbItem = eventItemMap.get(String(event.item_id || '').trim()) || {};
      const item = {
        id: String(dbItem.id || ''),
        productType: dbItem.product_type || dbItem.raw?.productType || undefined,
        productName: dbItem.product_name || dbItem.raw?.productName || '',
        sku: dbItem.sku || dbItem.raw?.sku || '',
      };
      const rate = getWorkerItemEarningRate(workerRole, item, ratesMap);
      earnings = rate < 0 ? 0 : rate;
    }

    const workerRows = wageRowsByWorker.get(workerId) || new Map<string, { completedItems: number; earnings: number }>();
    const existing = workerRows.get(workDate) || { completedItems: 0, earnings: 0 };
    // Adjustments move earnings only; they are not completed items.
    if (!isAdjustment) existing.completedItems += 1;
    existing.earnings += earnings;
    workerRows.set(workDate, existing);
    wageRowsByWorker.set(workerId, workerRows);
  });

  // Fold cancellation compensation into the same per-worker/day buckets. Counts
  // toward earnings only, not completedItems (a cancelled item was not completed).
  cancellationNotices.forEach((notice: any) => {
    const workerId = Number(notice.worker_id || 0);
    const stamp = Date.parse(String(notice.cancelled_at || ''));
    if (!workerId || Number.isNaN(stamp)) return;
    const workDate = dateKey(new Date(stamp + 19800000)); // IST day, matching the ledger
    const workerRole = workerRoleById.get(workerId) || '';
    const productType = noticeItemTypeById.get(String(notice.item_id || '').trim());
    const recomputed = productType !== undefined
      ? getWorkerItemEarningRate(workerRole, { productType } as any, ratesMap)
      : -1;
    const earnings = recomputed >= 0 ? recomputed : Math.max(0, Number(notice.compensation_earnings || 0));
    const workerRows = wageRowsByWorker.get(workerId) || new Map<string, { completedItems: number; earnings: number }>();
    const existing = workerRows.get(workDate) || { completedItems: 0, earnings: 0 };
    // Count cancelled items in the in-range item count too, matching the app.
    existing.completedItems += 1;
    existing.earnings += earnings;
    workerRows.set(workDate, existing);
    wageRowsByWorker.set(workerId, workerRows);
  });

  const todayKey = wageKeys[wageKeys.length - 1] || dateKey(getIstNow());
  // "This week" = Monday→Sunday of the current IST week (matches the mobile app),
  // not a rolling last-7-days window.
  const istWeekStart = getIstNow();
  istWeekStart.setUTCDate(istWeekStart.getUTCDate() - istWeekStart.getUTCDay() + (istWeekStart.getUTCDay() === 0 ? -6 : 1));
  const weekStartKey = dateKey(istWeekStart);
  const weekKeys = new Set(wageKeys.filter((key) => key >= weekStartKey));
  const currentMonthPrefix = todayKey.slice(0, 7);
  const workers = baseWorkers.map((worker: any) => {
    const workerRows = wageRowsByWorker.get(Number(worker.id));
    if (!workerRows) return worker;
    const dailySeries = wageKeys.map((key) => ({
      date: key,
      completedItems: workerRows.get(key)?.completedItems || 0,
      earnings: workerRows.get(key)?.earnings || 0,
    }));
    const earningsToday = workerRows.get(todayKey)?.earnings || 0;
    const completedToday = workerRows.get(todayKey)?.completedItems || 0;
    const earningsWeek = dailySeries.reduce((sum, row) => weekKeys.has(row.date) ? sum + row.earnings : sum, 0);
    const earningsMonth = dailySeries.reduce((sum, row) => row.date.startsWith(currentMonthPrefix) ? sum + row.earnings : sum, 0);
    return {
      ...worker,
      completedToday,
      earningsToday,
      earningsWeek,
      earningsMonth,
      dailySeries,
    };
  });

  return {
    stats: {
      totalOrders: stats?.totalOrders || orders.length,
      codPending: stats?.codPending || 0,
      prepaidPending: stats?.prepaidPending || 0,
      inManufacturing: stats?.inManufacturing || orders.filter((order) => order.status === 'confirmed' || order.items.some((item: any) => !item.removed && !['pendingConfirmation', 'confirmed', 'removed'].includes(String(item.currentStage || '')))).length,
      readyToShip: stats?.readyToShip || 0,
      shipped: stats?.shipped || 0,
      delivered: stats?.delivered || 0,
      cancelled: stats?.cancelled || 0,
      delayedOrders: orders.filter((order) => Date.parse(String(order.dueDate || '')) < Date.now()).length,
      lowFabricAlerts: 0,
    },
    codPendingOrders: orders.filter((order) => order.paymentType === 'cod' && order.status === 'pendingConfirmation'),
    prepaidPendingOrders: orders.filter((order) => order.paymentType === 'prepaid' && order.status === 'pendingConfirmation'),
    allOrders: orders,
    workers,
    fabricInventory: fallbackState.fabricInventory || [],
    productFabricRules: fallbackState.productFabricRules || [],
    readyInventory: Array.from(mergedReadyInventory.values()).length
      ? Array.from(mergedReadyInventory.values())
      : fallbackState.inventory || [],
    archivedMetrics: fallbackState.archivedMetrics || {
      archivedOrderCount: 0,
      archivedShippedCount: 0,
      archivedCancelledCount: 0,
      archivedDeliveredCount: 0,
      productCounts: {},
      qcDecisionCount: 0,
      qcRejectedCount: 0,
    },
  };
}

export async function updateOrderInDb(orderId: string, payload: Record<string, any>) {
  if (!supabase) return null;
  const id = normalizeText(orderId);
  if (!id) throw new Error('orderId is required.');

  const action = normalizeText(payload.action);
  const now = new Date().toISOString();
  let existingOrder: any = null;

  existingOrder = await lookupOrderRow(id);
  const resolvedOrderId = normalizeText(existingOrder?.id) || id;
  const orderPatch: Record<string, any> = { updated_at: now };
  let itemPatch: Record<string, any> | null = null;

  if (action === 'confirm') {
    orderPatch.status = 'confirmed';
    itemPatch = {
      workflow_status: 'confirmed',
      inventory_status: 'pending',
    };
  } else if (action === 'cancel') {
    // Cancellation no longer requires a reason — managers cancel directly from the web with a confirm.
    const cancelReason = normalizeText(payload.cancelReason);
    orderPatch.status = 'cancelled';
    orderPatch.cancelled_at = now;
    orderPatch.raw = mergeRaw(existingOrder?.raw, cancelReason ? { cancelReason } : {});
    itemPatch = {
      workflow_status: 'cancelled',
    };
    // ── Cancellation compensation: notify workers who were mid-work ──────────────
    // These stages mean a worker has actively picked up the item and started working.
    const ACTIVE_WORK_STAGES = new Set([
      'inCutting', 'inStitching', 'inHandwork', 'inRework', 'inQualityCheck',
    ]);
    // Fetch wages rates once for compensation calculation
    let wageRatesCache: Record<string, number> = {};
    try {
      const { data: ratesRows } = await supabase
        .from('indubindu_wages_rates')
        .select('item_category, rate');
      (ratesRows || []).forEach((row: any) => {
        wageRatesCache[normalizeText(row.item_category)] = Math.max(0, Number(row.rate || 0));
      });
    } catch {
      // best-effort — if rates unavailable, compensation will be 0
    }

    // Fetch all active-stage items with assigned workers for this order
    try {
      const { data: activeItems } = await supabase
        .from('indubindu_order_items')
        .select('id, raw, workflow_status, order_id, order_number, product_name, product_type')
        .eq('order_id', resolvedOrderId);

      for (const item of activeItems || []) {
        const currentRaw = item.raw && typeof item.raw === 'object' && !Array.isArray(item.raw) ? item.raw : {};
        const itemStatus = normalizeText(item.workflow_status || currentRaw.currentStage || currentRaw.workflowStatus);
        if (!ACTIVE_WORK_STAGES.has(itemStatus)) continue;

        const assignedWorkerId = currentRaw.assignedWorkerId ? Number(currentRaw.assignedWorkerId) : null;
        if (!assignedWorkerId) continue;

        // Determine wage role from current stage
        const wageRole = itemStatus.includes('Cutting') || itemStatus.includes('cutting') ? 'cutting'
          : itemStatus.includes('Quality') || itemStatus.includes('Qc') || itemStatus.includes('qc') ? 'qc'
          : 'stitching'; // inStitching, inHandwork, inRework all map to stitching role for comp

        // Look up rate
        const productType = normalizeText(item.product_type || currentRaw.productType || '') || '__misc__';
        const rateKey = `${wageRole}__${productType}`;
        const fallbackRateKey = `${wageRole}____misc__`;
        
        let compensationEarnings = wageRatesCache[rateKey];
        if (compensationEarnings === undefined) {
          const normPT = productType.toLowerCase().replace(/_/g, '');
          const matchedKey = Object.keys(wageRatesCache).find((key) => {
            const sep = key.indexOf('__');
            if (sep < 0) return false;
            const rKey = key.slice(0, sep);
            const pKey = key.slice(sep + 2);
            return rKey === wageRole && pKey.toLowerCase().replace(/_/g, '') === normPT;
          });
          compensationEarnings = matchedKey ? wageRatesCache[matchedKey] : (wageRatesCache[fallbackRateKey] ?? 0);
        }

        // Insert cancellation notice (idempotent via conflict on id)
        const noticeId = `cancel-notice-${item.id}-${now}`;
        try {
          await supabase.from('indubindu_worker_cancellation_notices').upsert({
            id: noticeId,
            worker_id: assignedWorkerId,
            item_id: normalizeText(item.id),
            order_id: normalizeText(item.order_id || id),
            order_number: normalizeText(item.order_number) || null,
            product_name: normalizeText(item.product_name) || null,
            compensation_earnings: compensationEarnings,
            stage_at_cancel: itemStatus,
            cancelled_at: now,
            dismissed_at: null,
            created_at: now,
          }, { onConflict: 'id' });
        } catch (noticeErr) {
          console.warn('[cancel-notice] Failed to write cancellation notice:', (noticeErr as Error).message);
        }

        // Mark item raw with cancelledDuringWork so the wage trigger fires and creates a wage event
        // We add a completedAt to the current active stage entry so the trigger counts it as earned
        const timeline: any[] = Array.isArray(currentRaw.stageTimeline) ? [...currentRaw.stageTimeline] : [];
        const activeEntry = [...timeline].reverse().find((e: any) => e.stage === itemStatus && !e.completedAt);
        if (activeEntry) {
          activeEntry.completedAt = now;
          activeEntry.cancelledDuringWork = true;
        } else {
          timeline.push({
            stage: itemStatus,
            startedAt: now,
            completedAt: now,
            workerId: assignedWorkerId,
            workerName: currentRaw.assignedWorkerName || undefined,
            cancelledDuringWork: true,
          });
        }
        timeline.push({ stage: 'cancelled', completedAt: now });

        // Update item raw: include cancelledDuringWork flag and timeline with completed entry
        // The DB trigger on raw update will fire and create the wage event for this item
        try {
          const updatedRaw = mergeRaw(currentRaw, {
            stageTimeline: timeline,
            currentStage: 'cancelled',
            workflowStatus: 'cancelled',
            assignedWorkerId: null,
            assignedWorkerName: null,
            cancelledDuringWork: true,
            cancelCompensationEarnings: compensationEarnings,
          });
          await supabase
            .from('indubindu_order_items')
            .update({ workflow_status: 'cancelled', updated_at: now, raw: updatedRaw })
            .eq('id', item.id);
        } catch (updateErr) {
          console.warn('[cancel-notice] Failed to update item raw for wage trigger:', (updateErr as Error).message);
        }
      }
    } catch (compensationErr) {
      // Don't block the cancel operation if compensation processing fails
      console.warn('[cancel-notice] Compensation processing failed:', (compensationErr as Error).message);
    }
    // ────────────────────────────────────────────────────────────────────────────
  } else if (action === 'hold') {
    // HOLD mirrors CANCEL, but is reversible. A worker mid-active-stage is PAID via the normal wage
    // ledger (we close their active stage entry with completedAt — the wage trigger then emits one
    // event for that role) and gets a hold notice (a one-time popup). The item moves to 'onHold' with
    // the worker nulled, remembering which ready stage to resume to. Because the closed active entry
    // stays in the timeline, the wage trigger's pay-once-per-role rule means a DIFFERENT worker who
    // finishes that same stage after resume is NOT paid again for it.
    orderPatch.status = 'onHold';
    // Capture the pre-hold status to restore on resume. If the order is somehow ALREADY onHold (double
    // hold), keep the originally-captured status — otherwise we'd record 'onHold' as the restore target
    // and strand the order onHold forever.
    const priorOrderStatus = normalizeText(existingOrder?.status);
    orderPatch.raw = mergeRaw(existingOrder?.raw, {
      heldFromStatus: priorOrderStatus === 'onHold'
        ? (normalizeText(existingOrder?.raw?.heldFromStatus) || 'inManufacturing')
        : (priorOrderStatus || 'inManufacturing'),
    });

    // Where each held item resumes to:
    //  - A ready/queue stage stays put (resume to the same stage).
    //  - An in-progress PRODUCTION step moves FORWARD (the worker was paid, so the step is done):
    //      inCutting → readyForStitching, inStitching → readyForQc.
    //  - A verification/loop step goes back to ITS OWN ready queue (redo): inQualityCheck → readyForQc,
    //      inRework → readyForRework.
    const resumeReadyStage = (stage: string) => {
      switch (stage) {
        case 'inCutting': return 'readyForStitching';
        case 'inStitching': return 'readyForQc';
        case 'inQualityCheck': return 'readyForQc';
        case 'inRework':
        case 'rework': return 'readyForRework';
        case 'readyForHandwork':
        case 'inHandwork': return 'readyForQc'; // handwork is removed — resume to QC queue
        case 'readyForPackaging':
        case 'inPackaging': return 'readyForShipping';
        default: return stage; // ready/queue + pre-manufacturing stages stay where they are
      }
    };
    const ACTIVE_WORK_STAGES = new Set(['inCutting', 'inStitching', 'inHandwork', 'inRework', 'inQualityCheck']);
    const HOLD_SKIP_STAGES = new Set(['cancelled', 'shipped', 'delivered', 'onHold']);

    let wageRatesCache: Record<string, number> = {};
    try {
      const { data: ratesRows } = await supabase.from('indubindu_wages_rates').select('item_category, rate');
      (ratesRows || []).forEach((row: any) => {
        wageRatesCache[normalizeText(row.item_category)] = Math.max(0, Number(row.rate || 0));
      });
    } catch { /* best-effort */ }

    try {
      const { data: orderItems } = await supabase
        .from('indubindu_order_items')
        .select('id, raw, workflow_status, order_id, order_number, product_name, product_type')
        .eq('order_id', resolvedOrderId);

      for (const item of orderItems || []) {
        const currentRaw = item.raw && typeof item.raw === 'object' && !Array.isArray(item.raw) ? item.raw : {};
        const itemStatus = normalizeText(item.workflow_status || currentRaw.currentStage || currentRaw.workflowStatus);
        if (HOLD_SKIP_STAGES.has(itemStatus)) continue; // already done/held — leave it

        const heldFromStage = resumeReadyStage(itemStatus);
        const timeline: any[] = Array.isArray(currentRaw.stageTimeline) ? [...currentRaw.stageTimeline] : [];
        const assignedWorkerId = currentRaw.assignedWorkerId ? Number(currentRaw.assignedWorkerId) : null;
        const isActive = ACTIVE_WORK_STAGES.has(itemStatus) && !!assignedWorkerId;
        const openHeldFromEntry = [...timeline].reverse().find((e: any) => normalizeText(e?.stage) === itemStatus && !e?.completedAt);

        if (isActive) {
          // Pay the worker: close the active stage entry so the wage trigger records the event.
          const activeEntry = openHeldFromEntry;
          if (activeEntry) {
            activeEntry.completedAt = now;
            activeEntry.heldDuringWork = true;
          } else {
            timeline.push({ stage: itemStatus, startedAt: now, completedAt: now, workerId: assignedWorkerId, workerName: currentRaw.assignedWorkerName || undefined, heldDuringWork: true });
          }

          // Compensation amount — for the popup message only (the real pay is the ledger event above).
          // Match the DB wage_role mapping: rework and handwork are UNPAID (comp 0), so the popup never
          // claims a payment that the ledger won't actually make.
          const wageRole = /(rework|handwork)/i.test(itemStatus) ? null
            : /cutting/i.test(itemStatus) ? 'cutting'
            : /(quality|qc)/i.test(itemStatus) ? 'qc'
            : /stitching/i.test(itemStatus) ? 'stitching'
            : null;
          const productType = normalizeText(item.product_type || currentRaw.productType || '') || '__misc__';
          let comp = 0;
          if (wageRole) {
            comp = wageRatesCache[`${wageRole}__${productType}`];
            if (comp === undefined) {
              const normPT = productType.toLowerCase().replace(/_/g, '');
              const matched = Object.keys(wageRatesCache).find((key) => {
                const sep = key.indexOf('__');
                return sep >= 0 && key.slice(0, sep) === wageRole && key.slice(sep + 2).toLowerCase().replace(/_/g, '') === normPT;
              });
              comp = matched ? wageRatesCache[matched] : (wageRatesCache[`${wageRole}____misc__`] ?? 0);
            }
          }

          try {
            await supabase.from('indubindu_worker_hold_notices').upsert({
              id: `hold-notice-${item.id}-${now}`,
              worker_id: assignedWorkerId,
              item_id: normalizeText(item.id),
              order_id: normalizeText(item.order_id || id),
              order_number: normalizeText(item.order_number) || null,
              product_name: normalizeText(item.product_name) || null,
              compensation_earnings: comp,
              stage_at_hold: itemStatus,
              held_at: now,
              dismissed_at: null,
              created_at: now,
            }, { onConflict: 'id' });
          } catch (noticeErr) {
            console.warn('[hold-notice] Failed to write hold notice:', (noticeErr as Error).message);
          }
        } else if (openHeldFromEntry) {
          openHeldFromEntry.completedAt = now;
        }

        timeline.push({ stage: 'onHold', startedAt: now });
        const updatedRaw = mergeRaw(currentRaw, {
          stageTimeline: timeline,
          currentStage: 'onHold',
          workflowStatus: 'onHold',
          // onHold carries no active worker (integrity trigger). Remember the worker only so a rework
          // hold can restore the original tailor on resume.
          heldFromStage,
          heldWorkerId: assignedWorkerId,
          heldWorkerName: currentRaw.assignedWorkerName || null,
          holdResolvedPending: false, // a re-held item is no longer a "resumed, pending removal" row
          assignedWorkerId: null,
          assignedWorkerName: null,
        });
        try {
          await supabase
            .from('indubindu_order_items')
            .update({ workflow_status: 'onHold', updated_at: now, raw: updatedRaw })
            .eq('id', item.id);
        } catch (updateErr) {
          console.warn('[hold] Failed to update item for hold:', (updateErr as Error).message);
        }
      }
    } catch (holdErr) {
      console.warn('[hold] Hold processing failed:', (holdErr as Error).message);
    }
  } else if (action === 'resume') {
    // RESUME reverses HOLD: each onHold item returns to the ready stage it was held from, and the
    // order returns to its pre-hold status. No wage changes — pay-once-per-role is handled by the
    // ledger trigger walking the (unchanged) timeline.
    const restoredStatus = normalizeText(existingOrder?.raw?.heldFromStatus) || 'inManufacturing';
    orderPatch.status = restoredStatus;
    orderPatch.raw = mergeRaw(existingOrder?.raw, { heldFromStatus: null });

    try {
      const { data: orderItems } = await supabase
        .from('indubindu_order_items')
        .select('id, raw, workflow_status')
        .eq('order_id', resolvedOrderId);

      for (const item of orderItems || []) {
        const currentRaw = item.raw && typeof item.raw === 'object' && !Array.isArray(item.raw) ? item.raw : {};
        const itemStatus = normalizeText(item.workflow_status || currentRaw.currentStage || currentRaw.workflowStatus);
        if (itemStatus !== 'onHold') continue;

        const target = normalizeText(currentRaw.heldFromStage) || 'readyForQc';
        const timeline: any[] = Array.isArray(currentRaw.stageTimeline) ? [...currentRaw.stageTimeline] : [];
        // Close the open onHold entry (its completedAt = resume time → the renderer derives a separate
        // "Resumed" history row from it), then push the target stage as a CLEAN, ordinary stage entry.
        // No combined "resumedFromHold" flag: the resumed target is a normal stage, recognised and paid
        // (or not) exactly like any other transition — nothing special to mis-handle.
        const holdEntry = [...timeline].reverse().find((e: any) => e.stage === 'onHold' && !e.completedAt);
        if (holdEntry) holdEntry.completedAt = now;
        // Hold closes the held-from stage, so resume always creates a fresh queue interval. That keeps
        // "Ready for QC → On Hold → Resumed → Ready for QC" visible instead of merging the two waits.
        const hasOpenTarget = timeline.some((e: any) => normalizeText(e.stage) === target && !e.completedAt);
        if (!hasOpenTarget) timeline.push({ stage: target, startedAt: now });

        // readyForRework is the only ready stage that legitimately keeps a worker (rework gating);
        // restore the original tailor there. All other ready stages stay unassigned.
        const restoreWorker = target === 'readyForRework';
        const updatedRaw = mergeRaw(currentRaw, {
          stageTimeline: timeline,
          currentStage: target,
          workflowStatus: target,
          heldFromStage: null,
          heldWorkerId: null,
          heldWorkerName: null,
          holdResolvedPending: true, // stays in the Hold tab as "Resumed" until a manager clears it
          assignedWorkerId: restoreWorker ? (currentRaw.heldWorkerId ?? null) : null,
          assignedWorkerName: restoreWorker ? (currentRaw.heldWorkerName ?? null) : null,
        });
        try {
          await supabase
            .from('indubindu_order_items')
            .update({ workflow_status: target, updated_at: now, raw: updatedRaw })
            .eq('id', item.id);
        } catch (updateErr) {
          console.warn('[resume] Failed to update item for resume:', (updateErr as Error).message);
        }
      }
    } catch (resumeErr) {
      console.warn('[resume] Resume processing failed:', (resumeErr as Error).message);
    }
  } else if (action === 'ship') {
    orderPatch.status = 'shipped';
    itemPatch = {
      workflow_status: 'shipped',
    };
  } else if (action === 'deliver') {
    orderPatch.status = 'delivered';
    itemPatch = {
      workflow_status: 'delivered',
    };
  } else if (action === 'comment') {
    const message = normalizeText(payload.comment || payload.message);
    if (!message) throw new Error('Comment text is required.');
    const { error } = await supabase.from('indubindu_timeline_comments').insert({
      id: `comment-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      order_id: resolvedOrderId,
      author_id: normalizeText(payload.commentAuthorId || payload.authorId) || null,
      author_name: normalizeText(payload.commentAuthorName || payload.authorName) || 'User',
      author_role: normalizeText(payload.commentAuthorRole || payload.authorRole) || null,
      message,
      created_at: now,
    });
    if (error) {
      if (okTableMissing(error)) return null;
      throw new Error(error.message);
    }
  }

  if (payload.orderNotes !== undefined) orderPatch.order_notes = normalizeText(payload.orderNotes) || null;
  if (payload.address !== undefined) orderPatch.address = normalizeText(payload.address) || null;
  if (payload.phone !== undefined) {
    const phone = normalizeText(payload.phone) || null;
    orderPatch.customer_phone = phone;
    orderPatch.customer_phone_digits = digits(phone).slice(-10) || null;
  }
  if (payload.pincode !== undefined) orderPatch.pincode = normalizeText(payload.pincode) || null;
  if (payload.shippingMethod !== undefined) orderPatch.shipping_method = normalizeText(payload.shippingMethod) || null;
  if (payload.awbNumber !== undefined) orderPatch.awb_number = normalizeText(payload.awbNumber) || null;

  if (Object.keys(orderPatch).length > 1) {
    const { error, count } = await supabase
      .from('indubindu_orders')
      .update(orderPatch, { count: 'exact' })
      .eq('id', resolvedOrderId);
    if (error) {
      const message = String(error.message || '');
      if ((orderPatch.cancelled_at !== undefined || orderPatch.raw !== undefined) && /cancelled_at|raw|schema cache/i.test(message)) {
        const retryPatch = { ...orderPatch };
        delete retryPatch.cancelled_at;
        delete retryPatch.raw;
        const retry = await supabase
          .from('indubindu_orders')
          .update(retryPatch, { count: 'exact' })
          .eq('id', resolvedOrderId);
        if (!retry.error) {
          if (retry.count === 0) throw new Error('Order not found');
        } else if (!okTableMissing(retry.error)) {
          throw new Error(retry.error.message);
        } else {
          return null;
        }
      } else {
        if (okTableMissing(error)) return null;
        throw new Error(error.message);
      }
    } else {
      if (count === 0) throw new Error('Order not found');
    }
  }

  if (itemPatch) {
    if (existingOrder) {
      const { count: existingItemCount, error: itemCountError } = await supabase
        .from('indubindu_order_items')
        .select('id', { count: 'exact', head: true })
        .eq('order_id', resolvedOrderId);
      if (itemCountError && !okTableMissing(itemCountError)) throw new Error(itemCountError.message);
      if (!existingItemCount) {
        await ensureOrderItemsFromRawOrder(existingOrder);
      }
    }
    itemPatch.updated_at = now;
    if (['cancel', 'ship', 'deliver', 'confirm'].includes(action)) {
      const { data: existingItems } = await supabase
        .from('indubindu_order_items')
        .select('id, raw, workflow_status')
        .eq('order_id', resolvedOrderId);
      if (existingItems) {
        for (const item of existingItems) {
          const currentRaw = item.raw && typeof item.raw === 'object' && !Array.isArray(item.raw) ? item.raw : {};
          const timeline = Array.isArray(currentRaw.stageTimeline) ? [...currentRaw.stageTimeline] : [];
          const itemStatus = normalizeText(item.workflow_status || currentRaw.workflowStatus || currentRaw.currentStage);
          // Never sweep removed/replaced or No-Fabric items into confirm/ship/deliver/cancel. A removed
          // item is out of the order (shipping it would un-remove it); a noFabric item is unresolved
          // (must not be shipped/delivered). Leave both exactly as-is so order actions ignore them.
          if (itemStatus !== 'cancelled' && itemStatus !== 'delivered' && itemStatus !== 'removed' && itemStatus !== 'noFabric' && currentRaw.removed !== true) {
            if (action === 'cancel') {
              // Items that were in active-work stages were already handled above by the
              // compensation code (they already have workflow_status='cancelled' and the
              // proper timeline + wage event trigger). Skip them here to avoid overwriting
              // the cancelledDuringWork markers.
              const alreadyCancelledByCompensation = normalizeText(item.workflow_status) === 'cancelled';
              if (!alreadyCancelledByCompensation) {
                timeline.push({ stage: 'cancelled', completedAt: now });
                const updatedRaw = mergeRaw(currentRaw, {
                  stageTimeline: timeline,
                  currentStage: 'cancelled',
                  workflowStatus: 'cancelled',
                  assignedWorkerId: null,
                  assignedWorkerName: null,
                });
                await supabase
                  .from('indubindu_order_items')
                  .update({
                    workflow_status: 'cancelled',
                    updated_at: now,
                    raw: updatedRaw
                  })
                  .eq('id', item.id);
              }
            } else if (action === 'ship' && itemStatus !== 'shipped') {
              timeline.push({ stage: 'shipped', completedAt: now });
              // Terminal stage must carry no worker in raw, or the integrity trigger
              // rejects the update. Rework items legitimately carry the original tailor
              // (assignedWorkerId) up to readyForShipping, so clear it explicitly here —
              // otherwise the shipped update silently fails and the item stays behind
              // while the order shows shipped.
              const updatedRaw = mergeRaw(currentRaw, {
                stageTimeline: timeline,
                currentStage: 'shipped',
                workflowStatus: 'shipped',
                assignedWorkerId: null,
                assignedWorkerName: null,
              });
              const { error: shipErr } = await supabase
                .from('indubindu_order_items')
                .update({
                  workflow_status: 'shipped',
                  updated_at: now,
                  raw: updatedRaw
                })
                .eq('id', item.id);
              if (shipErr) {
                throw new Error(`Failed to mark item ${item.id} shipped: ${shipErr.message}`);
              }
            } else if (action === 'deliver') {
              timeline.push({ stage: 'delivered', completedAt: now });
              const updatedRaw = mergeRaw(currentRaw, {
                stageTimeline: timeline,
                currentStage: 'delivered',
                workflowStatus: 'delivered',
                assignedWorkerId: null,
                assignedWorkerName: null,
              });
              const { error: deliverErr } = await supabase
                .from('indubindu_order_items')
                .update({
                  workflow_status: 'delivered',
                  updated_at: now,
                  raw: updatedRaw
                })
                .eq('id', item.id);
              if (deliverErr) {
                throw new Error(`Failed to mark item ${item.id} delivered: ${deliverErr.message}`);
              }
            } else if (action === 'confirm' && (itemStatus === 'pendingConfirmation' || itemStatus === 'pending_confirmation' || itemStatus === '')) {
              // Keep tag + raw mirror + history in lockstep on confirm (the old bulk update set only
              // the workflow_status column, leaving raw.currentStage/history at pendingConfirmation).
              const hasConfirmed = timeline.some((e: any) => normalizeText(e?.stage) === 'confirmed');
              if (!hasConfirmed) timeline.push({ stage: 'confirmed', startedAt: now });
              const updatedRaw = mergeRaw(currentRaw, {
                stageTimeline: timeline,
                currentStage: 'confirmed',
                workflowStatus: 'confirmed',
              });
              const confirmBase = { workflow_status: 'confirmed', updated_at: now, raw: updatedRaw };
              const { error: confirmErr } = await supabase
                .from('indubindu_order_items')
                .update({ ...confirmBase, inventory_status: 'pending' })
                .eq('id', item.id);
              if (confirmErr && /inventory_status|schema cache/i.test(String(confirmErr.message || ''))) {
                // Deployment without the inventory_status column — retry without it.
                await supabase.from('indubindu_order_items').update(confirmBase).eq('id', item.id);
              }
            }
          }
        }
      }
    } else {
      let query = supabase.from('indubindu_order_items').update(itemPatch).eq('order_id', resolvedOrderId);
      if (action === 'confirm') query = query.in('workflow_status', ['pendingConfirmation', 'pending_confirmation']);
      const { error } = await query;
      if (error) {
        const message = String(error.message || '');
        if (itemPatch.inventory_status !== undefined && /inventory_status|schema cache/i.test(message)) {
          const retryPatch = { ...itemPatch };
          delete retryPatch.inventory_status;
          let retryQuery = supabase.from('indubindu_order_items').update(retryPatch).eq('order_id', resolvedOrderId);
          if (action === 'confirm') retryQuery = retryQuery.in('workflow_status', ['pendingConfirmation', 'pending_confirmation']);
          const retry = await retryQuery;
          if (!retry.error) {
            const updatedDetails = await getOrderDetailsFromDb(resolvedOrderId);
            if (updatedDetails) return updatedDetails;
          }
          if (retry.error && !okTableMissing(retry.error)) throw new Error(retry.error.message);
        }
        if (okTableMissing(error)) return null;
        throw new Error(error.message);
      }
    }
  }

  const updatedDetails = await getOrderDetailsFromDb(resolvedOrderId);
  if (updatedDetails) {
    await refreshRecentOrderSearchIndex([updatedDetails.order.id]);
    // 'confirm' only flips item stage→'confirmed' and order→'confirmed' with NO worker/wage
    // side effects, so a scoped per-item refresh (lightweight /api/items/<id> patch on the
    // client) is sufficient and skips the heavy full dashboard reload that is slow on DO.
    // Every other action (cancel/ship/deliver/hold/resume) touches worker wages/notices that a
    // per-item patch wouldn't reflect, so it keeps the null payload → full reload (unchanged).
    const scopedPayload = action === 'confirm'
      ? { orderId: updatedDetails.order.id, itemIds: (updatedDetails.order.items || []).map((it: any) => String(it?.id || '')).filter(Boolean) }
      : null;
    await notifyDashboardRefresh('order-update', scopedPayload);
    return updatedDetails;
  }

  const { data: order, error: orderError } = await supabase
    .from('indubindu_orders')
    .select('*')
    .eq('id', resolvedOrderId)
    .maybeSingle();
  if (orderError) throw new Error(orderError.message);
  if (!order) throw new Error('Order not found');

  const { data: items, error: itemsError } = await supabase
    .from('indubindu_order_items')
    .select('*')
    .eq('order_id', resolvedOrderId)
    .order('created_at', { ascending: true });
  if (itemsError) throw new Error(itemsError.message);

  await refreshRecentOrderSearchIndex([order.id]);
  // See the note above: scope only 'confirm'; all other actions keep the full-reload signal.
  const scopedPayload = action === 'confirm'
    ? { orderId: String(order.id), itemIds: (items || []).map((it: any) => String(it?.id || '')).filter(Boolean) }
    : null;
  await notifyDashboardRefresh('order-update', scopedPayload);
  return {
    order,
    items: items || [],
  };
}


export const mapDbItem = (item: any, fallbackOrderId = '', fallbackUnitPrice = 0) => {
  const raw = item?.raw && typeof item.raw === 'object' ? item.raw : {};
  const resolvedStage = normalizeShipmentStage(
    normalizeText(item.workflow_status) || normalizeText(raw.currentStage) || normalizeText(raw.workflowStatus) || 'pendingConfirmation'
  );
  // readyForRework is intentionally excluded: it carries assignedWorkerId (the original tailor)
  // so the scanner can gate rework pickup to that worker only.
  const isQueueOrTerminal = [
    'pendingConfirmation',
    'readyForCutting',
    'readyForStitching',
    'readyForHandwork',
    'readyForQc',
    'readyForShipping',
    'shipped',
    'delivered',
    'cancelled',
    'onHold',
    'noFabric',
    'removed'
  ].includes(resolvedStage);

  if (isQueueOrTerminal && raw.assignedWorkerId !== undefined && raw.assignedWorkerId !== null) {
    console.error(`[DATA DISCREPANCY] Item ${item.id} is in queue/terminal stage ${resolvedStage} but has worker ${raw.assignedWorkerName} (ID: ${raw.assignedWorkerId}) assigned in raw.`);
  }

  const resolvedUnitPrice = Number(item.unit_price || 0) || previewLineItemUnitPrice(raw) || Number(fallbackUnitPrice || 0);
  const resolvedLinePrice = Number(item.line_price || 0) || previewLineItemLinePrice(raw) || (resolvedUnitPrice * Math.max(1, Number(item.quantity || 1))) || (Number(fallbackUnitPrice || 0) * Math.max(1, Number(item.quantity || 1)));
  const stableShopifyItem = normalizeText(item.id).startsWith('MI-SH-');
  const parentSku = stableShopifyItem
    ? (normalizeText(item.product_code) || normalizeText(raw.parentSku) || undefined)
    : (normalizeText(raw.parentSku) || normalizeText(item.product_code) || undefined);
  const isDualSet = isDualSetSku(parentSku);
  const columnSku = normalizeText(item.sku) || normalizeText(item.product_code);
  const rawDisplaySku = normalizeText(raw.displaySku);
  const rawChildSku = normalizeText(raw.childSku);

  // Harden fallback chain to demote purely numeric SKU options
  const isNumeric = (str?: string) => str ? /^\d+$/.test(str) : false;
  const cleanParentSku = isNumeric(parentSku) ? undefined : parentSku;
  const cleanColumnSku = isNumeric(columnSku) ? undefined : columnSku;
  const cleanRawDisplaySku = isNumeric(rawDisplaySku) ? undefined : rawDisplaySku;
  const cleanRawChildSku = isNumeric(rawChildSku) ? undefined : rawChildSku;
  const cleanExtractedSku = isNumeric(extractCatalogCode(item.product_name)) ? undefined : extractCatalogCode(item.product_name);

  const finalParentSku = cleanParentSku || cleanRawDisplaySku || cleanColumnSku || cleanRawChildSku || cleanExtractedSku || parentSku;
  const finalIsDualSet = isDualSetSku(finalParentSku);

  const normalizedSku = finalIsDualSet
    ? finalParentSku
    : (stableShopifyItem
      ? (cleanColumnSku || cleanRawDisplaySku || cleanExtractedSku || columnSku || rawDisplaySku || extractCatalogCode(item.product_name))
      : (cleanRawDisplaySku || cleanColumnSku || cleanExtractedSku || rawDisplaySku || columnSku || extractCatalogCode(item.product_name)));
  return {
    id: String(item.id || ''),
    orderId: String(item.order_id || fallbackOrderId),
    orderNumber: normalizeText(item.order_number),
    productName: normalizeText(item.product_name),
    sku: normalizedSku || 'UNKNOWN-SKU',
    displaySku: finalIsDualSet ? finalParentSku : (stableShopifyItem ? (cleanColumnSku || cleanRawDisplaySku || columnSku || rawDisplaySku || undefined) : (cleanRawDisplaySku || rawDisplaySku || undefined)),
    parentSku: finalParentSku,
    childSku: finalIsDualSet ? finalParentSku : (stableShopifyItem ? (cleanColumnSku || cleanRawChildSku || columnSku || rawChildSku || undefined) : (cleanRawChildSku || cleanColumnSku || rawChildSku || columnSku || undefined)),
    subItemLabel: finalIsDualSet ? undefined : (normalizeText(raw.subItemLabel) || subItemLabelForSku((stableShopifyItem ? (cleanColumnSku || columnSku) : (cleanRawChildSku || rawChildSku || cleanColumnSku || columnSku)) || item.sku) || undefined),
    size: normalizeText(item.size) || 'NA',
    quantity: Math.max(1, Number(item.quantity || 1)),
    barcode: normalizeText(item.barcode),
    currentStage: resolvedStage as any,
    workflowStatus: resolvedStage as any,
    // Required ManufacturingItem fields with safe defaults (may be enriched by caller with order data)
    priority: (normalizeText(raw.priority || raw.orderPriority) as any) || 'medium',
    customer: normalizeText(raw.customer || raw.customerName) || '',
    handworkRequired: !!(raw.handworkRequired),
    inventoryAvailable: !!(raw.inventoryAvailable),
    customerNote: normalizeText(raw.customerNote || raw.note) || undefined,
    customerPhone: normalizeText(raw.customerPhone) || undefined,
    customerEmail: normalizeText(raw.customerEmail) || undefined,
    orderStatus: normalizeText(raw.orderStatus) as any || undefined,
    legacyBarcodes: Array.isArray(raw.legacyBarcodes) ? raw.legacyBarcodes : [],
    // Inventory
    inventoryUsed: typeof item.inventory_used === 'boolean' ? item.inventory_used : raw.inventoryUsed,
    inventoryQuantityUsed: Math.max(0, Number(item.inventory_quantity_used ?? raw.inventoryQuantityUsed ?? 0)),
    inventoryStatus: normalizeText(item.inventory_status) as any || raw.inventoryStatus || undefined,
    inventorySource: (normalizeText(raw.inventorySource) || undefined) as any,
    itemNotes: normalizeText(item.item_notes) || undefined,
    adminNote: normalizeText(item.item_notes) || normalizeText(raw.adminNote) || undefined,
    unitPrice: resolvedUnitPrice,
    linePrice: resolvedLinePrice,
    createdAt: normalizeText(item.created_at),
    updatedAt: normalizeText(item.updated_at),
    dueDate: normalizeText(item.due_date),
    productionCodes: Array.isArray(item.production_codes) ? item.production_codes : (Array.isArray(raw.productionCodes) ? raw.productionCodes : []),
    productImage: normalizeText(item.image_url) || undefined,
    variantId: normalizeText(item.variant_id) || undefined,
    assignedWorkerId: isQueueOrTerminal ? undefined : (raw.assignedWorkerId ? Number(raw.assignedWorkerId) : undefined),
    assignedWorkerName: isQueueOrTerminal ? undefined : (normalizeText(raw.assignedWorkerName) || undefined),
    qrGeneratedAt: normalizeText(raw.qrGeneratedAt) || undefined,
    qrGeneratedBy: raw.qrGeneratedBy ? Number(raw.qrGeneratedBy) : undefined,
    qrDownloadedAt: normalizeText(raw.qrDownloadedAt) || undefined,
    qrQueueRemovedAt: normalizeText(raw.qrQueueRemovedAt) || undefined,
    qcQueueRemovedAt: normalizeText(raw.qcQueueRemovedAt) || undefined,
    qcDecision: raw.qcDecision || undefined,
    previouslyRejected: raw.previouslyRejected === true || undefined,
    // Set on resume; keeps a just-resumed item visible in the Hold tab (marked "Resumed") until a
    // manager clears it there. Independent of workflow_status (the item is back at a real ready stage).
    holdResolvedPending: raw.holdResolvedPending === true || undefined,
    stageTimeline: Array.isArray(raw.stageTimeline) ? raw.stageTimeline : [],
    productType: normalizeText(item.product_type) || normalizeText(raw.productType) || undefined,
    // No Fabric handling flags (see no-fabric flow).
    noFabricAt: normalizeText(raw.noFabricAt) || undefined,
    noFabricBy: normalizeText(raw.noFabricBy) || undefined,
    removed: raw.removed === true || undefined,
    removedReason: (normalizeText(raw.removedReason) as 'noFabric' | 'replaced') || undefined,
    removedAt: normalizeText(raw.removedAt) || undefined,
    replacedByItemId: normalizeText(raw.replacedByItemId) || undefined,
    replacedFromItemId: normalizeText(raw.replacedFromItemId) || undefined,
    noFabricListDismissedAt: normalizeText(raw.noFabricListDismissedAt) || undefined,
  };
};

export async function getItemFromDb(itemId: string) {
  getSupabase();
  if (!supabase) return null;

  const identity = normalizeScannedItemToken(itemId);
  const variants = Array.from(new Set([identity.canonical, ...identity.variants].map(normalizeText).filter(Boolean)));
  if (!variants.length) return null;

  const [idLookup, barcodeLookup] = await Promise.all([
    supabase.from('indubindu_order_items').select('*').in('id', variants).limit(5),
    supabase.from('indubindu_order_items').select('*').in('barcode', variants).limit(5),
  ]);

  const firstError = idLookup.error || barcodeLookup.error;
  if (firstError && !okTableMissing(firstError)) throw new Error(firstError.message);

  const rows = [...(idLookup.data || []), ...(barcodeLookup.data || [])];
  const unique = Array.from(new Map(rows.map((row: any) => [normalizeText(row.id), row])).values());
  const exact = unique.find((row: any) => variants.includes(normalizeText(row.id)) || variants.includes(normalizeText(row.barcode))) || unique[0];
  if (!exact) return null;

  // The custom stitching size the admin enters in the Inventory tab is stored on the inventory
  // variant (product_code + size), NOT on the order item. Look it up here so the worker app can show
  // it as "Measurements" (single value, or top:::bottom for KS sets). Read-only enrichment.
  const catalogCode = extractCatalogCode(exact.product_code)
    || extractCatalogCode(exact.sku)
    || normalizeText(exact.product_code)
    || normalizeText(exact.sku);
  const itemSize = normalizeSize(exact.size);

  // The base item (what the scanner truly needs) must ALWAYS be returned once a row is found. The
  // order/inventory enrichment below is best-effort: if any enrichment query errors (missing column,
  // transient DB issue, etc.) we MUST NOT let it throw, or the whole /lookup fails and the app shows
  // a misleading "no matching item found" for an item that exists. So enrich inside try/catch.
  const mapped = mapDbItem(exact);
  const orderId = normalizeText(exact.order_id);
  try {
    const [orderResult, variantResult] = await Promise.all([
      orderId && supabase
        ? supabase.from('indubindu_orders').select('customer_name, customer_phone, status, payment_type, order_notes').eq('id', orderId).maybeSingle()
        : Promise.resolve({ data: null }),
      catalogCode && supabase
        ? supabase.from('indubindu_inventory_variants').select('size, custom_size').eq('product_code', catalogCode)
        : Promise.resolve({ data: null }),
    ]);

    const variantRows = ((variantResult as any)?.data || []) as Array<{ size?: string; custom_size?: string }>;
    const sizeMatch = variantRows.find(
      (variant) => normalizeSize(variant.size) === itemSize && normalizeText(variant.custom_size),
    );
    const customSize = sizeMatch ? normalizeText(sizeMatch.custom_size) || undefined : undefined;

    const orderRow = (orderResult as any)?.data;
    if (!orderRow) return customSize ? { ...mapped, customSize } : mapped;
    const raw = exact?.raw && typeof exact.raw === 'object' ? exact.raw as Record<string, any> : {};
    return {
      ...mapped,
      customSize,
      customer: normalizeText(raw.customer || raw.customerName || orderRow.customer_name) || '',
      customerPhone: normalizeText(raw.customerPhone || orderRow.customer_phone) || undefined,
      orderStatus: normalizeText(orderRow.status) as any || mapped.orderStatus,
      // The human "order note" (Shopify order.note) lives on the order, not the line item. Ship it on the
      // item payload so the app shows it instantly (no second /orders/:id round trip) — same as item notes.
      orderNotes: normalizeText(orderRow.order_notes) || undefined,
    };
  } catch (enrichErr) {
    console.warn('[getItemFromDb] enrichment failed, returning base item:', (enrichErr as Error).message);
    return mapped;
  }
}

const fetchCompletedItemsForWorkerFromLedger = async (workerId: number, limit = 1000) => {
  getSupabase();
  if (!supabase || !workerId) return [];

  const [eventsResult, workerDataResult, ratesDataResult] = await Promise.all([
    supabase
      .from('indubindu_worker_wage_events')
      .select('item_id, order_id, order_number, worker_id, worker_name, stage, wage_role, event_kind, earnings, completed_at, work_date')
      .eq('worker_id', workerId)
      .order('completed_at', { ascending: false })
      .limit(limit),
    supabase
      .from('indubindu_team_users')
      .select('role')
      .eq('id', workerId)
      .maybeSingle(),
    supabase
      .from('indubindu_wages_rates')
      .select('item_category, rate'),
  ]);

  if (eventsResult.error) {
    if (okTableMissing(eventsResult.error)) return [];
    throw new Error(eventsResult.error.message);
  }

  const wageEvents = eventsResult.data || [];
  if (!wageEvents.length) return [];

  const workerRole = workerDataResult.data?.role || '';
  const ratesMap: Record<string, number> = {};
  if (ratesDataResult.data) {
    ratesDataResult.data.forEach((row: any) => {
      ratesMap[row.item_category] = Number(row.rate || 0);
    });
  }

  const itemIds = wageEvents.map((event: any) => String(event.item_id || '').trim()).filter(Boolean);
  const itemRows = await selectRowsByIds('indubindu_order_items', itemIds, '*');
  const itemRowsById = new Map(itemRows.map((item: any) => [String(item.id || '').trim(), item]));

  const orderIds = Array.from(new Set([
    ...itemRows.map((item: any) => String(item.order_id || '').trim()),
    ...wageEvents.map((event: any) => String(event.order_id || '').trim()),
  ].filter(Boolean)));
  const orderRows = await selectRowsByIds('indubindu_orders', orderIds, 'id, order_number, customer_name, customer_phone, customer_email, created_at, due_date, status, payment_type');
  const orderRowsById = new Map(orderRows.map((order: any) => [String(order.id || '').trim(), order]));

  // The single rejection wage (migration 20260613120000): qc_rejection = +rate (a separate QC
  // incentive entry), rework_penalty = -rate (a separate tailor penalty entry). Recomputed on read
  // from the current rate. These are NOT deduped per item (a QC can reject the same item twice → two
  // incentive entries) and are tagged with `wageKind` so the app renders them as their own signed rows.
  const rejectionRate = Number(ratesMap['rejection'] || 0);

  type LedgerEntry = ReturnType<typeof mapDbItem> & {
    ledgerEarnings?: number;
    ledgerWorkDate?: string;
    ledgerCompletedAt?: string;
    wageKind?: 'normal' | 'rejectionBonus' | 'reworkPenalty';
  };
  const ledgerEntries: LedgerEntry[] = [];
  const seenStageItems = new Set<string>();
  wageEvents.forEach((event: any) => {
    const eventItemId = String(event.item_id || '').trim();
    if (!eventItemId) return;
    const eventKind = String(event.event_kind || 'stage');
    // Normal completions stay one-per-item (most recent wins); adjustments are per-occurrence.
    if (eventKind === 'stage' && seenStageItems.has(eventItemId)) return;

    const item = itemRowsById.get(eventItemId) || {};
    const orderId = String(item.order_id || event.order_id || '').trim();
    const order = orderRowsById.get(orderId) || {};
    const raw = item?.raw && typeof item.raw === 'object' && !Array.isArray(item.raw) ? item.raw : {};
    const resolvedStage = normalizeText(item.workflow_status || raw.currentStage || raw.workflowStatus || event.stage || 'confirmed') || 'confirmed';
    const timeline = Array.isArray(raw.stageTimeline) ? [...raw.stageTimeline] : [];
    const workerIdNum = Number(event.worker_id || workerId);
    const hasLedgerCompletion = timeline.some((entry: any) => (
      Number(entry?.workerId || 0) === workerIdNum
      && String(entry?.stage || '') === String(event.stage || '')
      && !!entry?.completedAt
    ));
    if (!hasLedgerCompletion) {
      timeline.push({
        stage: String(event.stage || resolvedStage),
        workerId: workerIdNum,
        workerName: String(event.worker_name || raw.assignedWorkerName || '').trim() || undefined,
        completedAt: String(event.completed_at || ''),
      });
    }

    const mapped = mapDbItem({
      ...item,
      order_number: item.order_number || event.order_number || order.order_number,
      raw: {
        ...raw,
        stageTimeline: timeline,
        currentStage: resolvedStage,
        workflowStatus: resolvedStage,
        customer: raw.customer || order.customer_name,
        customerPhone: raw.customerPhone || order.customer_phone,
        customerEmail: raw.customerEmail || order.customer_email,
        orderStatus: raw.orderStatus || order.status,
        orderPaymentType: raw.orderPaymentType || order.payment_type,
      },
    });
    
    const ledgerWorkDate = String(event.work_date || '').slice(0, 10) || undefined;
    const ledgerCompletedAt = String(event.completed_at || '') || undefined;

    if (eventKind === 'qc_rejection' || eventKind === 'rework_penalty') {
      const signed = eventKind === 'qc_rejection' ? rejectionRate : -rejectionRate;
      ledgerEntries.push({
        ...mapped,
        // A unique id per adjustment occurrence (same item can recur) so the app keys/dedupes cleanly.
        id: `${mapped.id}::${eventKind}::${ledgerCompletedAt || ''}`,
        stageTimeline: [],
        wageKind: eventKind === 'qc_rejection' ? 'rejectionBonus' : 'reworkPenalty',
        ledgerEarnings: signed,
        ledgerWorkDate,
        ledgerCompletedAt,
      });
      return;
    }

    seenStageItems.add(eventItemId);
    const computedEarnings = getWorkerItemEarningRate(workerRole, mapped, ratesMap);
    ledgerEntries.push({
      ...mapped,
      // The full stageTimeline is the largest field on the row and the Insights tab no longer needs
      // it (it reads ledgerCompletedAt below for the displayed completion time). Ship an empty array
      // instead of the whole history to cut this payload roughly in half. This is a RESPONSE-shape
      // trim only — nothing about what's stored in the DB or how wages are computed changes.
      stageTimeline: [],
      wageKind: 'normal',
      ledgerEarnings: computedEarnings < 0 ? 0 : computedEarnings,
      ledgerWorkDate,
      ledgerCompletedAt,
    });
  });

  return ledgerEntries.sort((a, b) => {
    const at = (item: LedgerEntry) => Date.parse(String(item.ledgerCompletedAt || '')) || 0;
    return at(b) - at(a);
  });
};

export async function listItemsFromDb(options?: {
  stage?: string;
  assignedTo?: string | number;
  completedBy?: string | number;
  barcode?: string;
  limit?: number;
}) {
  getSupabase();
  if (!supabase) return null;

  const stage = normalizeText(options?.stage);
  const assignedTo = normalizeText(options?.assignedTo);
  const completedBy = normalizeText(options?.completedBy);
  const barcode = normalizeText(options?.barcode);
  const limit = Math.min(500, Math.max(1, Number(options?.limit || 200)));

  if (barcode) {
    const item = await getItemFromDb(barcode);
    return item ? [item] : [];
  }

  const workerIdNum = Number(completedBy || 0);
  if (workerIdNum > 0 && !stage && !assignedTo && !barcode) {
    const ledgerItems = await fetchCompletedItemsForWorkerFromLedger(workerIdNum, limit);
    return ledgerItems.slice(0, limit);
  }

  let query = supabase
    .from('indubindu_order_items')
    .select('*')
    .order('updated_at', { ascending: false })
    .limit(limit);

  if (stage) query = query.eq('workflow_status', stage);
  if (assignedTo) query = query.eq('raw->>assignedWorkerId', assignedTo);

  const { data, error } = await query;
  if (error) {
    if (okTableMissing(error)) return null;
    throw new Error(error.message);
  }

  let rows = data || [];
  if (completedBy) {
    rows = rows.filter((row: any) => {
      const raw = row.raw && typeof row.raw === 'object' && !Array.isArray(row.raw) ? row.raw : {};
      const timeline = Array.isArray(raw.stageTimeline) ? raw.stageTimeline : [];
      return timeline.some((entry: any) => String(entry?.workerId || '') === completedBy && !!entry?.completedAt);
    });
  }

  // Enrich each item with its order-level note so the queue list (and the item screen opened from it)
  // can render the order note immediately, instead of a slow per-item /orders/:id fetch. One cheap
  // batched lookup of just (id, order_notes) — no full-order serialization.
  const orderIds = Array.from(new Set(rows.map((row: any) => normalizeText(row.order_id)).filter(Boolean)));
  const orderNotesById = new Map<string, string>();
  if (orderIds.length) {
    const { data: orderRows } = await supabase
      .from('indubindu_orders')
      .select('id, order_notes')
      .in('id', orderIds);
    (orderRows || []).forEach((order: any) => {
      const note = normalizeText(order.order_notes);
      if (note) orderNotesById.set(normalizeText(order.id), note);
    });
  }

  return rows.map((row: any) => {
    const mapped = mapDbItem(row);
    const note = orderNotesById.get(normalizeText(row.order_id));
    return note ? { ...mapped, orderNotes: note } : mapped;
  });
}

export async function updateItemInDb(itemId: string, payload: Record<string, any>) {
  getSupabase();
  if (!supabase) return null;
  const identity = normalizeScannedItemToken(itemId);
  const id = identity.canonical;
  if (!id) throw new Error('itemId is required.');

  let { data: existing, error: existingError } = await supabase
    .from('indubindu_order_items')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (existingError) {
    if (okTableMissing(existingError)) return null;
    throw new Error(existingError.message);
  }

  if (!existing) {
    const variantTokens = Array.from(new Set([id, ...identity.variants].filter(Boolean)));
    const [idLookup, barcodeLookup] = await Promise.all([
      supabase
        .from('indubindu_order_items')
        .select('*')
        .in('id', variantTokens)
        .limit(3),
      supabase
        .from('indubindu_order_items')
        .select('*')
        .in('barcode', variantTokens)
        .limit(3),
    ]);
    const lookupError = idLookup.error || barcodeLookup.error;
    if (lookupError) {
      if (okTableMissing(lookupError)) return null;
      throw new Error(lookupError.message);
    }
    const rows = [...(idLookup.data || []), ...(barcodeLookup.data || [])];
    const uniqueRows = Array.from(new Map(rows.map((row: any) => [normalizeText(row.id), row])).values());
    if (uniqueRows.length > 1) {
      const exact = uniqueRows.find((row: any) => normalizeText(row.id) === id || normalizeText(row.barcode) === id);
      if (!exact) {
        throw new Error(`Ambiguous item match for ${id}. Scan the exact item QR instead of an order-level token.`);
      }
      existing = exact;
    } else {
      existing = uniqueRows[0] || null;
    }
  }
  if (!existing) {
    const source = payload.batch && typeof payload.batch === 'object' && !Array.isArray(payload.batch)
      ? payload.batch as Record<string, any>
      : payload;
    const orderId = normalizeText(source.orderId || source.order_id);
    const orderNumber = normalizeText(source.orderNumber || source.order_number);
    const candidateTokens = Array.from(new Set([
      ...identity.variants,
      id,
      normalizeText(source.id),
      normalizeText(source.barcode),
      normalizeText(source.scanBarcode),
      normalizeText(source.itemBarcode),
      normalizeText(source.itemId),
      normalizeText(source.product_code),
      normalizeText(source.sku),
      normalizeText(source.parentSku),
      normalizeText(source.childSku),
      orderId && id ? buildCanonicalBarcode(orderId, id) : '',
      orderId && normalizeText(source.barcode) ? buildCanonicalBarcode(orderId, normalizeText(source.barcode)) : '',
    ].filter(Boolean)));

    const candidateQueries: any[] = [];
    if (orderId) {
      candidateQueries.push(
        supabase
          .from('indubindu_order_items')
          .select('*')
          .eq('order_id', orderId)
      );
    }
    if (orderNumber) {
      candidateQueries.push(
        supabase
          .from('indubindu_order_items')
          .select('*')
          .eq('order_number', orderNumber)
      );
    }

    for (const query of candidateQueries) {
      const { data: rows, error } = await query;
      if (error) {
        if (okTableMissing(error)) return null;
        throw new Error(error.message);
      }

      const tokenMatched = (rows || []).find((row: any) => {
        const raw = row?.raw && typeof row.raw === 'object' ? row.raw as Record<string, any> : {};
        const rowTokens = [
          row.id,
          row.barcode,
          row.product_code,
          row.sku,
          raw.barcode,
          raw.product_code,
          raw.sku,
          raw.parentSku,
          raw.childSku,
          raw.displaySku,
        ].map((token) => normalizeText(token)).filter(Boolean);
        return rowTokens.some((token) => candidateTokens.includes(token));
      });
      const matched = tokenMatched || (rows || []).find((row: any) => {
        const raw = row?.raw && typeof row.raw === 'object' ? row.raw as Record<string, any> : {};
        const sourceSku = normalizeText(source.parentSku || source.product_code || source.sku);
        const rowSku = normalizeText(row.product_code || row.sku || raw.product_code || raw.sku || raw.parentSku || raw.displaySku || raw.childSku);
        const sourceSize = normalizeSize(source.size);
        const rowSize = normalizeSize(row.size || raw.size);

        if (orderId && normalizeText(row.order_id) !== orderId) {
          return false;
        }

        if (sourceSku && rowSku && sourceSku === rowSku) {
          if (!sourceSize || !rowSize || sourceSize === rowSize) return true;
        }

        return false;
      });

      if (matched) {
        existing = matched;
        break;
      }
    }
  }
  if (!existing) throw new Error('Item not found.');

  const batch = payload.batch && typeof payload.batch === 'object' && !Array.isArray(payload.batch)
    ? payload.batch as Record<string, any>
    : null;
  const source = batch || payload;
  const action = normalizeText(payload.action);
  const now = new Date().toISOString();
  const patch: Record<string, any> = {};
  const rawPatch: Record<string, any> = {};
  const currentRaw = existing.raw && typeof existing.raw === 'object' ? existing.raw as Record<string, any> : {};
  let inventoryDeduction: { id: string; quantity: number } | null = null;
  // Set only by the QC-reject "no tailor → back to inventory check" branch: the ready-stock unit
  // that was pulled when the item was sent straight to QC is returned to the shelf (the rejected
  // piece bounces back to inventory check as a fresh order). Matched by product_code + size, the
  // same way the use-stock path originally found the variant.
  let inventoryRestore: { productCode: string; size: string; quantity: number } | null = null;

  // ---- Single-pass stage + timeline accumulator ----------------------------------------------
  // Every stage-changing block (workflow move, inventory routing, QC) advances state through the
  // SAME pending model below instead of independently rebuilding `rawPatch.stageTimeline` from the
  // original row. That independent rebuild was the root cause of (a) lost/duplicate history entries
  // and (b) the status tag (workflow_status) drifting out of sync with the Product Status History.
  // The authoritative current stage is the workflow_status column (what mapDbItem surfaces as the
  // tag); raw is only a fallback for legacy rows where the column is empty.
  const isManagerOrAdmin = ['manager', 'admin'].includes(normalizeText(payload.actorRole));
  let pendingStage = normalizeShipmentStage(
    normalizeText(existing.workflow_status)
    || normalizeText(currentRaw.currentStage)
    || normalizeText(currentRaw.workflowStatus)
    || '',
  );
  // Seeded ONCE from the original row, then only mutated in place so later blocks build on earlier ones.
  const pendingTimeline: any[] = Array.isArray(currentRaw.stageTimeline)
    ? currentRaw.stageTimeline.map((entry: any) => ({ ...entry }))
    : [];
  let stageChanged = false;

  // Advance the pending stage and append a timeline entry, closing the previous open active (`in*`)
  // entry and de-duping. `force` bypasses the forward-only DAG for routing/QC transitions that are
  // legitimate but not plain workflow steps (those callers gate the source stage themselves).
  const advanceStage = (
    targetStageRaw: string,
    opts: { workerId?: number; workerName?: string; force?: boolean } = {},
  ) => {
    const targetStage = normalizeShipmentStage(normalizeText(targetStageRaw));
    if (!targetStage) return;
    const fromStage = pendingStage;

    if (!isManagerOrAdmin && !opts.force && fromStage && targetStage !== fromStage) {
      const allowed = WORKFLOW_ALLOWED_TRANSITIONS[fromStage];
      if (allowed !== undefined && !allowed.has(targetStage)) {
        throw new Error(
          `Invalid transition: '${fromStage}' → '${targetStage}' is not a valid workflow step.`,
        );
      }
    }

    const workerId = opts.workerId ?? undefined;
    const workerName = opts.workerName ?? undefined;

    const hasTimelineStage = (stage: string) => pendingTimeline.some((entry: any) => normalizeText(entry?.stage) === stage);
    const seedCompletedStage = (stage: string) => {
      if (!stage || hasTimelineStage(stage)) return;
      pendingTimeline.push({ stage, startedAt: now, completedAt: now });
    };
    const expectedReadyStage = ACTIVE_STAGE_TO_READY_STAGE[targetStage];
    if (expectedReadyStage && !hasTimelineStage(expectedReadyStage)) {
      if (expectedReadyStage === 'readyForCutting') seedCompletedStage('confirmed');
      seedCompletedStage(expectedReadyStage);
    }

    // Close the previously open stage when we leave it. Wages still only use completed paid `in*`
    // entries, but closing queue entries gives Product Status History real from-to intervals and
    // prevents a stale open readyForQc row from hiding a later readyForQc pass after rework.
    if (fromStage && fromStage !== targetStage) {
      const openPrev = [...pendingTimeline].reverse().find((entry: any) =>
        normalizeText(entry?.stage) === fromStage && !entry?.completedAt)
        || [...pendingTimeline].reverse().find((entry: any) => normalizeText(entry?.stage) === fromStage);
      if (openPrev && !openPrev.completedAt) {
        openPrev.completedAt = now;
        if (fromStage.startsWith('in')) {
          if (workerId && !openPrev.workerId) openPrev.workerId = workerId;
          if (workerName && !openPrev.workerName) openPrev.workerName = workerName;
        }
      }
    }

    // De-dupe: never append a second still-open entry for the target stage.
    const alreadyOpen = [...pendingTimeline].reverse().find((entry: any) =>
      normalizeText(entry?.stage) === targetStage && !entry?.completedAt);
    if (!alreadyOpen) {
      pendingTimeline.push({
        stage: targetStage,
        startedAt: now,
        // Only active (`in*`) stages carry a worker; queue stages stay unassigned (see section 53).
        workerId: targetStage.startsWith('in') ? workerId : undefined,
        workerName: targetStage.startsWith('in') ? workerName : undefined,
      });
    }

    pendingStage = targetStage;
    stageChanged = true;
  };

  // Stages at which an inventory routing decision is legitimately made. Routing an item that has
  // already advanced past this point (e.g. an item already in QC) is a backward rewind and must be
  // rejected for non-privileged actors — this is what was silently sending QC items back to cutting.
  const INVENTORY_ROUTABLE_STAGES = new Set(['', 'confirmed', 'readyForCutting', 'inCutting']);

  if (source.size !== undefined) patch.size = normalizeSize(source.size);
  if (source.itemNotes !== undefined) {
    const nextItemNote = normalizeText(source.itemNotes) || null;
    patch.item_notes = nextItemNote;
    rawPatch.itemNotes = nextItemNote || undefined;
    rawPatch.adminNote = nextItemNote || undefined;
  }

  const nextStage = normalizeText(source.nextStage);
  const resolvedNextStage = source.assignmentAction === 'assign'
    ? READY_STAGE_TO_ACTIVE_STAGE[nextStage] || nextStage
    : nextStage;
  if (resolvedNextStage) {
    const normalizedResolvedStage = normalizeShipmentStage(resolvedNextStage);
    const workerId = payload.workerId ? Number(payload.workerId) : (currentRaw.assignedWorkerId ? Number(currentRaw.assignedWorkerId) : undefined);
    const workerName = normalizeText(payload.workerName) || normalizeText(currentRaw.assignedWorkerName) || undefined;

    // DAG enforcement + timeline accumulation happen inside advanceStage (single source of truth).
    advanceStage(normalizedResolvedStage, { workerId, workerName });

    if (normalizedResolvedStage.startsWith('in') && workerId) {
      rawPatch.assignedWorkerId = workerId;
      rawPatch.assignedWorkerName = workerName;
    } else if (normalizedResolvedStage.startsWith('readyFor') || ['shipped', 'delivered'].includes(normalizedResolvedStage)) {
      rawPatch.assignedWorkerId = null;
      rawPatch.assignedWorkerName = null;
    }
  }

  if (source.assignmentAction === 'assign' && source.workerId) {
    const workerId = Number(source.workerId);
    const { data: worker, error: workerError } = await supabase
      .from('indubindu_team_users')
      .select('id, name')
      .eq('id', workerId)
      .maybeSingle();
    if (workerError && !okTableMissing(workerError)) throw new Error(workerError.message);
    rawPatch.assignedWorkerId = workerId;
    rawPatch.assignedWorkerName = normalizeText(worker?.name) || undefined;
  } else if (source.assignmentAction === 'unassign') {
    rawPatch.assignedWorkerId = null;
    rawPatch.assignedWorkerName = null;
  }

  if (action === 'inventory-decision' || (action === 'generate-qr' && payload.inventoryDecision === true)) {
    const requestedNextStage = normalizeText(payload.nextStage);
    // Inventory routing: use stock → skip straight to readyForQc; otherwise make → readyForCutting.
    const routedStage = requestedNextStage === 'readyForCutting' || requestedNextStage === 'readyForQc'
      ? requestedNextStage
      : (payload.useInventory ? 'readyForQc' : 'readyForCutting');
    // CUTTING must never consult or consume ready stock — it only queues the item to be made. Force
    // useInventory off for the cutting target so a stray client flag can't deduct inventory (the
    // "send for cutting also deducted stock" bug). Only the QC target consumes one unit of stock.
    const useInventory = routedStage === 'readyForQc' ? !!payload.useInventory : false;
    // Guard against re-routing an item that already advanced past the cutting/QC decision point.
    // Without this, an inventory-decision firing on an item already in QC silently rewound its
    // workflow_status back to readyForCutting (the "QC went back to cutting" report).
    // EXCEPTION: routing an item to the stage it is ALREADY at is idempotent, not a rewind — allow
    // it so an item that already reached readyForQc isn't permanently "blocked" from the
    // inventory-check "Send for QC" action (it simply no-ops and the UI refreshes off stale state).
    if (!isManagerOrAdmin && pendingStage !== routedStage && !INVENTORY_ROUTABLE_STAGES.has(pendingStage)) {
      throw new Error(
        `Inventory routing is not allowed for an item already at stage '${pendingStage}'.`,
      );
    }
    if (useInventory) {
      const alreadyUsedInventory = existing.inventory_used === true
        && Math.max(0, Number(existing.inventory_quantity_used || 0)) > 0;
      const inventoryId = normalizeText(payload.inventoryId);
      let inventoryRow: any = null;
      if (inventoryId && !alreadyUsedInventory) {
        const { data: rows, error: inventoryError } = await supabase
          .from('indubindu_inventory_variants')
          .select('*')
          .eq('id', inventoryId)
          .limit(1);
        if (inventoryError && !okTableMissing(inventoryError)) throw new Error(inventoryError.message);
        inventoryRow = rows?.[0] || null;
      }
      if (!inventoryRow && !alreadyUsedInventory) {
        const itemSku = normalizeText(existing.product_code) || extractCatalogCode(existing.product_name) || normalizeText(existing.sku);
        const itemSize = normalizeSize(existing.size);
        const { data: rows, error: inventoryError } = await supabase
          .from('indubindu_inventory_variants')
          .select('*')
          .eq('product_code', itemSku)
          .eq('size', itemSize)
          .limit(1);
        if (inventoryError && !okTableMissing(inventoryError)) throw new Error(inventoryError.message);
        inventoryRow = rows?.[0] || null;
      }
      if (!alreadyUsedInventory && (!inventoryRow || Number(inventoryRow.quantity || 0) <= 0)) {
        throw new Error('No matching ready inventory is available for this SKU/size.');
      }
      const availableQuantity = alreadyUsedInventory
        ? Math.max(0, Math.floor(Number(existing.inventory_quantity_used || 0)))
        : Math.max(0, Math.floor(Number(inventoryRow.quantity || 0)));
      const requestedQuantity = Math.max(1, Math.floor(Number(payload.inventoryQuantityUsed || payload.quantityUsed || existing.quantity || 1)));
      const usedQuantity = Math.min(Math.max(1, Math.floor(Number(existing.quantity || 1))), availableQuantity, requestedQuantity);
      if (usedQuantity <= 0) throw new Error('Requested inventory quantity is not available.');
      inventoryDeduction = alreadyUsedInventory ? null : { id: normalizeText(inventoryRow.id), quantity: usedQuantity };
      patch.inventory_used = true;
      patch.inventory_status = 'in_stock';
      patch.inventory_quantity_used = usedQuantity;
      rawPatch.inventorySource = alreadyUsedInventory
        ? normalizeText(currentRaw.inventorySource) || undefined
        : normalizeText(inventoryRow.source) || normalizeText(payload.inventoryId) || undefined;
    } else {
      patch.inventory_used = false;
      patch.inventory_status = 'out_of_stock';
      patch.inventory_quantity_used = 0;
    }
    // force: routing readyForCutting → readyForQc (inventory skip) is legitimate but not a plain DAG
    // step; the backward-rewind case is already blocked by the INVENTORY_ROUTABLE_STAGES gate above.
    // (routedStage computed above, before the rewind guard.)
    advanceStage(routedStage, { force: true });
    rawPatch.assignedWorkerId = null;
    rawPatch.assignedWorkerName = null;
  }

  if (action === 'generate-qr') {
    rawPatch.qrGeneratedAt = now;
    rawPatch.qrGeneratedBy = payload.workerId ? Number(payload.workerId) : undefined;
  }

  if (action === 'mark-qr-downloaded') {
    rawPatch.qrDownloadedAt = now;
  }

  if (action === 'remove-from-qr-queue') {
    rawPatch.qrQueueRemovedAt = now;
  }

  if (action === 'remove-from-qc-queue') {
    rawPatch.qcQueueRemovedAt = now;
  }

  if (action === 'qc') {
    const approved = !!payload.approved;
    const rejectionReason = normalizeText(payload.rejectionReason);
    if (!approved && !rejectionReason) throw new Error('Rejection reason is required for QC rejection.');
    // QC can only be acted on from the ready-for-QC or in-Quality-Check stage (mirrors the app guard).
    if (!isManagerOrAdmin && !['readyForQc', 'inQualityCheck'].includes(pendingStage)) {
      throw new Error(
        `QC can only be performed from the ready-for-QC or in-Quality-Check stage (item is at '${pendingStage}').`,
      );
    }
    const inspectorId = payload.inspectorId ? Number(payload.inspectorId) : undefined;
    let inspectorName = normalizeText(payload.inspectorName) || normalizeText(currentRaw.assignedWorkerName) || undefined;
    // The QC stage entry must always carry the inspector's NAME (not just an id). If the client
    // did not send a name and none is on the item, resolve it from the team roster so the Product
    // Status History never shows a bare "Worker #N" for the QC stage.
    if (!inspectorName && inspectorId) {
      const { data: inspector, error: inspectorError } = await supabase
        .from('indubindu_team_users')
        .select('id, name')
        .eq('id', inspectorId)
        .maybeSingle();
      if (inspectorError && !okTableMissing(inspectorError)) throw new Error(inspectorError.message);
      inspectorName = normalizeText(inspector?.name) || undefined;
    }

    // Reject routing depends on whether any tailor ever worked on the item:
    //   • A tailor stitched it  → readyForRework, assigned back to that original tailor (the loop-
    //     back the scanner gates on). Unchanged.
    //   • NO tailor (item went inventory-check → QC directly, use-stock path) → it goes BACK to
    //     inventory check ('confirmed') as a fresh order, NOT to rework. There is no tailor to send
    //     rework to, and the client wants to re-decide (cut a new one, or send to QC again). The
    //     rejection is still recorded in qcDecision + the inQualityCheck timeline entry (history),
    //     and a `previouslyRejected` flag drives a "Rejected" tag in the inventory-check section.
    let next = approved ? 'readyForShipping' : 'readyForRework';
    if (approved) {
      rawPatch.assignedWorkerId = null;
      rawPatch.assignedWorkerName = null;
    } else {
      const timeline = [...pendingTimeline].reverse();
      let originalTailor: { id: number; name: string } | null = null;
      for (const event of timeline) {
        if (['inStitching', 'readyForStitching'].includes(String(event.stage || '')) && event.workerId) {
          originalTailor = { id: Number(event.workerId), name: String(event.workerName || '') };
          break;
        }
      }
      if (originalTailor) {
        // A tailor worked on it — keep the existing rework loop-back to that tailor.
        rawPatch.assignedWorkerId = originalTailor.id;
        rawPatch.assignedWorkerName = originalTailor.name;
      } else {
        // No tailor ever touched it — send it back to the inventory-check section as a normal order.
        // Clear the worker (so it is NOT stranded on the rejecting QC inspector — the original bug),
        // reset the inventory-decision state so it reappears in the inventory-check tab, and return
        // the consumed ready-stock unit to the shelf.
        next = 'confirmed';
        rawPatch.assignedWorkerId = null;
        rawPatch.assignedWorkerName = null;
        rawPatch.previouslyRejected = true;
        if (existing.inventory_used === true) {
          const restoreQty = Math.max(0, Math.floor(Number(existing.inventory_quantity_used || 0)));
          if (restoreQty > 0) {
            const restoreCode = normalizeText(existing.product_code)
              || extractCatalogCode(existing.product_name)
              || normalizeText(existing.sku);
            const restoreSize = normalizeSize(existing.size);
            if (restoreCode) inventoryRestore = { productCode: restoreCode, size: restoreSize, quantity: restoreQty };
          }
        }
        patch.inventory_used = false;
        patch.inventory_status = 'pending';
        patch.inventory_quantity_used = 0;
        rawPatch.inventorySource = undefined;
      }
    }

    rawPatch.qcDecision = {
      approved,
      rejectionReason: approved ? undefined : rejectionReason,
      inspectedAt: now,
      inspectorId,
    };
    // Guarantee an inQualityCheck stage entry exists (stamped with the inspector) BEFORE resolving
    // the outcome. When QC is acted on directly from readyForQc — e.g. a manager, or a worker who
    // navigated here without the scan that auto-transitions into inQualityCheck — there is no open
    // in* entry, so without this the history would jump readyForQc → readyForShipping with no QC
    // stage and no QC worker recorded. advanceStage(next) then closes this entry (stamping
    // completedAt + the inspector) so the QC stage shows a worker name just like every other stage.
    if (pendingStage === 'readyForQc') {
      advanceStage('inQualityCheck', { workerId: inspectorId, workerName: inspectorName, force: true });
    }
    // force: readyForQc/inQualityCheck → readyForShipping/readyForRework/confirmed is a legitimate QC
    // outcome, gated above. Passing the inspector backfills the closing inQualityCheck entry so QC
    // wages and the actor label stay correct. (The 'confirmed' target is the only backward step in
    // the workflow — gated to the no-tailor reject case; 'confirmed' is not an in* stage so no worker
    // is stamped on the new entry, satisfying the assignment-integrity trigger.)
    advanceStage(next, { workerId: inspectorId, workerName: inspectorName, force: true });
    // Stamp the QC outcome onto the inQualityCheck entry that advanceStage just closed, so the
    // Product Status History can show "(Accepted)"/"(Rejected)" for THIS pass (a reworked item is
    // QC'd more than once — each pass keeps its own outcome).
    const closedQcEntry = [...pendingTimeline].reverse().find(
      (entry: any) => normalizeText(entry?.stage) === 'inQualityCheck',
    );
    if (closedQcEntry) {
      closedQcEntry.qcApproved = approved;
      closedQcEntry.qcRejectionReason = approved ? undefined : rejectionReason;
    }
  }

  if (action === 'undo-scan') {
    // "Cancel the scan" — a worker (cutting/tailor/QC) who scanned an item into an active in*
    // stage wants to undo that and release the item back to its queue. We REMOVE the open in*
    // timeline entry (not close it — closing would stamp completedAt and the wage trigger would
    // pay it), re-open the preceding ready entry so the queue "waiting since" timestamp is
    // preserved, revert the stage, and unassign the worker. No wage event is created or destroyed
    // because the removed entry never had a completedAt.
    const fromStage = pendingStage;
    const UNDO_TARGET: Record<string, string> = {
      inCutting: 'readyForCutting',
      inStitching: 'readyForStitching',
      inHandwork: 'readyForHandwork',
      inQualityCheck: 'readyForQc',
      inRework: 'readyForRework',
    };
    const target = UNDO_TARGET[fromStage];
    if (!target) {
      throw new Error(`Nothing to cancel: the item is not in an active in-progress stage (it is at '${fromStage}').`);
    }
    // Gate: only the worker who picked it up (or a manager/admin) may cancel it.
    const assignedId = currentRaw.assignedWorkerId ? Number(currentRaw.assignedWorkerId) : null;
    const requestWorkerId = payload.workerId ? Number(payload.workerId) : null;
    if (!isManagerOrAdmin && assignedId && requestWorkerId && assignedId !== requestWorkerId) {
      throw new Error('This task is being worked on by another worker and cannot be cancelled.');
    }
    // Remove the open in* entry for the current stage (the one the scan added).
    for (let i = pendingTimeline.length - 1; i >= 0; i--) {
      const entry = pendingTimeline[i];
      if (normalizeText(entry?.stage) === fromStage && !entry?.completedAt) {
        pendingTimeline.splice(i, 1);
        break;
      }
    }
    // Re-open the preceding ready entry (its completedAt was set when the scan advanced past it),
    // preserving the original queue timestamp; if none exists (legacy), append a fresh one.
    const prevReady = [...pendingTimeline].reverse().find((entry: any) => normalizeText(entry?.stage) === target);
    if (prevReady) {
      delete prevReady.completedAt;
    } else {
      pendingTimeline.push({ stage: target, startedAt: now });
    }
    pendingStage = target;
    stageChanged = true;
    // readyForRework legitimately carries the gated tailor (integrity-trigger exception) — keep the
    // worker there so the rework stays assigned to them, exactly as it was before the scan. Every
    // other ready/queue stage MUST have a null worker (integrity trigger), so unassign.
    if (target !== 'readyForRework') {
      rawPatch.assignedWorkerId = null;
      rawPatch.assignedWorkerName = null;
    }
  }

  // Single-pass commit of the final computed state. workflow_status (the tag), raw.currentStage,
  // raw.workflowStatus, and raw.stageTimeline (the Product Status History) are all derived from the
  // SAME pending model, so they can no longer drift apart.
  if (stageChanged) {
    patch.workflow_status = pendingStage;
    rawPatch.currentStage = pendingStage;
    rawPatch.workflowStatus = pendingStage;
    rawPatch.stageTimeline = pendingTimeline;
  }

  // Fabric deduction: when an item is sent for stitching (inCutting -> readyForStitching), consume the
  // meters its product requires (see fabric.md v2). One-time, guarded by raw.fabricDeducted. The
  // requirement lookup here is read-only; the actual stock decrement runs AFTER the item write (below)
  // so a fabric hiccup can never block the worker's scan. Items fulfilled from ready-made stock skip
  // cutting entirely, so they never reach this edge — no special-casing needed.
  let pendingFabricDeductions: Array<{ fabric_code: string; amount: number }> | null = null;
  if (stageChanged && pendingStage === 'readyForStitching' && getRawObject(existing).fabricDeducted !== true) {
    const deductions = await lookupFabricDeductionsForItem(existing);
    if (deductions && deductions.length) {
      pendingFabricDeductions = deductions;
      rawPatch.fabricDeducted = true;
      rawPatch.fabricDeductions = deductions;
    }
  }

  patch.updated_at = now;
  patch.raw = mergeRaw(existing.raw, rawPatch);

  if (!Object.keys(patch).length) return mapDbItem(existing);
  let data: any = null;
  let error: any = null;
  if (inventoryDeduction) {
    const { error: inventoryError } = await supabase.rpc('decrement_indubindu_inventory_variant', {
      variant_id: inventoryDeduction.id,
      decrement_by: inventoryDeduction.quantity,
    });
    if (inventoryError) {
      if (!/function .* does not exist|schema cache/i.test(inventoryError.message || '')) {
        throw new Error(inventoryError.message);
      }
      const { data: currentRows, error: currentError } = await supabase
        .from('indubindu_inventory_variants')
        .select('quantity')
        .eq('id', inventoryDeduction.id)
        .limit(1);
      if (currentError) throw new Error(currentError.message);
      const currentQuantity = Math.max(0, Math.floor(Number(currentRows?.[0]?.quantity || 0)));
      if (currentQuantity < inventoryDeduction.quantity) {
        throw new Error('Requested inventory quantity is not available.');
      }
      const { error: updateInventoryError } = await supabase
        .from('indubindu_inventory_variants')
        .update({
          quantity: currentQuantity - inventoryDeduction.quantity,
          is_manual_quantity: true,
          updated_at: now,
        })
        .eq('id', inventoryDeduction.id);
      if (updateInventoryError) throw new Error(updateInventoryError.message);
    }
  }

  if (inventoryRestore) {
    // Return the rejected ready-stock unit to its variant (product_code + size — the same key the
    // use-stock path matched on). Best-effort: if the variant can't be found we skip silently rather
    // than block the QC reject — the item still correctly bounces back to inventory check.
    const { data: restoreRows, error: restoreLookupError } = await supabase
      .from('indubindu_inventory_variants')
      .select('id, quantity')
      .eq('product_code', inventoryRestore.productCode)
      .eq('size', inventoryRestore.size)
      .limit(1);
    if (restoreLookupError && !okTableMissing(restoreLookupError)) throw new Error(restoreLookupError.message);
    const restoreVariant = restoreRows?.[0] || null;
    if (restoreVariant) {
      const currentQuantity = Math.max(0, Math.floor(Number(restoreVariant.quantity || 0)));
      const { error: restoreUpdateError } = await supabase
        .from('indubindu_inventory_variants')
        .update({
          quantity: currentQuantity + inventoryRestore.quantity,
          is_manual_quantity: true,
          updated_at: now,
        })
        .eq('id', restoreVariant.id);
      if (restoreUpdateError && !okTableMissing(restoreUpdateError)) throw new Error(restoreUpdateError.message);
    }
  }

  ({ data, error } = await supabase
    .from('indubindu_order_items')
    .update(patch)
    .eq('id', existing.id)
    .select('*')
    .maybeSingle());
  if (error) {
    if (okTableMissing(error)) return null;
    throw new Error(error.message);
  }
  if (source.itemNotes !== undefined) {
    const parentSku = normalizeText(currentRaw.parentSku) || normalizeText(existing.product_code);
    if (/^KS\d{1,3}[A-Z]\d{2,5}D$/.test(parentSku)) {
      const { data: siblings, error: siblingError } = await supabase
        .from('indubindu_order_items')
        .select('id, raw')
        .eq('order_id', existing.order_id)
        .eq('product_code', parentSku)
        .neq('id', existing.id);
      if (siblingError && !okTableMissing(siblingError)) throw new Error(siblingError.message);
      const nextItemNote = normalizeText(source.itemNotes) || null;
      for (const sibling of siblings || []) {
        const siblingRaw = sibling.raw && typeof sibling.raw === 'object' && !Array.isArray(sibling.raw) ? sibling.raw : {};
        const { error: updateSiblingError } = await supabase
          .from('indubindu_order_items')
          .update({
            item_notes: nextItemNote,
            updated_at: now,
            raw: mergeRaw(siblingRaw, {
              itemNotes: nextItemNote || undefined,
              adminNote: nextItemNote || undefined,
            }),
          })
          .eq('id', sibling.id);
        if (updateSiblingError && !okTableMissing(updateSiblingError)) throw new Error(updateSiblingError.message);
      }
    }
  }
  const reconcileOrderId = normalizeText(data?.order_id || existing.order_id);
  const signalRaw = getRawObject(data || existing);
  const signalTimeline = Array.isArray(signalRaw?.stageTimeline) ? signalRaw.stageTimeline : [];
  const lastCompleted = [...signalTimeline].reverse().find((entry: any) => entry?.completedAt && entry?.workerId);
  const workerIds = Array.from(new Set([
    Number(signalRaw?.assignedWorkerId) || 0,
    Number(lastCompleted?.workerId) || 0,
  ].filter(Boolean)));
  // Fabric stock is business state, not just a freshness side effect. Run it separately from the
  // dashboard/search refresh work so a later post-commit timeout cannot skip a valid deduction.
  if (pendingFabricDeductions && pendingFabricDeductions.length) {
    await applyFabricDecrements(pendingFabricDeductions, now);
  }
  // Once the item row is durably updated, the worker app can be released immediately. The remaining
  // work is derived/secondary state for web freshness (order status, search index, realtime signal).
  // On the DO Bangalore -> Supabase Tokyo path these extra round-trips were making
  // mobile Finish/scan requests hang long enough to timeout even though the item write itself landed.
  void (async () => {
    try {
      await reconcileOrderStatusAfterItemProgress([reconcileOrderId], now);
      await Promise.all([
        refreshRecentOrderSearchIndex([reconcileOrderId]),
        notifyDashboardRefresh('item-update', {
          itemId: normalizeText(data?.id || existing.id) || undefined,
          orderId: normalizeText(data?.order_id || existing.order_id) || undefined,
          stage: normalizeText(data?.workflow_status) || undefined,
          workerIds: workerIds.length ? workerIds : undefined,
          // Deltas for the live in-place fabric patch (mirrors the order-scan scoped update).
          fabricDeductions: pendingFabricDeductions && pendingFabricDeductions.length ? pendingFabricDeductions : undefined,
        }),
      ]);
    } catch (postCommitError) {
      console.warn('[item-transition] post-commit refresh skipped:', (postCommitError as Error).message);
    }
  })();
  return data ? mapDbItem(data) : null;
}

// ----------------------------------------------------------------------------------------------
// Fabric Inventory (see fabric.md v2)
// ----------------------------------------------------------------------------------------------

// Read-only: resolve the meters each fabric this item's product requires. Join on the catalog code
// the item carries (product_code), which is what the requirements catalog is keyed by. Returns null
// when the item has no product code or its product has no fabric requirement (so deduction no-ops).
async function lookupFabricDeductionsForItem(existing: any): Promise<Array<{ fabric_code: string; amount: number }> | null> {
  if (!supabase) return null;
  const productCode = normalizeText(existing?.product_code) || extractCatalogCode(existing?.product_name);
  if (!productCode) return null;
  try {
    const { data, error } = await supabase
      .from('indubindu_product_fabric_requirements')
      .select('requirements')
      .eq('product_code', productCode)
      .limit(1);
    if (error) {
      if (okTableMissing(error)) return null;
      throw new Error(error.message);
    }
    let reqs = data?.[0]?.requirements;
    if (!Array.isArray(reqs) || !reqs.length) {
      reqs = await refreshFabricRequirementForItem(existing, productCode);
    }
    if (!Array.isArray(reqs) || !reqs.length) return null;
    const qty = Math.max(1, Number(existing?.quantity) || 1);
    return reqs
      .map((r: any) => ({
        fabric_code: normalizeText(r?.fabric_code),
        amount: (Number(r?.meters_per_piece) || 0) * qty,
      }))
      .filter((d: { fabric_code: string; amount: number }) => d.fabric_code && d.amount > 0);
  } catch {
    // Never let a fabric lookup failure block a worker's stitching transition.
    return null;
  }
}

async function refreshFabricRequirementForItem(existing: any, productCode: string): Promise<any[] | null> {
  if (!supabase) return null;
  const raw = getRawObject(existing);
  const productId = normalizeText(raw.productId).replace(/^gid:\/\/shopify\/Product\//, '');
  const productGid = productId ? `gid://shopify/Product/${productId}` : '';
  const pushRequirementRow = async (node: any) => {
    const requirements = parseFabricMetafieldValue(node?.metafield?.value);
    const productIdTail = normalizeText(node?.id).replace(/^gid:\/\/shopify\/Product\//, '');
    const row = {
      product_code: productCode,
      product_id: productIdTail || productId,
      product_title: normalizeText(node?.title),
      image_url: normalizeText(node?.featuredImage?.url),
      requirements,
      source: 'shopify-metafield',
    };
    if (requirements.length) await ensureFabricStubsInDb(requirements.map((r) => r.fabric_code));
    await upsertProductFabricRequirementsInDb([row]);
    return requirements;
  };

  if (productGid) {
    const query = `query FabricReq($id: ID!) {
      node(id: $id) {
        ... on Product { id title featuredImage { url } metafield(namespace: "manufacturing", key: "fabric_requirements") { value } }
      }
    }`;
    const data = await shopifyAdminGraphQL(query, { id: productGid });
    if (data?.node) return pushRequirementRow(data.node);
  }

  const query = `query FabricReqBySku($q: String!) {
    products(first: 10, query: $q) {
      nodes { id title featuredImage { url } metafield(namespace: "manufacturing", key: "fabric_requirements") { value } variants(first: 25) { nodes { sku } } }
    }
  }`;
  const data = await shopifyAdminGraphQL(query, { q: `sku:${productCode}` });
  for (const node of data?.products?.nodes || []) {
    const matches = (node?.variants?.nodes || []).some((variant: any) => {
      const sku = normalizeText(variant?.sku);
      return sku === productCode || extractCatalogCode(sku) === productCode;
    });
    if (matches) return pushRequirementRow(node);
  }
  return null;
}

// Best-effort stock decrement via the atomic RPC, with a read-modify-write fallback if the RPC is
// missing. Swallows all errors — fabric accounting must never break the manufacturing workflow.
async function applyFabricDecrements(deductions: Array<{ fabric_code: string; amount: number }>, now: string): Promise<void> {
  if (!supabase) return;
  for (const { fabric_code, amount } of deductions) {
    try {
      const { error } = await supabase.rpc('decrement_indubindu_fabric', { p_code: fabric_code, p_amount: amount });
      if (error) {
        if (!/function .* does not exist|schema cache/i.test(error.message || '')) {
          if (!okTableMissing(error)) throw new Error(error.message);
          continue;
        }
        const { data: rows } = await supabase.from('indubindu_fabrics').select('current_amount').eq('code', fabric_code).limit(1);
        if (!rows?.length) continue;
        await supabase
          .from('indubindu_fabrics')
          .update({ current_amount: Number(rows[0].current_amount || 0) - amount, updated_at: now })
          .eq('code', fabric_code);
      }
    } catch {
      // ignore — surfaced later via the Fabric Inventory table / Warnings tab.
    }
  }
}

// Lists every active fabric with its read-computed aggregates (Total Orders + Used By count).
export async function listFabricsWithAggregatesFromDb(): Promise<FabricStock[] | null> {
  getSupabase();
  if (!supabase) return null;

  const { data: fabricRows, error } = await supabase
    .from('indubindu_fabrics')
    .select('code, image_url, total_added, current_amount, threshold, unit, used_by_count')
    .eq('is_active', true)
    .order('code', { ascending: false });
  if (error) {
    if (okTableMissing(error)) return [];
    throw new Error(error.message);
  }
  const fabricCodeRank = (value: unknown) => {
    const digitsOnly = normalizeText(value).replace(/\D/g, '');
    return digitsOnly ? Number(digitsOnly) : Number.NEGATIVE_INFINITY;
  };
  const fabrics = [...(fabricRows || [])].sort((a: any, b: any) => {
    const diff = fabricCodeRank(b.code) - fabricCodeRank(a.code);
    if (diff) return diff;
    return normalizeText(b.code).localeCompare(normalizeText(a.code));
  });

  // Used By: read straight off the denormalized used_by_count maintained by syncFabricProductsIndex —
  // no full requirements scan. (The materialized index lives in indubindu_fabric_products.)

  // Total Orders: distinct active orders that have already consumed each fabric. Only items currently
  // in manufacturing AND already deducted matter — a small slice of the (large) order_items table.
  const ordersMap = new Map<string, Set<string>>();
  // Server-side filter to ONLY items that have already consumed fabric (backed by the partial index
  // idx_indubindu_items_fabric_deducted) — so we transfer a handful of rows, not the whole WIP slice.
  const { data: wipRows, error: wipError } = await supabase
    .from('indubindu_order_items')
    .select('order_id, deductions:raw->fabricDeductions')
    .in('workflow_status', LOCAL_MANUFACTURING_STAGES)
    .filter('raw->>fabricDeducted', 'eq', 'true');
  if (wipError && !okTableMissing(wipError)) throw new Error(wipError.message);
  for (const row of wipRows || []) {
    const deds = Array.isArray((row as any).deductions) ? (row as any).deductions : [];
    for (const d of deds) {
      const code = normalizeText(d?.fabric_code);
      if (!code) continue;
      if (!ordersMap.has(code)) ordersMap.set(code, new Set());
      ordersMap.get(code)!.add(normalizeText((row as any).order_id));
    }
  }

  return fabrics.map((f: any) => ({
    code: f.code,
    imageUrl: normalizeText(f.image_url),
    total: Number(f.total_added) || 0,
    current: Number(f.current_amount) || 0,
    threshold: Number(f.threshold) || 0,
    unit: normalizeText(f.unit) || 'meters',
    totalOrders: ordersMap.get(f.code)?.size || 0,
    usedByCount: Number(f.used_by_count) || 0,
  }));
}

// The "Used By" products page for one fabric: the distinct products that require it.
export async function getFabricUsedByProductsFromDb(code: string): Promise<FabricUsedByProduct[] | null> {
  getSupabase();
  if (!supabase) return null;
  const target = normalizeText(code);
  if (!target) return [];
  // Single indexed lookup against the materialized index — no full requirements scan.
  const { data, error } = await supabase
    .from('indubindu_fabric_products')
    .select('product_code, product_id, product_title, image_url')
    .eq('fabric_code', target)
    .order('product_title', { ascending: true });
  if (error) {
    if (okTableMissing(error)) return [];
    throw new Error(error.message);
  }
  return (data || []).map((row: any) => ({
    productCode: normalizeText(row.product_code),
    productTitle: normalizeText(row.product_title) || normalizeText(row.product_code),
    imageUrl: normalizeText(row.image_url),
    productId: normalizeText(row.product_id),
  }));
}

// Restock: add the amount to BOTH total and current (atomic RPC + RMW fallback).
export async function restockFabricInDb(code: string, amount: number): Promise<FabricStock | null> {
  getSupabase();
  if (!supabase) return null;
  const target = normalizeText(code);
  if (!target) throw new Error('Fabric code is required.');
  if (!Number.isFinite(amount) || amount === 0) throw new Error('Adjustment amount must be a non-zero number.');
  const now = new Date().toISOString();

  // Negative amount = manual deduction from CURRENT only (total is never touched) — used when an
  // automatic deduction didn't land and the manager corrects the on-hand figure by hand. Done as a
  // read-modify-write (the restock RPC would also bump total, which we don't want here). Current is
  // floored at 0 so it can't go negative.
  if (amount < 0) {
    const { data: rows, error: readError } = await supabase
      .from('indubindu_fabrics').select('current_amount').eq('code', target).limit(1);
    if (readError) throw new Error(readError.message);
    if (!rows?.length) throw new Error('Fabric not found.');
    const nextCurrent = Math.max(0, Number(rows[0].current_amount || 0) + amount);
    const { error: updError } = await supabase
      .from('indubindu_fabrics')
      .update({ current_amount: nextCurrent, updated_at: now })
      .eq('code', target);
    if (updError) throw new Error(updError.message);
    return readFabricStock(target);
  }

  // Fast path: the RPC returns the new totals, so a restock is a single round-trip.
  const { data, error } = await supabase.rpc('restock_indubindu_fabric', { p_code: target, p_amount: amount });
  if (!error) {
    const row = Array.isArray(data) ? data[0] : data;
    if (row && row.total_added !== undefined) {
      return {
        code: target,
        imageUrl: '',
        total: Number(row.total_added) || 0,
        current: Number(row.current_amount) || 0,
        threshold: 0,
        unit: 'meters',
        totalOrders: 0,
        usedByCount: 0,
      };
    }
    // RPC succeeded but returned nothing (older void signature) — read the row back.
    return readFabricStock(target);
  }
  if (okTableMissing(error)) return null;
  if (!/function .* does not exist|schema cache/i.test(error.message || '')) throw new Error(error.message);

  // Fallback: RPC missing — read-modify-write.
  const { data: rows, error: readError } = await supabase
    .from('indubindu_fabrics').select('total_added, current_amount').eq('code', target).limit(1);
  if (readError) throw new Error(readError.message);
  if (!rows?.length) throw new Error('Fabric not found.');
  const { error: updError } = await supabase
    .from('indubindu_fabrics')
    .update({
      total_added: Number(rows[0].total_added || 0) + amount,
      current_amount: Number(rows[0].current_amount || 0) + amount,
      updated_at: now,
    })
    .eq('code', target);
  if (updError) throw new Error(updError.message);
  return readFabricStock(target);
}

// Manager edits: threshold (and optionally image / active flag). Never touches total/current.
export async function patchFabricInDb(
  code: string,
  patch: { threshold?: unknown; imageUrl?: unknown; isActive?: unknown },
): Promise<FabricStock | null> {
  getSupabase();
  if (!supabase) return null;
  const target = normalizeText(code);
  if (!target) throw new Error('Fabric code is required.');
  const update: Record<string, any> = { updated_at: new Date().toISOString() };
  if (patch.threshold !== undefined) update.threshold = Math.max(0, Number(patch.threshold) || 0);
  if (patch.imageUrl !== undefined) update.image_url = normalizeText(patch.imageUrl);
  if (patch.isActive !== undefined) update.is_active = Boolean(patch.isActive);
  const { data, error } = await supabase
    .from('indubindu_fabrics').update(update).eq('code', target).select('code').maybeSingle();
  if (error) {
    if (okTableMissing(error)) return null;
    throw new Error(error.message);
  }
  if (!data) return null;
  return readFabricStock(target);
}

// Excel master import: upsert fabric rows (code + image, and optionally seed stock). Re-import never
// clobbers existing current/total unless the row explicitly provides them.
export async function upsertFabricsInDb(rows: Array<Record<string, any>>): Promise<number> {
  getSupabase();
  if (!supabase) return 0;
  const now = new Date().toISOString();
  const payload = (rows || [])
    .map((row) => {
      const code = normalizeText(row?.code) || normalizeText(row?.fabric_code);
      if (!code) return null;
      const entry: Record<string, any> = { code, updated_at: now };
      if (row?.imageUrl !== undefined || row?.image_url !== undefined) entry.image_url = normalizeText(row.imageUrl ?? row.image_url);
      if (row?.total !== undefined || row?.total_added !== undefined) entry.total_added = Number(row.total ?? row.total_added) || 0;
      if (row?.current !== undefined || row?.current_amount !== undefined) entry.current_amount = Number(row.current ?? row.current_amount) || 0;
      if (row?.threshold !== undefined) entry.threshold = Number(row.threshold) || 0;
      return entry;
    })
    .filter(Boolean) as Record<string, any>[];
  if (!payload.length) return 0;
  const { error } = await supabase.from('indubindu_fabrics').upsert(payload, { onConflict: 'code' });
  if (error && !okTableMissing(error)) throw new Error(error.message);
  return payload.length;
}

// Maintain the materialized fabric -> products index for the given (already-normalized) requirement
// rows. For each product we replace its index rows with its current fabric set (handles added/removed
// fabrics on re-sync), then recompute used_by_count for every affected fabric. Best-effort: a failure
// here never blocks requirement recording — the index just lags until the next write.
async function syncFabricProductsIndex(payload: Array<Record<string, any>>): Promise<void> {
  if (!supabase || !payload.length) return;
  const now = new Date().toISOString();
  const affected = new Set<string>();
  try {
    for (const row of payload) {
      const productCode = normalizeText(row?.product_code);
      if (!productCode) continue;
      const fabricCodes = Array.from(new Set(
        (Array.isArray(row?.requirements) ? row.requirements : [])
          .map((r: any) => normalizeText(r?.fabric_code))
          .filter(Boolean),
      ));

      // Existing index rows for this product feed the recount (a fabric it no longer uses must drop).
      const { data: existing, error: readError } = await supabase
        .from('indubindu_fabric_products').select('fabric_code').eq('product_code', productCode);
      if (readError) { if (okTableMissing(readError)) return; throw new Error(readError.message); }
      (existing || []).forEach((e: any) => affected.add(normalizeText(e.fabric_code)));
      fabricCodes.forEach((c) => affected.add(c));

      // Replace this product's rows with its current fabric set.
      await supabase.from('indubindu_fabric_products').delete().eq('product_code', productCode);
      if (fabricCodes.length) {
        const indexRows = fabricCodes.map((fc) => ({
          fabric_code: fc,
          product_code: productCode,
          product_id: normalizeText(row?.product_id),
          product_title: normalizeText(row?.product_title),
          image_url: normalizeText(row?.image_url ?? row?.imageUrl),
          updated_at: now,
        }));
        await supabase.from('indubindu_fabric_products').upsert(indexRows, { onConflict: 'fabric_code,product_code' });
      }
    }

    const codes = Array.from(affected).filter(Boolean);
    if (!codes.length) return;
    const { error: rpcError } = await supabase.rpc('recount_indubindu_fabric_used_by', { p_codes: codes });
    if (rpcError && /function .* does not exist|schema cache/i.test(rpcError.message || '')) {
      // RPC missing — recompute each affected fabric's count with a head-only count query.
      for (const code of codes) {
        const { count } = await supabase
          .from('indubindu_fabric_products').select('*', { count: 'exact', head: true }).eq('fabric_code', code);
        await supabase.from('indubindu_fabrics').update({ used_by_count: count || 0, updated_at: now }).eq('code', code);
      }
    }
  } catch {
    // Index maintenance is non-critical; never let it break requirement recording.
  }
}

// ---- Fabric master sync from the Shopify "Fabrics" collection (manual button + nightly cron) ----

// Extract the canonical fabric code from a fabric-length product title. Only the F001F series maps to
// our numeric fabric codes (e.g. "Hand Block Printed Cotton Fabric Per Meter - F001F3082" -> "3082").
// Other series (F002F/F003F/...) use a different numbering that does not match our master, so they are
// skipped to avoid collisions. Returns null for anything that isn't an F001F-series product.
function extractF001FabricCode(title: string): string | null {
  const m = String(title || '').match(/-\s*([A-Za-z0-9]+)\s*$/);
  if (!m) return null;
  const tok = m[1];
  const fm = tok.match(/^F001F(\d+)$/i);
  return fm ? String(Number(fm[1])) : null;
}

// Mirror the Shopify fabric catalog into indubindu_fabrics. Lightweight by design:
//  - incremental (default): only products updated within the last `sinceDays` are fetched from Shopify
//    (collection_id + updated_at filter) — usually a handful of rows, so most runs do near-zero work.
//  - full: paginate the whole collection (one-time backfill).
// New codes are inserted (image + stock seeded from Shopify on-hand, floored at 0). Existing codes get
// ONLY their image refreshed — current/total/threshold stay under web-admin control (restock/deduction).
export async function syncFabricsFromCollectionInDb(
  opts: { full?: boolean; sinceDays?: number } = {},
): Promise<{ scanned: number; matched: number; created: number; imagesUpdated: number; newCodes: string[] }> {
  getSupabase();
  const result = { scanned: 0, matched: 0, created: 0, imagesUpdated: 0, newCodes: [] as string[] };
  if (!supabase) return result;
  if (!(await resolveShopifyAdminCreds())) return result;

  let queryFilter = `collection_id:${FABRIC_COLLECTION_ID}`;
  if (!opts.full) {
    const days = Math.max(1, Number(opts.sinceDays) || 7);
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    queryFilter += ` updated_at:>=${since}`;
  }

  const gql = `query FabricCollection($q: String!, $cursor: String) {
    products(first: 200, after: $cursor, sortKey: UPDATED_AT, reverse: true, query: $q) {
      pageInfo { hasNextPage endCursor }
      nodes { title featuredImage { url } totalInventory }
    }
  }`;

  // Pull the matching fabric products from Shopify (paged), keeping only F001F-series rows.
  const fabrics: Array<{ code: string; imageUrl: string; qty: number }> = [];
  let cursor: string | null = null;
  for (let page = 0; page < 80; page++) {
    const data = await shopifyAdminGraphQL(gql, { q: queryFilter, cursor });
    const conn = data?.products;
    if (!conn) break;
    for (const node of conn.nodes || []) {
      result.scanned++;
      const code = extractF001FabricCode(node?.title);
      if (!code) continue;
      result.matched++;
      fabrics.push({
        code,
        imageUrl: normalizeText(node?.featuredImage?.url),
        qty: Math.max(0, Number(node?.totalInventory) || 0),
      });
    }
    if (!conn.pageInfo?.hasNextPage) break;
    cursor = conn.pageInfo.endCursor;
  }
  if (!fabrics.length) return result;

  // De-dupe by code (keep last seen) and process in chunks: one existence check + one insert (new) and
  // one image upsert (existing) per chunk — a handful of round-trips even for a full backfill.
  const byCode = new Map<string, { code: string; imageUrl: string; qty: number }>();
  for (const f of fabrics) byCode.set(f.code, f);
  const rows = [...byCode.values()];
  const now = new Date().toISOString();

  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    const codes = chunk.map((r) => r.code);
    const { data: existingRows, error: exErr } = await supabase
      .from('indubindu_fabrics').select('code').in('code', codes);
    if (exErr) { if (okTableMissing(exErr)) return result; throw new Error(exErr.message); }
    const existing = new Set((existingRows || []).map((r: any) => normalizeText(r.code)));

    const toInsert = chunk.filter((r) => !existing.has(r.code)).map((r) => ({
      code: r.code,
      image_url: r.imageUrl,
      total_added: r.qty,
      current_amount: r.qty,
      threshold: 0,
      unit: 'meters',
      is_active: true,
      updated_at: now,
    }));
    // Refresh images on existing rows WITHOUT touching stock (columns omitted from upsert are unchanged).
    const toUpdateImage = chunk.filter((r) => existing.has(r.code) && r.imageUrl)
      .map((r) => ({ code: r.code, image_url: r.imageUrl, updated_at: now }));

    if (toInsert.length) {
      const { error } = await supabase.from('indubindu_fabrics').insert(toInsert);
      if (error && !okTableMissing(error)) throw new Error(error.message);
      result.created += toInsert.length;
      result.newCodes.push(...toInsert.map((r) => r.code));
    }
    if (toUpdateImage.length) {
      const { error } = await supabase.from('indubindu_fabrics').upsert(toUpdateImage, { onConflict: 'code' });
      if (error && !okTableMissing(error)) throw new Error(error.message);
      result.imagesUpdated += toUpdateImage.length;
    }
  }
  return result;
}

// Backfill / metafield import: upsert per-product fabric requirements (keyed by catalog code).
export async function upsertProductFabricRequirementsInDb(rows: Array<Record<string, any>>): Promise<number> {
  getSupabase();
  if (!supabase) return 0;
  const now = new Date().toISOString();
  const payload = (rows || [])
    .map((row) => {
      const productCode = normalizeText(row?.product_code) || extractCatalogCode(row?.sku);
      if (!productCode) return null;
      const requirements = (Array.isArray(row?.requirements) ? row.requirements : [])
        .map((r: any) => ({
          fabric_code: normalizeText(r?.fabric_code ?? r?.code),
          meters_per_piece: Number(r?.meters_per_piece ?? r?.quantity_per_unit ?? r?.quantity ?? r?.amount) || 0,
        }))
        .filter((r: { fabric_code: string; meters_per_piece: number }) => r.fabric_code && r.meters_per_piece > 0);
      return {
        product_code: productCode,
        product_id: normalizeText(row?.product_id),
        product_title: normalizeText(row?.product_title),
        image_url: normalizeText(row?.image_url ?? row?.imageUrl),
        requirements,
        source: normalizeText(row?.source) || 'import',
        updated_at: now,
      };
    })
    .filter(Boolean) as Record<string, any>[];
  if (!payload.length) return 0;
  const { error } = await supabase.from('indubindu_product_fabric_requirements').upsert(payload, { onConflict: 'product_code' });
  if (error && !okTableMissing(error)) throw new Error(error.message);
  // Keep the materialized fabric -> products index (and used_by_count) in step with this write.
  await syncFabricProductsIndex(payload);
  return payload.length;
}

// ---- Metafield-driven requirement backfill (order-driven; see fabric.md v2 §5.1) ----

// Resolve LIVE Shopify Admin credentials. The current (auto-refreshed) token lives in the
// `indubindu_shopify_credentials` table — the same source the shopify-preview edge function uses —
// NOT the web-admin env (which can be stale). Falls back to env only if the table is unavailable.
// Cached briefly so we don't hit the DB on every Admin call.
let cachedShopifyCreds: { domain: string; token: string; apiVersion: string; expires: number } | null = null;
async function resolveShopifyAdminCreds(): Promise<{ domain: string; token: string; apiVersion: string } | null> {
  if (cachedShopifyCreds && cachedShopifyCreds.expires > Date.now()) return cachedShopifyCreds;
  if (supabase) {
    try {
      const { data } = await supabase
        .from('indubindu_shopify_credentials')
        .select('shop_domain, admin_access_token, api_version')
        .eq('is_active', true)
        .order('updated_at', { ascending: false })
        .limit(1);
      const row = data?.[0];
      const domain = normalizeText(row?.shop_domain) || SHOPIFY_SHOP_DOMAIN;
      const token = normalizeText(row?.admin_access_token) || SHOPIFY_ADMIN_ACCESS_TOKEN;
      const apiVersion = normalizeText(row?.api_version) || SHOPIFY_API_VERSION || '2026-01';
      if (domain && token) {
        cachedShopifyCreds = { domain, token, apiVersion, expires: Date.now() + 5 * 60 * 1000 };
        return cachedShopifyCreds;
      }
    } catch {
      // fall through to env
    }
  }
  if (SHOPIFY_SHOP_DOMAIN && SHOPIFY_ADMIN_ACCESS_TOKEN) {
    return { domain: SHOPIFY_SHOP_DOMAIN, token: SHOPIFY_ADMIN_ACCESS_TOKEN, apiVersion: SHOPIFY_API_VERSION || '2026-01' };
  }
  return null;
}

// Minimal Shopify Admin GraphQL call. Returns the data object or null; never throws on network/HTTP
// errors so callers can stay best-effort.
async function shopifyAdminGraphQL(query: string, variables: Record<string, unknown>): Promise<any | null> {
  const creds = await resolveShopifyAdminCreds();
  if (!creds) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(`https://${creds.domain}/admin/api/${creds.apiVersion}/graphql.json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': creds.token },
      body: JSON.stringify({ query, variables }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    return json?.data ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

// Link to the Shopify admin ORDERS list filtered to this customer (their full order history),
// not the customer profile page. Produces e.g.
// https://admin.shopify.com/store/indubindu/orders?query=customer_id%3A%22631187013735%22
const shopifyAdminCustomerUrl = (customerId: unknown) => {
  const id = normalizeText(customerId).replace(/^gid:\/\/shopify\/Customer\//, '');
  return id
    ? `https://admin.shopify.com/store/indubindu/orders?query=${encodeURIComponent(`customer_id:"${id}"`)}`
    : '';
};

export async function getShopifyCustomerSummaryForOrder(order: {
  customerEmail?: string | null;
  phone?: string | null;
  customer?: string | null;
}) {
  const email = normalizeEmail(order.customerEmail);
  const phone = digits(order.phone).slice(-10);
  const name = normalizeText(order.customer);
  const queries = [
    email ? `email:${email}` : '',
    phone ? `phone:${phone}` : '',
    name ? name : '',
  ].filter(Boolean);
  if (!queries.length) return null;

  const query = `query CustomerSummary($q: String!) {
    customers(first: 1, query: $q) {
      nodes {
        id
        displayName
        email
        phone
        numberOfOrders
      }
    }
  }`;

  for (const q of queries) {
    const data = await shopifyAdminGraphQL(query, { q });
    const customer = data?.customers?.nodes?.[0];
    if (!customer?.id) continue;
    return {
      id: normalizeText(customer.id),
      name: normalizeText(customer.displayName),
      email: normalizeEmail(customer.email) || undefined,
      phone: normalizeText(customer.phone) || undefined,
      totalOrders: Number(customer.numberOfOrders || 0),
      shopifyAdminUrl: shopifyAdminCustomerUrl(customer.id),
      source: 'shopify',
    };
  }
  return null;
}

// Parse a `manufacturing.fabric_requirements` metafield value (a JSON string) into our requirement
// shape. Tolerant to key variants; joins on fabric_code (NEVER fabric_id).
function parseFabricMetafieldValue(value: unknown): Array<{ fabric_code: string; meters_per_piece: number }> {
  if (!value) return [];
  let parsed: any = value;
  if (typeof value === 'string') {
    try { parsed = JSON.parse(value); } catch { return []; }
  }
  const list = Array.isArray(parsed?.fabrics) ? parsed.fabrics : Array.isArray(parsed) ? parsed : [];
  return list
    .map((entry: any) => ({
      fabric_code: normalizeText(entry?.fabric_code ?? entry?.code),
      meters_per_piece: Number(entry?.meters_per_piece ?? entry?.quantity_per_unit ?? entry?.quantity ?? entry?.amount) || 0,
    }))
    .filter((r: { fabric_code: string; meters_per_piece: number }) => r.fabric_code && r.meters_per_piece > 0);
}

// Auto-create fabric master rows for codes not already present. Never clobbers existing rows
// (on-conflict-do-nothing) — a new fabric gets an empty image the manager fills in later.
async function ensureFabricStubsInDb(codes: string[]): Promise<void> {
  if (!supabase) return;
  const unique = Array.from(new Set(codes.map((c) => normalizeText(c)).filter(Boolean)));
  if (!unique.length) return;
  const now = new Date().toISOString();
  const rows = unique.map((code) => ({ code, image_url: '', total_added: 0, current_amount: 0, threshold: 0, unit: 'meters', updated_at: now }));
  const { error } = await supabase.from('indubindu_fabrics').upsert(rows, { onConflict: 'code', ignoreDuplicates: true });
  if (error && !okTableMissing(error)) throw new Error(error.message);
}

// For products newly seen in a sync (catalog code -> Shopify product gid), fetch their
// fabric_requirements metafield and record requirements + auto-create any unknown fabrics. Products
// already recorded are skipped, so this is idempotent and does NO work once a product is known
// (prevents duplication and repeat Admin API calls). Capped per call to bound API usage.
async function syncFabricRequirementsForProducts(candidates: Map<string, string>, cap = 60): Promise<number> {
  if (!supabase || !candidates.size) return 0;
  if (!(await resolveShopifyAdminCreds())) return 0;

  const codes = Array.from(candidates.keys());
  const knownCodes = new Set<string>();
  const freshEmptyCodes = new Set<string>();
  const emptyRefreshCutoff = Date.now() - 15 * 60 * 1000;
  for (let i = 0; i < codes.length; i += 200) {
    const chunk = codes.slice(i, i + 200);
    const { data, error } = await supabase
      .from('indubindu_product_fabric_requirements')
      .select('product_code, requirements, updated_at')
      .in('product_code', chunk);
    if (error) { if (okTableMissing(error)) return 0; throw new Error(error.message); }
    (data || []).forEach((r: any) => {
      const code = normalizeText(r.product_code);
      if (!code) return;
      const requirements = Array.isArray(r.requirements) ? r.requirements : [];
      if (requirements.length) {
        knownCodes.add(code);
        return;
      }
      const updatedAt = Date.parse(normalizeText(r.updated_at));
      if (Number.isFinite(updatedAt) && updatedAt > emptyRefreshCutoff) freshEmptyCodes.add(code);
    });
  }
  const pending = codes.filter((c) => !knownCodes.has(c) && !freshEmptyCodes.has(c)).slice(0, cap);
  if (!pending.length) return 0;

  // Split into products that carry a Shopify productId (resolve via nodes()) and those that don't
  // (older items whose raw lacks productId) — resolved via Shopify SKU search, which returns the
  // metafield in the same query. Both paths feed the same requirement rows.
  const gidToCodes = new Map<string, string[]>();
  const noGidCodes: string[] = [];
  for (const code of pending) {
    const gid = candidates.get(code) || '';
    if (gid) {
      if (!gidToCodes.has(gid)) gidToCodes.set(gid, []);
      gidToCodes.get(gid)!.push(code);
    } else {
      noGidCodes.push(code);
    }
  }

  const reqRows: Record<string, any>[] = [];
  const stubCodes: string[] = [];
  const pushProduct = (node: any, codesForNode: string[]) => {
    if (!node?.id || !codesForNode.length) return;
    const requirements = parseFabricMetafieldValue(node?.metafield?.value);
    requirements.forEach((r) => stubCodes.push(r.fabric_code));
    const title = normalizeText(node?.title);
    const image = normalizeText(node?.featuredImage?.url);
    const productIdTail = normalizeText(node.id).replace(/^gid:\/\/shopify\/Product\//, '');
    for (const code of codesForNode) {
      reqRows.push({
        product_code: code,
        product_id: productIdTail,
        product_title: title,
        image_url: image,
        requirements,                 // may be [] — recorded so the product isn't re-fetched.
        source: 'shopify-metafield',
      });
    }
  };

  // (a) productId path — batch fetch by gid.
  const nodesQuery = `query FabricReq($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on Product { id title featuredImage { url } metafield(namespace: "manufacturing", key: "fabric_requirements") { value } }
    }
  }`;
  const gids = Array.from(gidToCodes.keys());
  for (let i = 0; i < gids.length; i += 30) {
    const data = await shopifyAdminGraphQL(nodesQuery, { ids: gids.slice(i, i + 30) });
    for (const node of (Array.isArray(data?.nodes) ? data.nodes : [])) {
      pushProduct(node, gidToCodes.get(normalizeText(node?.id)) || []);
    }
  }

  // (b) SKU-search fallback — for products with no stored productId, find them by variant SKU.
  const skuQuery = `query FabricReqBySku($q: String!) {
    products(first: 50, query: $q) {
      nodes { id title featuredImage { url } metafield(namespace: "manufacturing", key: "fabric_requirements") { value } variants(first: 25) { nodes { sku } } }
    }
  }`;
  for (let i = 0; i < noGidCodes.length; i += 20) {
    const chunk = noGidCodes.slice(i, i + 20);
    const codeSet = new Set(chunk);
    const q = chunk.map((cc) => `sku:${cc}`).join(' OR ');
    const data = await shopifyAdminGraphQL(skuQuery, { q });
    for (const node of (data?.products?.nodes || [])) {
      const matched = new Set<string>();
      for (const v of (node?.variants?.nodes || [])) {
        const sku = normalizeText(v?.sku);
        if (!sku) continue;
        if (codeSet.has(sku)) matched.add(sku);
        const cc = extractCatalogCode(sku);
        if (cc && codeSet.has(cc)) matched.add(cc);
      }
      pushProduct(node, Array.from(matched));
    }
  }

  if (stubCodes.length) await ensureFabricStubsInDb(stubCodes);
  if (reqRows.length) await upsertProductFabricRequirementsInDb(reqRows);
  return reqRows.length;
}

// Manual backfill (admin-triggered): scan products referenced by stored order items and run the same
// requirement sync. Bounded; skips products already recorded.
export async function refreshFabricRequirementsFromOrders(limit = 400): Promise<number> {
  getSupabase();
  if (!supabase) return 0;
  const candidates = new Map<string, string>();
  let from = 0;
  const pageSize = 1000;
  while (candidates.size < limit) {
    const { data, error } = await supabase
      .from('indubindu_order_items')
      .select('product_code, pid:raw->>productId')
      .not('product_code', 'is', null)
      .range(from, from + pageSize - 1);
    if (error) { if (okTableMissing(error)) break; throw new Error(error.message); }
    const rows = (data || []) as any[];
    for (const row of rows) {
      const code = normalizeText(row.product_code);
      if (!code) continue;
      const gid = normalizeText(row.pid);
      // Include codes even without a productId (SKU-search fallback resolves them); prefer a gid.
      const existing = candidates.get(code);
      if (existing === undefined || (!existing && gid)) candidates.set(code, gid);
      if (candidates.size >= limit) break;
    }
    if (rows.length < pageSize) break;
    from += pageSize;
  }
  return syncFabricRequirementsForProducts(candidates, limit);
}

async function readFabricStock(code: string): Promise<FabricStock | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('indubindu_fabrics')
    .select('code, image_url, total_added, current_amount, threshold, unit')
    .eq('code', code)
    .maybeSingle();
  if (error) {
    if (okTableMissing(error)) return null;
    throw new Error(error.message);
  }
  if (!data) return null;
  return {
    code: data.code,
    imageUrl: normalizeText(data.image_url),
    total: Number(data.total_added) || 0,
    current: Number(data.current_amount) || 0,
    threshold: Number(data.threshold) || 0,
    unit: normalizeText(data.unit) || 'meters',
    totalOrders: 0,
    usedByCount: 0,
  };
}

export async function bulkRouteItemsInDb(requests: Array<Record<string, any>>) {
  getSupabase();
  if (!supabase) return null;

  const normalizedRequests = requests.map((entry) => ({
    itemId: normalizeScannedItemToken(entry.itemId || entry.id).canonical,
    nextStage: normalizeText(entry.nextStage),
    useInventory: !!entry.useInventory,
    inventoryId: normalizeText(entry.inventoryId) || null,
    inventoryQuantityUsed: Math.max(0, Math.floor(Number(entry.inventoryQuantityUsed || 0))),
    workerId: entry.workerId ? Number(entry.workerId) : null,
  }));

  if (!normalizedRequests.length) throw new Error('At least one item is required.');
  if (normalizedRequests.length > 200) throw new Error('A maximum of 200 items can be routed at once.');

  const invalid = normalizedRequests.find((entry) => !entry.itemId || !['readyForCutting', 'readyForQc'].includes(entry.nextStage));
  if (invalid) throw new Error('Each route request needs an itemId and a valid nextStage.');

  const { data, error } = await supabase.rpc('indubindu_bulk_route_items', {
    route_requests: normalizedRequests,
  });
  if (error) {
    throw new Error(error.message);
  }

  if (Array.isArray(data) && data.length) {
    await reconcileOrderStatusAfterItemProgress(data.map((row: any) => normalizeText(row?.order_id)));
  }
  await notifyDashboardRefresh('bulk-route');
  return Array.isArray(data) ? data.map((row) => mapDbItem(row)) : [];
}

// Bulk release of held items from the Hold tab. target = 'resume' (back to each item's stored
// heldFromStage) | 'readyForCutting' | 'readyForQc' (manager override). RPC-free and mirrors the
// single-order `resume` action's safe direct-update path: worker nulled (except readyForRework, which
// keeps the original tailor), a "Resumed → <stage>" timeline entry, hold metadata cleared, and pay
// is untouched (the held in* entry stays in the timeline, so the wage trigger's pay-once-per-role
// still prevents a second worker from being paid for an already-paid role).
//
// HOLD/RESUME ARE WHOLE-ORDER ACTIONS. For target='resume', selecting ANY held item resumes EVERY
// held item in its order(s) — you cannot leave a sibling stranded on hold. (Manager overrides
// 'readyForCutting'/'readyForQc' stay scoped to the explicitly-selected items.)
export async function releaseHeldItemsInDb(itemIds: string[], target: string) {
  getSupabase();
  if (!supabase) return null;
  const now = new Date().toISOString();
  const ids = Array.from(new Set((itemIds || []).map((x) => normalizeText(x)).filter(Boolean)));
  if (!ids.length) throw new Error('Select at least one held item.');
  if (ids.length > 200) throw new Error('A maximum of 200 items can be processed at once.');
  if (!['resume', 'readyForCutting', 'readyForQc'].includes(target)) throw new Error('Invalid release target.');

  let items: any[] = [];
  if (target === 'resume') {
    // Resume is whole-order: expand the selected items to every item in their order(s) so the entire
    // order resumes together (no half-held orders). The per-item loop below still only acts on the
    // ones actually 'onHold'.
    const { data: selected, error: selErr } = await supabase
      .from('indubindu_order_items')
      .select('order_id')
      .in('id', ids);
    if (selErr) throw new Error(selErr.message);
    const orderIds = Array.from(new Set((selected || []).map((r) => normalizeText(r.order_id)).filter(Boolean)));
    if (!orderIds.length) return [];
    const { data: orderItems, error: oiErr } = await supabase
      .from('indubindu_order_items')
      .select('id, raw, workflow_status, order_id')
      .in('order_id', orderIds);
    if (oiErr) throw new Error(oiErr.message);
    items = orderItems || [];
  } else {
    const { data: rows, error } = await supabase
      .from('indubindu_order_items')
      .select('id, raw, workflow_status, order_id')
      .in('id', ids);
    if (error) throw new Error(error.message);
    items = rows || [];
  }

  const updatedRows: any[] = [];
  const affectedOrderIds = new Set<string>();

  for (const item of items || []) {
    const currentRaw = item.raw && typeof item.raw === 'object' && !Array.isArray(item.raw) ? item.raw : {};
    const stage = normalizeText(item.workflow_status || currentRaw.currentStage || currentRaw.workflowStatus);
    if (stage !== 'onHold') continue; // idempotent: only act on still-held items

    const dest = target === 'resume' ? (normalizeText(currentRaw.heldFromStage) || 'readyForQc') : target;
    const timeline: any[] = Array.isArray(currentRaw.stageTimeline) ? [...currentRaw.stageTimeline] : [];
    // Close the open onHold entry (completedAt = resume time → renderer derives a separate "Resumed"
    // row), then push the destination as a CLEAN ordinary stage entry (no combined resumedFromHold flag).
    const holdEntry = [...timeline].reverse().find((e: any) => e.stage === 'onHold' && !e.completedAt);
    if (holdEntry) holdEntry.completedAt = now;
    // Hold closes the held-from stage, so release creates a fresh destination interval instead of
    // reusing an older queue entry and hiding repeated readyForQc passes.
    const hasOpenDest = timeline.some((e: any) => normalizeText(e.stage) === dest && !e.completedAt);
    if (!hasOpenDest) timeline.push({ stage: dest, startedAt: now });

    const restoreWorker = dest === 'readyForRework';
    // 'resume' returns to the pre-hold queue → keep visible in the Hold tab as "Resumed" until cleared.
    // Manager overrides (cutting/QC) route the item elsewhere intentionally → don't keep it in Hold.
    const updatedRaw = mergeRaw(currentRaw, {
      stageTimeline: timeline,
      currentStage: dest,
      workflowStatus: dest,
      heldFromStage: null,
      heldWorkerId: null,
      heldWorkerName: null,
      holdResolvedPending: target === 'resume' ? true : false,
      assignedWorkerId: restoreWorker ? (currentRaw.heldWorkerId ?? null) : null,
      assignedWorkerName: restoreWorker ? (currentRaw.heldWorkerName ?? null) : null,
    });
    const { data: updated, error: updErr } = await supabase
      .from('indubindu_order_items')
      .update({ workflow_status: dest, updated_at: now, raw: updatedRaw })
      .eq('id', item.id)
      .select('*')
      .maybeSingle();
    if (updErr) throw new Error(updErr.message);
    if (updated) updatedRows.push(updated);
    if (item.order_id) affectedOrderIds.add(normalizeText(item.order_id));
  }

  // An order with no remaining held items is active again — restore its pre-hold status.
  for (const orderId of affectedOrderIds) {
    if (!orderId) continue;
    const { count } = await supabase
      .from('indubindu_order_items')
      .select('id', { count: 'exact', head: true })
      .eq('order_id', orderId)
      .eq('workflow_status', 'onHold');
    if (!count) {
      const { data: orderRow } = await supabase
        .from('indubindu_orders').select('raw, status').eq('id', orderId).maybeSingle();
      const restored = normalizeText((orderRow as any)?.raw?.heldFromStatus) || 'inManufacturing';
      await supabase
        .from('indubindu_orders')
        .update({ status: restored, raw: mergeRaw((orderRow as any)?.raw, { heldFromStatus: null }), updated_at: now })
        .eq('id', orderId);
    }
  }

  await notifyDashboardRefresh('release-held');
  return updatedRows.map((row) => mapDbItem(row));
}

// "Remove from Hold" — clears the `holdResolvedPending` flag so a resumed order leaves the Hold tab.
// Whole-ORDER: selecting any item clears every item in its order(s). Does NOT change workflow_status
// (the items already advanced to their resumed stage on resume), no wage/timeline change at all.
export async function clearResolvedHoldsInDb(itemIds: string[]) {
  getSupabase();
  if (!supabase) return null;
  const now = new Date().toISOString();
  const ids = Array.from(new Set((itemIds || []).map((x) => normalizeText(x)).filter(Boolean)));
  if (!ids.length) throw new Error('Select at least one resumed item.');
  if (ids.length > 200) throw new Error('A maximum of 200 items can be processed at once.');

  // Expand to every item in the selected items' order(s) — Hold is a whole-order concept.
  const { data: selected, error: selErr } = await supabase
    .from('indubindu_order_items')
    .select('order_id')
    .in('id', ids);
  if (selErr) throw new Error(selErr.message);
  const orderIds = Array.from(new Set((selected || []).map((r) => normalizeText(r.order_id)).filter(Boolean)));
  if (!orderIds.length) return [];

  const { data: items, error } = await supabase
    .from('indubindu_order_items')
    .select('id, raw, workflow_status')
    .in('order_id', orderIds);
  if (error) throw new Error(error.message);

  const updatedRows: any[] = [];
  for (const item of items || []) {
    const currentRaw = item.raw && typeof item.raw === 'object' && !Array.isArray(item.raw) ? item.raw : {};
    if (currentRaw.holdResolvedPending !== true) continue; // only clear the flagged (resumed) ones
    const updatedRaw = mergeRaw(currentRaw, { holdResolvedPending: false });
    const { data: updated, error: updErr } = await supabase
      .from('indubindu_order_items')
      .update({ raw: updatedRaw, updated_at: now })
      .eq('id', item.id)
      .select('*')
      .maybeSingle();
    if (updErr) throw new Error(updErr.message);
    if (updated) updatedRows.push(updated);
  }

  await notifyDashboardRefresh('clear-hold-resolved');
  return updatedRows.map((row) => mapDbItem(row));
}


// ----------------------------------------------------------------------------------------------
// No Fabric handling — the view-only app user flags an item with no fabric; a manager then removes it
// or replaces it (edit SKU) from the web No Fabric tab. See the no-fabric flow notes.
// ----------------------------------------------------------------------------------------------

// Resolve a single order-item row from a scanned token / barcode / id (mirrors the lookup-image matcher).
async function resolveOrderItemRowByToken(token: string): Promise<any | null> {
  if (!supabase) return null;
  const tokens = extractScanTokens(String(token || ''));
  const parsedPair = tokens.map((t) => parseOrderItemScan(t)).find(Boolean) || null;
  const candidates = Array.from(new Set([
    ...tokens,
    parsedPair?.itemId,
    parsedPair?.canonicalBarcode,
  ].filter(Boolean) as string[])).map((v) => v.toUpperCase());
  if (!candidates.length) return null;
  const [idLookup, barcodeLookup] = await Promise.all([
    supabase.from('indubindu_order_items').select('*').in('id', candidates).limit(5),
    supabase.from('indubindu_order_items').select('*').in('barcode', candidates).limit(5),
  ]);
  if (idLookup.error) throw new Error(idLookup.error.message);
  if (barcodeLookup.error) throw new Error(barcodeLookup.error.message);
  const rows = [...(idLookup.data || []), ...(barcodeLookup.data || [])];
  return rows.find((row: any) => {
    const id = String(row.id || '').trim().toUpperCase();
    const barcode = String(row.barcode || '').trim().toUpperCase();
    return candidates.includes(id) || candidates.includes(barcode);
  }) || rows[0] || null;
}

// Resolve a product's display details by SKU from Shopify (used to build a replacement item). Returns
// null when no product/variant matches the SKU so the caller can reject the replace.
async function resolveProductDetailsBySku(sku: string): Promise<{
  productCode: string; title: string; image: string; productType: string; variantId: string; productId: string;
} | null> {
  const code = normalizeText(sku);
  if (!code) return null;
  const query = `query ProdBySku($q: String!) {
    products(first: 10, query: $q) {
      nodes { id title productType featuredImage { url } variants(first: 50) { nodes { id sku } } }
    }
  }`;
  const data = await shopifyAdminGraphQL(query, { q: `sku:${code}` });
  for (const node of data?.products?.nodes || []) {
    const variants = node?.variants?.nodes || [];
    const variant = variants.find((v: any) => {
      const vsku = normalizeText(v?.sku);
      return vsku === code || extractCatalogCode(vsku) === code;
    });
    if (variant || extractCatalogCode(normalizeText(node?.title)) === code) {
      return {
        productCode: code,
        title: normalizeText(node?.title),
        image: normalizeText(node?.featuredImage?.url),
        productType: normalizeText(node?.productType),
        variantId: normalizeText(variant?.id).replace(/^gid:\/\/shopify\/ProductVariant\//, ''),
        productId: normalizeText(node?.id).replace(/^gid:\/\/shopify\/Product\//, ''),
      };
    }
  }
  return null;
}

// Flag an item "No Fabric" (callable by the view-only app identity). Pulls it out of the QR/cutting
// flow and parks it in the No Fabric tab. If a cutter had already scanned it (an OPEN in* timeline
// entry), that entry is REMOVED — not closed — exactly like Undo-Scan, so no completed worker entry
// exists and the wage engine pays nothing (it also never shows in earnings). Idempotent.
export async function flagItemNoFabricInDb(token: string, actorLabel?: string) {
  getSupabase();
  if (!supabase) return null;
  const now = new Date().toISOString();
  const row = await resolveOrderItemRowByToken(token);
  if (!row) throw new Error('No item found for this code.');

  const currentRaw = getRawObject(row);
  const stage = normalizeText(row.workflow_status || currentRaw.currentStage || currentRaw.workflowStatus);
  // Already flagged or resolved → the old QR is dead; do NOT silently succeed again. The view-only
  // lookup also blocks this code, so reaching here means a stale scan — reject it as invalid.
  if (stage === 'noFabric' || stage === 'removed' || currentRaw.removed === true) {
    throw new Error('This code is no longer valid — the item is already in the No Fabric list.');
  }
  if (['shipped', 'delivered', 'cancelled'].includes(stage)) {
    throw new Error('This item can no longer be flagged No Fabric.');
  }

  const timeline: any[] = Array.isArray(currentRaw.stageTimeline) ? [...currentRaw.stageTimeline] : [];
  // Undo-scan: drop any OPEN active (in*) entry without closing it, so no paid completion is recorded.
  const reversedIdx = [...timeline].reverse().findIndex((e: any) => /^in[A-Z]/.test(normalizeText(e?.stage)) && !e?.completedAt);
  if (reversedIdx !== -1) timeline.splice(timeline.length - 1 - reversedIdx, 1);
  timeline.push({ stage: 'noFabric', startedAt: now });

  const updatedRaw = mergeRaw(currentRaw, {
    stageTimeline: timeline,
    currentStage: 'noFabric',
    workflowStatus: 'noFabric',
    assignedWorkerId: null,
    assignedWorkerName: null,
    noFabricAt: now,
    noFabricBy: normalizeText(actorLabel) || 'view-only',
    noFabricListDismissedAt: null,
    // Drop it out of QR generation / the cutting queue.
    qrGeneratedAt: null,
    qrGeneratedBy: null,
    qrDownloadedAt: null,
  });

  const { data: updated, error } = await supabase
    .from('indubindu_order_items')
    .update({ workflow_status: 'noFabric', updated_at: now, raw: updatedRaw })
    .eq('id', row.id)
    .select('*')
    .maybeSingle();
  if (error) throw new Error(error.message);

  await reconcileOrderStatusAfterItemProgress([normalizeText(row.order_id)], now);
  await refreshRecentOrderSearchIndex([normalizeText(row.order_id)]);
  await notifyDashboardRefresh('no-fabric-flag', { itemId: normalizeText(row.id), orderId: normalizeText(row.order_id) });
  return updated ? mapDbItem(updated) : null;
}

// Resolve a No Fabric item: 'remove' (treat as if it never existed) or 'replace' (edit SKU → a fresh
// normal item under the same order, starting at inventory check). The original is marked 'removed'
// with its history collapsed to a single "removed" entry, so it shows only on the order detail page.
export async function resolveNoFabricItemInDb(
  itemId: string,
  action: 'remove' | 'replace',
  opts?: { newSku?: string }
) {
  getSupabase();
  if (!supabase) return null;
  const now = new Date().toISOString();
  const id = normalizeText(itemId);
  if (!id) throw new Error('Item id is required.');

  const { data: row, error } = await supabase
    .from('indubindu_order_items')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) throw new Error('Item not found.');

  const currentRaw = getRawObject(row);
  const stage = normalizeText(row.workflow_status || currentRaw.currentStage);
  if (currentRaw.removed === true || stage === 'removed') throw new Error('This item has already been resolved.');
  if (stage !== 'noFabric') throw new Error('Only items in the No Fabric tab can be removed or replaced.');
  const orderId = normalizeText(row.order_id);

  if (action === 'replace') {
    const newSku = normalizeText(opts?.newSku);
    if (!newSku) throw new Error('Provide the new SKU.');
    const details = await resolveProductDetailsBySku(newSku);
    if (!details) throw new Error(`No Shopify product found for SKU "${newSku}".`);

    const newId = `${row.id}-RP-${Date.now().toString(36).toUpperCase()}`;
    const newBarcode = `${orderId}-${newId}`;
    const newRaw = {
      currentStage: 'confirmed',
      workflowStatus: 'confirmed',
      stageTimeline: [{ stage: 'confirmed', startedAt: now }],
      inventoryStatus: 'pending',
      productId: details.productId || undefined,
      productType: details.productType || undefined,
      displaySku: newSku,
      parentSku: details.productCode || newSku,
      childSku: newSku,
      replacedFromItemId: row.id,
    };
    const newRow = {
      id: newId,
      order_id: orderId,
      order_number: row.order_number,
      product_name: details.title || newSku,
      product_code: details.productCode || newSku,
      production_codes: productionCodesForCatalogCode(details.productCode || newSku),
      sku: newSku,
      size: row.size,                 // size stays identical
      quantity: Math.max(1, Number(row.quantity || 1)),
      unit_price: Number(row.unit_price || 0),
      line_price: Number(row.line_price || 0),
      image_url: details.image || null,
      variant_id: details.variantId || null,
      barcode: newBarcode,
      workflow_status: 'confirmed',   // → inventory check (confirmed + pending), then flows normally
      inventory_status: 'pending',
      inventory_used: null,
      inventory_quantity_used: 0,
      item_notes: null,
      created_at: now,
      due_date: row.due_date || null,
      raw: newRaw,
    };
    const { data: inserted, error: insErr } = await supabase
      .from('indubindu_order_items')
      .insert(newRow)
      .select('*')
      .maybeSingle();
    if (insErr) throw new Error(insErr.message);

    const oldRaw = mergeRaw(currentRaw, {
      currentStage: 'removed',
      workflowStatus: 'removed',
      stageTimeline: [{ stage: 'removed', startedAt: now, completedAt: now }],
      assignedWorkerId: null,
      assignedWorkerName: null,
      removed: true,
      removedReason: 'replaced',
      removedAt: now,
      replacedByItemId: newId,
      qrGeneratedAt: null,
      qrGeneratedBy: null,
    });
    const { data: updatedOld, error: updErr } = await supabase
      .from('indubindu_order_items')
      .update({ workflow_status: 'removed', updated_at: now, raw: oldRaw })
      .eq('id', row.id)
      .select('*')
      .maybeSingle();
    if (updErr) throw new Error(updErr.message);

    await reconcileOrderStatusAfterItemProgress([orderId], now);
    await refreshRecentOrderSearchIndex([orderId]);
    await notifyDashboardRefresh('no-fabric-replace', { itemId: row.id, orderId });
    return {
      removed: updatedOld ? mapDbItem(updatedOld) : null,
      replacement: inserted ? mapDbItem(inserted) : null,
    };
  }

  // action === 'remove'
  const removedRaw = mergeRaw(currentRaw, {
    currentStage: 'removed',
    workflowStatus: 'removed',
    stageTimeline: [{ stage: 'removed', startedAt: now, completedAt: now }],
    assignedWorkerId: null,
    assignedWorkerName: null,
    removed: true,
    removedReason: 'noFabric',
    removedAt: now,
    qrGeneratedAt: null,
    qrGeneratedBy: null,
  });
  const { data: updated, error: updErr } = await supabase
    .from('indubindu_order_items')
    .update({ workflow_status: 'removed', updated_at: now, raw: removedRaw })
    .eq('id', row.id)
    .select('*')
    .maybeSingle();
  if (updErr) throw new Error(updErr.message);

  await reconcileOrderStatusAfterItemProgress([orderId], now);
  await refreshRecentOrderSearchIndex([orderId]);
  await notifyDashboardRefresh('no-fabric-remove', { itemId: row.id, orderId });
  return { removed: updated ? mapDbItem(updated) : null, replacement: null };
}

// Lists everything ever flagged No Fabric — still-pending ('noFabric') plus resolved ('removed') rows
// that carry noFabricAt — so the tab can show each row's status. Cleared rows drop out of the list.
export async function listNoFabricItemsFromDb() {
  getSupabase();
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('indubindu_order_items')
    .select('*')
    .not('raw->>noFabricAt', 'is', null)
    .order('updated_at', { ascending: false })
    .limit(500);
  if (error) {
    if (okTableMissing(error)) return [];
    throw new Error(error.message);
  }
  const rows = (data || []).filter((row: any) => !normalizeText(getRawObject(row).noFabricListDismissedAt));
  const orderIds = Array.from(new Set(rows.map((r: any) => normalizeText(r.order_id)).filter(Boolean)));
  const orderInfo = new Map<string, { note: string; number: string }>();
  if (orderIds.length) {
    const { data: orderRows } = await supabase
      .from('indubindu_orders')
      .select('id, order_notes, order_number')
      .in('id', orderIds);
    (orderRows || []).forEach((o: any) => orderInfo.set(normalizeText(o.id), {
      note: normalizeText(o.order_notes),
      number: normalizeText(o.order_number),
    }));
  }
  return rows.map((row: any) => {
    const mapped = mapDbItem(row);
    const info = orderInfo.get(normalizeText(row.order_id));
    const status = mapped.removed
      ? (mapped.removedReason === 'replaced' ? 'replaced' : 'removed')
      : 'pending';
    return {
      ...mapped,
      orderNotes: info?.note || (mapped as any).orderNotes,
      orderNumber: info?.number || mapped.orderNumber,
      noFabricStatus: status,
    };
  });
}

// "Clear from list" — hides selected RESOLVED rows from the No Fabric tab (view-level only; the
// removed/replaced record still shows on the order detail page). Only resolved rows can be cleared.
export async function dismissNoFabricListItemsInDb(itemIds: string[]) {
  getSupabase();
  if (!supabase) return null;
  const now = new Date().toISOString();
  const ids = Array.from(new Set((itemIds || []).map((x) => normalizeText(x)).filter(Boolean)));
  if (!ids.length) throw new Error('Select at least one item to clear.');
  if (ids.length > 200) throw new Error('A maximum of 200 items can be processed at once.');

  const { data: rows, error } = await supabase
    .from('indubindu_order_items')
    .select('id, raw')
    .in('id', ids);
  if (error) throw new Error(error.message);

  const updated: any[] = [];
  for (const row of rows || []) {
    const raw = getRawObject(row);
    if (!normalizeText(raw.noFabricAt)) continue;            // never flagged → skip
    if (raw.removed !== true) continue;                       // only resolved rows can be cleared
    if (normalizeText(raw.noFabricListDismissedAt)) continue; // already cleared
    const { data: u, error: uErr } = await supabase
      .from('indubindu_order_items')
      .update({ updated_at: now, raw: mergeRaw(raw, { noFabricListDismissedAt: now }) })
      .eq('id', row.id)
      .select('*')
      .maybeSingle();
    if (uErr) throw new Error(uErr.message);
    if (u) updated.push(u);
  }
  await notifyDashboardRefresh('no-fabric-clear');
  return updated.map((r) => mapDbItem(r));
}


export async function updateInventoryInDb(payload: Record<string, any>) {
  if (!supabase) return null;
  const action = normalizeText(payload.action);
  const inventoryId = normalizeText(payload.inventoryId);
  const sku = normalizeText(payload.sku);
  const size = normalizeSize(payload.size);
  let query = supabase.from('indubindu_inventory_variants').select('*').limit(1);
  query = inventoryId ? query.eq('id', inventoryId) : query.eq('product_code', sku).eq('size', size);
  const { data: rows, error } = await query;
  if (error) {
    if (okTableMissing(error)) return null;
    throw new Error(error.message);
  }
  let row = rows?.[0];
  if (!row) {
    const productCode = extractCatalogCode(sku) || extractCatalogCode(payload.productTitle) || normalizeText(payload.productCode) || sku || inventoryId;
    const requestedProductId = normalizeText(payload.productId);
    const { data: productRow, error: productError } = await supabase
      .from('indubindu_inventory_products')
      .select('id, product_code, title')
      .or(`product_code.eq.${productCode},id.eq.${requestedProductId || productCode}`)
      .limit(1);
    if (productError && !okTableMissing(productError)) throw new Error(productError.message);
    const resolvedProductRow = Array.isArray(productRow) ? productRow[0] : productRow;
    const productId = normalizeText(resolvedProductRow?.id) || requestedProductId || normalizeText(productCode) || inventoryId || `product-${size || 'na'}`;
    if (!resolvedProductRow) {
      const { error: productUpsertError } = await supabase
        .from('indubindu_inventory_products')
        .upsert({
          id: productId,
          product_code: normalizeText(productCode) || productId,
          title: normalizeText(payload.productTitle) || normalizeText(payload.title) || normalizeText(productCode) || productId,
          handle: normalizeText(payload.productHandle) || null,
          image_url: normalizeText(payload.imageUrl) || null,
          online_store_url: normalizeText(payload.onlineStoreUrl) || null,
          product_type: normalizeText(payload.productType) ? canonicalProductType(payload.productType) : null,
          vendor: normalizeText(payload.productVendor) || null,
          total_quantity: 0,
          is_sized: true,
          updated_at: new Date().toISOString(),
        }, { onConflict: 'id' });
      if (productUpsertError) throw new Error(productUpsertError.message);
    }
    const variantId = inventoryId || `${productId}-${size}`;
    const fallbackRow = {
      id: variantId,
      product_id: productId,
        product_code: normalizeText(resolvedProductRow?.product_code) || normalizeText(productCode) || productId,
        size,
        quantity: 0,
      source: 'manual',
      is_manual_quantity: true,
      updated_at: new Date().toISOString(),
    };
    const { error: insertError } = await supabase
      .from('indubindu_inventory_variants')
      .upsert(fallbackRow, { onConflict: 'id' });
    if (insertError) throw new Error(insertError.message);
    const { data: insertedRows, error: fetchError } = await supabase
      .from('indubindu_inventory_variants')
      .select('*')
      .eq('id', variantId)
      .limit(1);
    if (fetchError) throw new Error(fetchError.message);
    row = insertedRows?.[0] || fallbackRow;
  }
  const current = Math.max(0, Math.floor(Number(row.quantity || 0)));
  const nextQuantity = action === 'set-quantity'
    ? Math.max(0, Math.floor(Number(payload.quantity || 0)))
    : current + Math.floor(Number(payload.delta || 0));
  if (!Number.isFinite(nextQuantity) || nextQuantity < 0) throw new Error('Inventory quantity cannot go below 0.');
    const { data: updated, error: updateError } = await supabase
      .from('indubindu_inventory_variants')
      .upsert({
        id: row.id,
        product_id: normalizeText(row.product_id) || normalizeText(payload.productId) || normalizeText(payload.productCode) || row.id,
        product_code: normalizeText(row.product_code) || sku || row.id,
        size: size || normalizeText(row.size) || 'NA',
        quantity: nextQuantity,
        custom_size: payload.customSize !== undefined ? normalizeText(payload.customSize) : row.custom_size,
      is_manual_quantity: true,
      source: 'manual',
      updated_at: new Date().toISOString(),
    }, { onConflict: 'id' })
    .select('*')
    .maybeSingle();
  if (updateError) throw new Error(updateError.message);
  await notifyDashboardRefresh('inventory-update');
  return {
    id: String(updated.id),
    sku: normalizeText(updated.product_code),
    size: normalizeText(updated.size),
    quantity: Math.max(0, Number(updated.quantity || 0)),
    source: normalizeText(updated.source) || 'manual',
    customSize: normalizeText(updated.custom_size) || undefined,
    isManualQuantity: true,
  };
}

export async function listTeamUsersFromDb() {
  getSupabase();
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('indubindu_team_users')
    .select('id, name, role, phone, email, employee_id, bank_id, is_active')
    .order('name', { ascending: true });
  if (error) {
    if (okTableMissing(error)) return null;
    throw new Error(error.message);
  }
  return (data || []).map((user: any): User => ({
    id: Number(user.id),
    name: normalizeText(user.name),
    role: user.role,
    phone: normalizeText(user.phone) || undefined,
    email: normalizeEmail(user.email) || undefined,
    employeeId: normalizeText(user.employee_id) || undefined,
    bankId: normalizeText(user.bank_id) || undefined,
    isActive: user.is_active !== false,
  }));
}

export async function upsertTeamUserToDb(user: User) {
  getSupabase();
  if (!supabase) return false;
  const { error } = await supabase.from('indubindu_team_users').upsert({
    id: Number(user.id),
    name: normalizeText(user.name),
    role: user.role,
    phone: normalizeText(user.phone) || null,
    email: normalizeEmail(user.email) || null,
    employee_id: normalizeText(user.employeeId) || null,
    bank_id: normalizeText(user.bankId) || null,
    is_active: user.isActive !== false,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'id' });
  if (error) {
    if (okTableMissing(error)) return false;
    throw new Error(error.message);
  }
  return true;
}

export async function deleteTeamUserFromDb(userId: number) {
  getSupabase();
  if (!supabase) return false;
  const { error } = await supabase.from('indubindu_team_users').delete().eq('id', userId);
  if (error) {
    if (okTableMissing(error)) return false;
    throw new Error(error.message);
  }
  return true;
}

const emptyState = (users: User[]): AppState => ({
  users,
  inventory: [],
  fabricInventory: [],
  productFabricRules: [],
  items: [],
  orders: [],
  notifications: [],
  otps: {},
});

export async function createTeamUserInDb(payload: Record<string, any>) {
  const users = await listTeamUsersFromDb();
  if (!users) return null;
  const state = emptyState(users);
  const user = createTeamUser(state, payload);
  await upsertTeamUserToDb(user);
  await notifyDashboardRefresh('team-update');
  return state.users.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
}

export async function updateTeamUserInDb(userId: number, payload: Record<string, any>) {
  const users = await listTeamUsersFromDb();
  if (!users) return null;
  const state = emptyState(users);
  const user = updateTeamUser(state, userId, payload);
  await upsertTeamUserToDb(user);
  clearRoleCache(); // a role/is_active change must take effect on the next request, not after the TTL
  await notifyDashboardRefresh('team-update');
  return state.users.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
}

export async function removeTeamUserInDb(userId: number) {
  const users = await listTeamUsersFromDb();
  if (!users) return null;
  const state = emptyState(users);
  removeTeamUser(state, userId);
  await deleteTeamUserFromDb(userId);
  clearRoleCache(); // a removed user must lose access on the next request, not after the TTL
  await notifyDashboardRefresh('team-update');
  return state.users.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
}

export async function getRelationalStatePayload(lookbackDays = 120) {
  getSupabase();
  if (!supabase) return { orders: [], items: [] };

  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - lookbackDays);
  const cutoffStr = cutoff.toISOString();

  const ACTIVE_ORDER_STAGES = ['pendingConfirmation', 'confirmed', 'inManufacturing', 'readyForShipping', 'readyForPackaging', 'onHold'];
  const ACTIVE_ITEM_STAGES = [
    'pendingConfirmation', 'confirmed', 'readyForQc', 'readyForCutting',
    'inCutting', 'readyForStitching', 'inStitching', 'readyForHandwork',
    'inHandwork', 'readyForRework', 'inRework', 'rework', 'readyForShipping',
    'readyForPackaging', 'inPackaging', 'inQualityCheck'
  ];

  // Helper to fetch all rows in parallel pages
  const fetchAllRows = async (table: string, selectFields: string, filterBuilder: (q: any) => any) => {
    const countQuery = supabase!.from(table).select(selectFields, { count: 'exact', head: true });
    const { count, error: countError } = await filterBuilder(countQuery);
    if (countError) throw countError;

    const total = count || 0;
    if (total === 0) return [];

    const pageSize = 1000;
    const promises = [];
    for (let from = 0; from < total; from += pageSize) {
      const to = from + pageSize - 1;
      const pageQuery = supabase!.from(table).select(selectFields).range(from, to);
      promises.push(filterBuilder(pageQuery));
    }

    const results = await Promise.all(promises);
    const allRows: any[] = [];
    for (const res of results) {
      if (res.error) throw res.error;
      if (res.data) allRows.push(...res.data);
    }
    return allRows;
  };

  const [activeOrders, recentOrders, activeItems, recentItems] = await Promise.all([
    fetchAllRows('indubindu_orders', '*', (q) => q.in('status', ACTIVE_ORDER_STAGES)),
    fetchAllRows('indubindu_orders', '*', (q) => q.gte('created_at', cutoffStr)),
    fetchAllRows('indubindu_order_items', '*', (q) => q.in('workflow_status', ACTIVE_ITEM_STAGES)),
    fetchAllRows('indubindu_order_items', '*', (q) => q.gte('created_at', cutoffStr))
  ]);

  // Merge orders by ID in a Map
  const orderById = new Map<string, any>();
  activeOrders.forEach(o => orderById.set(normalizeText(o.id), o));
  recentOrders.forEach(o => orderById.set(normalizeText(o.id), o));

  // Merge items by ID in a Map
  const itemById = new Map<string, any>();
  activeItems.forEach(item => itemById.set(normalizeText(item.id), item));
  recentItems.forEach(item => itemById.set(normalizeText(item.id), item));

  // Group items by order_id
  const itemsByOrderId = new Map<string, any[]>();
  itemById.forEach((item) => {
    const orderId = normalizeText(item.order_id);
    if (orderId && orderById.has(orderId)) {
      const bucket = itemsByOrderId.get(orderId) || [];
      bucket.push(item);
      itemsByOrderId.set(orderId, bucket);
    }
  });

  // Map orders using existing mapDbOrderRow
  const orders = Array.from(orderById.values()).map((order) => {
    const orderId = normalizeText(order.id);
    return mapDbOrderRow(order, itemsByOrderId.get(orderId) || []);
  });

  const items = orders.flatMap((order) => order.items || []);

  return { orders, items };
}
