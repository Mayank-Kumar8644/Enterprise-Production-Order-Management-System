import { AxiosError, type AxiosAdapter, type AxiosRequestConfig, type AxiosResponse } from 'axios';
import type { FactoryNotification, FactoryStats, FabricInventory, InventoryMatch, ManufacturingItem, ManufacturingStage, Order, ProductFabricRule, User, Worker } from '../types';
import { seedFabricInventory, seedInventory, seedItems, seedOrders, seedUsers } from './seedData';
import { getDataMode, type DataMode } from '../store/useDataModeStore';
import { supabaseClient, supabaseWriteClient } from '../lib/supabase';

export type MockDatabase = {
  users: User[];
  inventory: InventoryMatch[];
  fabricInventory: FabricInventory[];
  productFabricRules: ProductFabricRule[];
  items: ManufacturingItem[];
  orders: Order[];
  notifications: FactoryNotification[];
  otps: Record<string, string>;
  shopifyInternalAudit?: {
    lastEditedAt: string;
    lastEditedPath?: string;
    lastEditedMethod?: string;
    lastEditedBy?: string;
    mutationCount: number;
  };
};

const SUPABASE_STATE_TABLE = 'indubindu_app_state';
const SUPABASE_ORDERS_TABLE = 'indubindu_orders';
const SUPABASE_ORDER_ITEMS_TABLE = 'indubindu_order_items';
const SUPABASE_TEAM_USERS_TABLE = 'indubindu_team_users';
const cleanEnv = (value: unknown) => String(value || '')
  .trim()
  .replace(/^["']|["']$/g, '')
  .replace(/\\n$/g, '')
  .replace(/\n$/g, '');

const SUPABASE_SHOPIFY_CACHE_ID = cleanEnv(process.env.EXPO_PUBLIC_SUPABASE_SHOPIFY_CACHE_ID || 'shopify-cache') || 'shopify-cache';
const SUPABASE_CACHE_TTL_MS = Math.max(10_000, Number(process.env.EXPO_PUBLIC_SUPABASE_CACHE_TTL_MS || 120_000));
const SHOPIFY_PREVIEW_URL = cleanEnv(process.env.EXPO_PUBLIC_SHOPIFY_PREVIEW_URL || '');
const SUPABASE_URL = cleanEnv(process.env.EXPO_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_ANON_KEY = cleanEnv(process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '');
const SUPABASE_SERVICE_ROLE_KEY = cleanEnv(process.env.EXPO_PUBLIC_SUPABASE_SERVICE_ROLE_KEY || '');
const APP_DIRECT_SHOPIFY_SYNC = true;
const SHOPIFY_INCLUDE_CUSTOMER_DETAILS = String(process.env.EXPO_PUBLIC_SHOPIFY_INCLUDE_CUSTOMER_DETAILS || '').trim() === '1';
const SHOPIFY_DUE_DATE_MAX_AGE_DAYS = 31;
const SHOPIFY_SYNC_DEFAULT_LOOKBACK_DAYS = 45;
const SHOPIFY_SYNC_MAX_LOOKBACK_DAYS = 60;
const SHOPIFY_SYNC_MAX_ORDERS_FIRST = 1200;
const SHOPIFY_ACTIVE_ORDER_STATUSES: Order['status'][] = [
  'pendingConfirmation',
  'confirmed',
  'inManufacturing',
  'readyForShipping',
];
const ACTIVE_STAGES = new Set([
  'readyForCutting', 'inCutting', 'readyForStitching', 'inStitching',
  'readyForRework', 'inRework', 'readyForHandwork', 'inHandwork', 'readyForQc', 'rework',
  'readyForPackaging', 'readyForShipping',
]);

const normalizeSizeToken = (value: unknown) => String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '');

const ACTIVE_ASSIGNMENT_STAGES = new Set([
  'inCutting',
  'inStitching',
  'inHandwork',
  'inRework',
  'rework',
  'inPackaging',
]);

const MANUFACTURING_QUEUE_STAGES = new Set([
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
  'readyForPackaging',
  'inPackaging',
  'readyForShipping',
]);

const shouldKeepAssignmentForStage = (stage: unknown) => ACTIVE_ASSIGNMENT_STAGES.has(String(stage || '').trim());

const TERMINAL_STAGES = new Set(['shipped', 'delivered', 'cancelled']);
const DAILY_EARNING_RATE: Record<string, number> = {
  cutting: 140,
  tailor: 180,
  handwork: 160,
  qc: 110,
  packing: 90,
};
const WORKER_QUEUE_STAGES: Record<User['role'], string[]> = {
  admin: [],
  manager: [],
  manufacturing_manager: [],
  customer_support: [],
  cutting: ['readyForCutting', 'inCutting'],
  tailor: ['readyForStitching', 'inStitching', 'readyForRework', 'inRework', 'rework'],
  handwork: ['readyForHandwork', 'inHandwork'],
  qc: ['readyForQc'],
  packing: ['readyForPackaging', 'inPackaging', 'readyForShipping'],
};

const INVENTORY_DECISION_REQUIRED_STAGES = new Set(['confirmed', 'readyForCutting', 'inCutting']);

const PRIORITY_SCORE: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3 };
const PAYMENT_SCORE: Record<string, number> = { prepaid: 0, cod: 1 };

let memoryDb: MockDatabase | null = null;
let shopifyMemoryDb: MockDatabase | null = null;
let memoryDbLoadedAt = 0;
let shopifyMemoryDbLoadedAt = 0;
let loadPromise: Promise<MockDatabase> | null = null;
let shopifyLoadPromise: Promise<MockDatabase> | null = null;

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

const normalizeText = (value: unknown) => String(value ?? '').trim();
const getSupabaseClient = () => supabaseWriteClient || supabaseClient;

const generateOtp = () => String(Math.floor(100000 + Math.random() * 900000));

const getShopifyPreviewUrl = () => {
  if (!APP_DIRECT_SHOPIFY_SYNC) return '';
  if (SHOPIFY_PREVIEW_URL) return SHOPIFY_PREVIEW_URL;
  if (SUPABASE_URL) return `${SUPABASE_URL}/functions/v1/shopify-preview`;
  return '';
};

const buildShopifyPreviewHeaders = () => {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (SUPABASE_ANON_KEY) {
    headers.apikey = SUPABASE_ANON_KEY;
    headers.Authorization = `Bearer ${SUPABASE_ANON_KEY}`;
  }
  return headers;
};

const fetchShopifyPreviewPayload = async (options?: { search?: string }) => {
  const previewUrl = getShopifyPreviewUrl();
  if (!previewUrl) return null;

  try {
    const url = new URL(previewUrl);
    if (!url.searchParams.get('productsFirst')) url.searchParams.set('productsFirst', '100');
    if (!url.searchParams.get('ordersFirst')) url.searchParams.set('ordersFirst', String(SHOPIFY_SYNC_MAX_ORDERS_FIRST));
    const requestedLookbackDays = Number.parseInt(
      String(url.searchParams.get('lookbackDays') || SHOPIFY_SYNC_DEFAULT_LOOKBACK_DAYS),
      10
    );
    const normalizedLookbackDays = Number.isFinite(requestedLookbackDays)
      ? Math.max(SHOPIFY_DUE_DATE_MAX_AGE_DAYS, Math.min(SHOPIFY_SYNC_MAX_LOOKBACK_DAYS, requestedLookbackDays))
      : SHOPIFY_SYNC_DEFAULT_LOOKBACK_DAYS;
    url.searchParams.set('lookbackDays', String(normalizedLookbackDays));
    if (!url.searchParams.get('excludeTerminal')) {
      url.searchParams.set('excludeTerminal', '1');
    }
    if (!url.searchParams.get('activeOnly')) {
      url.searchParams.set('activeOnly', '0');
    }
    if (!url.searchParams.get('includeCustomerDetails')) {
      url.searchParams.set('includeCustomerDetails', SHOPIFY_INCLUDE_CUSTOMER_DETAILS ? '1' : '0');
    }
    const searchToken = String(options?.search || '').trim();
    if (searchToken && !url.searchParams.get('search')) {
      url.searchParams.set('search', searchToken);
    }
    url.searchParams.set('_ts', String(Date.now()));

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);
    const response = await fetch(url.toString(), {
      signal: controller.signal,
      headers: buildShopifyPreviewHeaders(),
    });
    clearTimeout(timeoutId);

    if (!response.ok) return null;
    const payload = await response.json().catch(() => null);
    if (!payload || !payload.ok) return null;
    return payload;
  } catch {
    return null;
  }
};

const isSupabaseConfigured = () => !!(supabaseWriteClient || supabaseClient);

const getMemoryDbForMode = (mode: DataMode) => (mode === 'shopify' ? shopifyMemoryDb : memoryDb);

const getSupabaseStateIdForMode = (_mode: DataMode) => SUPABASE_SHOPIFY_CACHE_ID;

const getMemoryDbLoadedAt = (mode: DataMode) => (mode === 'shopify' ? shopifyMemoryDbLoadedAt : memoryDbLoadedAt);

const setMemoryDbLoadedAt = (mode: DataMode, loadedAt: number) => {
  if (mode === 'shopify') {
    shopifyMemoryDbLoadedAt = loadedAt;
    return;
  }

  memoryDbLoadedAt = loadedAt;
};

const isMemoryCacheFresh = (mode: DataMode) => {
  const loadedAt = getMemoryDbLoadedAt(mode);
  if (!loadedAt) return false;
  return Date.now() - loadedAt <= SUPABASE_CACHE_TTL_MS;
};

const setMemoryDbForMode = (mode: DataMode, db: MockDatabase | null) => {
  if (mode === 'shopify') {
    shopifyMemoryDb = db;
    shopifyMemoryDbLoadedAt = db ? Date.now() : 0;
    return;
  }

  memoryDb = db;
  memoryDbLoadedAt = db ? Date.now() : 0;
};

const loadRemoteDb = async (mode: DataMode): Promise<MockDatabase | null> => {
  const client = getSupabaseClient();
  if (!client) return null;
  const stateId = getSupabaseStateIdForMode(mode);

  const { data, error } = await client
    .from(SUPABASE_STATE_TABLE)
    .select('payload')
    .eq('id', stateId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  const payload = (data?.payload as MockDatabase | undefined) || null;
  return payload ? normalizeDb(payload) : null;
};

const mapNormalizedItemRow = (itemRow: any, orderRow?: any): ManufacturingItem => {
  const raw = itemRow?.raw && typeof itemRow.raw === 'object' && !Array.isArray(itemRow.raw) ? itemRow.raw as Record<string, any> : {};
  const orderNumber = normalizeText(itemRow?.order_number || orderRow?.order_number || raw.orderNumber);
  const orderId = normalizeText(itemRow?.order_id || orderRow?.id || raw.orderId);
  const createdAt = normalizeText(itemRow?.created_at || orderRow?.created_at || raw.createdAt || new Date().toISOString());
  const dueDate = normalizeText(itemRow?.due_date || orderRow?.due_date || raw.dueDate || createdAt).slice(0, 10) || createdAt.slice(0, 10);
  const resolvedStage = (normalizeText(itemRow?.workflow_status || raw.currentStage || raw.workflowStatus || 'pendingConfirmation') || 'pendingConfirmation') as ManufacturingStage;
  const productImages = Array.isArray(raw.productImages) ? raw.productImages.filter((entry: unknown) => !!String(entry || '').trim()) : undefined;
  return {
    id: normalizeText(itemRow?.id || raw.id),
    orderId,
    orderNumber,
    customerNote: normalizeText(raw.customerNote || itemRow?.customer_note || itemRow?.item_notes || '') || undefined,
    adminNote: normalizeText(itemRow?.item_notes || raw.adminNote || raw.itemNotes || raw.sharedInstructions || '') || undefined,
    sharedInstructions: normalizeText(raw.sharedInstructions || '') || undefined,
    orderStatus: normalizeText(orderRow?.status || raw.orderStatus || '') as Order['status'] | undefined,
    orderPaymentType: (normalizeText(orderRow?.payment_type || raw.orderPaymentType || 'prepaid').toLowerCase() === 'cod' ? 'cod' : 'prepaid'),
    orderPriority: (normalizeText(orderRow?.priority || raw.orderPriority || 'medium').toLowerCase() as ManufacturingItem['orderPriority']) || 'medium',
    productName: normalizeText(itemRow?.product_name || raw.productName || 'Shopify Item'),
    productImage: normalizeText(itemRow?.image_url || raw.productImage || '') || undefined,
    productImages,
    measurementImage: normalizeText(raw.measurementImage || '') || undefined,
    sku: normalizeText(itemRow?.product_code || itemRow?.sku || raw.sku || 'UNKNOWN-SKU'),
    size: normalizeText(itemRow?.size || raw.size || 'N/A'),
    quantity: Math.max(1, Number(itemRow?.quantity || raw.quantity || 1)),
    bundleIndex: raw.bundleIndex ? Number(raw.bundleIndex) : undefined,
    bundleCount: raw.bundleCount ? Number(raw.bundleCount) : undefined,
    bundleLabel: normalizeText(raw.bundleLabel || '') || undefined,
    fabricConsumptionMeters: Number(raw.fabricConsumptionMeters || 0) || undefined,
    barcode: normalizeText(itemRow?.barcode || raw.barcode || `${orderId}-${normalizeText(itemRow?.id || raw.id || 'item')}`),
    legacyBarcodes: Array.isArray(raw.legacyBarcodes) ? raw.legacyBarcodes.filter((entry: unknown) => !!String(entry || '').trim()) : undefined,
    currentStage: resolvedStage,
    workflowStatus: resolvedStage,
    nextStage: normalizeText(raw.nextStage || '') as ManufacturingItem['nextStage'] | undefined,
    handworkRequired: !!(raw.handworkRequired ?? false),
    inventoryAvailable: typeof itemRow?.inventory_used === 'boolean'
      ? !!itemRow.inventory_used
      : !!raw.inventoryAvailable,
    inventoryReviewed: typeof raw.inventoryReviewed === 'boolean' ? raw.inventoryReviewed : undefined,
    inventoryQuantityUsed: Math.max(0, Number(itemRow?.inventory_quantity_used ?? raw.inventoryQuantityUsed ?? 0)),
    inventorySource: normalizeText(raw.inventorySource || '') || undefined,
    assignedWorkerId: raw.assignedWorkerId ? Number(raw.assignedWorkerId) : undefined,
    assignedWorkerName: normalizeText(raw.assignedWorkerName || '') || undefined,
    priority: (normalizeText(raw.priority || orderRow?.priority || 'medium').toLowerCase() as ManufacturingItem['priority']) || 'medium',
    customer: normalizeText(orderRow?.customer_name || raw.customer || 'Unknown Customer'),
    customerPhone: normalizeText(orderRow?.customer_phone || raw.customerPhone || '') || undefined,
    customerEmail: normalizeEmail(orderRow?.customer_email || raw.customerEmail || '') || undefined,
    dueDate,
    createdAt,
    stageTimeline: Array.isArray(raw.stageTimeline) && raw.stageTimeline.length
      ? raw.stageTimeline
      : [{ stage: resolvedStage, startedAt: createdAt }],
    qrQueueRemovedAt: normalizeText(raw.qrQueueRemovedAt || '') || undefined,
    qcQueueRemovedAt: normalizeText(raw.qcQueueRemovedAt || '') || undefined,
    qcDecision: raw.qcDecision || undefined,
    rejectionReason: normalizeText(raw.rejectionReason || '') || undefined,
  };
};

const mapNormalizedOrderRow = (orderRow: any, items: ManufacturingItem[]): Order => {
  const createdAt = normalizeText(orderRow?.created_at || new Date().toISOString());
  const dueDate = normalizeText(orderRow?.due_date || createdAt).slice(0, 10) || createdAt.slice(0, 10);
  const customerEmail = normalizeEmail(orderRow?.customer_email || '');
  const customerPhone = normalizeText(orderRow?.customer_phone || '');
  const paymentType = normalizeText(orderRow?.payment_type || '').toLowerCase() === 'cod' ? 'cod' : 'prepaid';
  return {
    id: normalizeText(orderRow?.id),
    orderNumber: normalizeText(orderRow?.order_number || ''),
    customer: normalizeText(orderRow?.customer_name || 'Unknown Customer'),
    customerNote: normalizeText(orderRow?.customer_note || orderRow?.note || '') || undefined,
    customerEmail: customerEmail || undefined,
    phone: customerPhone,
    address: normalizeText(orderRow?.address || '') || undefined,
    pincode: normalizeText(orderRow?.pincode || '') || undefined,
    shippingAddress1: normalizeText(orderRow?.shipping_address1 || '') || undefined,
    shippingAddress2: normalizeText(orderRow?.shipping_address2 || '') || undefined,
    shippingCity: normalizeText(orderRow?.shipping_city || '') || undefined,
    shippingProvince: normalizeText(orderRow?.shipping_province || '') || undefined,
    shippingCountry: normalizeText(orderRow?.shipping_country || '') || undefined,
    shippingPostalCode: normalizeText(orderRow?.shipping_postal_code || '') || undefined,
    orderValue: Number(orderRow?.order_value || 0),
    paymentType,
    status: normalizeText(orderRow?.status || inferOrderStatusFromStages(items.map((item) => String(item.currentStage || item.workflowStatus || '')), 'confirmed')) as Order['status'],
    adminNote: normalizeText(orderRow?.admin_note || '') || undefined,
    orderNotes: normalizeText(orderRow?.order_notes || '') || undefined,
    priority: (normalizeText(orderRow?.priority || 'medium').toLowerCase() as Order['priority']) || 'medium',
    items,
    totalItems: Math.max(0, Number(orderRow?.total_items || items.length)),
    createdAt,
    dueDate,
    shippingMethod: normalizeText(orderRow?.shipping_method || '') || undefined,
    awbNumber: normalizeText(orderRow?.awb_number || '') || undefined,
    sizeVerified: !!orderRow?.size_verified,
  };
};

const loadNormalizedShopifyDb = async (): Promise<MockDatabase | null> => {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    const orderStatuses = SHOPIFY_ACTIVE_ORDER_STATUSES;
    let orders: any[] = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await client
        .from(SUPABASE_ORDERS_TABLE)
        .select('*')
        .in('status', orderStatuses)
        .order('created_at', { ascending: false })
        .range(offset, offset + 999);
      if (error) {
        return null;
      }
      const rows = data || [];
      orders.push(...rows);
      if (rows.length < 1000) break;
    }

    if (!orders.length) return null;

    const orderIds = orders.map((order) => normalizeText(order.id)).filter(Boolean);
    const itemsByOrder = new Map<string, any[]>();
    for (const chunkIds of orderIds.reduce((acc: string[][], id, index) => {
      const bucket = Math.floor(index / 500);
      if (!acc[bucket]) acc[bucket] = [];
      acc[bucket].push(id);
      return acc;
    }, [])) {
      let offset = 0;
      for (;;) {
        const { data, error } = await client
          .from(SUPABASE_ORDER_ITEMS_TABLE)
          .select('*')
          .in('order_id', chunkIds)
          .order('created_at', { ascending: true })
          .range(offset, offset + 999);
        if (error) {
          return null;
        }
        const rows = data || [];
        rows.forEach((row: any) => {
          const orderId = normalizeText(row.order_id);
          const bucket = itemsByOrder.get(orderId) || [];
          bucket.push(row);
          itemsByOrder.set(orderId, bucket);
        });
        if (rows.length < 1000) break;
        offset += 1000;
      }
    }

    const cachedShopifyState = await loadRemoteDb('shopify').catch(() => null);
    let normalizedUsers: { data: any[] | null } = { data: null };
    try {
      normalizedUsers = await client
        .from(SUPABASE_TEAM_USERS_TABLE)
        .select('id, name, phone, email, role, employee_id')
        .order('name', { ascending: true });
    } catch {
      normalizedUsers = { data: null };
    }
    const users = Array.isArray(normalizedUsers?.data)
      ? normalizedUsers.data
        .map((entry: any) => ({
          id: Number(entry.id),
          phone: normalizeText(entry.phone),
          email: normalizeEmail(entry.email) || undefined,
          role: normalizeText(entry.role).toLowerCase() as User['role'],
          name: normalizeText(entry.name),
          employeeId: normalizeText(entry.employee_id || '') || undefined,
        }))
        .filter((entry: User) => !!entry.id && !!entry.name && !!entry.role)
      : (cachedShopifyState?.users || seedUsers);

    const mappedOrders = orders.map((orderRow: any) => {
      const mappedItems = (itemsByOrder.get(normalizeText(orderRow.id)) || []).map((itemRow: any) => mapNormalizedItemRow(itemRow, orderRow));
      return mapNormalizedOrderRow(orderRow, mappedItems);
    });

    const inventory = cachedShopifyState?.inventory || [];
    const fabricInventory = cachedShopifyState?.fabricInventory || clone(seedFabricInventory);
    const productFabricRules = cachedShopifyState?.productFabricRules || [];
    const notifications = cachedShopifyState?.notifications || [];
    const otps = cachedShopifyState?.otps || {};

    return enforceCanonicalBarcodeFormat(sanitizeDbConsistency(normalizeDb({
      users,
      inventory,
      fabricInventory,
      productFabricRules,
      items: mappedOrders.flatMap((order) => order.items),
      orders: mappedOrders,
      notifications,
      otps,
      shopifyInternalAudit: cachedShopifyState?.shopifyInternalAudit,
    })));
  } catch {
    return null;
  }
};

