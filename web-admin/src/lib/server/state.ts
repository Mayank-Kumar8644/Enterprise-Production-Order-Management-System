import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  SHOPIFY_ADMIN_ACCESS_TOKEN,
  SHOPIFY_API_VERSION,
  SHOPIFY_CACHE_STATE_ID,
  SHOPIFY_CREDENTIALS_TABLE,
  SHOPIFY_INCLUDE_CUSTOMER_DETAILS,
  SHOPIFY_LOOKBACK_DAYS,
  SHOPIFY_PREVIEW_ORDERS_FIRST,
  SHOPIFY_PREVIEW_PRODUCTS_FIRST,
  SHOPIFY_PREVIEW_URL,
  SHOPIFY_SHOP_DOMAIN,
  SHOPIFY_SYNC_FROM_PREVIEW,
  SHOPIFY_SYNC_INTERVAL_MS,
  SUPABASE_ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY,
  SUPABASE_STATE_TABLE,
  SUPABASE_URL,
} from './env';
import { syncNormalizedState, getRelationalStatePayload, getReadyInventoryFromDb } from './normalizedDb';
import { canonicalProductType } from './productType';
import type {
  AppState,
  FabricInventory,
  InventoryStatus,
  InventorySource,
  MetaFieldEntry,
  Order,
  OrderTimelineComment,
  OrderStatus,
  OrderItem,
  PaymentType,
  ReadyInventory,
  User,
  WorkflowStage,
} from './domain';

const STATE_ID_HEADER = 'x-indubindu-state-id';
const ALLOWED_STATE_IDS = new Set([SHOPIFY_CACHE_STATE_ID]);
const SHOPIFY_DUE_DATE_MAX_AGE_DAYS = 31;
const SHOPIFY_SYNC_DEFAULT_LOOKBACK_DAYS = 90;
const SHOPIFY_SYNC_MAX_LOOKBACK_DAYS = 730;
const SHOPIFY_SYNC_MAX_ORDERS_FIRST = 1200;
const TERMINAL_ORDER_RETENTION_MS = 2 * 24 * 60 * 60 * 1000;
const ACTIVE_ASSIGNMENT_STAGES = new Set<WorkflowStage>([
  'inCutting',
  'inStitching',
  'inHandwork',
  'inRework',
  'readyForRework',
  'rework',
  'inPackaging',
  'inQualityCheck',
]);

const ROLE_EARNING_RATE: Record<string, number> = {
  cutting: 140,
  tailor: 180,
  handwork: 0,
  qc: 110,
  packing: 90,
};

export let globalWagesRates: Record<string, number> = {
  kurta_set: 200,
  kurta: 100,
  pants: 100,
  top: 100,
  dress: 140,
  saree_dress: 200,
  jackets_full: 240,
  jackets_half: 140,
  // Default cutting rates
  cut_kurta_set: 60,
  cut_kurta: 40,
  cut_pants: 40,
  cut_top: 40,
  cut_sample: 80,
  cut_dress: 50,
  cut_saree: 50,
  cut_p_cutting: 10,
  cut_p_press: 8,
  cut_fabric_selection: 15,
  cut_foam_cutting: 7.5,
  cut_foam_selection: 15,
  cut_buttons: 3,
  cut_misc: 5,
  // Default QC rates
  qc_kurta_set: 120,
  qc_kurta: 60,
  qc_pants: 50,
  qc_top: 50,
  qc_dress: 80,
  qc_saree_dress: 120,
  qc_jackets_full: 120,
  qc_jackets_half: 80,
};

const DEFAULT_STITCHING_RATES: Record<string, number> = {
  kurta_set: 200,
  kurta: 100,
  pants: 100,
  top: 100,
  dress: 140,
  saree_dress: 200,
  jackets_full: 240,
  jackets_half: 140,
};

const DEFAULT_CUTTING_RATES: Record<string, number> = {
  cut_kurta_set: 60,
  cut_kurta: 40,
  cut_pants: 40,
  cut_top: 40,
  cut_sample: 80,
  cut_dress: 50,
  cut_saree: 50,
  cut_p_cutting: 10,
  cut_p_press: 8,
  cut_fabric_selection: 15,
  cut_foam_cutting: 7.5,
  cut_foam_selection: 15,
  cut_buttons: 3,
  cut_misc: 5,
};

const DEFAULT_QC_RATES: Record<string, number> = {
  qc_kurta_set: 120,
  qc_kurta: 60,
  qc_pants: 50,
  qc_top: 50,
  qc_dress: 80,
  qc_saree_dress: 120,
  qc_jackets_full: 120,
  qc_jackets_half: 80,
};

const getCurrentKolkataMonth = (): string => {
  const now = new Date();
  const kolkata = new Date(now.getTime() + 19800000); // UTC+5:30
  return kolkata.toISOString().slice(0, 7); // YYYY-MM
};

const getItemCompletedAtForRole = (role: string, item: any): string => {
  if (!item.stageTimeline || !Array.isArray(item.stageTimeline)) return '';
  let targetStage = '';
  if (role === 'cutting') targetStage = 'inCutting';
  else if (role === 'tailor') targetStage = 'inStitching';
  else if (role === 'handwork') targetStage = 'inHandwork';
  else if (role === 'packing') targetStage = 'inPackaging';
  
  if (!targetStage) return '';
  const event = [...item.stageTimeline].reverse().find(
    (e: any) => String(e.stage || '').trim() === targetStage && e.completedAt
  );
  return event ? String(event.completedAt) : '';
};

const isCompletedInCurrentMonth = (role: string, item: any): boolean => {
  const currentMonth = getCurrentKolkataMonth();
  const completedAt = getItemCompletedAtForRole(role, item) || item.updated_at || item.created_at || '';
  if (!completedAt) return true;
  try {
    const time = new Date(completedAt);
    if (isNaN(time.getTime())) {
      return String(completedAt).slice(0, 7) === currentMonth;
    }
    const kolkataTime = new Date(time.getTime() + 19800000);
    return kolkataTime.toISOString().slice(0, 7) === currentMonth;
  } catch {
    return String(completedAt).slice(0, 7) === currentMonth;
  }
};

const getQcRateCategory = (item: any): string => {
  const stitchCat = getStitchingRateCategory(item);
  return stitchCat ? `qc_${stitchCat}` : '';
};