const persistRemoteDb = async (mode: DataMode, db: MockDatabase) => {
  const client = getSupabaseClient();
  if (!client) return;
  const stateId = getSupabaseStateIdForMode(mode);
  const canonicalDb = normalizeDb(db);

  const { error } = await client.from(SUPABASE_STATE_TABLE).upsert({
    id: stateId,
    payload: canonicalDb,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'id' });

  if (error) {
    throw error;
  }

  if (mode === 'shopify') {
    try {
      await persistNormalizedShopifyDb(canonicalDb);
    } catch {
      // keep state-row persistence even if the normalized sync is temporarily unavailable
    }
  }
};

const persistNormalizedShopifyDb = async (db: MockDatabase) => {
  const client = getSupabaseClient();
  if (!client) return;

  const nowIso = new Date().toISOString();
  const orderRows = db.orders.map((order) => {
    const orderItems = db.items.filter((item) => String(item.orderId || '') === String(order.id || ''));
    return {
      id: order.id,
      order_number: order.orderNumber,
      customer_name: order.customer,
      customer_email: order.customerEmail || null,
      customer_phone: order.phone || null,
      customer_phone_digits: normalizePhoneLast10(order.phone || ''),
      customer_id: order.customerEmail
        ? `email:${normalizeEmail(order.customerEmail)}`
        : order.phone
          ? `phone:${normalizePhoneLast10(order.phone)}`
          : `name:${normalizeText(order.customer).toLowerCase().replace(/\s+/g, '-') || 'unknown'}`,
      status: order.status,
      payment_type: order.paymentType,
      financial_status: order.paymentType === 'cod' ? 'pending' : 'paid',
      order_value: Number(order.orderValue || 0),
      total_items: orderItems.length,
      order_notes: order.orderNotes || order.adminNote || null,
      address: order.address || null,
      pincode: order.pincode || null,
      shipping_method: order.shippingMethod || null,
      awb_number: order.awbNumber || null,
      created_at: order.createdAt,
      updated_at: nowIso,
      due_date: order.dueDate,
      shopify_order_id: (order as any).shopifyOrderId || null,
    };
  });

  const itemRows = db.items.map((item) => ({
    id: item.id,
    order_id: item.orderId,
    order_number: item.orderNumber,
    product_name: item.productName,
    product_code: item.sku,
    sku: item.sku,
    size: item.size,
    quantity: Math.max(1, Number(item.quantity || 1)),
    unit_price: 0,
    line_price: 0,
    image_url: item.productImage || null,
    variant_id: (item as any).variantId || null,
    barcode: item.barcode,
    workflow_status: item.currentStage,
    inventory_status: item.inventoryAvailable ? 'in_stock' : 'out_of_stock',
    inventory_used: !!item.inventoryAvailable,
    inventory_quantity_used: Math.max(0, Number(item.inventoryQuantityUsed || 0)),
    item_notes: item.adminNote || item.sharedInstructions || item.customerNote || null,
    created_at: item.createdAt,
    due_date: item.dueDate,
    raw: {
      ...(item as any),
      currentStage: item.currentStage,
      workflowStatus: item.workflowStatus || item.currentStage,
      assignedWorkerId: item.assignedWorkerId,
      assignedWorkerName: item.assignedWorkerName,
      stageTimeline: item.stageTimeline,
      inventoryReviewed: item.inventoryReviewed,
      inventoryAvailable: item.inventoryAvailable,
      inventoryQuantityUsed: item.inventoryQuantityUsed,
      inventorySource: item.inventorySource,
      qcDecision: item.qcDecision,
      qrQueueRemovedAt: item.qrQueueRemovedAt,
      qcQueueRemovedAt: item.qcQueueRemovedAt,
      rejectionReason: item.rejectionReason,
      customerNote: item.customerNote,
      adminNote: item.adminNote,
      sharedInstructions: item.sharedInstructions,
      priority: item.priority,
      orderPriority: item.orderPriority,
      orderPaymentType: item.orderPaymentType,
      customer: item.customer,
      customerPhone: item.customerPhone,
      customerEmail: item.customerEmail,
      dueDate: item.dueDate,
      createdAt: item.createdAt,
    },
  }));

  const upsertRows = async (table: string, rows: any[]) => {
    for (let index = 0; index < rows.length; index += 500) {
      const chunk = rows.slice(index, index + 500);
      const { error } = await client.from(table).upsert(chunk, { onConflict: 'id' });
      if (error) throw error;
    }
  };

  await upsertRows(SUPABASE_ORDERS_TABLE, orderRows);
  await upsertRows(SUPABASE_ORDER_ITEMS_TABLE, itemRows);
};

const normalizeDb = (db: MockDatabase): MockDatabase => ({
  users: db.users || [],
  inventory: db.inventory || [],
  fabricInventory: db.fabricInventory || clone(seedFabricInventory),
  productFabricRules: Array.isArray(db.productFabricRules) ? db.productFabricRules : [],
  items: (db.items || []).map((item) => {
    const resolvedStage = (String(item.currentStage || item.workflowStatus || '').trim() || 'pendingConfirmation') as ManufacturingStage;
    return {
      ...item,
      currentStage: resolvedStage,
      workflowStatus: resolvedStage,
    };
  }),
  orders: db.orders || [],
  notifications: db.notifications || [],
  otps: db.otps || {},
  shopifyInternalAudit: db.shopifyInternalAudit,
});

const stampShopifyInternalAudit = (db: MockDatabase, config: AxiosRequestConfig, pathname: string, method: string) => {
  const actorByHeader = String((config.headers as any)?.['x-indubindu-user-email'] || (config.headers as any)?.['x-user-email'] || '').trim();
  const nextCount = Number(db.shopifyInternalAudit?.mutationCount || 0) + 1;
  db.shopifyInternalAudit = {
    lastEditedAt: new Date().toISOString(),
    lastEditedPath: pathname,
    lastEditedMethod: method.toUpperCase(),
    lastEditedBy: actorByHeader || undefined,
    mutationCount: nextCount,
  };
};

const normalizeUpperToken = (value: string) => String(value || '').trim().toUpperCase();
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

const inferOrderStatusFromStages = (stages: string[], fallback: Order['status'] = 'confirmed'): Order['status'] => {
  if (!stages.length) return fallback;
  const normalized = stages.map((stage) => String(stage || '').trim());
  const allIn = (allowed: Set<string>) => normalized.every((stage) => allowed.has(stage));

  if (allIn(new Set(['cancelled']))) return 'cancelled';
  if (allIn(new Set(['delivered']))) return 'delivered';
  if (allIn(new Set(['shipped', 'delivered']))) return 'shipped';
  if (allIn(new Set(['readyForShipping', 'shipped', 'delivered']))) return 'readyForShipping';
  if (allIn(new Set(['pendingConfirmation']))) return 'pendingConfirmation';
  if (allIn(new Set(['confirmed']))) return 'confirmed';
  if (normalized.some((stage) => MANUFACTURING_QUEUE_STAGES.has(stage))) return 'inManufacturing';

  return fallback;
};

const normalizeEmail = (value: unknown) => String(value || '').trim().toLowerCase();
const normalizePhoneLast10 = (value: unknown) => String(value || '').replace(/\D/g, '').slice(-10);

const APP_ALLOWED_ROLES = new Set<User['role']>(['cutting', 'tailor', 'handwork', 'qc', 'packing']);

const ensureAppRoleAllowed = (config: AxiosRequestConfig, user: User) => {
  if (!APP_ALLOWED_ROLES.has(user.role)) {
    throw createError(config, 403, 'This account uses the web dashboard only. Sign in with a production role in the app.');
  }
};

const formatLabelFromEmail = (value: unknown) => {
  const email = normalizeEmail(value);
  if (!email) return '';
  const localPart = email.split('@')[0] || '';
  return localPart
    .replace(/[._-]+/g, ' ')
    .replace(/\b\w/g, (character) => character.toUpperCase())
    .trim();
};

const formatAddress = (...parts: Array<string | null | undefined>) => parts.filter(Boolean).map(part => String(part).trim()).filter(Boolean).join(', ');

const buildCanonicalBarcode = (orderId: string, itemId: string) => {
  const orderToken = normalizeUpperToken(orderId);
  const itemToken = normalizeUpperToken(itemId);
  if (!orderToken || !itemToken) return '';
  return `${orderToken}-${itemToken}`;
};

const getEffectiveStage = (item: Pick<ManufacturingItem, 'currentStage' | 'workflowStatus'>) => {
  return String(item.currentStage || item.workflowStatus || '').trim();
};

const setItemStage = (item: ManufacturingItem, nextStage: ManufacturingItem['currentStage']) => {
  item.currentStage = nextStage;
  item.workflowStatus = nextStage;
};

const hasSettledInventoryDecision = (item: ManufacturingItem) => {
  if (item.inventoryReviewed === true) return true;
  if (item.inventoryQuantityUsed !== undefined) return true;
  if (item.inventorySource !== undefined) return true;
  return ['readyForCutting', 'inCutting'].includes(getEffectiveStage(item));
};