const normalizeWageCategoryKey = (value: unknown) => {
  const token = String(value || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (token === 'misc' || token === '__misc__') {
    return '__misc__';
  }
  return String(value || '')
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[\s-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();
};

const getStitchingRateCategory = (item: any): string => {
  const sku = String(item.sku || '').trim().toUpperCase();
  const pType = normalizeWageCategoryKey(item.productType).toUpperCase().replace(/_/g, '');
  const pName = String(item.productName || '').trim().toLowerCase();

  // Shopify product type is authoritative (per the 2026-06-04 wage decision).
  // When it is present, derive the category from it ONLY — never let a SKU prefix
  // (e.g. a "KS…" code) override it. The SKU/name heuristic below is a fallback
  // for the rare item that has no Shopify product type at all.
  if (String(item.productType || '').trim()) {
    const canonical = canonicalProductType(item.productType, item.productName);
    if (canonical && canonical !== '__misc__') return canonical;
  }

  if (
    sku.startsWith('KS') ||
    pType === 'KURTASET' ||
    pName.includes('set of') ||
    pName.includes('kurta set') ||
    pName.includes('kurta pants') ||
    pName.includes('kurta & pants') ||
    pName.includes('kurta & palazzo') ||
    pName.includes('kurta palazzo') ||
    pName.includes('kurta & salwar') ||
    pName.includes('kurta salwar') ||
    pName.includes('kurta plazo') ||
    pName.includes('kurta & plazo')
  ) {
    return 'kurta_set';
  }

  if (
    sku.startsWith('SD') ||
    pType === 'SAREES' ||
    pName.includes('saree dress') ||
    pName.includes('saree') ||
    pName.includes('sari')
  ) {
    return 'saree_dress';
  }

  if (
    sku.startsWith('JK') ||
    sku.startsWith('KJ') ||
    pType === 'JACKETS' ||
    pType === 'BLAZERS' ||
    pName.includes('jacket') ||
    pName.includes('blazer') ||
    pName.includes('nehru') ||
    pName.includes('bandhgala') ||
    pName.includes('sherwani')
  ) {
    const isHalf = pName.includes('half') || pName.includes('nehru') || pName.includes('sleeveless') || pName.includes(' sleeveless') || pName.includes('half sleeves') || pName.includes('half sleeve');
    return isHalf ? 'jackets_half' : 'jackets_full';
  }

  if (
    sku.startsWith('KK') ||
    pType === 'KURTAS' ||
    pType === 'KAFTANS' ||
    pName.includes('kurta') ||
    pName.includes('kaftan')
  ) {
    return 'kurta';
  }

  if (
    sku.startsWith('KP') ||
    pType === 'PALAZZOS' ||
    pType === 'PANTS' ||
    pType === 'TROUSERS' ||
    pType === 'PAJAMAS' ||
    pName.includes('pants') ||
    pName.includes('pant') ||
    pName.includes('trouser') ||
    pName.includes('pajama') ||
    pName.includes('palazzo') ||
    pName.includes('salwar') ||
    pName.includes('plazo')
  ) {
    return 'pants';
  }

  if (
    sku.startsWith('TP') ||
    pType === 'TOPS' ||
    pType === 'SHIRTS' ||
    pType === 'BLOUSES' ||
    pName.includes('top') ||
    pName.includes('shirt') ||
    pName.includes('blouse')
  ) {
    return 'top';
  }

  if (
    sku.startsWith('DS') ||
    sku.startsWith('DR') ||
    pType === 'DRESSES' ||
    pType === 'ANARKALIS' ||
    pName.includes('dress') ||
    pName.includes('anarkali')
  ) {
    return 'dress';
  }

  return '';
};

// Map a canonical product-type key to the cutting-role category keyspace.
const cuttingCategoryFromCanonical = (canonical: string): string => ({
  kurta_set: 'cut_kurta_set',
  kurta: 'cut_kurta',
  pants: 'cut_pants',
  top: 'cut_top',
  saree_dress: 'cut_saree',
  dress: 'cut_dress',
  jackets_full: 'jacket',
  jackets_half: 'jacket',
} as Record<string, string>)[canonical] || '';

const getCuttingRateCategory = (item: any): string => {
  const sku = String(item.sku || '').trim().toUpperCase();
  const pType = normalizeWageCategoryKey(item.productType).toUpperCase().replace(/_/g, '');
  const pName = String(item.productName || '').trim().toLowerCase();

  // Shopify product type wins over SKU prefix when present (see stitching above).
  if (String(item.productType || '').trim()) {
    const mapped = cuttingCategoryFromCanonical(canonicalProductType(item.productType, item.productName));
    if (mapped) return mapped;
  }

  if (
    sku.startsWith('JK') ||
    sku.startsWith('KJ') ||
    pType === 'JACKETS' ||
    pType === 'BLAZERS' ||
    pName.includes('jacket') ||
    pName.includes('blazer') ||
    pName.includes('nehru') ||
    pName.includes('bandhgala') ||
    pName.includes('sherwani')
  ) {
    return 'jacket';
  }

  if (pName.includes('sample')) {
    return 'cut_sample';
  }

  if (
    sku.startsWith('KS') ||
    pType === 'KURTASET' ||
    pName.includes('set of') ||
    pName.includes('kurta set') ||
    pName.includes('kurta pants') ||
    pName.includes('kurta & pants') ||
    pName.includes('kurta & palazzo') ||
    pName.includes('kurta palazzo') ||
    pName.includes('kurta & salwar') ||
    pName.includes('kurta salwar') ||
    pName.includes('kurta plazo') ||
    pName.includes('kurta & plazo')
  ) {
    return 'cut_kurta_set';
  }

  if (
    sku.startsWith('KK') ||
    pType === 'KURTAS' ||
    pType === 'KAFTANS' ||
    pName.includes('kurta') ||
    pName.includes('kaftan')
  ) {
    return 'cut_kurta';
  }

  if (
    sku.startsWith('KP') ||
    pType === 'PALAZZOS' ||
    pType === 'PANTS' ||
    pType === 'TROUSERS' ||
    pType === 'PAJAMAS' ||
    pName.includes('pants') ||
    pName.includes('pant') ||
    pName.includes('trouser') ||
    pName.includes('pajama') ||
    pName.includes('palazzo') ||
    pName.includes('salwar') ||
    pName.includes('plazo')
  ) {
    return 'cut_pants';
  }

  if (
    sku.startsWith('TP') ||
    pType === 'TOPS' ||
    pType === 'SHIRTS' ||
    pType === 'BLOUSES' ||
    pName.includes('top') ||
    pName.includes('shirt') ||
    pName.includes('blouse')
  ) {
    return 'cut_top';
  }

  if (
    sku.startsWith('SD') ||
    pType === 'SAREES' ||
    pName.includes('saree dress') ||
    pName.includes('saree') ||
    pName.includes('sari')
  ) {
    return 'cut_saree';
  }

  if (
    sku.startsWith('DS') ||
    sku.startsWith('DR') ||
    pType === 'DRESSES' ||
    pType === 'ANARKALIS' ||
    pName.includes('dress') ||
    pName.includes('anarkali')
  ) {
    return 'cut_dress';
  }

  return 'cut_misc';
};

export function getWorkerItemEarningRate(role: string, item: any, rates?: Record<string, number>): number {
  if (role === 'handwork') return -1; // wages not tracked for handwork
  const roleKey = role === 'tailor' ? 'stitching' : role;
  const currentRates = rates || globalWagesRates;
  const productType = String(item.productType || '').trim() || '__misc__';
  const categoryKey = `${roleKey}__${productType}`;
  
  if (currentRates[categoryKey] !== undefined) {
    return currentRates[categoryKey];
  }

  const normPT = normalizeWageCategoryKey(productType).replace(/_/g, '');
  const matchedKey = Object.keys(currentRates).find((key) => {
    const sep = key.indexOf('__');
    if (sep < 0) return false;
    const rKey = key.slice(0, sep);
    const pKey = key.slice(sep + 2);
    return rKey === roleKey && normalizeWageCategoryKey(pKey).replace(/_/g, '') === normPT;
  });
  if (matchedKey) {
    return currentRates[matchedKey];
  }

  const inferredCategory = roleKey === 'stitching'
    ? getStitchingRateCategory(item)
    : (roleKey === 'cutting' ? getCuttingRateCategory(item) : (roleKey === 'qc' ? getQcRateCategory(item) : ''));
  if (inferredCategory) {
    const inferredNewKey = `${roleKey}__${inferredCategory}`;
    if (currentRates[inferredNewKey] !== undefined) return currentRates[inferredNewKey];
    if (currentRates[inferredCategory] !== undefined) return currentRates[inferredCategory];
  }

  return currentRates[`${roleKey}____misc__`] ?? 0;
}


const shouldKeepAssignmentForStage = (stage: unknown) => {
  return ACTIVE_ASSIGNMENT_STAGES.has(String(stage || '').trim() as WorkflowStage);
};

export const isReadOnlyStateId = (_stateId: string) => false;

export const getStateIdFromRequest = (request: Request) => {
  const token = String(request.headers.get(STATE_ID_HEADER) || '').trim();
  if (!token) return SHOPIFY_CACHE_STATE_ID;
  return ALLOWED_STATE_IDS.has(token) ? token : SHOPIFY_CACHE_STATE_ID;
};

const supabaseKey = SUPABASE_SERVICE_ROLE_KEY || SUPABASE_ANON_KEY;
const supabase: SupabaseClient | null = SUPABASE_URL && supabaseKey
  ? createClient(SUPABASE_URL, supabaseKey, { auth: { persistSession: false } })
  : null;

const requireSupabaseClient = (): SupabaseClient => {
  if (!supabase) {
    throw new Error('Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_ANON_KEY).');
  }
  return supabase;
};

const syncNormalizedStateQuietly = async (state: AppState, options?: { affectedOrderIds?: string[] }) => {
  try {
    await syncNormalizedState(state, options);
  } catch (error) {
    console.warn('Normalized Supabase sync skipped:', (error as Error).message);
  }
};

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

const parseMoneyNumber = (value: unknown): number => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const token = String(value ?? '').trim();
  if (!token) return 0;
  const normalized = token.replace(/[^0-9.-]+/g, '');
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
};

const extractMoneyAmount = (...candidates: unknown[]): number => {
  for (const candidate of candidates) {
    const parsed = parseMoneyNumber(candidate);
    if (parsed > 0) return parsed;
  }
  return 0;
};

const normalizeMetafieldEntry = (entry: any): MetaFieldEntry | null => {
  const key = String(entry?.key || '').trim();
  const value = String(entry?.value || '').trim();
  if (!key || !value) return null;
  const namespace = String(entry?.namespace || '').trim() || undefined;
  const type = String(entry?.type || '').trim() || undefined;
  return {
    namespace,
    key,
    value,
    type,
  };
};

const normalizeMetafields = (raw: unknown): MetaFieldEntry[] => {
  return [];
};

const extractCatalogCode = (value: unknown) => {
  const token = String(value || '').trim();
  if (!token) return '';
  const matches = token.match(/\b[A-Z]{1,4}\d{1,3}[A-Z]\d{2,5}[A-Z]?\b/gi);
  return matches?.length ? String(matches[matches.length - 1]).toUpperCase() : '';
};

const splitProductionCodesForCatalogCode = (value: unknown) => {
  const code = extractCatalogCode(value) || String(value || '').trim().toUpperCase();
  return [code].filter(Boolean);
};

const splitProductionPiecesForCatalogCode = (value: unknown) => {
  const sourceSku = extractCatalogCode(value) || String(value || '').trim().toUpperCase();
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

const isGenericVariantSku = (value: unknown) => {
  const token = String(value || '').trim();
  if (!token) return true;
  if (/^\d+$/.test(token)) return true;
  return ['default', 'default title', 'na', 'n/a'].includes(token.toLowerCase());
};

const productCatalogCode = (product: any, variant?: any, fallback?: string) => {
  const variantSku = String(variant?.sku || '').trim();
  if (variantSku && !isGenericVariantSku(variantSku)) return variantSku;
  return extractCatalogCode(product?.title)
    || extractCatalogCode(product?.handle)
    || extractCatalogCode(product?.productType)
    || variantSku
    || fallback
    || '';
};

const STANDARD_PRODUCT_SIZES = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', '6XL', '7XL'];

const normalizeProductSizeToken = (value: unknown) => String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '');

const isSizedVariant = (value: unknown) => {
  const token = normalizeProductSizeToken(value);
  return STANDARD_PRODUCT_SIZES.includes(token);
};

const attributesToMetafields = (attributes: unknown): MetaFieldEntry[] => {
  return [];
};

const normalizePaymentType = (value: unknown): PaymentType => {
  const token = String(value || '').trim().toLowerCase();
  return token === 'cod' ? 'cod' : 'prepaid';
};

const normalizeOrderStatus = (value: unknown): OrderStatus => {
  const token = String(value || '').trim();
  const allowed: OrderStatus[] = [
    'pendingConfirmation',
    'confirmed',
    'inManufacturing',
    'readyForShipping',
    'shipped',
    'delivered',
    'cancelled'
  ];
  return allowed.includes(token as OrderStatus) ? (token as OrderStatus) : 'pendingConfirmation';
};

const normalizeStage = (value: unknown): WorkflowStage => {
  const rawToken = String(value || '').trim();
  const token = rawToken === 'rework'
    ? 'readyForRework'
    : (rawToken === 'readyForPackaging' || rawToken === 'inPackaging' ? 'readyForShipping' : rawToken);
  const allowed: WorkflowStage[] = [
    'pendingConfirmation',
    'confirmed',
    'readyForCutting',
    'inCutting',
    'readyForStitching',
    'inStitching',
    'readyForRework',
    'inRework',
    'readyForHandwork',
    'inHandwork',
    'readyForQc',
    'inQualityCheck',
    'rework',
        'inPackaging',
    'readyForShipping',
    'shipped',
    'delivered',
    'cancelled'
  ];

  return allowed.includes(token as WorkflowStage) ? (token as WorkflowStage) : 'pendingConfirmation';
};

const MANUFACTURING_QUEUE_STAGES = new Set<WorkflowStage>([
  'readyForCutting',
  'inCutting',
  'readyForStitching',
  'inStitching',
  'readyForRework',
  'inRework',
  'rework',
  'readyForHandwork',
  'inHandwork',
  'readyForQc',
  'inQualityCheck',
    'inPackaging',
  'readyForShipping',
]);

const inferOrderStatusFromItems = (items: OrderItem[], fallback: OrderStatus = 'confirmed'): OrderStatus => {
  if (!items.length) return fallback;
  const stages = items.map((item) => normalizeStage(item.currentStage || item.workflowStatus));

  if (stages.every((stage) => stage === 'cancelled')) return 'cancelled';
  if (stages.every((stage) => stage === 'delivered')) return 'delivered';
  if (stages.every((stage) => stage === 'shipped' || stage === 'delivered')) return 'shipped';
  if (stages.every((stage) => stage === 'readyForShipping' || stage === 'shipped' || stage === 'delivered')) return 'readyForShipping';
  if (stages.every((stage) => stage === 'pendingConfirmation')) return 'pendingConfirmation';
  if (stages.every((stage) => stage === 'confirmed')) return 'confirmed';
  if (stages.some((stage) => MANUFACTURING_QUEUE_STAGES.has(stage))) return 'inManufacturing';

  return fallback;
};

const normalizePieceToken = (value: unknown) => String(value || '').trim().toLowerCase();

const extractBundleOrdinalFromItemId = (itemId: string) => {
  const match = String(itemId || '').match(/-(\d+)$/);
  const ordinal = Number(match?.[1] || 1);
  return Number.isFinite(ordinal) && ordinal > 0 ? ordinal : 1;
};

const buildItemPieceKey = (
  orderId: string,
  sku: string,
  size: string,
  variantId: string,
  bundleOrdinal: number,
) => [
  normalizePieceToken(orderId),
  normalizePieceToken(sku),
  normalizePieceToken(size),
  normalizePieceToken(variantId),
  String(Math.max(1, Math.floor(Number(bundleOrdinal) || 1))),
].join('|');

const normalizeLineItemToken = (value: unknown, fallback: string) => {
  const raw = String(value || '')
    .replace(/^gid:\/\/shopify\/LineItem\//, '')
    .trim();
  const token = (raw || fallback)
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return token || fallback;
};

const toNormalizedOrderId = (value: unknown, fallback: string) => {
  const rawOrderId = String(value || fallback).replace(/^gid:\/\/shopify\/Order\//, '');
  return /^\d+$/.test(rawOrderId) ? `O-${rawOrderId}` : rawOrderId;
};

const normalizeOrders = (raw: any[]): Order[] => {
  const now = new Date().toISOString();
  return raw.map((entry, index) => ({
    id: toNormalizedOrderId(entry?.id, `O-AUTO-${index + 1}`),
    shopifyOrderId: entry?.shopifyOrderId ? String(entry.shopifyOrderId) : undefined,
    orderNumber: String(entry?.orderNumber || entry?.name || `#AUTO${index + 1}`),
    customer: String(entry?.customer || 'Unknown Customer'),
    customerNote: String(entry?.customerNote || entry?.note || '').trim() || undefined,
    phone: String(entry?.phone || entry?.customerPhone || '').trim() || undefined,
    customerEmail: String(entry?.customerEmail || '').trim().toLowerCase() || undefined,
    address: String(entry?.address || entry?.shippingAddress || '').trim() || undefined,
    pincode: String(entry?.pincode || '').trim() || undefined,
    paymentType: normalizePaymentType(entry?.paymentType),
    orderValue: Number(entry?.orderValue || 0),
    status: normalizeOrderStatus(entry?.status || entry?.orderStatus),
    orderNotes: String(entry?.orderNotes || '').trim() || undefined,
    adminNote: String(entry?.adminNote || entry?.orderNotes || '').trim() || undefined,
    timelineComments: Array.isArray(entry?.timelineComments)
      ? (entry.timelineComments as any[]).map((comment: any): OrderTimelineComment => ({
        id: String(comment?.id || `COMMENT-${index + 1}-${Date.now()}`),
        authorId: String(comment?.authorId || '').trim() || undefined,
        authorName: String(comment?.authorName || comment?.name || 'User').trim() || 'User',
        authorRole: String(comment?.authorRole || '').trim() || undefined,
        message: String(comment?.message || '').trim() || '',
        createdAt: String(comment?.createdAt || now),
      })).filter((comment: OrderTimelineComment) => comment.message)
      : [],
    metafields: normalizeMetafields(entry?.metafields),
    totalItems: Number(entry?.totalItems || 0),
    createdAt: String(entry?.createdAt || now),
    updatedAt: String(entry?.updatedAt || now),
    dueDate: String(entry?.dueDate || now).slice(0, 10),
    sizeVerified: !!entry?.sizeVerified,
    shippingMethod: String(entry?.shippingMethod || '').trim() || undefined,
    awbNumber: String(entry?.awbNumber || '').trim() || undefined,
    cancelReason: String(entry?.cancelReason || '').trim() || undefined,
    cancelledAt: String(entry?.cancelledAt || '').trim() || undefined,
  }));
};

const normalizeItems = (raw: any[]): OrderItem[] => {
  const nowDate = new Date().toISOString().slice(0, 10);
  const nowIso = new Date().toISOString();

  return raw.map((entry, index) => ({
    id: String(entry?.id || `ITEM-AUTO-${index + 1}`),
    orderId: toNormalizedOrderId(entry?.orderId, ''),
    orderNumber: String(entry?.orderNumber || ''),
    customerNote: String(entry?.customerNote || '').trim() || undefined,
    adminNote: String(entry?.adminNote || entry?.itemNotes || entry?.sharedInstructions || '').trim() || undefined,
    productName: String(entry?.productName || 'Unnamed Item'),
    productType: String(entry?.productType || '').trim() || undefined,
    sku: String(entry?.sku || 'UNKNOWN-SKU'),
    size: String(entry?.size || 'N/A'),
    quantity: Math.max(1, Number(entry?.quantity || 1)),
    productImage: String(entry?.productImage || '').trim() || undefined,
    variantId: String(entry?.variantId || '').trim() || undefined,
    barcode: String(entry?.barcode || `${entry?.orderId || 'ORDER'}-${entry?.id || index + 1}`),
    workflowStatus: normalizeStage(entry?.currentStage || entry?.workflowStatus),
    assignedCuttingMaster: entry?.assignedCuttingMaster ? Number(entry.assignedCuttingMaster) : undefined,
    assignedTailor: entry?.assignedTailor ? Number(entry.assignedTailor) : undefined,
    assignedWorkerId: shouldKeepAssignmentForStage(entry?.currentStage || entry?.workflowStatus) && entry?.assignedWorkerId
      ? Number(entry.assignedWorkerId)
      : undefined,
    assignedWorkerName: shouldKeepAssignmentForStage(entry?.currentStage || entry?.workflowStatus)
      ? String(entry?.assignedWorkerName || '').trim() || undefined
      : undefined,
    inventoryUsed: typeof entry?.inventoryUsed === 'boolean' ? entry.inventoryUsed : undefined,
    inventoryQuantityUsed: Math.max(0, Math.floor(Number(entry?.inventoryQuantityUsed || 0))) || undefined,
    inventorySource: entry?.inventorySource || undefined,
    inventoryStatus: (() => {
      const token = String(entry?.inventoryStatus || '').trim().toLowerCase();
      if (token === 'in_stock' || token === 'out_of_stock' || token === 'pending') {
        return token as InventoryStatus;
      }
      if (entry?.inventoryUsed === true) return 'in_stock';
      if (entry?.inventoryUsed === false) return 'out_of_stock';
      return 'pending';
    })(),
    qrGeneratedAt: String(entry?.qrGeneratedAt || '').trim() || undefined,
    qrGeneratedBy: entry?.qrGeneratedBy ? Number(entry.qrGeneratedBy) : undefined,
    qrDownloadedAt: String(entry?.qrDownloadedAt || '').trim() || undefined,
    qrQueueRemovedAt: String(entry?.qrQueueRemovedAt || '').trim() || undefined,
    qcQueueRemovedAt: String(entry?.qcQueueRemovedAt || '').trim() || undefined,
    itemNotes: String(entry?.itemNotes || entry?.sharedInstructions || '').trim() || undefined,
    customer: String(entry?.customer || '').trim() || undefined,
    customerPhone: String(entry?.customerPhone || '').trim() || undefined,
    customerEmail: String(entry?.customerEmail || '').trim().toLowerCase() || undefined,
    unitPrice: extractMoneyAmount(entry?.unitPrice, entry?.price, entry?.variantPrice),
    linePrice: extractMoneyAmount(entry?.linePrice, entry?.totalPrice, entry?.subtotal, Number(entry?.quantity || 1) * extractMoneyAmount(entry?.unitPrice, entry?.price, entry?.variantPrice)),
    currencyCode: String(entry?.currencyCode || entry?.currency || '').trim() || undefined,
    metafields: normalizeMetafields(entry?.metafields),
    dueDate: String(entry?.dueDate || nowDate).slice(0, 10),
    createdAt: String(entry?.createdAt || nowIso),
    currentStage: normalizeStage(entry?.currentStage || entry?.workflowStatus),
    handworkRequired: !!entry?.handworkRequired,
    priority: entry?.priority || 'medium',
    stageTimeline: Array.isArray(entry?.stageTimeline)
      ? entry.stageTimeline.map((s: any) => ({
        stage: normalizeStage(s?.stage),
        startedAt: s?.startedAt ? String(s.startedAt) : undefined,
        completedAt: s?.completedAt ? String(s.completedAt) : undefined,
        workerId: s?.workerId ? Number(s.workerId) : undefined,
        workerName: s?.workerName ? String(s.workerName) : undefined,
      }))
      : [{ stage: normalizeStage(entry?.currentStage || entry?.workflowStatus), startedAt: nowIso }],
    qcDecision: entry?.qcDecision || undefined,
  }));
};

const normalizeFabricInventory = (raw: any[]): FabricInventory[] => {
  return raw
    .map((entry: any, index: number) => ({
      id: String(entry?.id || `FAB-AUTO-${index + 1}`),
      fabricName: String(entry?.fabricName || '').trim(),
      code: String(entry?.code || entry?.sku || '').trim().toUpperCase(),
      amountLeft: Number((entry?.amountLeft ?? entry?.stockMeters ?? 0)),
    }))
    .filter((entry) => !!entry.fabricName && !!entry.code);
};

const normalizeReadyInventory = (raw: any[]): ReadyInventory[] => {
  return raw
    .map((entry: any, index: number) => ({
      id: String(entry?.id || `INV-AUTO-${index + 1}`),
      sku: String(entry?.sku || '').trim(),
      size: String(entry?.size || 'N/A').trim() || 'N/A',
      quantity: Math.max(0, Math.floor(Number(entry?.quantity || 0))),
      source: (String(entry?.source || 'shopify').trim() || 'shopify') as InventorySource,
      warehouseLocation: String(entry?.warehouseLocation || '').trim() || undefined,
      isManualQuantity: !!entry?.isManualQuantity,
      productId: String(entry?.productId || '').trim() || undefined,
      productHandle: String(entry?.productHandle || '').trim() || undefined,
      productTitle: String(entry?.productTitle || '').trim() || undefined,
      productVendor: String(entry?.productVendor || '').trim() || undefined,
      productType: String(entry?.productType || '').trim() || undefined,
      productTags: Array.isArray(entry?.productTags)
        ? entry.productTags.map((tag: unknown) => String(tag || '').trim()).filter(Boolean)
        : [],
      variantTitle: String(entry?.variantTitle || '').trim() || undefined,
      variantPrice: parseMoneyNumber(entry?.variantPrice),
      variantBarcode: String(entry?.variantBarcode || '').trim() || undefined,
      imageUrl: String(entry?.imageUrl || '').trim() || undefined,
      descriptionHtml: undefined,
      onlineStoreUrl: undefined,
    }))
    .filter((entry) => !!entry.sku);
};

const normalizeProductFabricRules = (raw: any[]) => {
  const now = new Date().toISOString();
  return raw
    .map((entry: any, index: number) => ({
      id: String(entry?.id || `RULE-AUTO-${index + 1}`),
      skuPrefix: String(entry?.skuPrefix || entry?.sku || '').trim() || undefined,
      productName: String(entry?.productName || '').trim() || undefined,
      amountPerUnit: Number(entry?.amountPerUnit ?? entry?.metersPerUnit ?? 0),
      updatedAt: String(entry?.updatedAt || now),
    }))
    .filter((entry) => entry.amountPerUnit > 0 && (entry.skuPrefix || entry.productName));
};

const normalizeState = (raw: any): AppState => {
  const state = raw && typeof raw === 'object' ? raw : {};
  const orders = normalizeOrders(Array.isArray(state.orders) ? state.orders : []);
  const items = normalizeItems(Array.isArray(state.items) ? state.items : []);

  const normalized: AppState = {
    users: Array.isArray(state.users) ? state.users : [],
    inventory: normalizeReadyInventory(Array.isArray(state.inventory) ? state.inventory : []),
    fabricInventory: normalizeFabricInventory(Array.isArray(state.fabricInventory) ? state.fabricInventory : []),
    productFabricRules: normalizeProductFabricRules(Array.isArray(state.productFabricRules) ? state.productFabricRules : []),
    items,
    orders,
    notifications: Array.isArray(state.notifications) ? state.notifications : [],
    otps: state.otps && typeof state.otps === 'object' ? state.otps : {},
    shopifyInternalAudit: state.shopifyInternalAudit && typeof state.shopifyInternalAudit === 'object'
      ? {
        lastEditedAt: String(state.shopifyInternalAudit.lastEditedAt || '').trim() || new Date().toISOString(),
        mutationCount: Math.max(0, Number(state.shopifyInternalAudit.mutationCount || 0)),
        source: String(state.shopifyInternalAudit.source || '').trim() || undefined,
      }
      : undefined,
    archivedMetrics: state.archivedMetrics && typeof state.archivedMetrics === 'object'
      ? {
        archivedOrderCount: Math.max(0, Number(state.archivedMetrics.archivedOrderCount || 0)),
        archivedShippedCount: Math.max(0, Number(state.archivedMetrics.archivedShippedCount || 0)),
        archivedCancelledCount: Math.max(0, Number(state.archivedMetrics.archivedCancelledCount || 0)),
        archivedDeliveredCount: Math.max(0, Number(state.archivedMetrics.archivedDeliveredCount || 0)),
        productCounts: state.archivedMetrics.productCounts && typeof state.archivedMetrics.productCounts === 'object'
          ? Object.fromEntries(Object.entries(state.archivedMetrics.productCounts).map(([key, value]) => [key, Math.max(0, Number(value || 0))]))
          : {},
        qcDecisionCount: Math.max(0, Number(state.archivedMetrics.qcDecisionCount || 0)),
        qcRejectedCount: Math.max(0, Number(state.archivedMetrics.qcRejectedCount || 0)),
        workerCompletedById: state.archivedMetrics.workerCompletedById && typeof state.archivedMetrics.workerCompletedById === 'object'
          ? Object.fromEntries(
            Object.entries(state.archivedMetrics.workerCompletedById).map(([workerId, count]) => [String(workerId), Math.max(0, Number(count || 0))])
          )
          : {},
        workerDailyById: state.archivedMetrics.workerDailyById && typeof state.archivedMetrics.workerDailyById === 'object'
          ? Object.fromEntries(
            Object.entries(state.archivedMetrics.workerDailyById).map(([workerId, daily]) => [
              String(workerId),
              daily && typeof daily === 'object'
                ? Object.fromEntries(
                  Object.entries(daily).map(([day, row]) => {
                    const record = row && typeof row === 'object' ? row as { completedItems?: unknown; earnings?: unknown } : {};
                    return [String(day), {
                      completedItems: Math.max(0, Number(record.completedItems || 0)),
                      earnings: Math.max(0, Number(record.earnings || 0)),
                    }];
                  })
                )
                : {},
            ])
          )
          : {},
      }
      : {
        archivedOrderCount: 0,
        archivedShippedCount: 0,
        archivedCancelledCount: 0,
        archivedDeliveredCount: 0,
        productCounts: {},
        qcDecisionCount: 0,
        qcRejectedCount: 0,
        workerCompletedById: {},
        workerDailyById: {},
      },
  };

  normalized.orders = normalized.orders.map((order) => ({
    ...order,
    status: inferOrderStatusFromItems(
      normalized.items.filter((item) => item.orderId === order.id),
      order.status
    ),
  })).map((order) => ({
    ...order,
    totalItems: normalized.items.filter((item) => item.orderId === order.id).length,
    updatedAt: order.updatedAt || new Date().toISOString(),
  }));

  return normalized;
};

const getArchivedMetrics = (state: AppState) => state.archivedMetrics || {
  archivedOrderCount: 0,
  archivedShippedCount: 0,
  archivedCancelledCount: 0,
  archivedDeliveredCount: 0,
  productCounts: {},
  qcDecisionCount: 0,
  qcRejectedCount: 0,
  workerCompletedById: {},
  workerDailyById: {},
};

const getOrderTerminalTimestamp = (order: Order, items: OrderItem[]) => {
  if (order.status === 'cancelled') {
    return Date.parse(String(order.cancelledAt || order.updatedAt || '')) || 0;
  }

  const stageTimestamps = items
    .flatMap((item) => item.stageTimeline || [])
    .filter((entry) => ['shipped', 'delivered', 'cancelled'].includes(String(entry.stage || '')))
    .map((entry) => Date.parse(String(entry.completedAt || entry.startedAt || '')) || 0)
    .filter((stamp) => stamp > 0);

  const latestStageTs = stageTimestamps.length ? Math.max(...stageTimestamps) : 0;
  return latestStageTs || Date.parse(String(order.updatedAt || order.createdAt || '')) || 0;
};

const isOrderReadyForTerminalPrune = (order: Order, items: OrderItem[]) => {
  if (!['shipped', 'cancelled'].includes(String(order.status || ''))) return false;
  if (order.status === 'shipped') {
    const allTerminal = items.every((item) => ['shipped', 'delivered', 'cancelled'].includes(String(item.currentStage || item.workflowStatus || '')));
    if (!allTerminal) return false;
  }
  const terminalAt = getOrderTerminalTimestamp(order, items);
  if (!terminalAt) return false;
  return Date.now() - terminalAt >= TERMINAL_ORDER_RETENTION_MS;
};

const pruneShopifyState = (state: AppState): AppState => {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - SHOPIFY_LOOKBACK_DAYS);
  const cutoffKey = cutoff.toISOString().slice(0, 10);
  const dueDateCutoffKey = dateDaysAgoKey(SHOPIFY_DUE_DATE_MAX_AGE_DAYS);

  const preservedOrderIds = new Set(
    (state.orders || [])
      .filter((order) => !['shipped', 'delivered', 'cancelled'].includes(String(order.status || '').trim()))
      .map((order) => String(order.id || ''))
      .filter(Boolean)
  );

  const orders = state.orders.filter((order) => {
    const dueDate = String(order.dueDate || order.createdAt || '').slice(0, 10);
    const createdDateKey = String(order.createdAt || '').slice(0, 10);
    if (dueDate && dueDate < dueDateCutoffKey) return false;
    if (createdDateKey && createdDateKey < cutoffKey && !preservedOrderIds.has(String(order.id || ''))) return false;
    return true;
  });

  const itemsByOrderId = new Map<string, OrderItem[]>();
  state.items.forEach((item) => {
    const orderId = String(item.orderId || '');
    if (!itemsByOrderId.has(orderId)) itemsByOrderId.set(orderId, []);
    itemsByOrderId.get(orderId)!.push(item);
  });

  const prunedOrderIds = new Set<string>();
  const keptOrders = orders.filter((order) => {
    const orderItems = itemsByOrderId.get(String(order.id || '')) || [];
    const shouldPrune = isOrderReadyForTerminalPrune(order, orderItems);
    if (shouldPrune) {
      prunedOrderIds.add(String(order.id || ''));
      return false;
    }
    return true;
  });

  const orderIdSet = new Set(keptOrders.map((order) => order.id));
  preservedOrderIds.forEach((orderId) => orderIdSet.add(orderId));
  const items = state.items.filter((item) => orderIdSet.has(item.orderId) && !prunedOrderIds.has(String(item.orderId || '')));

  const archivedBase = getArchivedMetrics(state);
  const archivedNext = {
    ...archivedBase,
    productCounts: { ...(archivedBase.productCounts || {}) },
    workerCompletedById: { ...(archivedBase.workerCompletedById || {}) },
    workerDailyById: Object.fromEntries(
      Object.entries(archivedBase.workerDailyById || {}).map(([workerId, daily]) => [
        workerId,
        Object.fromEntries(
          Object.entries(daily || {}).map(([day, row]) => [
            day,
            {
              completedItems: Math.max(0, Number(row?.completedItems || 0)),
              earnings: Math.max(0, Number(row?.earnings || 0)),
            },
          ])
        ),
      ])
    ),
  };

  if (prunedOrderIds.size) {
    const prunedOrders = orders.filter((order) => prunedOrderIds.has(String(order.id || '')));
    const prunedItems = state.items.filter((item) => prunedOrderIds.has(String(item.orderId || '')));

    archivedNext.archivedOrderCount += prunedOrders.length;
    archivedNext.archivedShippedCount += prunedOrders.filter((order) => order.status === 'shipped').length;
    archivedNext.archivedCancelledCount += prunedOrders.filter((order) => order.status === 'cancelled').length;
    archivedNext.archivedDeliveredCount += prunedOrders.filter((order) => order.status === 'delivered').length;

    prunedItems.forEach((item) => {
      const productKey = String(item.productName || 'Unknown Product').trim() || 'Unknown Product';
      archivedNext.productCounts[productKey] = (archivedNext.productCounts[productKey] || 0) + Math.max(1, Number(item.quantity || 1));
      if (item.qcDecision) {
        archivedNext.qcDecisionCount += 1;
        if (!item.qcDecision.approved) archivedNext.qcRejectedCount += 1;
      }

      const contributingWorkers = new Set<string>();
      const timeline = Array.isArray(item.stageTimeline) ? item.stageTimeline : [];
      timeline.forEach((entry) => {
        const workerId = Number(entry?.workerId || 0);
        const completedAt = String(entry?.completedAt || '').trim();
        if (!workerId || !completedAt) return;
        if (['readyForRework', 'inRework', 'rework'].includes(String(entry.stage || ''))) return;

        const workerKey = String(workerId);
        const day = completedAt.slice(0, 10);
        if (!archivedNext.workerDailyById[workerKey]) archivedNext.workerDailyById[workerKey] = {};
        if (!archivedNext.workerDailyById[workerKey][day]) {
          archivedNext.workerDailyById[workerKey][day] = { completedItems: 0, earnings: 0 };
        }

        const dayRow = archivedNext.workerDailyById[workerKey][day];
        dayRow.completedItems += 1;

        const workerRole = state.users.find((user) => Number(user.id) === workerId)?.role || '';
        dayRow.earnings += getWorkerItemEarningRate(workerRole, item);

        if (['readyForShipping', 'shipped', 'delivered'].includes(String(entry?.stage || ''))) {
          contributingWorkers.add(workerKey);
        }
      });

      contributingWorkers.forEach((workerKey) => {
        archivedNext.workerCompletedById[workerKey] = (archivedNext.workerCompletedById[workerKey] || 0) + 1;
      });
    });
  }

  return normalizeState({
    ...state,
    orders: keptOrders,
    items,
    archivedMetrics: archivedNext,
  });
};

const buildShopifyShellState = (factoryState: AppState): AppState => normalizeState({
  users: factoryState.users,
  inventory: factoryState.inventory,
  fabricInventory: factoryState.fabricInventory,
  productFabricRules: factoryState.productFabricRules,
  items: [],
  orders: [],
  notifications: [],
  otps: {},
});

const unwrapStoredStatePayload = (raw: any) => {
  if (!raw || typeof raw !== 'object') return raw;
  if ('payload' in raw && raw.payload && typeof raw.payload === 'object') {
    return raw.payload;
  }
  return raw;
};

const isEffectivelyEmptyState = (state: AppState) => {
  return state.users.length === 0
    && state.inventory.length === 0
    && state.fabricInventory.length === 0
    && state.productFabricRules.length === 0
    && state.items.length === 0
    && state.orders.length === 0;
};

const formatAddress = (...parts: Array<string | null | undefined>) => {
  return parts
    .map((part) => String(part || '').trim())
    .filter(Boolean)
    .join(', ');
};

const toDatePlusDays = (value: string, days: number) => {
  const date = new Date(value || new Date().toISOString().slice(0, 10));
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
};

const dateDaysAgoKey = (days: number) => {
  const stamp = new Date();
  stamp.setDate(stamp.getDate() - days);
  return stamp.toISOString().slice(0, 10);
};

const mapShopifyFinancialStatusToPaymentType = (financialStatus: string | null | undefined): PaymentType => {
  const normalized = String(financialStatus || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');

  if (['paid', 'partially_paid', 'authorized', 'refunded', 'partially_refunded'].includes(normalized)) {
    return 'prepaid';
  }
  return 'cod';
};

const mapShopifyFulfillmentStatusToOrderStatus = (
  fulfillmentStatus: string | null | undefined,
  cancelledAt?: string | null
): OrderStatus => {
  if (cancelledAt) return 'cancelled';

  const normalized = String(fulfillmentStatus || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');

  if (normalized === 'fulfilled') return 'shipped';
  if (normalized === 'partially_fulfilled' || normalized === 'partial') return 'pendingConfirmation';
  if (normalized === 'delivered') return 'delivered';
  if (['cancelled', 'returned', 'return_to_sender', 'rto', 'failure'].includes(normalized)) return 'cancelled';
  return 'pendingConfirmation';
};

const getOrderAmount = (order: any, lineItems: any[]): number => {
  const direct = extractMoneyAmount(
    order?.orderValue,
    order?.totalPriceSet?.shopMoney?.amount,
    order?.totalPriceSet?.presentmentMoney?.amount,
    order?.currentTotalPriceSet?.shopMoney?.amount,
    order?.currentTotalPriceSet?.presentmentMoney?.amount,
    order?.subtotalPriceSet?.shopMoney?.amount,
    order?.totalPrice?.amount,
    order?.totalPrice,
    order?.currentTotalPrice,
    order?.total_price,
  );
  if (direct > 0) return direct;

  const fallback = lineItems.reduce((sum, lineItem) => {
    const qty = Math.max(1, Number(lineItem?.quantity || 1));
    const unit = extractMoneyAmount(
      lineItem?.originalUnitPriceSet?.shopMoney?.amount,
      lineItem?.discountedUnitPriceSet?.shopMoney?.amount,
      lineItem?.priceSet?.shopMoney?.amount,
      lineItem?.price,
    );
    const total = extractMoneyAmount(
      lineItem?.discountedTotalSet?.shopMoney?.amount,
      lineItem?.linePrice,
    );
    return sum + (total > 0 ? total : unit * qty);
  }, 0);
  return Number.isFinite(fallback) ? fallback : 0;
};

const getLineItemUnitPrice = (lineItem: any): number => {
  return extractMoneyAmount(
    lineItem?.originalUnitPriceSet?.shopMoney?.amount,
    lineItem?.discountedUnitPriceSet?.shopMoney?.amount,
    lineItem?.price,
    lineItem?.originalUnitPrice,
    lineItem?.discountedUnitPrice,
    lineItem?.variant?.price,
  );
};

const getLineItemTotalPrice = (lineItem: any): number => {
  const direct = extractMoneyAmount(
    lineItem?.discountedTotalSet?.shopMoney?.amount,
    lineItem?.originalTotalSet?.shopMoney?.amount,
    lineItem?.priceSet?.shopMoney?.amount,
    lineItem?.linePrice,
    lineItem?.originalTotal,
    lineItem?.discountedTotal,
    lineItem?.totalPrice,
  );
  if (direct > 0) return direct;
  const unit = getLineItemUnitPrice(lineItem);
  const qty = Math.max(1, Number(lineItem?.quantity || 1));
  return unit * qty;
};

const getCurrencyCode = (order: any, lineItem?: any): string | undefined => {
  const token = String(
    lineItem?.originalUnitPriceSet?.shopMoney?.currencyCode
    || lineItem?.discountedUnitPriceSet?.shopMoney?.currencyCode
    || lineItem?.priceSet?.shopMoney?.currencyCode
    || order?.totalPriceSet?.shopMoney?.currencyCode
    || order?.currentTotalPriceSet?.shopMoney?.currencyCode
    || order?.currencyCode
    || ''
  ).trim();
  return token || undefined;
};

const isTerminalOrderStatus = (status: unknown) => {
  return ['shipped', 'delivered', 'cancelled'].includes(String(status || '').trim());
};

export const buildShopifyPreviewState = (
  previewPayload: any,
  factoryState: AppState,
  existingState?: AppState,
): { state: AppState; affectedOrderIds: string[] } => {
  const products = Array.isArray(previewPayload?.products) ? previewPayload.products : [];
  const ordersRaw = Array.isArray(previewPayload?.orders) ? previewPayload.orders : [];
  const affectedOrderIds = ordersRaw.map((o: any) => String(o.id || ''));
  const previousItemsById = new Map((existingState?.items || []).map((item) => [item.id, item] as const));
  const previousItemsByPieceKey = new Map<string, OrderItem[]>();
  const usedPreviousItemIds = new Set<string>();

  const pickUnusedFromBucket = (bucket: OrderItem[] | undefined) => {
    if (!bucket?.length) return undefined;
    return bucket.find((entry) => !usedPreviousItemIds.has(String(entry.id || '')));
  };

  const consumePreviousItem = (candidate?: OrderItem) => {
    if (!candidate) return undefined;
    const candidateId = String(candidate.id || '');
    if (!candidateId || usedPreviousItemIds.has(candidateId)) return undefined;
    usedPreviousItemIds.add(candidateId);
    return candidate;
  };

  (existingState?.items || []).forEach((entry) => {
    const pieceKey = buildItemPieceKey(
      String(entry.orderId || ''),
      String(entry.sku || ''),
      String(entry.size || ''),
      String(entry.variantId || ''),
      extractBundleOrdinalFromItemId(String(entry.id || '')),
    );
    const bucket = previousItemsByPieceKey.get(pieceKey) || [];
    bucket.push(entry);
    previousItemsByPieceKey.set(pieceKey, bucket);

  });
  const previousOrdersById = new Map((existingState?.orders || []).map((order) => [order.id, order] as const));
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - SHOPIFY_LOOKBACK_DAYS);
  const cutoffKey = cutoff.toISOString().slice(0, 10);
  const dueDateCutoffKey = dateDaysAgoKey(SHOPIFY_DUE_DATE_MAX_AGE_DAYS);

  const inventory: ReadyInventory[] = products.flatMap((product: any, productIndex: number) => {
    const variants = Array.isArray(product?.variants) ? product.variants : [];
    const variantRows: ReadyInventory[] = variants.map((variant: any, variantIndex: number) => {
      const fallbackSku = `${product?.handle || 'shopify'}-${variantIndex + 1}`;
      return {
        id: String(variant?.id || `${product?.id || 'shopify-product'}-${variantIndex + 1}`),
        sku: productCatalogCode(product, variant, fallbackSku),
        size: String(variant?.title || product?.productType || 'N/A'),
        quantity: 0,
        source: 'shopify' as InventorySource,
        warehouseLocation: 'shopify-sync',
        isManualQuantity: false,
        productId: String(product?.id || '').trim() || undefined,
        productHandle: String(product?.handle || '').trim() || undefined,
        productTitle: String(product?.title || '').trim() || undefined,
        productVendor: String(product?.vendor || '').trim() || undefined,
        productType: String(product?.productType || '').trim() || undefined,
        productTags: Array.isArray(product?.tags)
          ? product.tags.map((tag: unknown) => String(tag || '').trim()).filter(Boolean)
          : [],
        variantTitle: String(variant?.title || '').trim() || undefined,
        variantPrice: parseMoneyNumber(variant?.price),
        variantBarcode: String(variant?.barcode || '').trim() || undefined,
        imageUrl: String(variant?.imageUrl || product?.imageUrl || '').trim() || undefined,
        descriptionHtml: undefined,
        onlineStoreUrl: undefined,
      };
    });

    const hasStructuredSizes = variantRows.some((entry) => isSizedVariant(entry.size));
    if (!hasStructuredSizes) return variantRows;

    const seenSizes = new Set(variantRows.map((entry) => normalizeProductSizeToken(entry.size)));
    const baseRow = variantRows.find((entry) => isSizedVariant(entry.size)) || variantRows[0];
    const missingRows = STANDARD_PRODUCT_SIZES
      .filter((size) => !seenSizes.has(size))
      .map((size) => ({
        ...baseRow,
        id: `${baseRow.id}-SIZE-${size}`,
        size,
        variantTitle: size,
        quantity: 0,
      }));

    return [...variantRows, ...missingRows];
  });

  const shopifyOrders: Order[] = [];
  const shopifyItems: OrderItem[] = [];

  ordersRaw.forEach((order: any, orderIndex: number) => {
    const rawOrderId = String(order?.id || `shopify-order-${orderIndex + 1}`).replace(/^gid:\/\/shopify\/Order\//, '');
    const orderId = toNormalizedOrderId(order?.id, `shopify-order-${orderIndex + 1}`);
    const orderNumber = String(order?.name || `#${rawOrderId || orderIndex + 1}`);
    const createdAtIso = String(order?.createdAt || new Date().toISOString());
    const createdAt = createdAtIso;
    const createdDateKey = createdAtIso.slice(0, 10);
    const paymentType = mapShopifyFinancialStatusToPaymentType(order?.financialStatus || order?.displayFinancialStatus);
    const status = mapShopifyFulfillmentStatusToOrderStatus(
      order?.fulfillmentStatus || order?.displayFulfillmentStatus,
      order?.cancelledAt,
    );
    const previousOrder = previousOrdersById.get(orderId);
    const computedDueDate = String(previousOrder?.dueDate || toDatePlusDays(createdAt, 7)).slice(0, 10);

    if (createdDateKey < cutoffKey && isTerminalOrderStatus(status)) return;
    if (computedDueDate < dueDateCutoffKey) return;

    const customerNameFromPreview = String(
      order?.customer?.displayName
      || order?.customer?.name
      || order?.shippingAddress?.name
      || order?.billingAddress?.name
      || ''
    ).trim();
    const customerName = customerNameFromPreview
      || String(previousOrder?.customer || '').trim()
      || `Shopify Order ${orderIndex + 1}`;

    const customerEmailFromPreview = String(order?.customer?.email || order?.email || '').trim().toLowerCase() || undefined;
    const customerEmail = customerEmailFromPreview || previousOrder?.customerEmail;

    const customerPhoneFromPreview = String(order?.customer?.phone || order?.shippingAddress?.phone || order?.phone || '').trim() || undefined;
    const customerPhone = customerPhoneFromPreview || previousOrder?.phone;

    const lineItems = Array.isArray(order?.lineItems) ? order.lineItems : [];
    const orderAmount = getOrderAmount(order, lineItems);
    const totalOrderUnits = Math.max(1, lineItems.reduce((sum: number, lineItem: any) => sum + Math.max(1, Number(lineItem?.quantity || 1)), 0));
    const fallbackUnitFromOrder = orderAmount > 0 ? orderAmount / totalOrderUnits : 0;

    lineItems.forEach((lineItem: any, lineIndex: number) => {
      const quantity = Math.max(1, Number(lineItem?.quantity || 1));
      const lineItemToken = normalizeLineItemToken(
        lineItem?.id,
        String(lineIndex + 1),
      );
      const imageUrl = String(lineItem?.imageUrl || '').trim() || undefined;
      const unitPriceRaw = getLineItemUnitPrice(lineItem);
      const lineTotalRaw = getLineItemTotalPrice(lineItem);
      const unitPrice = unitPriceRaw > 0
        ? unitPriceRaw
        : (lineTotalRaw > 0 ? lineTotalRaw / quantity : fallbackUnitFromOrder);
      const lineTotal = lineTotalRaw > 0
        ? lineTotalRaw
        : unitPrice * quantity;
      const currencyCode = getCurrencyCode(order, lineItem);
      const itemNotes = Array.isArray(lineItem?.customAttributes)
        ? lineItem.customAttributes
          .map((attribute: any) => {
            const key = String(attribute?.key || '').trim();
            const value = String(attribute?.value || '').trim();
            return key && value ? `${key}: ${value}` : value || key;
          })
          .filter(Boolean)
          .join(' | ')
        : undefined;

      const sourceSku = String(lineItem?.sku || `${orderId}-${lineItemToken}`);
      const productionPieces = splitProductionPiecesForCatalogCode(sourceSku);
      const productionCodes = productionPieces.map(piece => piece.childSku);

      for (let bundleIndex = 0; bundleIndex < quantity; bundleIndex += 1) {
        for (let pieceIndex = 0; pieceIndex < productionCodes.length; pieceIndex += 1) {
          const piece = productionPieces[pieceIndex] || splitProductionPiecesForCatalogCode(sourceSku)[0];
          const pieceCode = piece?.childSku || productionCodes[pieceIndex] || sourceSku;
          const pieceOrdinal = (bundleIndex * productionCodes.length) + pieceIndex + 1;
          const itemId = `MI-SH-${orderId.replace(/^O-/, '')}-${lineItemToken}-${pieceOrdinal}`;
          const barcode = `${orderId}-${itemId}`;
          const defaultStage: WorkflowStage =
            status === 'shipped' ? 'shipped'
              : status === 'delivered' ? 'delivered'
                : status === 'cancelled' ? 'cancelled'
                  : 'pendingConfirmation';
          const pieceKey = buildItemPieceKey(
            orderId,
            pieceCode,
            String(lineItem?.variantTitle || 'N/A'),
            String(lineItem?.variantId || ''),
            pieceOrdinal,
          );
          const previousItem = consumePreviousItem(previousItemsById.get(itemId))
            || consumePreviousItem(pickUnusedFromBucket(previousItemsByPieceKey.get(pieceKey)));
          const currentStage = previousItem?.currentStage || defaultStage;

          shopifyItems.push({
            id: itemId,
            orderId,
            orderNumber,
            customerNote: String(order?.note || '').trim() || undefined,
            adminNote: previousItem?.adminNote,
            productName: String(lineItem?.title || 'Shopify Item'),
            sku: pieceCode,
            displaySku: piece?.displaySku || pieceCode,
            parentSku: piece?.sourceSku || sourceSku,
            childSku: pieceCode,
            size: String(lineItem?.variantTitle || 'N/A'),
            quantity: 1,
            productImage: imageUrl,
            variantId: String(lineItem?.variantId || '').trim() || undefined,
            barcode,
            workflowStatus: currentStage,
            currentStage,
            inventoryUsed: typeof previousItem?.inventoryUsed === 'boolean' ? previousItem.inventoryUsed : undefined,
            inventoryQuantityUsed: previousItem?.inventoryQuantityUsed ?? 0,
            inventorySource: previousItem?.inventorySource,
            inventoryStatus: previousItem?.inventoryStatus || 'pending',
            qrGeneratedAt: previousItem?.qrGeneratedAt,
            qrGeneratedBy: previousItem?.qrGeneratedBy,
            itemNotes,
            customer: customerName,
            customerPhone,
            customerEmail,
            unitPrice,
            linePrice: quantity > 0 ? (lineTotal / quantity) : lineTotal,
            currencyCode,
            metafields: normalizeMetafields(lineItem?.metafields).length
              ? normalizeMetafields(lineItem?.metafields)
              : attributesToMetafields(lineItem?.customAttributes),
            dueDate: computedDueDate,
            createdAt,
            handworkRequired: previousItem?.handworkRequired ?? false,
            priority: previousItem?.priority || 'medium',
            stageTimeline: Array.isArray(previousItem?.stageTimeline) && previousItem.stageTimeline.length
              ? previousItem.stageTimeline
              : [{ stage: currentStage, startedAt: currentStage === 'pendingConfirmation' ? createdAtIso : new Date().toISOString() }],
            qcDecision: previousItem?.qcDecision,
            assignedWorkerId: previousItem?.assignedWorkerId,
            assignedWorkerName: previousItem?.assignedWorkerName,
          });
        }
      }
    });

    const addressFromPreview = SHOPIFY_INCLUDE_CUSTOMER_DETAILS
      ? formatAddress(
        order?.shippingAddress?.address1,
        order?.shippingAddress?.address2,
        order?.shippingAddress?.city,
        order?.shippingAddress?.province,
        order?.shippingAddress?.zip,
        order?.shippingAddress?.country,
      )
      : '';
    const address = addressFromPreview || String(previousOrder?.address || '').trim();

    const pincodeFromPreview = SHOPIFY_INCLUDE_CUSTOMER_DETAILS
      ? String(order?.shippingAddress?.zip || '').trim()
      : '';
    const pincode = pincodeFromPreview || String(previousOrder?.pincode || '').trim();

    shopifyOrders.push({
      id: orderId,
      shopifyOrderId: String(order?.id || '').trim() || undefined,
      orderNumber,
      customer: customerName,
      customerNote: String(order?.note || '').trim() || undefined,
      phone: customerPhone,
      customerEmail,
      address,
      pincode,
      paymentType,
      financialStatus: String(order?.financialStatus || order?.displayFinancialStatus || '').trim() || undefined,
      fulfillmentStatus: String(order?.fulfillmentStatus || order?.displayFulfillmentStatus || '').trim() || undefined,
      orderValue: orderAmount,
      status,
      orderNotes: previousOrder?.orderNotes || String(order?.note || '').trim() || undefined,
      adminNote: previousOrder?.adminNote || previousOrder?.orderNotes || undefined,
      metafields: normalizeMetafields(order?.metafields).length
        ? normalizeMetafields(order?.metafields)
        : normalizeMetafields(previousOrder?.metafields),
      totalItems: lineItems.reduce((sum: number, lineItem: any) => sum + Math.max(1, Number(lineItem?.quantity || 1)), 0),
      createdAt,
      updatedAt: new Date().toISOString(),
      dueDate: computedDueDate,
      sizeVerified: previousOrder?.sizeVerified ?? false,
      shippingMethod: previousOrder?.shippingMethod || 'Shopify',
      awbNumber: previousOrder?.awbNumber,
    });
  });

  const mergedInventory = inventory.map((entry) => {
    const previousById = existingState?.inventory.find((candidate) => candidate.id === entry.id);
    const previousBySkuSize = previousById
      || existingState?.inventory.find((candidate) => candidate.sku === entry.sku && candidate.size === entry.size);
    if (!previousBySkuSize) return { ...entry, quantity: 0, isManualQuantity: false };

    return {
      ...entry,
      quantity: previousBySkuSize.isManualQuantity
        ? Math.max(0, Math.floor(Number(previousBySkuSize.quantity || 0)))
        : 0,
      isManualQuantity: !!previousBySkuSize.isManualQuantity,
      source: previousBySkuSize.source || entry.source,
    };
  });

  const mergedFabricInventory = (factoryState.fabricInventory as FabricInventory[]).map((entry) => {
    const previous = existingState?.fabricInventory.find((candidate) => candidate.id === entry.id);
    if (!previous) return entry;

    return {
      ...entry,
      amountLeft: Math.max(0, Math.min(Number(entry.amountLeft || 0), Number(previous.amountLeft || 0))),
    };
  });

  const preservedOrders = (existingState?.orders || []).filter((order) => !['shipped', 'delivered', 'cancelled'].includes(String(order.status || '').trim()));
  const incomingOrderIds = new Set(shopifyOrders.map((order) => String(order.id || '')));
  const missingPreservedOrders = preservedOrders.filter((order) => {
    if (incomingOrderIds.has(String(order.id || ''))) return false;
    if (!['shipped', 'delivered', 'cancelled'].includes(String(order.status || '').trim())) return true;
    const dueDate = String(order.dueDate || order.createdAt || '').slice(0, 10);
    return !!dueDate && dueDate >= dueDateCutoffKey;
  });
  const preservedOrderIds = new Set(missingPreservedOrders.map((order) => String(order.id || '')));
  const preservedItems = (existingState?.items || []).filter((item) => preservedOrderIds.has(String(item.orderId || '')));

  return {
    state: pruneShopifyState(normalizeState({
      users: (existingState?.users && existingState.users.length ? existingState.users : factoryState.users) as User[],
      inventory: mergedInventory,
      fabricInventory: (existingState?.fabricInventory && existingState.fabricInventory.length
        ? existingState.fabricInventory
        : mergedFabricInventory),
      productFabricRules: (existingState?.productFabricRules && existingState.productFabricRules.length
        ? existingState.productFabricRules
        : factoryState.productFabricRules),
      items: [...shopifyItems, ...preservedItems],
      orders: [...shopifyOrders, ...missingPreservedOrders],
      notifications: existingState?.notifications || factoryState.notifications,
      otps: {},
    })),
    affectedOrderIds,
  };
};

const normalizeShopDomain = (value: string) => value.replace(/^https?:\/\//, '').replace(/\/+$/, '');

const normalizeSearchToken = (value: string | null) => {
  const token = String(value || '').trim();
  if (!token) return '';
  return token.replace(/^O-/i, '').replace(/^#/, '').trim();
};

const normalizeImageUrl = (value: unknown) => {
  const token = String(value || '').trim();
  if (!token) return undefined;
  return /^https?:\/\//i.test(token) ? token : undefined;
};

const SHOPIFY_DIRECT_SHOP_QUERY = `#graphql
  query InduBinduShopifySyncShop {
    shop {
      id
      name
      email
      myshopifyDomain
      currencyCode
    }
  }
`;

const SHOPIFY_DIRECT_PRODUCTS_QUERY = `#graphql
  query InduBinduShopifySyncProducts($first: Int!, $after: String, $query: String) {
    products(first: $first, after: $after, query: $query) {
      nodes {
        id
        title
        handle
        vendor
        productType
        onlineStoreUrl
        description
        descriptionHtml
        status
        tags
        createdAt
        updatedAt
        featuredImage {
          url
        }
        variants(first: 250) {
          nodes {
            id
            title
            sku
            barcode
            price
            inventoryQuantity
            availableForSale
            image {
              url
            }
          }
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

const SHOPIFY_DIRECT_ORDERS_QUERY = `#graphql
  query InduBinduShopifySyncOrders($first: Int!, $after: String, $query: String) {
    orders(first: $first, after: $after, query: $query, sortKey: UPDATED_AT, reverse: true) {
      nodes {
        id
        name
        email
        phone
        note
        displayFinancialStatus
        displayFulfillmentStatus
        cancelledAt
        createdAt
        updatedAt
        totalPriceSet {
          shopMoney {
            amount
            currencyCode
          }
        }
        customer {
          displayName
          email
          phone
        }
        shippingAddress {
          name
          address1
          address2
          city
          province
          zip
          country
          phone
        }
        billingAddress {
          name
          phone
          address1
          address2
          city
          province
          zip
          country
        }
        lineItems(first: 100) {
          nodes {
            id
            title
            quantity
            sku
            variantTitle
            originalUnitPriceSet {
              shopMoney {
                amount
                currencyCode
              }
            }
            discountedUnitPriceSet {
              shopMoney {
                amount
                currencyCode
              }
            }
            discountedTotalSet {
              shopMoney {
                amount
                currencyCode
              }
            }
            customAttributes {
              key
              value
            }
            variant {
              id
              price
              barcode
              image {
                url
              }
              product {
                productType
                featuredImage {
                  url
                }
                images(first: 1) {
                  nodes {
                    url
                  }
                }
              }
            }
          }
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

const resolveDirectShopifyCredentials = async (): Promise<{
  domain: string;
  accessToken: string;
  apiVersion: string;
} | null> => {
  const refreshPreviewToken = async (forceRefresh = false) => {
    if (!SHOPIFY_PREVIEW_URL) return;
    try {
      const endpoint = new URL(SHOPIFY_PREVIEW_URL);
      endpoint.searchParams.set('check', '1');
      endpoint.searchParams.set('ensureFreshToken', '1');
      if (forceRefresh) {
        endpoint.searchParams.set('forceRefreshToken', '1');
      }
      await fetch(endpoint.toString(), { cache: 'no-store' });
    } catch {
      // Best-effort refresh check; direct flow continues with currently stored token.
    }
  };

  const previewRefreshIfNeeded = async (tokenCreatedAtRaw: unknown) => {
    const createdAt = String(tokenCreatedAtRaw || '').trim();
    if (!createdAt || !SHOPIFY_PREVIEW_URL) return;

    const maxAgeHours = Math.max(
      1,
      Number.parseInt(String(process.env.SHOPIFY_TOKEN_MAX_AGE_HOURS || '23').trim(), 10) || 23,
    );
    const createdAtMs = Date.parse(createdAt);
    if (!Number.isFinite(createdAtMs)) return;

    const ageHours = (Date.now() - createdAtMs) / (1000 * 60 * 60);
    if (!Number.isFinite(ageHours) || ageHours < maxAgeHours) return;

    await refreshPreviewToken();
  };

  const readSupabaseCredential = async () => {
    const supabaseClient = requireSupabaseClient();
    const { data } = await supabaseClient
      .from(SHOPIFY_CREDENTIALS_TABLE)
      .select('shop_domain, admin_access_token, api_version, token_created_at, is_active')
      .eq('is_active', true)
      .order('updated_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(1)
      .maybeSingle();

    return data as any;
  };

  try {
    let data = await readSupabaseCredential();

    await previewRefreshIfNeeded(data?.token_created_at);

    if (String(data?.token_created_at || '').trim()) {
      data = await readSupabaseCredential();
    }

    const tableDomain = normalizeShopDomain(String((data as any)?.shop_domain || ''));
    const tableToken = String((data as any)?.admin_access_token || '').trim();
    const tableVersion = String((data as any)?.api_version || SHOPIFY_API_VERSION || '2026-01').trim();
    if (tableDomain && tableToken) {
      return {
        domain: tableDomain,
        accessToken: tableToken,
        apiVersion: tableVersion,
      };
    }
  } catch {
    // Fall back to env credentials when credentials table is unavailable.
  }

  if (!SHOPIFY_SHOP_DOMAIN || !SHOPIFY_ADMIN_ACCESS_TOKEN) return null;
  return {
    domain: normalizeShopDomain(SHOPIFY_SHOP_DOMAIN),
    accessToken: SHOPIFY_ADMIN_ACCESS_TOKEN,
    apiVersion: SHOPIFY_API_VERSION,
  };
};

const isShopifyAuthFailurePayload = (payload: any) => {
  const message = String(payload?.message || '').toLowerCase();
  const details = typeof payload?.details === 'string'
    ? payload.details.toLowerCase()
    : JSON.stringify(payload?.details || '').toLowerCase();

  return [message, details].some((text) => (
    text.includes('invalid api key')
    || text.includes('access token')
    || text.includes('unrecognized login')
    || text.includes('wrong password')
    || text.includes('access denied')
    || text.includes('unauthorized')
    || text.includes('shopify request failed (401)')
    || text.includes('shopify request failed (403)')
  ));
};

const forceRefreshPreviewToken = async () => {
  if (!SHOPIFY_PREVIEW_URL) return false;
  try {
    const endpoint = new URL(SHOPIFY_PREVIEW_URL);
    endpoint.searchParams.set('check', '1');
    endpoint.searchParams.set('ensureFreshToken', '1');
    endpoint.searchParams.set('forceRefreshToken', '1');

    const response = await fetch(endpoint.toString(), {
      method: 'GET',
      headers: SUPABASE_ANON_KEY ? {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        Accept: 'application/json',
      } : {
        Accept: 'application/json',
      },
      cache: 'no-store',
    });

    if (!response.ok) return false;
    const payload = await response.json().catch(() => null);
    return !!payload?.ok;
  } catch {
    return false;
  }
};

export const fetchDirectShopifyPreviewPayload = async (options?: {
  search?: string;
  orderQuery?: string;
  maxOrders?: number;
  includeProducts?: boolean;
  lookbackDays?: number;
}): Promise<any | null> => {
  const credentials = await resolveDirectShopifyCredentials();
  if (!credentials) return null;

  const runQuery = async (
    activeCredentials: { domain: string; accessToken: string; apiVersion: string },
    query: string,
    variables: Record<string, unknown> = {},
    allowCredentialRefresh = true,
  ) => {
    const endpoint = `https://${activeCredentials.domain}/admin/api/${activeCredentials.apiVersion}/graphql.json`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Access-Token': activeCredentials.accessToken,
      },
      body: JSON.stringify({ query, variables }),
      cache: 'no-store',
    });

    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      if ((response.status === 401 || response.status === 403) && allowCredentialRefresh) {
        await forceRefreshPreviewToken();
        const refreshedCredentials = await resolveDirectShopifyCredentials();
        if (
          refreshedCredentials
          && (
            refreshedCredentials.domain !== activeCredentials.domain
            || refreshedCredentials.apiVersion !== activeCredentials.apiVersion
            || refreshedCredentials.accessToken !== activeCredentials.accessToken
          )
        ) {
          return runQuery(refreshedCredentials, query, variables, false);
        }
      }
      throw new Error(`Shopify request failed (${response.status}).`);
    }
    if (!payload || payload.errors) {
      const message = Array.isArray(payload?.errors)
        ? payload.errors.map((entry: any) => String(entry?.message || 'GraphQL error')).join(' | ')
        : 'Shopify GraphQL error.';
      throw new Error(message);
    }
    return payload.data;
  };

  const searchToken = normalizeSearchToken(String(options?.search || '').trim() || null);
  const lookbackDays = options?.lookbackDays || SHOPIFY_LOOKBACK_DAYS || 90;
  const updatedSince = dateDaysAgoKey(lookbackDays);
  const productsQuery = `updated_at:>='${updatedSince}'`;

  let ordersQuery = String(options?.orderQuery || '').trim();
  if (!ordersQuery) {
    if (searchToken) {
      ordersQuery = `name:#${searchToken}`;
    } else {
      ordersQuery = `updated_at:>='${updatedSince}'`;
    }
  }

  const activeOnly = ordersQuery.includes('status:open');
  const requestedOrders = Math.max(1, Math.min(10000, Math.floor(Number(options?.maxOrders || (searchToken ? 250 : Math.max(5000, SHOPIFY_PREVIEW_ORDERS_FIRST))))));
  const requestedProducts = Math.max(250, SHOPIFY_PREVIEW_PRODUCTS_FIRST);

  // Parallelize the three main fetch branches
  const [shopData, { productNodes }, { orderNodes, lastPageInfo }] = await Promise.all([
    runQuery(credentials, SHOPIFY_DIRECT_SHOP_QUERY),
    (async () => {
      const nodes: any[] = [];
      let hasNext = options?.includeProducts !== false;
      let cursor: string | null = null;
      let page = 0;
      const maxPages = Math.max(20, Math.ceil(Math.max(requestedProducts, 2500) / 250) + 10);

      while (hasNext && page < maxPages) {
        const batchSize = 250;
        const productsData = await runQuery(credentials, SHOPIFY_DIRECT_PRODUCTS_QUERY, {
          first: batchSize,
          after: cursor,
          query: productsQuery,
        });

        const batchNodes = productsData?.products?.nodes || [];
        const pageInfo = productsData?.products?.pageInfo || null;
        nodes.push(...batchNodes);
        hasNext = !!pageInfo?.hasNextPage && !!pageInfo?.endCursor;
        cursor = pageInfo?.endCursor || null;
        page += 1;
        if (!batchNodes.length) break;
      }
      return { productNodes: nodes };
    })(),
    (async () => {
      const nodes: any[] = [];
      let hasNextPage = true;
      let afterCursor: string | null = null;
      let lastPageInfo: any = null;
      let pageCount = 0;
      const maxPages = Math.max(20, Math.ceil(requestedOrders / 100) + 10);

      while (hasNextPage && nodes.length < requestedOrders && pageCount < maxPages) {
        const batchSize = Math.min(100, requestedOrders - nodes.length);
        const ordersData = await runQuery(credentials, SHOPIFY_DIRECT_ORDERS_QUERY, {
          first: batchSize,
          after: afterCursor,
          query: ordersQuery,
        });

        const batchNodes = ordersData?.orders?.nodes || [];
        const pageInfo = ordersData?.orders?.pageInfo || null;
        nodes.push(...batchNodes);
        lastPageInfo = pageInfo;
        hasNextPage = !!pageInfo?.hasNextPage && !!pageInfo?.endCursor;
        afterCursor = pageInfo?.endCursor || null;
        pageCount += 1;
        if (!batchNodes.length) break;
      }
      return { orderNodes: nodes, lastPageInfo };
    })(),
  ]);

  const products = productNodes.map((product: any) => ({
    id: product.id,
    title: product.title,
    handle: product.handle,
    vendor: product.vendor,
    productType: product.productType,
    onlineStoreUrl: undefined,
    description: product.description,
    descriptionHtml: undefined,
    status: product.status,
    tags: product.tags || [],
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
    imageUrl: normalizeImageUrl(product?.featuredImage?.url),
    variants: (product.variants?.nodes || []).map((variant: any) => ({
      id: variant.id,
      title: variant.title,
      sku: variant.sku,
      barcode: variant.barcode,
      price: variant.price,
      inventoryQuantity: variant.inventoryQuantity,
      availableForSale: variant.availableForSale,
      imageUrl: normalizeImageUrl(variant?.image?.url),
    })),
  }));

  const orders = orderNodes.map((order: any) => ({
    id: order.id,
    name: order.name,
    email: order.email,
    phone: order.phone,
    note: order.note,
    financialStatus: order.displayFinancialStatus,
    fulfillmentStatus: order.displayFulfillmentStatus,
    cancelledAt: order.cancelledAt || null,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    totalPriceSet: order.totalPriceSet || null,
    metafields: normalizeMetafields(order?.metafields?.nodes || order?.metafields || []),
    customer: order.customer ? {
      id: order.customer.id,
      displayName: order.customer.displayName,
      email: order.customer.email,
      phone: order.customer.phone,
    } : null,
    shippingAddress: order.shippingAddress || null,
    billingAddress: order.billingAddress || null,
    lineItems: (order.lineItems?.nodes || []).map((item: any) => ({
      id: item.id,
      title: item.title,
      quantity: item.quantity,
      sku: item.sku,
      variantTitle: item.variantTitle,
      productType: item?.variant?.product?.productType || null,
      price: item?.variant?.price,
      originalUnitPriceSet: item?.originalUnitPriceSet || null,
      discountedUnitPriceSet: item?.discountedUnitPriceSet || null,
      discountedTotalSet: item?.discountedTotalSet || null,
      variantId: item?.variant?.id || undefined,
      imageUrl: normalizeImageUrl(
        item?.variant?.image?.url
        || item?.variant?.product?.featuredImage?.url
        || item?.variant?.product?.images?.nodes?.[0]?.url
      ),
      customAttributes: Array.isArray(item.customAttributes)
        ? item.customAttributes.map((attribute: any) => ({
          key: String(attribute?.key || '').trim(),
          value: String(attribute?.value || '').trim(),
        })).filter((attribute: any) => attribute.key || attribute.value)
        : [],
      metafields: attributesToMetafields(item.customAttributes),
    })),
  })).filter((order: any) => {
    if (!activeOnly) return true;
    return !['FULFILLED', 'DELIVERED', 'CANCELLED'].includes(String(order.fulfillmentStatus || '').toUpperCase());
  });

  return {
    ok: true,
    source: 'shopify-admin-direct',
    credentialSource: credentials.domain,
    shop: shopData?.shop || null,
    products,
    orders,
    filters: {
      activeOnly,
      excludeTerminal: activeOnly,
      search: searchToken || null,
    },
    pageInfo: {
      orders: lastPageInfo,
    },
    cachedAt: new Date().toISOString(),
  };
};

const normalizePreviewPayloadShape = (payload: any): any | null => {
  if (!payload || payload.ok === false) return null;

  if (Array.isArray(payload?.products) || Array.isArray(payload?.orders)) {
    return payload;
  }

  const nested = payload?.data;
  if (nested && (Array.isArray(nested?.products) || Array.isArray(nested?.orders))) {
    return {
      ...payload,
      products: Array.isArray(nested?.products) ? nested.products : [],
      orders: Array.isArray(nested?.orders) ? nested.orders : [],
      pageInfo: nested?.pageInfo || payload?.pageInfo,
      filters: nested?.filters || payload?.filters,
      store: nested?.store || payload?.store,
      token: nested?.token || payload?.token,
      ok: true,
    };
  }

  return null;
};

export const fetchShopifyPreviewPayload = async (options?: {
  search?: string;
  orderQuery?: string;
  timeoutMs?: number;
  allowSlowFallback?: boolean;
  history?: boolean;
  ordersFirst?: number;
  ordersPageSize?: number;
  lineItemsFirst?: number;
  includeProducts?: boolean;
  includeCustomerDetails?: boolean;
  excludeTerminal?: boolean;
}): Promise<any | null> => {
  if (!SHOPIFY_SYNC_FROM_PREVIEW) return null;

  if (!SHOPIFY_PREVIEW_URL) return null;

  const requestedLookbackDays = Number.parseInt(
    String(options?.history ? 3650 : SHOPIFY_SYNC_DEFAULT_LOOKBACK_DAYS),
    10
  );
  const normalizedLookbackDays = Number.isFinite(requestedLookbackDays)
    ? Math.max(SHOPIFY_DUE_DATE_MAX_AGE_DAYS, Math.min(SHOPIFY_SYNC_MAX_LOOKBACK_DAYS, requestedLookbackDays))
    : SHOPIFY_SYNC_DEFAULT_LOOKBACK_DAYS;

  const fetchPreview = async (forceRefreshToken = false) => {
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    try {
      const url = new URL(SHOPIFY_PREVIEW_URL);
      if (!url.searchParams.get('productsFirst')) url.searchParams.set('productsFirst', String(SHOPIFY_PREVIEW_PRODUCTS_FIRST));
      const requestedOrdersFirst = Number.parseInt(
        String(url.searchParams.get('ordersFirst') || SHOPIFY_PREVIEW_ORDERS_FIRST || SHOPIFY_SYNC_MAX_ORDERS_FIRST),
        10
      );
      const normalizedOrdersFirst = Number.isFinite(requestedOrdersFirst)
        ? Math.max(10, Math.min(SHOPIFY_SYNC_MAX_ORDERS_FIRST, requestedOrdersFirst))
        : SHOPIFY_SYNC_MAX_ORDERS_FIRST;
      url.searchParams.set('ordersFirst', String(normalizedOrdersFirst));

      url.searchParams.set('lookbackDays', String(normalizedLookbackDays));
      if (!url.searchParams.get('excludeTerminal')) {
        url.searchParams.set('excludeTerminal', '1');
      }
      if (options?.excludeTerminal !== undefined) {
        url.searchParams.set('excludeTerminal', options.excludeTerminal ? '1' : '0');
      }
      if (!url.searchParams.get('activeOnly')) {
        // Created-at bounded sync queries avoid edge timeout spikes on large stores.
        url.searchParams.set('activeOnly', '0');
      }
      if (!url.searchParams.get('includeCustomerDetails')) {
        url.searchParams.set('includeCustomerDetails', SHOPIFY_INCLUDE_CUSTOMER_DETAILS ? '1' : '0');
      }
      if (options?.includeCustomerDetails !== undefined) {
        url.searchParams.set('includeCustomerDetails', options.includeCustomerDetails ? '1' : '0');
      }
      if (options?.includeProducts !== undefined) {
        url.searchParams.set('includeProducts', options.includeProducts ? '1' : '0');
      }
      if (!url.searchParams.get('ensureFreshToken')) {
        url.searchParams.set('ensureFreshToken', '1');
      }
      if (forceRefreshToken) {
        url.searchParams.set('forceRefreshToken', '1');
      }
      const searchToken = String(options?.history ? '' : options?.search || '').trim();
      if (searchToken && !url.searchParams.get('search')) {
        url.searchParams.set('search', searchToken);
      }
      const orderQuery = String(options?.orderQuery || '').trim();
      if (orderQuery) {
        url.searchParams.set('orderQuery', orderQuery);
        url.searchParams.set('activeOnly', '0');
        url.searchParams.delete('search');
      }
      if (options?.ordersFirst) {
        const nextOrdersFirst = Math.max(1, Math.min(SHOPIFY_SYNC_MAX_ORDERS_FIRST, Math.floor(Number(options.ordersFirst))));
        url.searchParams.set('ordersFirst', String(nextOrdersFirst));
      }
      if (options?.ordersPageSize) {
        const nextOrdersPageSize = Math.max(1, Math.min(100, Math.floor(Number(options.ordersPageSize))));
        url.searchParams.set('ordersPageSize', String(nextOrdersPageSize));
      }
      if (options?.lineItemsFirst) {
        const nextLineItemsFirst = Math.max(1, Math.min(250, Math.floor(Number(options.lineItemsFirst))));
        url.searchParams.set('lineItemsFirst', String(nextLineItemsFirst));
      }
      if (options?.history) {
        url.searchParams.set('history', '1');
        url.searchParams.set('activeOnly', '0');
        url.searchParams.set('includeCustomerDetails', '1');
        url.searchParams.set('ordersFirst', '10000');
        url.searchParams.set('ordersPageSize', '25');
        url.searchParams.set('lineItemsFirst', '10');
        url.searchParams.set('lookbackDays', '3650');
        if (!orderQuery) {
          url.searchParams.delete('search');
        }
      }
      url.searchParams.set('_ts', String(Date.now()));

      const previewHeaders: Record<string, string> = {
        Accept: 'application/json',
      };
      if (SUPABASE_ANON_KEY) {
        previewHeaders.apikey = SUPABASE_ANON_KEY;
        previewHeaders.Authorization = `Bearer ${SUPABASE_ANON_KEY}`;
      }

      const controller = new AbortController();
      const timeoutMs = Math.max(3_000, Number(options?.timeoutMs || 12_000));
      timeoutId = setTimeout(() => {
        controller.abort();
      }, timeoutMs);

      const response = await fetch(url.toString(), {
        method: 'GET',
        headers: previewHeaders,
        cache: 'no-store',
        signal: controller.signal,
      });

      const payload = await response.json().catch(() => null);
      return { response, payload };
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  };

  try {
    let { response, payload } = await fetchPreview(false);

    if (!response.ok && isShopifyAuthFailurePayload(payload)) {
      const refreshed = await forceRefreshPreviewToken();
      if (refreshed) {
        const retried = await fetchPreview(true);
        response = retried.response;
        payload = retried.payload;
      }
    }

    if (!response.ok) {
      if (options?.allowSlowFallback) {
        return await fetchDirectShopifyPreviewPayload({
          search: options?.search,
          orderQuery: options?.orderQuery,
          maxOrders: options?.ordersFirst,
          includeProducts: options?.includeProducts,
          lookbackDays: options?.history ? 3650 : (SHOPIFY_SYNC_DEFAULT_LOOKBACK_DAYS || 90),
        });
      }
      return null;
    }

    const normalized = normalizePreviewPayloadShape(payload);
    if (normalized) return normalized;
    if (options?.allowSlowFallback) {
      return await fetchDirectShopifyPreviewPayload({
        search: options?.search,
        orderQuery: options?.orderQuery,
        maxOrders: options?.ordersFirst,
        includeProducts: options?.includeProducts,
        lookbackDays: options?.history ? 3650 : (SHOPIFY_SYNC_DEFAULT_LOOKBACK_DAYS || 90),
      });
    }
    return null;
  } catch {
    if (options?.allowSlowFallback) {
      return await fetchDirectShopifyPreviewPayload({
        search: options?.search,
        orderQuery: options?.orderQuery,
        maxOrders: options?.ordersFirst,
        includeProducts: options?.includeProducts,
        lookbackDays: options?.history ? 3650 : (SHOPIFY_SYNC_DEFAULT_LOOKBACK_DAYS || 90),
      });
    }
    return null;
  }
};

const signatureForState = (state: AppState) => {
  return JSON.stringify({
    orders: state.orders.map((order) => ({
      id: order.id,
      orderNumber: order.orderNumber,
      customer: order.customer,
      customerEmail: order.customerEmail,
      phone: order.phone,
      status: order.status,
      paymentType: order.paymentType,
      orderValue: order.orderValue,
      totalItems: order.totalItems,
      createdAt: order.createdAt,
      metafields: (order.metafields || []).map((entry) => ({
        namespace: entry.namespace,
        key: entry.key,
        value: entry.value,
      })),
    })),
    items: state.items.map((item) => ({
      id: item.id,
      orderId: item.orderId,
      sku: item.sku,
      currentStage: item.currentStage,
      barcode: item.barcode,
      createdAt: item.createdAt,
      unitPrice: item.unitPrice,
      linePrice: item.linePrice,
      currencyCode: item.currencyCode,
      metafields: (item.metafields || []).map((entry) => ({
        namespace: entry.namespace,
        key: entry.key,
        value: entry.value,
      })),
    })),
    inventory: state.inventory.map((entry) => ({
      id: entry.id,
      sku: entry.sku,
      size: entry.size,
      quantity: entry.quantity,
    })),
    archivedMetrics: getArchivedMetrics(state),
  });
};

const upsertStatePayload = async (supabaseClient: SupabaseClient, stateId: string, payload: AppState) => {
  const minimalPayload = {
    ...payload,
    orders: [],
    items: [],
    inventory: []
  };
  const { error } = await supabaseClient
    .from(SUPABASE_STATE_TABLE)
    .upsert({
      id: stateId,
      payload: minimalPayload,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'id' });
  if (error) {
    throw new Error(`Failed to write state to Supabase: ${error.message}`);
  }
};

export async function loadState(options?: { stateId?: string; forceSync?: boolean; skipSync?: boolean; skipRelationalHydrate?: boolean }): Promise<AppState> {
  const stateId = String(options?.stateId || SHOPIFY_CACHE_STATE_ID).trim() || SHOPIFY_CACHE_STATE_ID;

  const supabaseClient = requireSupabaseClient();

  // Load custom wages rates from Supabase table if available
  try {
    const { data: dbRates } = await supabaseClient
      .from('indubindu_wages_rates')
      .select('item_category, rate');
    if (dbRates && dbRates.length > 0) {
      dbRates.forEach((row: any) => {
        globalWagesRates[row.item_category] = Number(row.rate);
      });
    }
  } catch (err) {
    console.warn('Failed to load indubindu_wages_rates in loadState:', err);
  }

  const { data, error } = await supabaseClient
    .from(SUPABASE_STATE_TABLE)
    .select('payload, updated_at')
    .eq('id', stateId)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to read state from Supabase: ${error.message}`);
  }

  let payload: AppState;
  if (!data?.payload) {
    if (stateId === SHOPIFY_CACHE_STATE_ID) {
      const previewPayload = await fetchShopifyPreviewPayload({
        timeoutMs: options?.forceSync ? 60_000 : 12_000,
        allowSlowFallback: true,
        includeProducts: true, // Always include products when initializing
      });
      if (!previewPayload) {
        throw new Error('No cached Shopify state exists and Shopify preview is unavailable. Cache was not initialized.');
      }

      payload = buildShopifyPreviewState(previewPayload, buildShopifyShellState(normalizeState({}))).state;
    } else {
      payload = normalizeState({
        users: [],
        inventory: [],
        fabricInventory: [],
        productFabricRules: [],
        items: [],
        orders: [],
        notifications: [],
        otps: {},
      });
    }

    await upsertStatePayload(supabaseClient, stateId, payload);
    await syncNormalizedStateQuietly(payload);
  } else {
    payload = normalizeState(unwrapStoredStatePayload(data.payload));
    
    if (!options?.skipRelationalHydrate) {
      // Hydrate orders, items, and inventory from relational tables in parallel.
      // Routes with their own targeted relational queries should opt out; this
      // 120-day fallback is intentionally broad and can timeout on the DO→Tokyo DB path.
      try {
        const [relationalRes, readyInventory] = await Promise.all([
          getRelationalStatePayload(SHOPIFY_LOOKBACK_DAYS),
          getReadyInventoryFromDb(true).catch((err) => {
            console.warn('Failed to load ready inventory in loadState:', err);
            return [];
          })
        ]);
        payload.orders = relationalRes.orders;
        payload.items = relationalRes.items;
        payload.inventory = readyInventory || [];
      } catch (hydrateErr) {
        console.error('Failed to hydrate relational state in loadState:', hydrateErr);
      }
    }
  }

  // Always keep cached payload users up to date with the indubindu_team_users table
  try {
    const { data: dbUsers, error: dbUsersError } = await supabaseClient
      .from('indubindu_team_users')
      .select('id, name, role, phone, email, employee_id, bank_id, is_active')
      .order('name', { ascending: true });

    if (dbUsers && dbUsers.length > 0 && !dbUsersError) {
      payload.users = dbUsers.map((user: any) => ({
        id: Number(user.id),
        name: String(user.name || '').trim(),
        role: user.role,
        phone: String(user.phone || '').trim() || undefined,
        email: String(user.email || '').trim().toLowerCase() || undefined,
        employeeId: String(user.employee_id || '').trim() || undefined,
        bankId: String(user.bank_id || '').trim() || undefined,
        isActive: user.is_active !== false,
      }));
    }
  } catch (e) {
    console.error('Failed to sync team users in loadState:', e);
  }

  if (data?.payload) {
    const payloadHasStaleAssignments = Array.isArray(payload.items)
      && payload.items.some((item: any) => item?.assignedWorkerId && !shouldKeepAssignmentForStage(item?.currentStage || item?.workflowStatus));
    if (payloadHasStaleAssignments) {
      const supabaseClient = requireSupabaseClient();
      await upsertStatePayload(supabaseClient, stateId, payload);
    }
  }

  let nextState = stateId === SHOPIFY_CACHE_STATE_ID ? pruneShopifyState(payload) : payload;

  const rowUpdatedAtMs = Date.parse(String((data as any)?.updated_at || '')) || 0;
  const rowIsFresh = rowUpdatedAtMs > 0 && Date.now() - rowUpdatedAtMs < SHOPIFY_SYNC_INTERVAL_MS;
  const shouldRunPreviewSync = stateId === SHOPIFY_CACHE_STATE_ID
    && SHOPIFY_SYNC_FROM_PREVIEW
    && !options?.skipSync
    && (options?.forceSync || !rowIsFresh);

  if (shouldRunPreviewSync) {
    const previewPayload = await fetchShopifyPreviewPayload({
      timeoutMs: options?.forceSync ? 60_000 : 12_000,
      allowSlowFallback: !!options?.forceSync,
      includeProducts: !!options?.forceSync, // Only include products on forceSync to save time
    });
    if (!previewPayload && options?.forceSync) {
      throw new Error('Shopify preview is unavailable. Cache refresh did not run.');
    }
    if (previewPayload) {
      const sourceState = nextState;
      const { state: rebuiltState, affectedOrderIds } = buildShopifyPreviewState(previewPayload, sourceState, nextState);
      if (signatureForState(rebuiltState) !== signatureForState(nextState)) {
        nextState = rebuiltState;
        await upsertStatePayload(supabaseClient, stateId, nextState);
        void syncNormalizedStateQuietly(nextState, { affectedOrderIds });
      }
    }
  }

  if (signatureForState(nextState) !== signatureForState(payload)) {
    await upsertStatePayload(supabaseClient, stateId, nextState);
    void syncNormalizedStateQuietly(nextState);
  }

  return clone(nextState);
}

export async function saveState(
  state: AppState,
  options?: { stateId?: string; allowReadOnlyWrite?: boolean }
): Promise<AppState> {
  const stateId = String(options?.stateId || SHOPIFY_CACHE_STATE_ID).trim() || SHOPIFY_CACHE_STATE_ID;

  const normalized = normalizeState(state);

  const supabaseClient = requireSupabaseClient();

  await upsertStatePayload(supabaseClient, stateId, normalized);

  await broadcastRefreshSignal(supabaseClient);
  void syncNormalizedStateQuietly(normalized);

  return clone(normalized);
}

export async function broadcastRefreshSignal(client: SupabaseClient) {
  try {
    const { data } = await client
      .from('indubindu_dashboard_refresh_signals')
      .select('version')
      .eq('id', 'global')
      .maybeSingle();
    const nextVersion = Math.max(0, Number((data as any)?.version || 0)) + 1;
    await client
      .from('indubindu_dashboard_refresh_signals')
      .upsert({
        id: 'global',
        version: nextVersion,
        reason: 'state-change',
        updated_at: new Date().toISOString(),
      }, { onConflict: 'id' });

    const channel = client.channel('dashboard-refresh');
    await new Promise<void>((resolve, reject) => {
      channel.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          try {
            await channel.send({
              type: 'broadcast',
              event: 'refresh',
              payload: { timestamp: Date.now() },
            });
            resolve();
          } catch (err) {
            reject(err);
          }
        }
      });
      setTimeout(() => resolve(), 500);
    });
    client.removeChannel(channel);
  } catch (err) {
    console.warn('[broadcast] Failed to broadcast refresh signal:', err);
  }
}


export async function mutateState(
  mutator: (state: AppState) => void | Promise<void>,
  options?: { stateId?: string; skipSync?: boolean; skipRelationalHydrate?: boolean }
): Promise<AppState> {
  const current = await loadState({
    stateId: options?.stateId,
    skipSync: options?.skipSync,
    skipRelationalHydrate: options?.skipRelationalHydrate,
  });
  await mutator(current);
  const stateId = String(options?.stateId || SHOPIFY_CACHE_STATE_ID).trim() || SHOPIFY_CACHE_STATE_ID;
  if (stateId === SHOPIFY_CACHE_STATE_ID) {
    const nextCount = Number(current.shopifyInternalAudit?.mutationCount || 0) + 1;
    current.shopifyInternalAudit = {
      lastEditedAt: new Date().toISOString(),
      mutationCount: nextCount,
      source: 'web-admin',
    };
  }
  return saveState(current, { stateId: options?.stateId });
}