const parseOrderItemLookup = (value: string) => {
  const compact = normalizeUpperToken(value).replace(/\s+/g, '');
  const match = compact.match(/^([A-Z0-9#-]+)[\-_|:/]+(MI-[A-Z0-9-]+)$/i);
  if (!match) return null;

  const orderToken = String(match[1] || '').toUpperCase();
  const itemId = String(match[2] || '').toUpperCase();
  const orderId =
    /^O-\d+$/.test(orderToken)
      ? orderToken
      : /^#\d+$/.test(orderToken)
        ? `O-${orderToken.slice(1)}`
        : /^\d+$/.test(orderToken)
          ? `O-${orderToken}`
          : '';

  if (!orderId || !itemId) return null;

  return {
    orderId,
    itemId,
    canonicalBarcode: buildCanonicalBarcode(orderId, itemId),
  };
};

const getItemBarcodeCandidates = (item: ManufacturingItem) => {
  const candidates = [
    item.barcode,
    ...(Array.isArray(item.legacyBarcodes) ? item.legacyBarcodes : []),
    buildCanonicalBarcode(item.orderId, item.id),
  ];

  return Array.from(new Set(candidates.map(entry => normalizeUpperToken(String(entry || ''))).filter(Boolean)));
};

const enforceCanonicalBarcodeFormat = (db: MockDatabase): MockDatabase => {
  db.items = db.items.map((item) => {
    const nextStage = String(item.currentStage || item.workflowStatus || '').trim();
    const canonicalBarcode = buildCanonicalBarcode(item.orderId, item.id);
    const currentBarcode = normalizeUpperToken(String(item.barcode || ''));
    const legacySet = new Set(
      (Array.isArray(item.legacyBarcodes) ? item.legacyBarcodes : [])
        .map(entry => normalizeUpperToken(String(entry || '')))
        .filter(Boolean)
    );

    if (currentBarcode && canonicalBarcode && currentBarcode !== canonicalBarcode) {
      legacySet.add(currentBarcode);
    }

    const nextItem: ManufacturingItem = {
      ...item,
      barcode: canonicalBarcode || currentBarcode,
      assignedWorkerId: shouldKeepAssignmentForStage(nextStage) ? item.assignedWorkerId : undefined,
      assignedWorkerName: shouldKeepAssignmentForStage(nextStage) ? item.assignedWorkerName : undefined,
      inventoryReviewed: item.inventoryReviewed ?? hasSettledInventoryDecision(item),
    };

    if (legacySet.size > 0) {
      nextItem.legacyBarcodes = Array.from(legacySet);
    } else {
      delete nextItem.legacyBarcodes;
    }

    return nextItem;
  });

  return db;
};

const sanitizeDbConsistency = (db: MockDatabase): MockDatabase => {
  const seenOrderIds = new Set<string>();
  db.orders = db.orders.filter((order) => {
    const id = normalizeUpperToken(order.id);
    if (!id || seenOrderIds.has(id)) return false;
    seenOrderIds.add(id);
    return true;
  });

  const validOrderIds = new Set(db.orders.map(order => normalizeUpperToken(order.id)));
  const seenItemIds = new Set<string>();
  db.items = db.items.filter((item) => {
    const itemId = normalizeUpperToken(item.id);
    const orderId = normalizeUpperToken(item.orderId);
    if (!itemId || seenItemIds.has(itemId) || !validOrderIds.has(orderId)) return false;
    seenItemIds.add(itemId);
    return true;
  });

  db.orders = db.orders.map((order) => ({
    ...order,
    totalItems: db.items.filter(item => normalizeUpperToken(item.orderId) === normalizeUpperToken(order.id)).length,
  }));

  return db;
};

const reconcileFactoryDb = (db: MockDatabase): MockDatabase => {
  return db;
};

const todayStamp = () => new Date().toISOString().slice(0, 10);

const isSameDay = (timestamp: string | undefined, day = todayStamp()) => String(timestamp || '').slice(0, 10) === day;

const isTerminalStage = (stage?: string) => TERMINAL_STAGES.has(String(stage || ''));

const isWorkerBusyWithItem = (worker: User, item: ManufacturingItem) =>
  item.assignedWorkerId === worker.id && (WORKER_QUEUE_STAGES[worker.role] || []).includes(item.currentStage);

const getWorkerRoleEarningRate = (role: User['role']) => DAILY_EARNING_RATE[role] || 0;

const getWorkerWorkEvents = (db: MockDatabase, workerId: number) => db.items.flatMap(item => {
  const order = db.orders.find(entry => entry.id === item.orderId);
  if (order?.status === 'cancelled') return [];
  return (item.stageTimeline || [])
    .filter(stage => stage.workerId === workerId && !!stage.completedAt)
    .map(stage => ({ item, stage }));
});

const getWorkerEarningsToday = (db: MockDatabase, worker: User) => {
  const events = getWorkerWorkEvents(db, worker.id).filter(({ stage }) => isSameDay(stage.completedAt));
  return events.reduce((total) => total + getWorkerRoleEarningRate(worker.role), 0);
};

const getRecentDateKeys = (days = 7) => {
  const keys: string[] = [];
  const now = new Date();
  for (let index = days - 1; index >= 0; index -= 1) {
    const stamp = new Date(now);
    stamp.setDate(now.getDate() - index);
    keys.push(stamp.toISOString().slice(0, 10));
  }
  return keys;
};

const buildWorkerDailySeries = (db: MockDatabase, worker: User, days = 7) => {
  const keys = getRecentDateKeys(days);
  const seed = Object.fromEntries(keys.map((date) => [date, { date, completedItems: 0, earnings: 0 }]));
  const events = getWorkerWorkEvents(db, worker.id);

  events.forEach(({ stage }) => {
    const day = String(stage.completedAt || '').slice(0, 10);
    const row = seed[day];
    if (!row) return;
    row.completedItems += 1;
    row.earnings += getWorkerRoleEarningRate(worker.role);
  });

  return keys.map((date) => seed[date]);
};

const getFabricLowStockCount = (db: MockDatabase) => db.fabricInventory.filter(entry => entry.stockMeters <= entry.lowStockThreshold).length;

const pushNotification = (db: MockDatabase, notification: Omit<FactoryNotification, 'id' | 'createdAt'>) => {
  db.notifications.unshift({
    id: `note-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
    ...notification,
  });
  db.notifications = db.notifications.slice(0, 50);
};

const getFabricForItem = (item: ManufacturingItem) => Number(item.fabricConsumptionMeters || 1.5) || 1.5;

const normalizeSku = (value: unknown) => String(value || '').trim().toLowerCase();
const normalizeName = (value: unknown) => String(value || '').trim().toLowerCase();
const FABRIC_FREE_READMADE_TOKENS = ['saree', 'dupatta'];

const isFabricFreeReadymadeItem = (item: ManufacturingItem) => {
  const haystack = `${normalizeName(item.productName)} ${normalizeSku(item.sku)}`;
  return FABRIC_FREE_READMADE_TOKENS.some((token) => haystack.includes(token));
};

const getApplicableFabricRules = (db: MockDatabase, item: ManufacturingItem) => {
  const sku = normalizeSku(item.sku);
  const productName = normalizeName(item.productName);

  const bySku = db.productFabricRules.filter(rule => normalizeSku(rule.sku) === sku);
  if (bySku.length) return bySku;

  return db.productFabricRules.filter(rule => normalizeName(rule.productName) === productName);
};

const deductFabricForCutting = (db: MockDatabase, item: ManufacturingItem) => {
  if (isTerminalStage(item.currentStage)) return;
  if (item.inventoryAvailable && Number(item.inventoryQuantityUsed || 0) > 0) return;
  if (isFabricFreeReadymadeItem(item)) return;

  const qty = Math.max(Number(item.quantity || 1), 1);
  const applicableRules = getApplicableFabricRules(db, item);

  if (applicableRules.length) {
    applicableRules.forEach((rule) => {
      const fabric = db.fabricInventory.find((entry) => entry.id === rule.fabricId);
      if (!fabric) return;

      const usage = Math.max(0, Number(rule.metersPerUnit || 0)) * qty;
      if (usage <= 0) return;

      fabric.stockMeters = Math.max(0, Math.round((fabric.stockMeters - usage) * 100) / 100);
      fabric.reservedMeters = Math.max(0, Math.round(((fabric.reservedMeters || 0) - usage) * 100) / 100);

      if (fabric.stockMeters <= fabric.lowStockThreshold) {
        pushNotification(db, {
          title: 'Low fabric inventory',
          message: `${fabric.fabricName} is at ${fabric.stockMeters.toFixed(2)} meters, below the ${fabric.lowStockThreshold} meter threshold.`,
          level: 'warning',
          relatedItemId: item.id,
          relatedOrderId: item.orderId,
        });
      }
    });
    return;
  }

  const fallbackFabric = db.fabricInventory[0];
  if (!fallbackFabric) return;
  const usage = getFabricForItem(item) * qty;
  fallbackFabric.stockMeters = Math.max(0, Math.round((fallbackFabric.stockMeters - usage) * 100) / 100);
  fallbackFabric.reservedMeters = Math.max(0, Math.round(((fallbackFabric.reservedMeters || 0) - usage) * 100) / 100);

  pushNotification(db, {
    title: 'Fabric deducted with fallback rule',
    message: `No fabric usage rules found for ${item.sku || item.productName}. Using fallback deduction.`,
    level: 'warning',
    relatedItemId: item.id,
    relatedOrderId: item.orderId,
  });
};

const syncOrderStatusFromItems = (db: MockDatabase, orderId: string) => {
  const order = db.orders.find(entry => entry.id === orderId);
  if (!order || order.status === 'cancelled') return;

  const orderItems = db.items.filter(entry => entry.orderId === orderId);
  if (!orderItems.length) return;

  const stages = orderItems.map(entry => String(entry.currentStage || entry.workflowStatus || ''));
  order.status = inferOrderStatusFromStages(stages, order.status);
};

const persist = async (mode: DataMode = 'factory') => {
  const db = mode === 'shopify' ? shopifyMemoryDb : memoryDb;
  if (!db) return;

  setMemoryDbLoadedAt(mode, Date.now());

  if (isSupabaseConfigured()) {
    try {
      await persistRemoteDb(mode, db);
    } catch {
      // keep in-memory state when remote persistence is temporarily unavailable
    }
  }
};

const loadDb = async (mode: DataMode = getDataMode()): Promise<MockDatabase> => {
  const cachedDb = getMemoryDbForMode(mode);
  if (cachedDb && isMemoryCacheFresh(mode)) return cachedDb;

  const cachePromise = mode === 'shopify' ? shopifyLoadPromise : loadPromise;
  if (cachePromise) return cachePromise;

  const nextLoadPromise = (async () => {
    if (mode === 'shopify') {
      try {
        const normalizedDb = await loadNormalizedShopifyDb();
        if (normalizedDb) {
          setMemoryDbForMode(mode, normalizedDb);
          return normalizedDb;
        }
      } catch {
        // Fall back to the preview or cached Shopify snapshot below.
      }

      try {
        const preview = await fetchShopifyPreviewPayload();
        if (preview?.ok) {
          const factoryDb = await loadDb('factory').catch(() => null);
          const previewDb = enforceCanonicalBarcodeFormat(sanitizeDbConsistency(buildShopifySnapshotDb(preview, factoryDb)));
          setMemoryDbForMode(mode, previewDb);
          await persistRemoteDb(mode, previewDb);
          return previewDb;
        }
      } catch {
        // Fall back to the cached shopify snapshot below.
      }
    }

    if (isSupabaseConfigured()) {
      try {
        const remote = await loadRemoteDb(mode);
        if (remote) {
          const base = normalizeDb(remote);
          const normalized = mode === 'factory' ? reconcileFactoryDb(base) : base;
          const standardized = enforceCanonicalBarcodeFormat(sanitizeDbConsistency(normalized));
          setMemoryDbForMode(mode, standardized);
          await persistRemoteDb(mode, standardized);
          return standardized;
        }

        throw new Error(`No cached ${mode} data available from Supabase.`);
      } catch {
        if (cachedDb) {
          setMemoryDbLoadedAt(mode, Date.now());
          return cachedDb;
        }
      }
    }

    if (cachedDb) {
      setMemoryDbLoadedAt(mode, Date.now());
      return cachedDb;
    }

    throw new Error(`Unable to load ${mode} data from Supabase.`);
  })();

  if (mode === 'shopify') {
    shopifyLoadPromise = nextLoadPromise.finally(() => {
      shopifyLoadPromise = null;
    });
    return shopifyLoadPromise;
  }

  loadPromise = nextLoadPromise.finally(() => {
    loadPromise = null;
  });
  return loadPromise;
};

const hydrateDbFromRemote = async (mode: DataMode): Promise<MockDatabase | null> => {
  if (!isSupabaseConfigured()) return null;

  try {
    if (mode === 'shopify') {
      const normalized = await loadNormalizedShopifyDb();
      if (normalized) {
        setMemoryDbForMode(mode, normalized);
        return normalized;
      }

      const preview = await fetchShopifyPreviewPayload();
      if (preview?.ok) {
        const factoryDb = await loadDb('factory').catch(() => null);
        const previewDb = enforceCanonicalBarcodeFormat(sanitizeDbConsistency(buildShopifySnapshotDb(preview, factoryDb)));
        setMemoryDbForMode(mode, previewDb);
        return previewDb;
      }
    }

    const remote = await loadRemoteDb(mode);
    if (!remote) return null;

    const base = normalizeDb(remote);
    const normalized = mode === 'factory' ? reconcileFactoryDb(base) : base;
    const standardized = enforceCanonicalBarcodeFormat(sanitizeDbConsistency(normalized));
    setMemoryDbForMode(mode, standardized);
    return standardized;
  } catch {
    return null;
  }
};

export const resetMockDatabase = async () => {
  const remote = await loadRemoteDb('factory');
  if (!remote) throw new Error('Unable to reset factory database from Supabase.');
  const standardized = enforceCanonicalBarcodeFormat(sanitizeDbConsistency(reconcileFactoryDb(normalizeDb(remote))));
  setMemoryDbForMode('factory', standardized);
  await persistRemoteDb('factory', standardized);
};

const mapShopifyFinancialStatusToPaymentType = (financialStatus: string | null | undefined): Order['paymentType'] => {
  const normalized = String(financialStatus || '').trim().toLowerCase().replace(/\s+/g, '_');
  if (['paid', 'partially_paid', 'authorized', 'refunded', 'partially_refunded'].includes(normalized)) return 'prepaid';
  return 'cod';
};

const mapShopifyFulfillmentStatusToOrderStatus = (
  fulfillmentStatus: string | null | undefined,
  cancelledAt?: string | null
): Order['status'] => {
  if (cancelledAt) return 'cancelled';

  const normalized = String(fulfillmentStatus || '').trim().toLowerCase().replace(/\s+/g, '_');
  if (normalized === 'fulfilled') return 'shipped';
  if (normalized === 'partially_fulfilled' || normalized === 'partial') return 'confirmed';
  if (normalized === 'delivered') return 'delivered';
  if (['cancelled', 'returned', 'return_to_sender', 'rto', 'failure'].includes(normalized)) return 'cancelled';
  return 'confirmed';
};

const toDatePlusDays = (value: string, days: number) => {
  const date = new Date(value || todayKey());
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
};

const dateDaysAgoKey = (days: number) => {
  const stamp = new Date();
  stamp.setDate(stamp.getDate() - days);
  return stamp.toISOString().slice(0, 10);
};

const isHttpUrl = (value: unknown) => /^https?:\/\//i.test(String(value || '').trim());

const normalizeOrderToken = (value: unknown) => String(value || '').trim().toUpperCase().replace(/\s+/g, '');

const normalizeOrderIdCandidate = (value: unknown) => {
  const token = normalizeOrderToken(value);
  if (!token) return '';
  if (/^O-\d+$/.test(token)) return token;
  if (/^#\d+$/.test(token)) return `O-${token.slice(1)}`;
  if (/^\d+$/.test(token)) return `O-${token}`;
  return token;
};

const normalizeOrderNumberCandidate = (value: unknown) => {
  const token = normalizeOrderToken(value);
  if (!token) return '';
  return token.replace(/^#/, '');
};

const findFactoryOrderMatch = (factoryDb: MockDatabase | null, orderId: string, orderNumber: string) => {
  if (!factoryDb) return undefined;

  const idCandidates = new Set<string>([
    normalizeOrderIdCandidate(orderId),
    normalizeOrderIdCandidate(orderNumber),
  ].filter(Boolean));
  const numberCandidates = new Set<string>([
    normalizeOrderNumberCandidate(orderId),
    normalizeOrderNumberCandidate(orderNumber),
  ].filter(Boolean));

  return factoryDb.orders.find((order) => {
    const normalizedOrderId = normalizeOrderIdCandidate(order.id);
    const normalizedOrderNumber = normalizeOrderNumberCandidate(order.orderNumber);
    return idCandidates.has(normalizedOrderId) || numberCandidates.has(normalizedOrderNumber);
  });
};

const getFactoryCustomerPatch = (factoryDb: MockDatabase | null, orderId: string, orderNumber: string) => {
  const matchedOrder = findFactoryOrderMatch(factoryDb, orderId, orderNumber);
  if (!matchedOrder || !factoryDb) return null;

  const orderItems = factoryDb.items.filter((item) => item.orderId === matchedOrder.id);
  const primaryItem = orderItems[0];

  return {
    customer: String(matchedOrder.customer || primaryItem?.customer || '').trim() || undefined,
    customerEmail: normalizeEmail(matchedOrder.customerEmail || primaryItem?.customerEmail) || undefined,
    phone: String(matchedOrder.phone || primaryItem?.customerPhone || '').trim() || undefined,
    address: String(matchedOrder.address || '').trim() || undefined,
    pincode: String(matchedOrder.pincode || '').trim() || undefined,
    shippingAddress1: String(matchedOrder.shippingAddress1 || '').trim() || undefined,
    shippingAddress2: String(matchedOrder.shippingAddress2 || '').trim() || undefined,
    shippingCity: String(matchedOrder.shippingCity || '').trim() || undefined,
    shippingProvince: String(matchedOrder.shippingProvince || '').trim() || undefined,
    shippingCountry: String(matchedOrder.shippingCountry || '').trim() || undefined,
    shippingPostalCode: String(matchedOrder.shippingPostalCode || '').trim() || undefined,
    itemCustomer: String(primaryItem?.customer || matchedOrder.customer || '').trim() || undefined,
    itemCustomerPhone: String(primaryItem?.customerPhone || matchedOrder.phone || '').trim() || undefined,
    itemCustomerEmail: normalizeEmail(primaryItem?.customerEmail || matchedOrder.customerEmail) || undefined,
  };
};

const getShopifyCustomerName = (order: any, fallbackIndex: number) => {
  if (!SHOPIFY_INCLUDE_CUSTOMER_DETAILS) {
    return `Shopify Order ${fallbackIndex + 1}`;
  }

  const candidate = String(
    order?.customer?.displayName ||
    order?.customer?.name ||
    [order?.customer?.firstName, order?.customer?.lastName].filter(Boolean).join(' ') ||
    order?.shippingAddress?.name ||
    [order?.shippingAddress?.firstName, order?.shippingAddress?.lastName].filter(Boolean).join(' ') ||
    order?.billingAddress?.name ||
    [order?.billingAddress?.firstName, order?.billingAddress?.lastName].filter(Boolean).join(' ') ||
    formatLabelFromEmail(order?.customer?.email) ||
    formatLabelFromEmail(order?.shippingAddress?.email) ||
    formatLabelFromEmail(order?.billingAddress?.email) ||
    formatLabelFromEmail(order?.email) ||
    order?.customer?.email ||
    order?.shippingAddress?.phone ||
    order?.billingAddress?.phone ||
    order?.phone ||
    order?.email ||
    order?.name ||
    ''
  ).trim();

  return candidate || `Shopify Order ${fallbackIndex + 1}`;
};

const getShopifyCustomerEmail = (order: any) => {
  if (!SHOPIFY_INCLUDE_CUSTOMER_DETAILS) {
    return undefined;
  }

  const email = String(
    order?.customer?.email ||
    order?.shippingAddress?.email ||
    order?.billingAddress?.email ||
    order?.email ||
    ''
  ).trim().toLowerCase();
  return email || undefined;
};

const getShopifyShippingAddress = (order: any) => {
  if (!SHOPIFY_INCLUDE_CUSTOMER_DETAILS) {
    return {
      shippingAddress1: undefined,
      shippingAddress2: undefined,
      shippingCity: undefined,
      shippingProvince: undefined,
      shippingCountry: undefined,
      shippingPostalCode: undefined,
    };
  }

  const shipping = order?.shippingAddress || {};
  const billing = order?.billingAddress || {};
  const source = shipping.address1 || shipping.address2 || shipping.city || shipping.province || shipping.country || shipping.zip
    ? shipping
    : billing;

  return {
    shippingAddress1: String(source?.address1 || '').trim() || undefined,
    shippingAddress2: String(source?.address2 || '').trim() || undefined,
    shippingCity: String(source?.city || '').trim() || undefined,
    shippingProvince: String(source?.province || '').trim() || undefined,
    shippingCountry: String(source?.country || '').trim() || undefined,
    shippingPostalCode: String(source?.zip || '').trim() || undefined,
  };
};

const buildShopifySnapshotSignature = (db: MockDatabase) => JSON.stringify({
  orders: (db.orders || []).map(order => ({
    id: order.id,
    orderNumber: order.orderNumber,
    customer: order.customer,
    customerEmail: order.customerEmail,
    phone: order.phone,
    address: order.address,
    pincode: order.pincode,
    shippingAddress1: order.shippingAddress1,
    shippingAddress2: order.shippingAddress2,
    shippingCity: order.shippingCity,
    shippingProvince: order.shippingProvince,
    shippingCountry: order.shippingCountry,
    shippingPostalCode: order.shippingPostalCode,
    orderValue: order.orderValue,
    paymentType: order.paymentType,
    status: order.status,
    priority: order.priority,
    totalItems: order.totalItems,
    createdAt: order.createdAt,
    dueDate: order.dueDate,
    shippingMethod: order.shippingMethod,
    sizeVerified: order.sizeVerified,
    awbNumber: order.awbNumber,
    items: (order.items || []).map(item => ({
      id: item.id,
      orderId: item.orderId,
      orderNumber: item.orderNumber,
      productName: item.productName,
      productImage: item.productImage,
      productImages: item.productImages,
      sku: item.sku,
      size: item.size,
      quantity: item.quantity,
      barcode: item.barcode,
      currentStage: item.currentStage,
      handworkRequired: item.handworkRequired,
      inventoryAvailable: item.inventoryAvailable,
      priority: item.priority,
      customer: item.customer,
      customerPhone: item.customerPhone,
      customerEmail: item.customerEmail,
      dueDate: item.dueDate,
      createdAt: item.createdAt,
    })).sort((a, b) => String(a.id).localeCompare(String(b.id))),
  })).sort((a, b) => String(a.id).localeCompare(String(b.id))),
  items: (db.items || []).map(item => ({
    id: item.id,
    orderId: item.orderId,
    orderNumber: item.orderNumber,
    productName: item.productName,
    productImage: item.productImage,
    productImages: item.productImages,
    sku: item.sku,
    size: item.size,
    quantity: item.quantity,
    barcode: item.barcode,
    currentStage: item.currentStage,
    handworkRequired: item.handworkRequired,
    inventoryAvailable: item.inventoryAvailable,
    priority: item.priority,
    customer: item.customer,
    customerPhone: item.customerPhone,
    dueDate: item.dueDate,
    createdAt: item.createdAt,
  })).sort((a, b) => String(a.id).localeCompare(String(b.id))),
  inventory: (db.inventory || []).map(entry => ({
    id: entry.id,
    sku: entry.sku,
    size: entry.size,
    quantity: entry.quantity,
    source: entry.source,
    warehouseLocation: entry.warehouseLocation,
  })).sort((a, b) => String(a.id).localeCompare(String(b.id))),
});

const buildShopifySnapshotDb = (payload: any, factoryDb: MockDatabase | null): MockDatabase => {
  const products = Array.isArray(payload?.products) ? payload.products : [];
  const orders = Array.isArray(payload?.orders) ? payload.orders : [];
  const dueDateCutoffKey = dateDaysAgoKey(SHOPIFY_DUE_DATE_MAX_AGE_DAYS);
  const productImagesBySku = new Map<string, string[]>();
  const productImagesByTitle = new Map<string, string[]>();

  products.forEach((product: any) => {
    const images = Array.isArray(product.images)
      ? product.images
        .map((image: any) => image?.url)
        .filter((url: unknown): url is string => isHttpUrl(url))
      : [];
    const uniqueImages = Array.from(new Set<string>(images));
    if (product.title && uniqueImages.length) {
      productImagesByTitle.set(String(product.title), uniqueImages);
    }
    (Array.isArray(product.variants) ? product.variants : []).forEach((variant: any) => {
      const variantSku = String(variant?.sku || '').trim();
      if (variantSku && uniqueImages.length) {
        productImagesBySku.set(variantSku, uniqueImages);
      }
    });
  });

  const resolveItemImages = (item: any) => {
    const directImages = [item.imageUrl, item.productImageUrl, item.variantImageUrl].filter((url) => isHttpUrl(url));
    if (directImages.length) return [...new Set(directImages)];
    const skuImages = productImagesBySku.get(String(item.sku || '').trim());
    if (skuImages?.length) return skuImages;
    const titleImages = productImagesByTitle.get(String(item.title || '').trim());
    if (titleImages?.length) return titleImages;
    return [];
  };

  const expandLineItems = (
    rawOrderId: string,
    orderName: string,
    orderCustomerName: string,
    orderNote: string,
    lineItems: any[],
    createdAt: string,
    createdAtIso: string,
    status: Order['status']
  ) => {
    const expanded: ManufacturingItem[] = [];

    lineItems.forEach((item: any, itemIndex: number) => {
      const quantity = Math.max(1, Number(item.quantity || 1));
      const itemImages = resolveItemImages(item);
      const itemNotes = Array.isArray(item.customAttributes)
        ? item.customAttributes
          .map((attribute: any) => {
            const key = String(attribute?.key || '').trim();
            const value = String(attribute?.value || '').trim();
            return key && value ? `${key}: ${value}` : value || key;
          })
          .filter(Boolean)
          .join(' | ')
        : '';
      for (let bundleIndex = 0; bundleIndex < quantity; bundleIndex += 1) {
        const orderId = /^\d+$/.test(rawOrderId) ? `O-${rawOrderId}` : rawOrderId;
        const itemId = `MI-SH-${orderId.replace(/^O-/, '')}-${itemIndex + 1}-${bundleIndex + 1}`;
        const canonicalBarcode = buildCanonicalBarcode(orderId, itemId);
        const upstreamBarcode = String(item.sku || item.barcode || '').trim();
        
        const defaultStage: ManufacturingItem['currentStage'] =
          status === 'shipped' ? 'shipped'
            : status === 'delivered' ? 'delivered'
              : status === 'cancelled' ? 'cancelled'
                : 'confirmed';

        expanded.push({
          id: itemId,
          orderId,
          orderNumber: String(orderName || orderId),
          customerNote: itemNotes || String(orderNote || '').trim() || undefined,
          adminNote: undefined,
          productName: String(item.title || 'Shopify Item'),
          productImage: itemImages[0],
          productImages: itemImages,
          measurementImage: undefined,
          sku: String(item.sku || item.variantSku || `${orderId}-${itemIndex + 1}`),
          size: String(item.variantTitle || item.size || 'N/A'),
          quantity: 1,
          bundleIndex: bundleIndex + 1,
          bundleCount: quantity,
          bundleLabel: quantity > 1 ? `${bundleIndex + 1}/${quantity}` : undefined,
          fabricConsumptionMeters: 1.5,
          barcode: canonicalBarcode || upstreamBarcode,
          legacyBarcodes: upstreamBarcode && normalizeUpperToken(upstreamBarcode) !== normalizeUpperToken(canonicalBarcode) ? [upstreamBarcode] : undefined,
          currentStage: defaultStage,
          handworkRequired: false,
          inventoryAvailable: false,
          assignedWorkerId: undefined,
          assignedWorkerName: undefined,
          priority: 'medium',
          customer: orderCustomerName,
          customerPhone: String(item.customerPhone || ''),
          dueDate: toDatePlusDays(createdAt, 7),
          createdAt,
          stageTimeline: [{ stage: defaultStage, startedAt: createdAtIso }],
          qcDecision: undefined,
          rejectionReason: undefined,
        } as ManufacturingItem);
      }
    });

    return expanded;
  };

  const shopifyOrders: Order[] = orders.map((order: any, index: number) => {
    const lineItems = Array.isArray(order.lineItems) ? order.lineItems : [];
    const rawOrderId = String(order.id || `shopify-order-${index + 1}`).replace(/^gid:\/\/shopify\/Order\//, '');
    const orderId = /^\d+$/.test(rawOrderId) ? `O-${rawOrderId}` : rawOrderId;
    const orderNumber = String(order.name || orderId);
    const createdAtIso = String(order.createdAt || new Date().toISOString());
    const createdAt = createdAtIso.slice(0, 10);
    const paymentType = mapShopifyFinancialStatusToPaymentType(order.financialStatus || order.displayFinancialStatus);
    const status = mapShopifyFulfillmentStatusToOrderStatus(
      order.fulfillmentStatus || order.displayFulfillmentStatus,
      order.cancelledAt,
    );
    const factoryPatch = getFactoryCustomerPatch(factoryDb, orderId, orderNumber);
    const customerName = factoryPatch?.customer || getShopifyCustomerName(order, index);
    const customerEmail = factoryPatch?.customerEmail || getShopifyCustomerEmail(order);
    const shippingAddress = {
      ...getShopifyShippingAddress(order),
      ...(factoryPatch
        ? {
          shippingAddress1: factoryPatch.shippingAddress1,
          shippingAddress2: factoryPatch.shippingAddress2,
          shippingCity: factoryPatch.shippingCity,
          shippingProvince: factoryPatch.shippingProvince,
          shippingCountry: factoryPatch.shippingCountry,
          shippingPostalCode: factoryPatch.shippingPostalCode,
        }
        : {}),
    };
    const shopifyCustomerPhone = SHOPIFY_INCLUDE_CUSTOMER_DETAILS
      ? String(order.customer?.phone || order.shippingAddress?.phone || order.billingAddress?.phone || order.phone || '').trim()
      : '';
    const items = expandLineItems(rawOrderId, orderNumber, customerName, String(order.note || '').trim(), lineItems, createdAt, createdAtIso, status).map(item => ({
      ...item,
      customer: factoryPatch?.itemCustomer || customerName,
      customerPhone: factoryPatch?.itemCustomerPhone || shopifyCustomerPhone || String(item.customerPhone || ''),
      customerEmail: factoryPatch?.itemCustomerEmail || customerEmail,
    }));

    return {
      id: orderId,
      orderNumber,
      customer: customerName,
      customerEmail,
      phone: factoryPatch?.phone || shopifyCustomerPhone || '',
      address: formatAddress(
        shippingAddress.shippingAddress1,
        shippingAddress.shippingAddress2,
        shippingAddress.shippingCity,
        shippingAddress.shippingProvince,
        shippingAddress.shippingPostalCode,
        shippingAddress.shippingCountry,
      ) || formatAddress(
        factoryPatch?.address,
        factoryPatch?.pincode,
      ) || formatAddress(
        SHOPIFY_INCLUDE_CUSTOMER_DETAILS ? order.billingAddress?.address1 : undefined,
        SHOPIFY_INCLUDE_CUSTOMER_DETAILS ? order.billingAddress?.address2 : undefined,
        SHOPIFY_INCLUDE_CUSTOMER_DETAILS ? order.billingAddress?.city : undefined,
        SHOPIFY_INCLUDE_CUSTOMER_DETAILS ? order.billingAddress?.province : undefined,
        SHOPIFY_INCLUDE_CUSTOMER_DETAILS ? order.billingAddress?.zip : undefined,
        SHOPIFY_INCLUDE_CUSTOMER_DETAILS ? order.billingAddress?.country : undefined,
      ),
      pincode: String(factoryPatch?.pincode || shippingAddress.shippingPostalCode || (SHOPIFY_INCLUDE_CUSTOMER_DETAILS ? order.shippingAddress?.zip : '') || ''),
      ...shippingAddress,
      orderValue: Number(order.totalPriceSet?.shopMoney?.amount || 0),
      paymentType,
      status,
      totalItems: items.reduce((sum: number, item: ManufacturingItem) => sum + Number(item.quantity || 0), 0) || items.length,
      createdAt,
      dueDate: toDatePlusDays(createdAt, 7),
      shippingMethod: 'Shopify',
      sizeVerified: false,
      items,
    } as Order;
  }).filter((order: Order) => {
    const dueDate = String(order.dueDate || order.createdAt || '').slice(0, 10);
    return !!dueDate && dueDate >= dueDateCutoffKey;
  });

  const shopifyItems = shopifyOrders.flatMap(order => order.items || []);
  const shopifyInventory: InventoryMatch[] = products.flatMap((product: any, index: number) => {
    const variants = Array.isArray(product.variants) ? product.variants : [];
    return variants.map((variant: any, variantIndex: number) => ({
      id: String(variant.id || `${product.id || 'shopify-product'}-${variantIndex + 1}`),
      sku: String(variant.sku || `${product.handle || 'shopify'}-${variantIndex + 1}`),
      size: String(variant.title || product.productType || 'N/A'),
      quantity: Number(variant.inventoryQuantity || 0),
      source: 'shopify',
      warehouseLocation: 'shopify-sync',
    })) as InventoryMatch[];
  });

  return {
    users: clone(factoryDb?.users || seedUsers),
    inventory: shopifyInventory,
    fabricInventory: clone(factoryDb?.fabricInventory || seedFabricInventory),
    productFabricRules: clone(factoryDb?.productFabricRules || []),
    items: shopifyItems,
    orders: shopifyOrders,
    notifications: [],
    otps: {},
  };
};

const preserveInternalShopifyState = (incoming: MockDatabase, existing: MockDatabase | null): MockDatabase => {
  if (!existing) return incoming;

  const mergedInventory = incoming.inventory.map((entry) => {
    const previousById = existing.inventory.find((candidate) => String(candidate.id) === String(entry.id));
    const previousBySkuSize = previousById
      || existing.inventory.find((candidate) => candidate.sku === entry.sku && candidate.size === entry.size);
    if (!previousBySkuSize) return entry;

    return {
      ...entry,
      quantity: Math.max(0, Math.min(Number(entry.quantity || 0), Number(previousBySkuSize.quantity || 0))),
    };
  });

  const mergedFabricInventory = incoming.fabricInventory.map((entry) => {
    const previous = existing.fabricInventory.find((candidate) => String(candidate.id) === String(entry.id));
    if (!previous) return entry;

    return {
      ...entry,
      stockMeters: Math.max(0, Math.min(Number(entry.stockMeters || 0), Number(previous.stockMeters || 0))),
      reservedMeters: Math.max(0, Math.min(Number(entry.reservedMeters || 0), Number(previous.reservedMeters || 0))),
    };
  });

  const existingItemsById = new Map(existing.items.map((item) => [String(item.id), item] as const));
  const existingItemsByPieceKey = new Map<string, ManufacturingItem[]>();
  existing.items.forEach((entry) => {
    const pieceKey = buildItemPieceKey(
      String(entry.orderId || ''),
      String(entry.sku || ''),
      String(entry.size || ''),
      '',
      extractBundleOrdinalFromItemId(String(entry.id || '')),
    );
    const bucket = existingItemsByPieceKey.get(pieceKey) || [];
    bucket.push(entry);
    existingItemsByPieceKey.set(pieceKey, bucket);
  });
  const existingOrdersById = new Map(existing.orders.map((order) => [String(order.id), order] as const));
  const dueDateCutoffKey = dateDaysAgoKey(SHOPIFY_DUE_DATE_MAX_AGE_DAYS);

  const mergedItems = incoming.items.map((item) => {
    const pieceKey = buildItemPieceKey(
      String(item.orderId || ''),
      String(item.sku || ''),
      String(item.size || ''),
      '',
      extractBundleOrdinalFromItemId(String(item.id || '')),
    );
    const previousByPiece = existingItemsByPieceKey.get(pieceKey) || [];
    const previous = existingItemsById.get(String(item.id)) || previousByPiece.shift();
    if (previousByPiece.length) existingItemsByPieceKey.set(pieceKey, previousByPiece);
    else existingItemsByPieceKey.delete(pieceKey);
    if (!previous) return item;

    const resolvedStage = (String(previous.currentStage || previous.workflowStatus || item.currentStage || item.workflowStatus || '').trim() || item.currentStage) as ManufacturingStage;

    return {
      ...item,
      customerNote: item.customerNote || previous.customerNote,
      adminNote: previous.adminNote || item.adminNote || previous.sharedInstructions || item.sharedInstructions,
      currentStage: resolvedStage,
      workflowStatus: resolvedStage,
      handworkRequired: previous.handworkRequired ?? item.handworkRequired,
      inventoryAvailable: previous.inventoryAvailable ?? item.inventoryAvailable,
      inventoryReviewed: previous.inventoryReviewed ?? item.inventoryReviewed,
      inventoryQuantityUsed: previous.inventoryQuantityUsed ?? item.inventoryQuantityUsed,
      inventorySource: previous.inventorySource ?? item.inventorySource,
      assignedWorkerId: previous.assignedWorkerId,
      assignedWorkerName: previous.assignedWorkerName,
      stageTimeline: Array.isArray(previous.stageTimeline) && previous.stageTimeline.length
        ? previous.stageTimeline
        : item.stageTimeline,
      qrQueueRemovedAt: previous.qrQueueRemovedAt ?? item.qrQueueRemovedAt,
      qcQueueRemovedAt: previous.qcQueueRemovedAt ?? item.qcQueueRemovedAt,
      qcDecision: previous.qcDecision ?? item.qcDecision,
      rejectionReason: previous.rejectionReason ?? item.rejectionReason,
    };
  });

  const mergedOrders = incoming.orders.map((order) => {
    const previous = existingOrdersById.get(String(order.id));
    const orderItems = mergedItems.filter((item) => String(item.orderId) === String(order.id));
    return {
      ...order,
      status: inferOrderStatusFromStages(orderItems.map((item) => String(item.currentStage || item.workflowStatus || '')), previous?.status || order.status),
      dueDate: previous?.dueDate || order.dueDate,
      customerNote: order.customerNote || previous?.customerNote,
      orderNotes: previous?.orderNotes || order.orderNotes,
      adminNote: previous?.adminNote || order.adminNote || previous?.orderNotes || order.orderNotes,
      awbNumber: previous?.awbNumber || order.awbNumber,
      sizeVerified: previous?.sizeVerified ?? order.sizeVerified,
      totalItems: orderItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0) || orderItems.length,
      items: orderItems,
    };
  }).filter((order) => {
    const dueDate = String(order.dueDate || order.createdAt || '').slice(0, 10);
    return !!dueDate && dueDate >= dueDateCutoffKey;
  });

  const mergedOrderIds = new Set(mergedOrders.map((order) => String(order.id || '')));
  const mergedItemsWithinWindow = mergedItems.filter((item) => mergedOrderIds.has(String(item.orderId || '')));

  const preservedOrders = existing.orders.filter((order) => {
    if (TERMINAL_STAGES.has(String(order.status || '').trim())) return false;
    const dueDate = String(order.dueDate || order.createdAt || '').slice(0, 10);
    return !!dueDate && dueDate >= dueDateCutoffKey;
  });
  const incomingOrderIds = new Set(mergedOrders.map((order) => String(order.id || '')));
  const missingPreservedOrders = preservedOrders.filter((order) => !incomingOrderIds.has(String(order.id || '')));
  const preservedOrderIds = new Set(missingPreservedOrders.map((order) => String(order.id || '')));
  const preservedItems = existing.items.filter((item) => preservedOrderIds.has(String(item.orderId || '')));

  return enforceCanonicalBarcodeFormat(sanitizeDbConsistency(normalizeDb({
    ...incoming,
    inventory: mergedInventory,
    fabricInventory: mergedFabricInventory,
    items: [...mergedItemsWithinWindow, ...preservedItems],
    orders: [...mergedOrders, ...missingPreservedOrders],
  })));
};

const syncFactoryUsersIntoShopify = async (factoryDb: MockDatabase) => {
  try {
    const existingShopify = shopifyMemoryDb || await loadDb('shopify').catch(() => null);
    if (!existingShopify) return;

    const nextShopify = normalizeDb({
      ...existingShopify,
      users: clone(factoryDb.users),
    } as MockDatabase);

    setMemoryDbForMode('shopify', nextShopify);
    await persist('shopify');
  } catch {
    // best-effort mirror from factory users to shopify cache users
  }
};

export const syncShopifyDatabase = async () => {
  const previewUrl = getShopifyPreviewUrl();
  if (previewUrl) {
    try {
      const factoryDb = null;
      const existingSnapshot = shopifyMemoryDb || await loadDb('shopify').catch(() => null);
      const syncUrl = new URL(previewUrl);
      if (!syncUrl.searchParams.get('productsFirst')) syncUrl.searchParams.set('productsFirst', '100');
      if (!syncUrl.searchParams.get('ordersFirst')) syncUrl.searchParams.set('ordersFirst', String(SHOPIFY_SYNC_MAX_ORDERS_FIRST));
      const requestedLookbackDays = Number.parseInt(
        String(syncUrl.searchParams.get('lookbackDays') || SHOPIFY_SYNC_DEFAULT_LOOKBACK_DAYS),
        10
      );
      const normalizedLookbackDays = Number.isFinite(requestedLookbackDays)
        ? Math.max(SHOPIFY_DUE_DATE_MAX_AGE_DAYS, Math.min(SHOPIFY_SYNC_MAX_LOOKBACK_DAYS, requestedLookbackDays))
        : SHOPIFY_SYNC_DEFAULT_LOOKBACK_DAYS;
      syncUrl.searchParams.set('lookbackDays', String(normalizedLookbackDays));
      if (!syncUrl.searchParams.get('excludeTerminal')) {
        syncUrl.searchParams.set('excludeTerminal', '1');
      }
      if (!syncUrl.searchParams.get('activeOnly')) {
        syncUrl.searchParams.set('activeOnly', '0');
      }
      if (!syncUrl.searchParams.get('includeCustomerDetails')) {
        syncUrl.searchParams.set('includeCustomerDetails', SHOPIFY_INCLUDE_CUSTOMER_DETAILS ? '1' : '0');
      }
      if (!syncUrl.searchParams.get('ensureFreshToken')) {
        syncUrl.searchParams.set('ensureFreshToken', '1');
      }
      syncUrl.searchParams.set('_ts', String(Date.now()));

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000);
      const response = await fetch(syncUrl.toString(), {
        signal: controller.signal,
        headers: buildShopifyPreviewHeaders(),
      });
      clearTimeout(timeoutId);

      if (!response.ok) {
        throw new Error(`Failed to load Shopify preview data (${response.status})`);
      }

      const preview = await response.json();
      if (!preview?.ok) {
        throw new Error(preview?.message || 'Shopify preview endpoint returned an error');
      }

      const incomingSnapshot = enforceCanonicalBarcodeFormat(
        sanitizeDbConsistency(buildShopifySnapshotDb(preview, factoryDb))
      );
      const mergedSnapshot = preserveInternalShopifyState(incomingSnapshot, existingSnapshot);

      const previousSignature = existingSnapshot ? buildShopifySnapshotSignature(existingSnapshot) : '';
      const nextSignature = buildShopifySnapshotSignature(mergedSnapshot);

      setMemoryDbForMode('shopify', mergedSnapshot);
      if (!existingSnapshot || previousSignature !== nextSignature) {
        await persist('shopify');
      }
      return mergedSnapshot;
    } catch {
      // fall back to cached Supabase snapshot when refresh is unavailable
    }
  }

  try {
    const existingSnapshot = shopifyMemoryDb || await loadDb('shopify');
    const normalizedExistingSnapshot = enforceCanonicalBarcodeFormat(sanitizeDbConsistency(normalizeDb(existingSnapshot)));
    setMemoryDbForMode('shopify', normalizedExistingSnapshot);
    return normalizedExistingSnapshot;
  } catch {
    throw new Error('Unable to load Shopify data from Supabase cache.');
  }
};

export const refreshActiveDatabase = async () => {
  const mode = getDataMode();
  if (mode === 'shopify') {
    await syncShopifyDatabase().catch(() => undefined);
    const remote = await hydrateDbFromRemote('shopify');
    if (remote) return remote;
  }

  return loadDb(mode);
};

const todayKey = () => new Date().toISOString().slice(0, 10);

const normalizeLookupToken = (value: string) => String(value || '').trim();

const getOrderByLookup = (db: MockDatabase, lookup: string) => {
  const token = normalizeLookupToken(lookup);
  if (!token) return undefined;

  const parsedPair = parseOrderItemLookup(token);
  const effectiveToken = parsedPair?.orderId || token;

  const normalized = effectiveToken.startsWith('#') ? effectiveToken.slice(1) : effectiveToken;
  const orderIdCandidate = /^\d+$/.test(normalized) ? `O-${normalized}` : effectiveToken;
  const normalizedOrderId = String(orderIdCandidate || '').toUpperCase();
  const normalizedOrderNumber = normalized.toUpperCase();

  return db.orders.find(order => {
    const id = String(order.id || '').toUpperCase();
    const orderNumber = String(order.orderNumber || '').replace(/^#/, '').toUpperCase();
    return id === normalizedOrderId || orderNumber === normalizedOrderNumber;
  });
};

const getOrderForItem = (db: MockDatabase, item: ManufacturingItem) => db.orders.find(order => order.id === item.orderId);

const getItemByIdOrBarcode = (db: MockDatabase, idOrBarcode: string) => {
  const token = normalizeLookupToken(idOrBarcode);
  if (!token) return undefined;

  const normalizedToken = normalizeUpperToken(token);
  const parsedPair = parseOrderItemLookup(token);

  if (parsedPair) {
    const matchedByPair = db.items.find(item =>
      normalizeUpperToken(item.orderId) === parsedPair.orderId
      && normalizeUpperToken(item.id) === parsedPair.itemId
    );
    if (matchedByPair) return matchedByPair;
  }

  return db.items.find((item) => {
    if (normalizeUpperToken(item.id) === normalizedToken) return true;
    return getItemBarcodeCandidates(item).includes(normalizedToken);
  });
};

const normalizeItem = (db: MockDatabase, item: ManufacturingItem): ManufacturingItem => {
  const order = getOrderForItem(db, item);
  return {
    ...item,
    inventoryReviewed: item.inventoryReviewed ?? hasSettledInventoryDecision(item),
    productImages: item.productImages || (item.productImage ? [item.productImage] : []),
    measurementImage: item.measurementImage,
    orderStatus: order?.status,
    orderPaymentType: order?.paymentType,
    orderPriority: order ? getOrderPriority(db, order) : item.orderPriority,
  };
};

const getOrderPriority = (db: MockDatabase, order: Order) => {
  const orderItems = db.items.filter(item => item.orderId === order.id);
  const priorities = orderItems.map(item => item.priority || 'low');
  return priorities.sort((a, b) => PRIORITY_SCORE[a] - PRIORITY_SCORE[b])[0] || 'low';
};

const normalizeOrder = (db: MockDatabase, order: Order): Order => ({
  ...order,
  priority: getOrderPriority(db, order),
  items: db.items.filter(item => item.orderId === order.id).map(item => normalizeItem(db, item)).sort(sortItemsByPriority),
});

const sortOrdersByPriority = (a: Order, b: Order) => {
  const aTime = Date.parse(String(a.createdAt || '')) || Date.parse(String(a.dueDate || '')) || 0;
  const bTime = Date.parse(String(b.createdAt || '')) || Date.parse(String(b.dueDate || '')) || 0;
  if (aTime !== bTime) return bTime - aTime;

  const ap = PRIORITY_SCORE[a.priority || 'low'];
  const bp = PRIORITY_SCORE[b.priority || 'low'];
  if (ap !== bp) return ap - bp;
  const apm = PAYMENT_SCORE[a.paymentType || 'prepaid'];
  const bpm = PAYMENT_SCORE[b.paymentType || 'prepaid'];
  if (apm !== bpm) return apm - bpm;
  return String(b.id || '').localeCompare(String(a.id || ''));
};

const sortItemsByPriority = (a: ManufacturingItem, b: ManufacturingItem) => {
  const ap = PRIORITY_SCORE[a.priority || 'low'];
  const bp = PRIORITY_SCORE[b.priority || 'low'];
  if (ap !== bp) return ap - bp;
  const apm = PAYMENT_SCORE[a.orderPaymentType || 'prepaid'];
  const bpm = PAYMENT_SCORE[b.orderPaymentType || 'prepaid'];
  if (apm !== bpm) return apm - bpm;
  return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
};

const getAssignableRoles = (item: ManufacturingItem) => {
  const map: Record<string, Array<User['role']>> = {
    readyForCutting: ['cutting'],
    inCutting: ['cutting'],
    readyForStitching: ['tailor'],
    inStitching: ['tailor'],
    readyForRework: ['tailor'],
    inRework: ['tailor'],
    readyForHandwork: ['handwork'],
    inHandwork: ['handwork'],
    readyForQc: ['qc'],
    readyForPackaging: ['packing'],
    inPackaging: ['packing'],
    readyForShipping: ['packing'],
    rework: ['tailor'],
  };
  return map[item.currentStage] || [];
};

const getAssignableRolesForStage = (stage: string): Array<User['role']> => {
  const map: Record<string, Array<User['role']>> = {
    readyForCutting: ['cutting'],
    inCutting: ['cutting'],
    readyForStitching: ['tailor'],
    inStitching: ['tailor'],
    readyForRework: ['tailor'],
    inRework: ['tailor'],
    readyForHandwork: ['handwork'],
    inHandwork: ['handwork'],
    readyForQc: ['qc'],
    readyForPackaging: ['packing'],
    inPackaging: ['packing'],
    readyForShipping: ['packing'],
    rework: ['tailor'],
  };
  return map[stage] || [];
};

const isWorkerRoleAllowed = (item: ManufacturingItem, role: string) => getAssignableRoles(item).includes(role as User['role']);

const hasValidScan = (config: AxiosRequestConfig, item: ManufacturingItem) => {
  const data = parseBody(config.data);
  const headers = config.headers as Record<string, string | undefined> | undefined;
  const actorRole = String(data.actorRole || headers?.['x-actor-role'] || '').trim();
  if (actorRole === 'admin' || actorRole === 'manager') return true;
  const barcode = normalizeUpperToken(String(data.scanBarcode || headers?.['x-scan-barcode'] || '').trim());
  if (!barcode) return false;
  return getItemBarcodeCandidates(item).includes(barcode);
};

const parseBody = (value: unknown) => {
  if (!value) return {};
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return {};
    }
  }
  return value as Record<string, any>;
};

const createResponse = <T,>(config: AxiosRequestConfig, status: number, data: T): AxiosResponse<T> => ({
  data,
  status,
  statusText: status >= 200 && status < 300 ? 'OK' : 'ERROR',
  headers: {},
  config: config as any,
});

const createError = (config: AxiosRequestConfig, status: number, message: string) => {
  const response = createResponse(config, status, { message } as any);
  return new AxiosError(message, String(status), config as any, undefined, response as any);
};

const countDelayedItems = (db: MockDatabase) => db.items.filter(item => {
  const overdue = new Date(item.dueDate) < new Date(todayKey());
  return overdue && ACTIVE_STAGES.has(item.currentStage) && item.currentStage !== 'shipped' && item.currentStage !== 'delivered';
}).length;

const calcWorkerPerformance = (db: MockDatabase, worker: User) => {
  const workerItems = db.items.filter(item => item.assignedWorkerId === worker.id || item.stageTimeline.some(stage => stage.workerId === worker.id));
  const completedItems = workerItems.filter(item => ['readyForShipping', 'shipped', 'delivered'].includes(item.currentStage)).length;
  const delayedItems = workerItems.filter(item => new Date(item.dueDate) < new Date(todayKey()) && !['shipped', 'delivered'].includes(item.currentStage)).length;
  const leadHours = workerItems
    .map(item => {
      const first = item.stageTimeline.find(stage => stage.workerId === worker.id && stage.startedAt);
      const last = [...item.stageTimeline].reverse().find(stage => stage.workerId === worker.id && (stage.completedAt || stage.startedAt));
      if (!first || !last) return 0;
      const startStamp = first.startedAt ?? first.completedAt ?? todayKey();
      const endStamp = last.completedAt ?? last.startedAt ?? startStamp;
      return (new Date(endStamp).getTime() - new Date(startStamp).getTime()) / (1000 * 60 * 60);
    })
    .filter(Boolean);
  const avgLead = leadHours.length ? Math.round((leadHours.reduce((a, b) => a + b, 0) / leadHours.length) * 10) / 10 : 0;
  return {
    workerId: worker.id,
    workerName: worker.name,
    role: worker.role,
    activeItems: db.items.filter(item => item.assignedWorkerId === worker.id).length,
    completedItems,
    delayedItems,
    onTimeItems: Math.max(completedItems - delayedItems, 0),
    averageLeadHours: avgLead,
  };
};

const getWorkerRows = (db: MockDatabase): Worker[] => db.users.filter(user => user.role !== 'admin').map(user => {
  const dailySeries = buildWorkerDailySeries(db, user, 7);
  const earningsWeek = dailySeries.reduce((total, row) => total + row.earnings, 0);
  const performance = calcWorkerPerformance(db, user);
  const productivityBase = performance.completedItems + performance.delayedItems;
  const productivityScore = productivityBase ? Math.round((performance.completedItems / productivityBase) * 100) : 0;

  return {
    ...user,
    activeItems: db.items.filter(item => isWorkerBusyWithItem(user, item)).length,
    completedToday: db.items.filter(item => item.stageTimeline.some(stage => stage.workerId === user.id && stage.completedAt && isSameDay(stage.completedAt))).length,
    earningsToday: getWorkerEarningsToday(db, user),
    earningsWeek,
    productivityScore,
    totalCompleted: performance.completedItems,
    averageLeadHours: performance.averageLeadHours,
    dailySeries,
  };
});

const buildStats = (db: MockDatabase): FactoryStats => {
  const completedItems = db.items.filter(item => ['readyForShipping', 'shipped', 'delivered'].includes(item.currentStage)).length;
  const delayedOrders = db.orders.filter(order => order.status !== 'cancelled' && new Date(order.dueDate) < new Date(todayKey())).length;
  const delayedItems = countDelayedItems(db);
  const qcDecisions = db.items.filter(item => item.qcDecision);
  const workerPerformance = db.users.filter(user => user.role !== 'admin').map(user => calcWorkerPerformance(db, user));
  const productivityFor = (role: User['role']) => {
    const rows = workerPerformance.filter(row => row.role === role);
    if (!rows.length) return 0;
    const completed = rows.reduce((total, row) => total + row.completedItems, 0);
    const delayed = rows.reduce((total, row) => total + row.delayedItems, 0);
    const base = completed + delayed;
    return base ? Math.max(0, Math.min(100, Math.round((completed / base) * 100))) : 0;
  };
  return {
    totalOrders: db.orders.filter(order => order.status !== 'cancelled').length,
    totalItems: db.items.length,
    dailyOrders: db.orders.filter(order => isSameDay(order.createdAt) && order.status !== 'cancelled').length,
    ordersInProduction: db.orders.filter(order => !['cancelled', 'delivered', 'shipped'].includes(order.status)).length,
    dailyEarnings: db.users.filter(user => user.role !== 'admin').reduce((total, worker) => total + getWorkerEarningsToday(db, worker), 0),
    urgent: db.items.filter(item => item.priority === 'urgent').length,
    bottlenecks: db.items.filter(item => ['readyForRework', 'inRework', 'rework'].includes(item.currentStage)).length,
    inCutting: db.items.filter(item => item.currentStage === 'inCutting').length,
    readyForCutting: db.items.filter(item => item.currentStage === 'readyForCutting').length,
    inStitching: db.items.filter(item => item.currentStage === 'inStitching').length,
    readyForStitching: db.items.filter(item => item.currentStage === 'readyForStitching').length,
    readyForRework: db.items.filter(item => item.currentStage === 'readyForRework').length,
    inRework: db.items.filter(item => item.currentStage === 'inRework').length,
    readyForHandwork: db.items.filter(item => item.currentStage === 'readyForHandwork').length,
    readyForQc: db.items.filter(item => item.currentStage === 'readyForQc').length,
    rework: db.items.filter(item => item.currentStage === 'rework').length,
    readyForPackaging: db.items.filter(item => item.currentStage === 'readyForPackaging').length,
    readyForShipping: db.items.filter(item => item.currentStage === 'readyForShipping').length,
    workers: db.users.filter(user => user.role !== 'admin').length,
    delayedOrders,
    delayedItems,
    qcRejectionRate: qcDecisions.length ? Math.round((qcDecisions.filter(item => !item.qcDecision?.approved).length / qcDecisions.length) * 100) : 0,
    tailorProductivity: productivityFor('tailor'),
    handworkProductivity: productivityFor('handwork'),
    packingProductivity: productivityFor('packing'),
    inventoryUsage: db.inventory.length ? Math.round((db.inventory.filter(item => item.quantity > 0).length / db.inventory.length) * 100) : 0,
    fabricLowStockCount: getFabricLowStockCount(db),
    completedOrders: db.orders.filter(order => ['shipped', 'delivered'].includes(order.status)).length,
    completedItems,
    workerPerformance,
  };
};

const applyOrderConfirm = (db: MockDatabase, orderId: string) => {
  const order = db.orders.find(entry => entry.id === orderId);
  if (!order) throw new Error('Order not found');
  order.status = 'confirmed';
  db.items.filter(item => item.orderId === order.id).forEach(item => {
    if (item.inventoryReviewed) {
      setItemStage(item, item.inventoryAvailable ? 'readyForQc' : 'readyForCutting');
    } else {
      setItemStage(item, 'confirmed');
    }
  });
  syncOrderStatusFromItems(db, order.id);
  return order;
};

const applyOrderShipLabel = (db: MockDatabase, orderLookup: string, body: Record<string, any>) => {
  const order = getOrderByLookup(db, orderLookup);
  if (!order) throw new Error('Order not found');
  if (order.status === 'cancelled') throw new Error('Cancelled order cannot be shipped.');

  const items = db.items.filter(item => item.orderId === order.id && item.currentStage !== 'cancelled');
  if (!items.length) throw new Error('No shippable items found for this order.');

  const now = new Date().toISOString();
  const shippingMethod = String(body.shippingMethod || order.shippingMethod || 'Shiprocket').trim() || 'Shiprocket';
  const awbSeed = String(Math.floor(10000 + Math.random() * 90000));
  const awb = String(body.awbNumber || '').trim() || `${shippingMethod.slice(0, 2).toUpperCase()}-${awbSeed}`;

  items.forEach(item => {
    if (item.currentStage === 'delivered' || item.currentStage === 'shipped') return;

    if (item.currentStage === 'readyForPackaging' || item.currentStage === 'inPackaging') {
      item.stageTimeline.push({ stage: 'readyForShipping', completedAt: now, workerId: body.workerId, workerName: body.workerName });
      setItemStage(item, 'readyForShipping');
    }

    if (item.currentStage === 'readyForShipping') {
      item.stageTimeline.push({ stage: 'shipped', completedAt: now, workerId: body.workerId, workerName: body.workerName });
      setItemStage(item, 'shipped');
    }
  });

  order.shippingMethod = shippingMethod;
  order.awbNumber = awb;
  syncOrderStatusFromItems(db, order.id);

  return order;
};

const applyOrderDeliver = (db: MockDatabase, orderLookup: string, body: Record<string, any>) => {
  const order = getOrderByLookup(db, orderLookup);
  if (!order) throw new Error('Order not found');
  if (order.status === 'cancelled') throw new Error('Cancelled order cannot be delivered.');

  const now = new Date().toISOString();
  db.items
    .filter(item => item.orderId === order.id && item.currentStage !== 'cancelled')
    .forEach(item => {
      if (item.currentStage === 'delivered') return;
      item.stageTimeline.push({ stage: 'delivered', completedAt: now, workerId: body.workerId, workerName: body.workerName });
      setItemStage(item, 'delivered');
    });

  syncOrderStatusFromItems(db, order.id);
  return order;
};

const applyTransition = (db: MockDatabase, config: AxiosRequestConfig, itemId: string, body: Record<string, any>) => {
  const item = getItemByIdOrBarcode(db, itemId);
  if (!item) throw new Error('Item not found');
  const order = getOrderForItem(db, item);
  const orderTerminal = ['shipped', 'delivered', 'cancelled'].includes(String(order?.status || '').trim());
  if (isTerminalStage(item.currentStage) && orderTerminal) throw createError(config, 409, 'Terminal-stage item cannot be moved.');
  const currentStage = String(item.currentStage || '').trim();
  const needsInventoryDecision = INVENTORY_DECISION_REQUIRED_STAGES.has(currentStage);
  const inventoryDecisionSettled = hasSettledInventoryDecision(item);
  if (!inventoryDecisionSettled && needsInventoryDecision) {
    throw createError(config, 409, 'Decide inventory first before stage or assignment updates.');
  }
  if (!inventoryDecisionSettled && !needsInventoryDecision) {
    item.inventoryReviewed = true;
    item.inventoryAvailable = item.inventoryAvailable ?? false;
    item.inventoryQuantityUsed = item.inventoryQuantityUsed ?? 0;
  }
  if (order && order.status === 'pendingConfirmation') throw createError(config, 409, 'Order must be confirmed before workflow actions.');
  if (!hasValidScan(config, item)) throw createError(config, 403, 'Scan the item QR before starting work.');

  const headers = config.headers as Record<string, string | undefined> | undefined;
  const actorRole = String(body.actorRole || headers?.['x-actor-role'] || '').trim();
  const isPrivilegedActor = actorRole === 'admin' || actorRole === 'manager';
  const nextStage = String(body.nextStage || '').trim();
  const actorWorkerId = Number(body.workerId || 0);
  const previousStage = item.currentStage;
  const previousRoles = getAssignableRolesForStage(previousStage);

  if (!nextStage) throw createError(config, 400, 'nextStage is required.');

  const requiresWorker = new Set(['inCutting', 'inStitching', 'inHandwork', 'inRework', 'rework', 'inPackaging']).has(nextStage);
  const allowedRolesForNextStage = getAssignableRolesForStage(nextStage);
  const requestedWorkerId = Number(body.workerId || 0);

  if (nextStage.startsWith('readyFor') && requestedWorkerId) {
    throw createError(config, 409, `Worker cannot be selected in ${nextStage}. Move to an in-stage first.`);
  }

  if (requiresWorker) {
    const fallbackWorkerId = Number(item.assignedWorkerId || 0);
    const resolvedWorkerId = requestedWorkerId || fallbackWorkerId;
    if (!resolvedWorkerId) {
      throw createError(config, 409, `Selecting a ${allowedRolesForNextStage[0] || 'worker'} is required for ${nextStage}.`);
    }

    const workerRecord = db.users.find(entry => entry.id === resolvedWorkerId);
    if (!workerRecord) throw createError(config, 404, 'Worker not found');
    if (allowedRolesForNextStage.length && !allowedRolesForNextStage.includes(workerRecord.role as User['role'])) {
      throw createError(config, 409, `Only ${allowedRolesForNextStage.join('/')} workers can be assigned in ${nextStage}.`);
    }

    body.workerId = resolvedWorkerId;
    body.workerName = body.workerName || workerRecord.name;
  }

  if (body.workerId && actorRole && !isPrivilegedActor && !isWorkerRoleAllowed(item, actorRole)) {
    throw createError(config, 409, 'Your role cannot take this item at the current stage.');
  }

  if (!isPrivilegedActor && item.assignedWorkerId && item.assignedWorkerId !== actorWorkerId) {
    throw createError(config, 409, 'This item is assigned to another worker.');
  }

  if (item.handworkRequired && item.currentStage === 'inStitching' && nextStage === 'readyForQc') {
    throw createError(config, 409, 'This item requires handwork before QC. Route it to handwork first.');
  }

  if (item.assignedWorkerId && body.workerId && item.assignedWorkerId !== body.workerId && item.currentStage !== 'readyForQc') {
    throw createError(config, 409, 'Item is already assigned to another worker. Unassign it first.');
  }

  if (body.workerId) {
    const workerId = Number(body.workerId);
    const workerRecord = db.users.find(entry => entry.id === workerId);
    const activeAssignment = workerRecord ? db.items.find(entry => entry.id !== item.id && isWorkerBusyWithItem(workerRecord, entry)) : undefined;
    if (activeAssignment) {
      throw createError(config, 409, 'Worker already has an active item assigned. Unassign it before assigning another.');
    }
  }

  const now = new Date().toISOString();
  if (nextStage.startsWith('in')) {
    item.stageTimeline.push({ stage: nextStage as any, startedAt: now, workerId: body.workerId, workerName: body.workerName });
  } else if (item.currentStage.startsWith('in') && nextStage.startsWith('ready')) {
    const currentTimeline = item.stageTimeline.find(stage => stage.stage === item.currentStage);
    if (currentTimeline) currentTimeline.completedAt = now;
  }

  if (nextStage === 'inCutting') {
    const alreadyDeductedForCutting = item.stageTimeline.some(stage => stage.stage === 'inCutting' && !!stage.completedAt);
    if (!alreadyDeductedForCutting) {
      deductFabricForCutting(db, item);
    }
  }

  setItemStage(item, nextStage as ManufacturingItem['currentStage']);
  const nextRoles = getAssignableRolesForStage(nextStage);
  const handoffAcrossRoles =
    previousRoles.length > 0
    && nextRoles.length > 0
    && !previousRoles.some((role) => nextRoles.includes(role));
  if (!shouldKeepAssignmentForStage(nextStage) || (handoffAcrossRoles && !nextStage.startsWith('in'))) {
    item.assignedWorkerId = undefined;
    item.assignedWorkerName = undefined;
  }
  if (body.workerId && shouldKeepAssignmentForStage(nextStage) && (!handoffAcrossRoles || nextStage.startsWith('in'))) {
    item.assignedWorkerId = body.workerId;
    item.assignedWorkerName = body.workerName;
  }

  if (order) syncOrderStatusFromItems(db, order.id);
  return item;
};

const applyQc = (db: MockDatabase, config: AxiosRequestConfig, itemId: string, body: Record<string, any>) => {
  const item = getItemByIdOrBarcode(db, itemId);
  if (!item) throw new Error('Item not found');
  if (isTerminalStage(item.currentStage)) throw createError(config, 409, 'Terminal-stage item cannot be QC processed.');
  if (item.currentStage !== 'readyForQc') throw createError(config, 409, 'QC can only be performed from the ready-for-QC stage.');
  if (!hasValidScan(config, item)) throw createError(config, 403, 'Scan the item QR before QC.');
  const approved = !!body.approved;
  const trimmedReason = String(body.rejectionReason || '').trim();
  if (!approved && !trimmedReason) throw createError(config, 400, 'Rejection reason is required when rejecting during QC.');
  item.qcDecision = {
    approved,
    rejectionReason: approved ? undefined : trimmedReason,
    inspectedAt: new Date().toISOString(),
    inspectorId: body.inspectorId || undefined,
  };
  item.rejectionReason = approved ? undefined : trimmedReason;
  setItemStage(item, approved ? 'readyForPackaging' : 'readyForRework');
  item.assignedWorkerId = undefined;
  item.assignedWorkerName = undefined;
  item.stageTimeline.push({
    stage: 'readyForQc',
    completedAt: item.qcDecision.inspectedAt,
    workerId: body.inspectorId,
    workerName: db.users.find(user => user.id === Number(body.inspectorId))?.name,
  });
  item.stageTimeline.push({
    stage: item.currentStage,
    startedAt: item.qcDecision.inspectedAt,
  });
  const order = getOrderForItem(db, item);
  if (order) syncOrderStatusFromItems(db, order.id);
  return item;
};

const applyQueueRemoval = (db: MockDatabase, itemId: string, queue: 'qr' | 'qc') => {
  const item = getItemByIdOrBarcode(db, itemId);
  if (!item) throw new Error('Item not found');
  const removedAt = new Date().toISOString();
  if (queue === 'qr') {
    item.qrQueueRemovedAt = removedAt;
  } else {
    item.qcQueueRemovedAt = removedAt;
  }
  return item;
};

const applyInventoryDecision = (db: MockDatabase, config: AxiosRequestConfig, itemId: string, body: Record<string, any>) => {
  const item = getItemByIdOrBarcode(db, itemId);
  if (!item) throw new Error('Item not found');
  const order = getOrderForItem(db, item);
  const headers = config.headers as Record<string, string | undefined> | undefined;
  const actorRole = String(body.actorRole || headers?.['x-actor-role'] || '').trim();
  if (!['admin', 'manager'].includes(actorRole) && !hasValidScan(config, item)) {
    throw createError(config, 403, 'Scan the item QR before making an inventory decision.');
  }
  const useInventory = !!body.useInventory;
  const totalQuantity = Math.max(1, Math.floor(Number(item.quantity || 1)));

  item.inventoryAvailable = useInventory;
  item.inventoryReviewed = true;
  item.inventorySource = useInventory ? 'readyStock' : undefined;

  if (!useInventory) {
    item.inventoryQuantityUsed = 0;
    if (order?.status !== 'pendingConfirmation') {
      setItemStage(item, 'readyForCutting');
    }
  } else {
    const preferredInventory = body.inventoryId
      ? db.inventory.find(entry => entry.id === body.inventoryId)
      : undefined;
    const fallbackInventory = db.inventory.find(entry => entry.sku === item.sku && normalizeSizeToken(entry.size) === normalizeSizeToken(item.size) && entry.quantity > 0);
    const invItem = preferredInventory && Number(preferredInventory.quantity || 0) > 0
      ? preferredInventory
      : fallbackInventory;

    if (!invItem || Number(invItem.quantity || 0) <= 0) {
      throw createError(config, 409, 'No matching inventory is available for this SKU/size.');
    }

    const availableQuantity = Math.max(0, Math.floor(Number(invItem.quantity || 0)));
    const requestedQuantity = Math.max(1, Math.floor(Number(body.inventoryQuantityUsed || body.quantityUsed || totalQuantity)));
    const usedQuantity = Math.min(totalQuantity, availableQuantity, requestedQuantity);
    if (usedQuantity <= 0) {
      throw createError(config, 409, 'Requested inventory quantity is unavailable.');
    }

    invItem.quantity = Math.max(0, availableQuantity - usedQuantity);

    const original = {
      ...item,
      stageTimeline: Array.isArray(item.stageTimeline) ? [...item.stageTimeline] : [],
    };

    item.quantity = usedQuantity;
    item.inventoryQuantityUsed = usedQuantity;
    item.inventorySource = invItem.source || 'readyStock';

    if (order?.status !== 'pendingConfirmation') {
      setItemStage(item, 'readyForQc');
    }

    const remainingQuantity = totalQuantity - usedQuantity;
    if (remainingQuantity > 0 && order?.status !== 'pendingConfirmation') {
      const baseId = String(original.id || 'ITEM');
      let splitIndex = 1;
      let splitId = `${baseId}-S${splitIndex}`;
      while (db.items.some(entry => entry.id === splitId)) {
        splitIndex += 1;
        splitId = `${baseId}-S${splitIndex}`;
      }

      const baseBarcode = String(original.barcode || splitId);
      let barcodeIndex = 1;
      let splitBarcode = `${baseBarcode}-S${barcodeIndex}`;
      while (db.items.some(entry => entry.barcode === splitBarcode)) {
        barcodeIndex += 1;
        splitBarcode = `${baseBarcode}-S${barcodeIndex}`;
      }

      db.items.push({
        ...original,
        id: splitId,
        barcode: splitBarcode,
        quantity: remainingQuantity,
        inventoryAvailable: false,
        inventoryReviewed: true,
        inventoryQuantityUsed: 0,
        inventorySource: undefined,
        assignedWorkerId: undefined,
        assignedWorkerName: undefined,
        qcDecision: undefined,
        rejectionReason: undefined,
        currentStage: 'readyForCutting',
        workflowStatus: 'readyForCutting',
        stageTimeline: [
          ...original.stageTimeline,
          {
            stage: 'readyForCutting',
            startedAt: new Date().toISOString(),
          },
        ],
      });
    }
  }

  if (order) {
    syncOrderStatusFromItems(db, order.id);
  }

  return item;
};

const applyAssignment = (db: MockDatabase, config: AxiosRequestConfig, itemId: string, body: Record<string, any>) => {
  const item = getItemByIdOrBarcode(db, itemId);
  if (!item) throw new Error('Item not found');
  const order = getOrderForItem(db, item);
  const orderTerminal = ['shipped', 'delivered', 'cancelled'].includes(String(order?.status || '').trim());
  if (isTerminalStage(item.currentStage) && orderTerminal) throw createError(config, 409, 'Cannot assign workers to terminal-stage items.');
  const currentStage = String(item.currentStage || '').trim();
  const needsInventoryDecision = INVENTORY_DECISION_REQUIRED_STAGES.has(currentStage);
  const inventoryDecisionSettled = hasSettledInventoryDecision(item);
  if (!inventoryDecisionSettled && needsInventoryDecision) throw createError(config, 409, 'Decide inventory first before assignment.');
  if (!inventoryDecisionSettled && !needsInventoryDecision) {
    item.inventoryReviewed = true;
    item.inventoryAvailable = item.inventoryAvailable ?? false;
    item.inventoryQuantityUsed = item.inventoryQuantityUsed ?? 0;
  }
  if (order && order.status === 'pendingConfirmation') throw createError(config, 409, 'Order must be confirmed before assignment.');
  if (!hasValidScan(config, item)) throw createError(config, 403, 'Scan the item QR before assignment.');
  if (!shouldKeepAssignmentForStage(item.currentStage)) {
    item.assignedWorkerId = undefined;
    item.assignedWorkerName = undefined;
    return item;
  }
  const headers = config.headers as Record<string, string | undefined> | undefined;
  const actorRole = String(body.actorRole || headers?.['x-actor-role'] || '').trim();
  const worker = db.users.find(entry => entry.id === Number(body.workerId));
  if (!worker) throw createError(config, 404, 'Worker not found');
  if (worker.role === 'admin' || worker.role === 'manager') throw createError(config, 409, 'Only production workers can be assigned to items.');
  if (!['admin', 'manager'].includes(actorRole) && !isWorkerRoleAllowed(item, worker.role)) throw createError(config, 409, 'That worker cannot be assigned at the current stage.');
  if (item.assignedWorkerId && item.assignedWorkerId !== body.workerId) throw createError(config, 409, 'Item is assigned to another worker. Unassign first.');
  const activeAssignment = db.items.find(entry => entry.id !== item.id && isWorkerBusyWithItem(worker, entry));
  if (activeAssignment) throw createError(config, 409, 'Worker already has an active item assigned. Unassign it before assigning another.');
  item.assignedWorkerId = body.workerId || undefined;
  item.assignedWorkerName = body.workerName || undefined;
  return item;
};

const applyUnassign = (db: MockDatabase, config: AxiosRequestConfig, itemId: string) => {
  const item = getItemByIdOrBarcode(db, itemId);
  if (!item) throw new Error('Item not found');
  const order = getOrderForItem(db, item);
  const orderTerminal = ['shipped', 'delivered', 'cancelled'].includes(String(order?.status || '').trim());
  if (isTerminalStage(item.currentStage) && orderTerminal) throw createError(config, 409, 'Terminal-stage item cannot be unassigned.');
  if (order && order.status === 'pendingConfirmation') throw createError(config, 409, 'Order must be confirmed before assignment changes.');
  if (!hasValidScan(config, item)) throw createError(config, 403, 'Scan the item QR before unassigning.');
  item.assignedWorkerId = undefined;
  item.assignedWorkerName = undefined;
  return item;
};

const applyItemUpdate = (db: MockDatabase, config: AxiosRequestConfig, itemId: string, body: Record<string, any>) => {
  const item = getItemByIdOrBarcode(db, itemId);
  if (!item) throw createError(config, 404, 'Item not found');

  if (body.size !== undefined) {
    const nextSize = String(body.size || '').trim();
    if (nextSize) item.size = nextSize;
  }
  if (body.productName !== undefined) {
    const nextName = String(body.productName || '').trim();
    if (nextName) item.productName = nextName;
  }
  if (body.customerPhone !== undefined) {
    item.customerPhone = String(body.customerPhone || '').trim() || undefined;
  }
  if (body.sharedInstructions !== undefined) {
    const nextNote = String(body.sharedInstructions || '').trim() || undefined;
    item.sharedInstructions = nextNote;
    item.adminNote = nextNote;
  }
  if (body.priority !== undefined && ['urgent', 'high', 'medium', 'low'].includes(String(body.priority))) {
    item.priority = String(body.priority) as ManufacturingItem['priority'];
  }

  return item;
};

const parseUrl = (config: AxiosRequestConfig) => {
  const raw = String(config.url || '');
  const url = new URL(raw, 'http://mock.local');
  const params = config.params;

  if (params instanceof URLSearchParams) {
    params.forEach((value, key) => {
      url.searchParams.set(key, String(value));
    });
    return url;
  }

  if (params && typeof params === 'object') {
    Object.entries(params as Record<string, unknown>).forEach(([key, value]) => {
      if (value === undefined || value === null) return;

      if (Array.isArray(value)) {
        url.searchParams.delete(key);
        value.forEach((entry) => {
          if (entry === undefined || entry === null) return;
          url.searchParams.append(key, String(entry));
        });
        return;
      }

      url.searchParams.set(key, String(value));
    });
  }

  return url;
};

const getPathParts = (pathname: string) => pathname
  .split('/')
  .filter(Boolean)
  .map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part;
    }
  });

const handleGet = async (db: MockDatabase, pathname: string, url: URL, config: AxiosRequestConfig) => {
  const parts = getPathParts(pathname);
  if (pathname === '/stats') return createResponse(config, 200, buildStats(db));
  if (pathname === '/orders') {
    const search = String(url.searchParams.get('search') || '').trim();
    const offset = Math.max(0, Number.parseInt(String(url.searchParams.get('offset') || '0'), 10) || 0);
    const limitParam = Number.parseInt(String(url.searchParams.get('limit') || ''), 10);
    const limit = Number.isFinite(limitParam) && limitParam > 0 ? limitParam : null;
    let orders = db.orders.map(order => normalizeOrder(db, order)).sort(sortOrdersByPriority);
    if (search) {
      const token = search.toLowerCase();
      const matches = orders.filter((order) => {
        const row = [order.id, order.orderNumber, order.customer, order.phone, order.customerEmail, order.address, order.pincode]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return row.includes(token);
      });

      if (matches.length > 0) {
        return createResponse(config, 200, matches);
      }

      const preview = await fetchShopifyPreviewPayload({ search });
      if (preview?.ok) {
        const factoryDb = null;
        const previewDb = enforceCanonicalBarcodeFormat(sanitizeDbConsistency(buildShopifySnapshotDb(preview, factoryDb)));
        orders = previewDb.orders
          .map(order => normalizeOrder(previewDb, order))
          .filter((order) => {
            const token = normalizeOrderToken(search).replace(/^#/, '');
            return [order.id, order.orderNumber, order.customer, order.phone, order.customerEmail, order.address, order.pincode]
              .filter(Boolean)
              .some((value) => String(value).toLowerCase().includes(token.toLowerCase()));
          })
          .sort(sortOrdersByPriority);
      }
    }
    const pagedOrders = limit ? orders.slice(offset, offset + limit) : orders;
    return createResponse(config, 200, pagedOrders);
  }
  if (pathname === '/inventory/all') return createResponse(config, 200, db.inventory);
  if (pathname === '/fabric') return createResponse(config, 200, db.fabricInventory);
  if (pathname === '/fabric/config') return createResponse(config, 200, db.productFabricRules || []);
  if (pathname === '/notifications') return createResponse(config, 200, db.notifications);
  if (pathname === '/workers') return createResponse(config, 200, getWorkerRows(db));
  if (pathname === '/inventory') {
    const sku = url.searchParams.get('sku');
    const size = url.searchParams.get('size');
    let result = db.inventory;
    if (sku) result = result.filter(entry => entry.sku === sku);
    if (size) result = result.filter(entry => entry.size === size);
    return createResponse(config, 200, result);
  }
  if (pathname === '/items') {
    const offset = Math.max(0, Number.parseInt(String(url.searchParams.get('offset') || '0'), 10) || 0);
    const limitParam = Number.parseInt(String(url.searchParams.get('limit') || ''), 10);
    const limit = Number.isFinite(limitParam) && limitParam > 0 ? limitParam : null;
    const stage = url.searchParams.get('stage');
    const assignedTo = url.searchParams.get('assignedTo');
    const orderId = url.searchParams.get('orderId');
    const barcode = url.searchParams.get('barcode');
    let result = db.items;
    if (stage) result = result.filter(item => getEffectiveStage(item) === stage);
    if (assignedTo) result = result.filter(item => String(item.assignedWorkerId) === assignedTo);
    if (orderId) {
      const order = getOrderByLookup(db, orderId);
      result = order ? result.filter(item => item.orderId === order.id) : [];
    }
    if (barcode) {
      const token = normalizeUpperToken(barcode);
      result = result.filter(item => getItemBarcodeCandidates(item).includes(token));
    }
    const sortedItems = result.map(item => normalizeItem(db, item)).sort(sortItemsByPriority);
    const pagedItems = limit ? sortedItems.slice(offset, offset + limit) : sortedItems;
    return createResponse(config, 200, pagedItems);
  }
  if (parts[0] === 'items' && parts[1]) {
    const item = getItemByIdOrBarcode(db, parts[1]);
    if (item) return createResponse(config, 200, normalizeItem(db, item));

    const preview = await fetchShopifyPreviewPayload({ search: parts[1] });
    if (preview?.ok) {
      const factoryDb = null;
      const previewDb = enforceCanonicalBarcodeFormat(sanitizeDbConsistency(buildShopifySnapshotDb(preview, factoryDb)));
      const remoteItem = getItemByIdOrBarcode(previewDb, parts[1]);
      if (remoteItem) return createResponse(config, 200, normalizeItem(previewDb, remoteItem));
    }

    throw createError(config, 404, 'Item not found');
  }
  if (parts[0] === 'orders' && parts[1]) {
    const order = getOrderByLookup(db, parts[1]);
    if (order) return createResponse(config, 200, normalizeOrder(db, order));

    const preview = await fetchShopifyPreviewPayload({ search: parts[1] });
    if (preview?.ok) {
      const factoryDb = null;
      const previewDb = enforceCanonicalBarcodeFormat(sanitizeDbConsistency(buildShopifySnapshotDb(preview, factoryDb)));
      const remoteOrder = getOrderByLookup(previewDb, parts[1]);
      if (remoteOrder) return createResponse(config, 200, normalizeOrder(previewDb, remoteOrder));
    }

    throw createError(config, 404, 'Order not found');
  }
  if (parts[0] === 'admin' && parts[1] === 'users') {
    const stateDb = await hydrateDbFromRemote('shopify') || await loadDb('shopify').catch(() => null);
    return createResponse(config, 200, stateDb?.users || db.users);
  }
  throw createError(config, 404, `Route not found: ${pathname}`);
};

const handlePost = async (db: MockDatabase, pathname: string, config: AxiosRequestConfig) => {
  const body = parseBody(config.data);
  const parts = getPathParts(pathname);

  const validatePhoneForWorkerApp = async (rawPhone: unknown) => {
    const clean = normalizePhoneLast10(rawPhone);
    const authDb = await hydrateDbFromRemote('shopify') || await loadDb('shopify');
    const user = authDb.users.find(entry => normalizePhoneLast10(entry.phone) === clean);
    if (!user) throw createError(config, 404, 'Phone number not registered in the production user list.');
    ensureAppRoleAllowed(config, user);
    return { clean, user, authDb };
  };

  if (pathname === '/auth/precheck-phone') {
    const { clean, user } = await validatePhoneForWorkerApp(body.phone);
    return createResponse(config, 200, {
      ok: true,
      phone: clean,
      user: {
        id: user.id,
        name: user.name,
        role: user.role,
      },
    });
  }

  if (pathname === '/auth/request-otp') {
    const { clean, authDb } = await validatePhoneForWorkerApp(body.phone);
    const otp = generateOtp();
    authDb.otps[clean] = otp;
    await persist('shopify');
    return createResponse(config, 200, { message: 'OTP sent', otp });
  }
  if (pathname === '/auth/verify-otp') {
    const clean = normalizePhoneLast10(body.phone);
    const otp = String(body.otp || '');
    const { user, authDb } = await validatePhoneForWorkerApp(clean);
    if (authDb.otps[clean] !== otp && otp !== '123456') throw createError(config, 401, 'Invalid OTP.');
    delete authDb.otps[clean];
    await persist('shopify');
    return createResponse(config, 200, { token: `token-${user.id}`, user });
  }
  if (pathname === '/auth/firebase-login') {
    const { user } = await validatePhoneForWorkerApp(body.phone);
    return createResponse(config, 200, { token: `token-${user.id}`, user });
  }
  if (pathname === '/auth/google-login') {
    const email = normalizeEmail(body.email);
    if (!email) throw createError(config, 400, 'Google account email is required.');

    const authDb = await hydrateDbFromRemote('shopify') || await loadDb('shopify');
    const user = authDb.users.find(entry => normalizeEmail(entry.email) === email);
    if (!user) throw createError(config, 404, 'Google account not registered in the production user list.');
    ensureAppRoleAllowed(config, user);

    return createResponse(config, 200, { token: `token-${user.id}`, user });
  }
  if (parts[0] === 'orders' && parts[2] === 'confirm') {
    const order = applyOrderConfirm(db, parts[1]);
    return createResponse(config, 200, order);
  }
  if (parts[0] === 'orders' && parts[2] === 'verify-size') {
    const order = db.orders.find(entry => entry.id === parts[1]);
    if (!order) throw createError(config, 404, 'Order not found');
    (order as any).sizeVerified = true;
    if (order.status === 'pendingConfirmation') {
      order.status = 'confirmed';
    }
    return createResponse(config, 200, order);
  }
  if (parts[0] === 'orders' && parts[2] === 'cancel') {
    const order = db.orders.find(entry => entry.id === parts[1]);
    if (!order) throw createError(config, 404, 'Order not found');
    order.status = 'cancelled';
    db.items.filter(entry => entry.orderId === order.id).forEach(entry => {
      setItemStage(entry, 'cancelled');
      entry.assignedWorkerId = undefined;
      entry.assignedWorkerName = undefined;
    });
    return createResponse(config, 200, order);
  }
  if (parts[0] === 'orders' && parts[2] === 'ship-label') {
    const order = applyOrderShipLabel(db, parts[1], {
      ...body,
      workerId: body.workerId || undefined,
      workerName: body.workerName || undefined,
    });
    return createResponse(config, 200, normalizeOrder(db, order));
  }
  if (parts[0] === 'orders' && parts[2] === 'deliver') {
    const order = applyOrderDeliver(db, parts[1], {
      ...body,
      workerId: body.workerId || undefined,
      workerName: body.workerName || undefined,
    });
    return createResponse(config, 200, normalizeOrder(db, order));
  }
  if (parts[0] === 'items' && parts[2] === 'transition') {
    return createResponse(config, 200, normalizeItem(db, applyTransition(db, config, parts[1], body)));
  }
  if (parts[0] === 'items' && parts[2] === 'qc') {
    return createResponse(config, 200, normalizeItem(db, applyQc(db, config, parts[1], body)));
  }
  if (parts[0] === 'items' && parts[2] === 'remove-from-qr-queue') {
    return createResponse(config, 200, normalizeItem(db, applyQueueRemoval(db, parts[1], 'qr')));
  }
  if (parts[0] === 'items' && parts[2] === 'remove-from-qc-queue') {
    return createResponse(config, 200, normalizeItem(db, applyQueueRemoval(db, parts[1], 'qc')));
  }
  if (parts[0] === 'items' && parts[2] === 'inventory-decision') {
    return createResponse(config, 200, normalizeItem(db, applyInventoryDecision(db, config, parts[1], body)));
  }
  if (parts[0] === 'items' && parts[2] === 'assign') {
    return createResponse(config, 200, normalizeItem(db, applyAssignment(db, config, parts[1], body)));
  }
  if (parts[0] === 'items' && parts[2] === 'unassign') {
    return createResponse(config, 200, normalizeItem(db, applyUnassign(db, config, parts[1])));
  }
  if (parts[0] === 'items' && parts[2] === 'update') {
    return createResponse(config, 200, normalizeItem(db, applyItemUpdate(db, config, parts[1], body)));
  }
  if (parts[0] === 'admin' && parts[1] === 'users' && !parts[2]) {
    const stateDb = await loadDb('shopify');
    const phone = normalizePhoneLast10(body.phone);
    const email = normalizeEmail(body.email) || undefined;
    if (phone.length !== 10) throw createError(config, 400, 'Valid 10-digit phone number is required.');
    if (stateDb.users.some((entry) => normalizePhoneLast10(entry.phone) === phone || (!!email && normalizeEmail(entry.email) === email))) {
      throw createError(config, 409, 'Another user already exists with the same phone or email.');
    }

    const nextId = stateDb.users.reduce((max, user) => Math.max(max, user.id), 0) + 1;
    const newUser = {
      id: nextId,
      ...body,
      phone,
      email,
    } as User;
    stateDb.users.push(newUser);
    setMemoryDbForMode('shopify', stateDb);
    await persist('shopify');
    db.users = clone(stateDb.users);
    return createResponse(config, 200, newUser);
  }
  throw createError(config, 404, `Route not found: ${pathname}`);
};

const handleDelete = async (db: MockDatabase, pathname: string, config: AxiosRequestConfig) => {
  const parts = getPathParts(pathname);
  if (parts[0] === 'admin' && parts[1] === 'users' && parts[2]) {
    const stateDb = await loadDb('shopify');
    stateDb.users = stateDb.users.filter(user => String(user.id) !== parts[2]);
    setMemoryDbForMode('shopify', stateDb);
    await persist('shopify');
    db.users = clone(stateDb.users);
    return createResponse(config, 200, { success: true });
  }
  throw createError(config, 404, `Route not found: ${pathname}`);
};

const handlePut = async (db: MockDatabase, pathname: string, config: AxiosRequestConfig) => {
  const body = parseBody(config.data);
  const parts = getPathParts(pathname);
  if (pathname === '/fabric/config') {
    const incoming = Array.isArray(body.rules) ? body.rules : [];
    db.productFabricRules = incoming
      .map((rule: any, index: number) => ({
        id: String(rule.id || `rule-${Date.now()}-${index + 1}`),
        sku: String(rule.sku || '').trim() || undefined,
        productName: String(rule.productName || '').trim() || undefined,
        fabricId: String(rule.fabricId || '').trim(),
        metersPerUnit: Number(rule.metersPerUnit || 0),
        updatedAt: String(rule.updatedAt || new Date().toISOString()),
      }))
      .filter((rule: any) => !!rule.fabricId && Number(rule.metersPerUnit) > 0 && (rule.sku || rule.productName));
    return createResponse(config, 200, db.productFabricRules);
  }

  if (parts[0] === 'admin' && parts[1] === 'users' && parts[2]) {
    const stateDb = await loadDb('shopify');
    const user = stateDb.users.find(entry => String(entry.id) === parts[2]);
    if (!user) throw createError(config, 404, 'User not found');

    const nextPhone = body.phone !== undefined ? normalizePhoneLast10(body.phone) : normalizePhoneLast10(user.phone);
    const nextEmail = body.email !== undefined ? normalizeEmail(body.email) || undefined : (normalizeEmail(user.email) || undefined);
    if (nextPhone.length !== 10) throw createError(config, 400, 'Valid 10-digit phone number is required.');
    if (stateDb.users.some((entry) => String(entry.id) !== parts[2] && (normalizePhoneLast10(entry.phone) === nextPhone || (!!nextEmail && normalizeEmail(entry.email) === nextEmail)))) {
      throw createError(config, 409, 'Another user already exists with the same phone or email.');
    }

    if (body.name !== undefined) user.name = String(body.name || '').trim() || user.name;
    user.phone = nextPhone;
    user.email = nextEmail;
    if (body.role !== undefined) user.role = String(body.role) as User['role'];
    if (body.employeeId !== undefined) user.employeeId = String(body.employeeId || '').trim() || undefined;
    setMemoryDbForMode('shopify', stateDb);
    await persist('shopify');
    db.users = clone(stateDb.users);
    return createResponse(config, 200, user);
  }
  throw createError(config, 404, `Route not found: ${pathname}`);
};

export const mockAxiosAdapter: AxiosAdapter = async (config) => {
  const mode: DataMode = 'shopify';
  const db = await loadDb(mode);
  const url = parseUrl(config);
  const pathname = url.pathname.replace(/\/$/, '') || '/';
  const method = String(config.method || 'get').toLowerCase();
  const isAuthRoute = pathname.startsWith('/auth/');
  const isMutationMethod = method === 'post' || method === 'put' || method === 'delete';

  try {
    let response: AxiosResponse<any>;
    if (method === 'get') response = await handleGet(db, pathname, url, config);
    else if (method === 'post') response = await handlePost(db, pathname, config);
    else if (method === 'delete') response = await handleDelete(db, pathname, config);
    else if (method === 'put') response = await handlePut(db, pathname, config);
    else throw createError(config, 405, `Unsupported method: ${method}`);

    if (isMutationMethod && !isAuthRoute) {
      if (mode === 'shopify') {
        stampShopifyInternalAudit(db, config, pathname, method);
      }
      await persist(mode);
    }
    return response;
  } catch (error) {
    if (error instanceof AxiosError) throw error;
    throw createError(config, 500, error instanceof Error ? error.message : 'Unknown mock backend error');
  }
};
