import { AxiosError, type AxiosAdapter, type AxiosRequestConfig, type AxiosResponse } from 'axios';
import type { FactoryNotification, FactoryStats, FabricInventory, InventoryMatch, ManufacturingItem, Order, ProductFabricRule, User, Worker } from '../types';
import { seedFabricInventory, seedInventory, seedItems, seedOrders, seedUsers } from './seedData';
import { getDataMode, type DataMode } from '../store/useDataModeStore';
import { supabaseClient, supabaseWriteClient } from '../lib/supabase';
import { stripPieceSuffix } from '../utils/itemIdentity';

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
const APP_DIRECT_SHOPIFY_SYNC = String(process.env.EXPO_PUBLIC_FORCE_DIRECT_SHOPIFY_SYNC || '0').trim() !== '0';
const SHOPIFY_INCLUDE_CUSTOMER_DETAILS = String(process.env.EXPO_PUBLIC_SHOPIFY_INCLUDE_CUSTOMER_DETAILS || '').trim() === '1';
const SHOPIFY_SYNC_DEFAULT_LOOKBACK_DAYS = 730;
const SHOPIFY_SYNC_MAX_LOOKBACK_DAYS = 730;
const SHOPIFY_SYNC_MAX_ORDERS_FIRST = 1200;
const ACTIVE_STAGES = new Set([
  'readyForCutting', 'inCutting', 'readyForStitching', 'inStitching',
  'readyForRework', 'inRework', 'readyForHandwork', 'inHandwork', 'readyForQc', 'inQualityCheck', 'rework',
  'readyForShipping',
]);

// Strict allowed transitions DAG. Repeated stages are forbidden EXCEPT for the QC
// re-entry loop: after rework a garment goes back through readyForQc.
// Format: currentStage -> Set of allowed nextStages (manager/admin bypasses this).
const ALLOWED_TRANSITIONS: Record<string, Set<string>> = {
  confirmed:        new Set(['readyForCutting', 'readyForQc']),
  readyForCutting:  new Set(['inCutting']),
  inCutting:        new Set(['readyForStitching']),
  readyForStitching: new Set(['inStitching']),
  inStitching:      new Set(['readyForHandwork', 'readyForQc']),
  readyForHandwork: new Set(['inHandwork']),
  inHandwork:       new Set(['readyForQc']),
  readyForQc:       new Set(['inQualityCheck']),   // QC worker scans to start QC
  inQualityCheck:   new Set(['readyForShipping', 'readyForRework', 'inRework']),   // QC decides
  readyForRework:   new Set(['inRework']),
  inRework:         new Set(['readyForQc']),                            // back to QC
  rework:           new Set(['inRework']),
  readyForShipping: new Set(['shipped']),
  shipped:          new Set(['delivered']),
  delivered:        new Set(),
  cancelled:        new Set(),
};

const normalizeSizeToken = (value: unknown) => String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '');

const ACTIVE_ASSIGNMENT_STAGES = new Set([
  'inCutting',
  'inStitching',
  'inHandwork',
  'inRework',
  'readyForRework',
  'rework',
  'inPackaging',
  'inQualityCheck',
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
  'inQualityCheck',
  'inPackaging',
  'readyForShipping',
]);

const shouldKeepAssignmentForStage = (stage: unknown) => ACTIVE_ASSIGNMENT_STAGES.has(String(stage || '').trim());

const TERMINAL_STAGES = new Set(['shipped', 'delivered', 'cancelled']);
const DAILY_EARNING_RATE: Record<string, number> = {
  cutting: 140,
  tailor: 180,
  handwork: 0,
  qc: 110,
};
const WORKER_QUEUE_STAGES: Record<User['role'], string[]> = {
  admin: [],
  manager: [],
  cutting: ['readyForCutting', 'inCutting'],
  tailor: ['readyForStitching', 'inStitching', 'readyForRework', 'inRework', 'rework'],
  handwork: ['readyForHandwork', 'inHandwork'],
  qc: ['readyForQc', 'inQualityCheck'],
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
      ? Math.max(SHOPIFY_SYNC_MAX_LOOKBACK_DAYS, Math.min(SHOPIFY_SYNC_MAX_LOOKBACK_DAYS, requestedLookbackDays))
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

  return null;
};

const isSupabaseConfigured = () => !!(supabaseWriteClient || supabaseClient);

const getMemoryDbForMode = (mode: DataMode) => (mode === 'shopify' ? shopifyMemoryDb : memoryDb);

const getSupabaseStateIdForMode = (_mode: DataMode) => SUPABASE_SHOPIFY_CACHE_ID;

const isMissingTableError = (error: any) => {
  const message = String(error?.message || '');
  const code = String(error?.code || '');
  return code === 'PGRST205' || /Could not find the table/i.test(message);
};

const fetchAllSupabaseRows = async (
  table: string,
  options?: {
    orderBy?: string;
    ascending?: boolean;
    filter?: (query: any) => any;
  }
) => {
  const client = supabaseWriteClient || supabaseClient;
  if (!client) return null;

  const rows: any[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    let query = client.from(table).select('*');
    if (options?.filter) {
      query = options.filter(query);
    }
    if (options?.orderBy) {
      query = query.order(options.orderBy, { ascending: options.ascending ?? true });
    }
    const { data, error } = await query.range(from, from + pageSize - 1);
    if (error) {
      if (isMissingTableError(error)) return null;
      throw error;
    }
    rows.push(...(data || []));
    if (!data || data.length < pageSize) break;
    from += pageSize;
  }

  return rows;
};

const chunkArray = <T,>(items: T[], size: number) => {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
};

const fetchSupabaseRowsByIds = async (
  table: string,
  column: string,
  ids: string[],
  options?: { orderBy?: string; ascending?: boolean },
) => {
  const client = supabaseWriteClient || supabaseClient;
  if (!client || !ids.length) return [];

  const rows: any[] = [];
  for (const chunk of chunkArray(Array.from(new Set(ids)).filter(Boolean), 100)) {
    let query = client.from(table).select('*').in(column, chunk);
    if (options?.orderBy) {
      query = query.order(options.orderBy, { ascending: options.ascending ?? true });
    }
    const { data, error } = await query;
    if (error) {
      if (isMissingTableError(error)) return [];
      throw error;
    }
    rows.push(...(data || []));
  }

  return rows;
};

const loadNormalizedShopifyDb = async (): Promise<MockDatabase | null> => {
  const queueStages = Array.from(MANUFACTURING_QUEUE_STAGES);
  const [queueItemRows, usersRows] = await Promise.all([
    // Keep the app fast by loading only the manufacturing queue rows instead of the
    // entire historical order table.
    fetchAllSupabaseRows('indubindu_order_items', {
      filter: (query) => query.in('workflow_status', queueStages),
      orderBy: 'created_at',
      ascending: true,
    }),
    fetchAllSupabaseRows('indubindu_team_users', { orderBy: 'name', ascending: true }),
  ]);

  if (!queueItemRows || !usersRows) {
    return null;
  }

  const queueOrderIds = Array.from(new Set(queueItemRows.map((item: any) => String(item.order_id || '').trim()).filter(Boolean)));
  const [ordersRows, timelineRows] = await Promise.all([
    fetchSupabaseRowsByIds('indubindu_orders', 'id', queueOrderIds, { orderBy: 'created_at', ascending: false }),
    fetchSupabaseRowsByIds('indubindu_timeline_comments', 'order_id', queueOrderIds, { orderBy: 'created_at', ascending: false }),
  ]);

  const users: User[] = usersRows.map((user: any): User => ({
    id: Number(user.id),
    name: String(user.name || '').trim(),
    role: user.role,
    phone: String(user.phone || '').trim(),
    email: String(user.email || '').trim() || undefined,
    employeeId: String(user.employee_id || '').trim() || undefined,
  }));

  const orderRowsById = new Map<string, any>();
  (ordersRows || []).forEach((order: any) => {
    const id = String(order.id || '').trim();
    if (id) orderRowsById.set(id, order);
  });

  const itemsByOrder = new Map<string, any[]>();
  const commentsByOrder = new Map<string, any[]>();
  (timelineRows || []).forEach((comment: any) => {
    const orderId = String(comment.order_id || '').trim();
    if (!orderId) return;
    const bucket = commentsByOrder.get(orderId) || [];
    bucket.push(comment);
    commentsByOrder.set(orderId, bucket);
  });
  (queueItemRows || []).forEach((item: any) => {
    const orderId = String(item.order_id || '').trim();
    if (!orderId) return;
    const bucket = itemsByOrder.get(orderId) || [];
    bucket.push(item);
    itemsByOrder.set(orderId, bucket);

    if (!orderRowsById.has(orderId)) {
      orderRowsById.set(orderId, {
        id: orderId,
        order_number: String(item.order_number || orderId).trim(),
        customer_name: String(item.customer || 'Shopify Order').trim(),
        customer_phone: String(item.customer_phone || '').trim() || null,
        customer_email: String(item.customer_email || '').trim() || null,
        payment_type: 'prepaid',
        status: String(item.workflow_status || 'confirmed').trim() === 'pendingConfirmation' ? 'pendingConfirmation' : 'confirmed',
        order_value: 0,
        order_notes: null,
        created_at: String(item.created_at || new Date().toISOString()),
        updated_at: String(item.created_at || new Date().toISOString()),
        due_date: String(item.due_date || item.created_at || new Date().toISOString()).slice(0, 10),
      });
    }
  });

  const orders: Order[] = Array.from(orderRowsById.values()).map((order: any) => {
    const orderItems: ManufacturingItem[] = (itemsByOrder.get(String(order.id || '').trim()) || []).map((item: any) => {
      const raw = item?.raw && typeof item.raw === 'object' ? item.raw : {};
      const resolvedStage = String(item.workflow_status || raw.currentStage || raw.workflowStatus || 'pendingConfirmation').trim() || 'pendingConfirmation';
      const createdAt = String(item.created_at || order.created_at || new Date().toISOString());
      const dueDate = String(item.due_date || order.due_date || createdAt).slice(0, 10);
      const stageTimeline = Array.isArray(raw.stageTimeline) && raw.stageTimeline.length
        ? raw.stageTimeline
        : [{ stage: resolvedStage, startedAt: createdAt }];

      return {
        id: String(item.id || ''),
        orderId: String(item.order_id || order.id || ''),
        orderNumber: String(item.order_number || order.order_number || ''),
        customerNote: String(raw.customerNote || raw.customer_note || '').trim() || undefined,
        adminNote: String(item.item_notes || raw.adminNote || raw.sharedInstructions || '').trim() || undefined,
        sharedInstructions: String(raw.sharedInstructions || raw.adminNote || item.item_notes || '').trim() || undefined,
        productName: String(item.product_name || '').trim(),
        productType: String(raw.productType || item.product_type || '').trim() || undefined,
        sku: String(item.sku || raw.displaySku || item.product_code || '').trim(),
        displaySku: String(item.sku || raw.displaySku || '').trim() || undefined,
        parentSku: String(item.product_code || raw.parentSku || '').trim() || undefined,
        childSku: String(item.sku || raw.childSku || '').trim() || undefined,
        subItemLabel: String(raw.subItemLabel || '').trim() || subItemLabelForSku(raw.childSku || item.sku) || undefined,
        size: String(item.size || 'NA').trim() || 'NA',
        quantity: Math.max(1, Number(item.quantity || 1)),
        productImage: String(item.image_url || raw.productImage || '').trim() || undefined,
        variantId: String(item.variant_id || raw.variantId || '').trim() || undefined,
        barcode: String(item.barcode || raw.barcode || '').trim(),
        currentStage: resolvedStage as ManufacturingItem['currentStage'],
        workflowStatus: resolvedStage as ManufacturingItem['workflowStatus'],
        handworkRequired: !!raw.handworkRequired,
        inventoryAvailable: !!raw.inventoryAvailable,
        inventoryReviewed: typeof item.inventory_status === 'string' ? item.inventory_status !== 'pending' : raw.inventoryReviewed,
        inventoryQuantityUsed: Math.max(0, Number(item.inventory_quantity_used ?? raw.inventoryQuantityUsed ?? 0)),
        inventorySource: String(raw.inventorySource || '').trim() || undefined,
        inventoryUsed: typeof item.inventory_used === 'boolean' ? item.inventory_used : raw.inventoryUsed,
        assignedWorkerId: raw.assignedWorkerId ? Number(raw.assignedWorkerId) : undefined,
        assignedWorkerName: String(raw.assignedWorkerName || '').trim() || undefined,
        priority: (String(raw.priority || item.priority || 'medium').trim() || 'medium') as ManufacturingItem['priority'],
        customer: String(item.customer || raw.customer || order.customer_name || '').trim(),
        customerPhone: String(item.customer_phone || raw.customerPhone || order.customer_phone || '').trim() || undefined,
        customerEmail: String(item.customer_email || raw.customerEmail || order.customer_email || '').trim() || undefined,
        dueDate,
        createdAt,
        stageTimeline,
        qrQueueRemovedAt: String(raw.qrQueueRemovedAt || '').trim() || undefined,
        qcQueueRemovedAt: String(raw.qcQueueRemovedAt || '').trim() || undefined,
        qrGeneratedAt: String(raw.qrGeneratedAt || '').trim() || undefined,
        qrGeneratedBy: raw.qrGeneratedBy ? Number(raw.qrGeneratedBy) : undefined,
        qrDownloadedAt: String(raw.qrDownloadedAt || '').trim() || undefined,
        qcDecision: raw.qcDecision || undefined,
        rejectionReason: String(raw.rejectionReason || '').trim() || undefined,
        orderStatus: String(order.status || '').trim() as any,
        orderPaymentType: String(order.payment_type || '').trim() as any,
        orderPriority: undefined,
      } as ManufacturingItem;
    }).sort(sortItemsByPriority);

    return {
      id: String(order.id || '').trim(),
      shopifyOrderId: String(order.shopify_order_id || '').trim() || undefined,
      orderNumber: String(order.order_number || '').trim(),
      customer: String(order.customer_name || '').trim(),
      customerNote: String(order.customer_note || '').trim() || undefined,
      phone: String(order.customer_phone || '').trim() || undefined,
      customerEmail: String(order.customer_email || '').trim() || undefined,
      address: String(order.address || '').trim() || undefined,
      pincode: String(order.pincode || '').trim() || undefined,
      paymentType: String(order.payment_type || 'prepaid').trim() as any,
      financialStatus: String(order.financial_status || '').trim() || undefined,
      fulfillmentStatus: String(order.fulfillment_status || '').trim() || undefined,
      orderValue: Number(order.order_value || 0),
      status: String(order.status || 'confirmed').trim() as any,
      orderNotes: String(order.order_notes || '').trim() || undefined,
      adminNote: String(order.order_notes || '').trim() || undefined,
      totalItems: orderItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0) || orderItems.length,
      createdAt: String(order.created_at || new Date().toISOString()),
      updatedAt: String(order.updated_at || order.created_at || new Date().toISOString()),
      dueDate: String(order.due_date || order.created_at || new Date().toISOString()).slice(0, 10),
      sizeVerified: undefined,
      shippingMethod: String(order.shipping_method || '').trim() || undefined,
      awbNumber: String(order.awb_number || '').trim() || undefined,
      cancelReason: String(order.cancel_reason || '').trim() || undefined,
      cancelledAt: String(order.cancelled_at || '').trim() || undefined,
      timelineComments: (commentsByOrder.get(String(order.id || '').trim()) || []).map((comment: any) => ({
        id: String(comment.id || '').trim(),
        authorName: String(comment.author_name || 'System').trim(),
        authorRole: String(comment.author_role || '').trim() || undefined,
        message: String(comment.message || '').trim(),
        createdAt: String(comment.created_at || '').trim(),
      })).filter((comment) => comment.message),
      items: orderItems,
    } as Order;
  }).sort(sortOrdersByPriority);

  return normalizeDb({
    users,
    inventory: [],
    fabricInventory: clone(seedFabricInventory),
    productFabricRules: [],
    items: orders.flatMap((order) => order.items || []),
    orders,
    notifications: [],
    otps: {},
  });
};

const fetchCompletedItemsForWorkerFromLedger = async (workerId: number): Promise<ManufacturingItem[] | null> => {
  const client = supabaseWriteClient || supabaseClient;
  if (!client || !workerId) return null;

  const { data: events, error: eventsError } = await client
    .from('indubindu_worker_wage_events')
    .select('item_id, order_id, order_number, worker_id, worker_name, stage, earnings, completed_at, work_date')
    .eq('worker_id', workerId)
    .order('completed_at', { ascending: false })
    .limit(1000);

  if (eventsError) {
    if (isMissingTableError(eventsError)) return null;
    throw eventsError;
  }

  const wageEvents = events || [];
  if (!wageEvents.length) return [];

  const itemIds = wageEvents.map((event: any) => String(event.item_id || '').trim()).filter(Boolean);
  const itemRows = await fetchSupabaseRowsByIds('indubindu_order_items', 'id', itemIds);
  const itemRowsById = new Map(itemRows.map((item: any) => [String(item.id || '').trim(), item]));

  const orderIds = Array.from(new Set([
    ...itemRows.map((item: any) => String(item.order_id || '').trim()),
    ...wageEvents.map((event: any) => String(event.order_id || '').trim()),
  ].filter(Boolean)));
  const orderRows = await fetchSupabaseRowsByIds('indubindu_orders', 'id', orderIds);
  const orderRowsById = new Map(orderRows.map((order: any) => [String(order.id || '').trim(), order]));

  const completedItemsById = new Map<string, ManufacturingItem>();
  wageEvents.forEach((event: any) => {
    const eventItemId = String(event.item_id || '').trim();
    if (!eventItemId || completedItemsById.has(eventItemId)) return;

    const item = itemRowsById.get(eventItemId) || {};
    const orderId = String(item.order_id || event.order_id || '').trim();
    const order = orderRowsById.get(orderId) || {};
    const raw = item?.raw && typeof item.raw === 'object' && !Array.isArray(item.raw) ? item.raw : {};
    const createdAt = String(item.created_at || order.created_at || event.completed_at || new Date().toISOString());
    const resolvedStage = String(item.workflow_status || raw.currentStage || raw.workflowStatus || event.stage || 'confirmed').trim() || 'confirmed';
    const stageTimeline = Array.isArray(raw.stageTimeline) ? [...raw.stageTimeline] : [];
    const hasLedgerCompletion = stageTimeline.some((entry: any) => (
      Number(entry?.workerId || 0) === workerId
      && String(entry?.stage || '') === String(event.stage || '')
      && !!entry?.completedAt
    ));
    if (!hasLedgerCompletion) {
      stageTimeline.push({
        stage: String(event.stage || resolvedStage),
        workerId,
        workerName: String(event.worker_name || raw.assignedWorkerName || '').trim() || undefined,
        completedAt: String(event.completed_at || ''),
      });
    }

    completedItemsById.set(eventItemId, {
      id: eventItemId,
      orderId,
      orderNumber: String(item.order_number || event.order_number || order.order_number || '').trim(),
      customerNote: String(raw.customerNote || raw.customer_note || '').trim() || undefined,
      adminNote: String(item.item_notes || raw.adminNote || raw.sharedInstructions || '').trim() || undefined,
      sharedInstructions: String(raw.sharedInstructions || raw.adminNote || item.item_notes || '').trim() || undefined,
      productName: String(item.product_name || '').trim() || 'Item',
      productType: String(raw.productType || item.product_type || '').trim() || undefined,
      sku: String(item.sku || raw.displaySku || item.product_code || '').trim(),
      displaySku: String(item.sku || raw.displaySku || '').trim() || undefined,
      parentSku: String(item.product_code || raw.parentSku || '').trim() || undefined,
      childSku: String(item.sku || raw.childSku || '').trim() || undefined,
      subItemLabel: String(raw.subItemLabel || '').trim() || subItemLabelForSku(raw.childSku || item.sku) || undefined,
      size: String(item.size || 'NA').trim() || 'NA',
      quantity: Math.max(1, Number(item.quantity || 1)),
      productImage: String(item.image_url || raw.productImage || '').trim() || undefined,
      barcode: String(item.barcode || raw.barcode || eventItemId).trim(),
      currentStage: resolvedStage as ManufacturingItem['currentStage'],
      workflowStatus: resolvedStage as ManufacturingItem['workflowStatus'],
      handworkRequired: !!raw.handworkRequired,
      inventoryAvailable: !!raw.inventoryAvailable,
      inventoryReviewed: typeof item.inventory_status === 'string' ? item.inventory_status !== 'pending' : raw.inventoryReviewed,
      inventoryQuantityUsed: Math.max(0, Number(item.inventory_quantity_used ?? raw.inventoryQuantityUsed ?? 0)),
      inventorySource: String(raw.inventorySource || '').trim() || undefined,
      inventoryUsed: typeof item.inventory_used === 'boolean' ? item.inventory_used : raw.inventoryUsed,
      assignedWorkerId: raw.assignedWorkerId ? Number(raw.assignedWorkerId) : undefined,
      assignedWorkerName: String(raw.assignedWorkerName || '').trim() || undefined,
      priority: (String(raw.priority || item.priority || 'medium').trim() || 'medium') as ManufacturingItem['priority'],
      customer: String(item.customer || raw.customer || order.customer_name || '').trim() || 'Customer',
      customerPhone: String(item.customer_phone || raw.customerPhone || order.customer_phone || '').trim() || undefined,
      customerEmail: String(item.customer_email || raw.customerEmail || order.customer_email || '').trim() || undefined,
      dueDate: String(item.due_date || order.due_date || createdAt).slice(0, 10),
      createdAt,
      stageTimeline,
      qrQueueRemovedAt: String(raw.qrQueueRemovedAt || '').trim() || undefined,
      qcQueueRemovedAt: String(raw.qcQueueRemovedAt || '').trim() || undefined,
      qcDecision: raw.qcDecision || undefined,
      rejectionReason: String(raw.rejectionReason || '').trim() || undefined,
      orderStatus: String(order.status || raw.orderStatus || '').trim() as any,
      orderPaymentType: String(order.payment_type || raw.orderPaymentType || 'prepaid').trim() as any,
      orderPriority: undefined,
      ledgerEarnings: Math.max(0, Number(event.earnings || 0)),
      ledgerWorkDate: String(event.work_date || '').slice(0, 10) || undefined,
    } as ManufacturingItem);
  });

  return Array.from(completedItemsById.values()).sort((a, b) => {
    const latestCompletion = (item: ManufacturingItem) => {
      const entry = [...(item.stageTimeline || [])].reverse().find((row) => Number(row.workerId || 0) === workerId && !!row.completedAt);
      return Date.parse(String(entry?.completedAt || '')) || 0;
    };
    return latestCompletion(b) - latestCompletion(a);
  });
};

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
  if (mode === 'shopify') {
    return loadNormalizedShopifyDb();
  }
  const client = supabaseWriteClient || supabaseClient;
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

const persistRemoteDb = async (mode: DataMode, db: MockDatabase) => {
  const client = supabaseWriteClient || supabaseClient;
  if (!client) return;
  if (mode === 'shopify') {
    try {
      const channel = client.channel('dashboard-refresh');
      await channel.send({
        type: 'broadcast',
        event: 'refresh',
        payload: { timestamp: Date.now() },
      });
      client.removeChannel(channel);
    } catch (err) {
      console.warn('[broadcast] Failed to broadcast refresh signal:', err);
    }
    return;
  }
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

  try {
    const channel = client.channel('dashboard-refresh');
    await channel.send({
      type: 'broadcast',
      event: 'refresh',
      payload: { timestamp: Date.now() },
    });
    client.removeChannel(channel);
  } catch (err) {
    console.warn('[broadcast] Failed to broadcast refresh signal:', err);
  }

  try {
    const refreshUrl = `${process.env.EXPO_PUBLIC_API_URL || 'https://indubindu.vercel.app'}/api/dashboard/refresh`;
    fetch(refreshUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timestamp: Date.now() })
    }).catch(err => {
      console.warn('[refresh] Background refresh fetch failed:', err);
    });
  } catch (err) {
    console.warn('[refresh] Failed to send Vercel refresh hit:', err);
  }
};


const syncMutationToPostgres = async (db: MockDatabase, pathname: string, data: any) => {
  const client = supabaseWriteClient || supabaseClient;
  if (!client) return;

  const internalNote = (...values: unknown[]) => {
    for (const value of values) {
      const note = String(value || '').trim();
      if (note) return note;
    }
    return null;
  };

  const normalizeLookupToken = (value: unknown) => {
    const rawStr = String(value || '').trim();
    const stripped = stripPieceSuffix(rawStr);
    return normalizeUpperToken(stripped);
  };

  const getItemLookupTokens = (source: any) => {
    const raw = source?.raw && typeof source.raw === 'object' ? source.raw : {};
    const tokens = [
      source.id,
      source.barcode,
      source.sku,
      source.product_code,
      source.parentSku,
      source.childSku,
      raw.barcode,
      raw.sku,
      raw.product_code,
      raw.parentSku,
      raw.childSku,
      raw.displaySku,
      raw.itemBarcode,
      raw.itemId,
    ];

    if (source.orderId && source.id) {
      tokens.push(buildCanonicalBarcode(source.orderId, source.id));
    }
    if (source.order_id && source.id) {
      tokens.push(buildCanonicalBarcode(source.order_id, source.id));
    }
    if (source.orderId && source.barcode) {
      tokens.push(buildCanonicalBarcode(source.orderId, source.barcode));
    }

    return Array.from(new Set(tokens.map(normalizeLookupToken).filter(Boolean)));
  };

  const resolveSupabaseItemRow = async (source: any) => {
    const lookupTokens = new Set(getItemLookupTokens(source));
    const orderId = normalizeUpperToken(String(source?.orderId || source?.order_id || '').trim());
    const orderCandidates = Array.from(new Set([
      source?.orderId,
      source?.order_id,
      source?.orderNumber,
      source?.order_number,
    ].map((value) => normalizeUpperToken(String(value || '').trim())).filter(Boolean)));

    const candidateRows: any[] = [];
    if (orderId) {
      const { data, error } = await client
        .from('indubindu_order_items')
        .select('*')
        .eq('order_id', orderId);
      if (error) {
        if (isMissingTableError(error)) return null;
        throw error;
      }
      candidateRows.push(...(data || []));
    } else if (orderCandidates.length > 0) {
      const { data, error } = await client
        .from('indubindu_order_items')
        .select('*')
        .in('order_number', orderCandidates);
      if (error) {
        if (isMissingTableError(error)) return null;
        throw error;
      }
      candidateRows.push(...(data || []));
    }

    if (!candidateRows.length) {
      const { data, error } = await client
        .from('indubindu_order_items')
        .select('*')
        .or([
          source?.id ? `id.eq.${String(source.id).trim()}` : '',
          source?.barcode ? `barcode.eq.${String(source.barcode).trim()}` : '',
          source?.scanBarcode ? `barcode.eq.${String(source.scanBarcode).trim()}` : '',
        ].filter(Boolean).join(','));
      if (error) {
        if (isMissingTableError(error)) return null;
        throw error;
      }
      candidateRows.push(...(data || []));
    }

    const tokenMatched = candidateRows.find((row: any) => {
      const raw = row?.raw && typeof row.raw === 'object' ? row.raw : {};
      const rowTokens = [
        row.id,
        row.barcode,
        row.product_code,
        row.sku,
        raw.barcode,
        raw.sku,
        raw.product_code,
        raw.parentSku,
        raw.childSku,
        raw.displaySku,
      ].map(normalizeLookupToken).filter(Boolean);
      return rowTokens.some((token) => lookupTokens.has(token));
    });
    if (tokenMatched) return tokenMatched;

    const matched = candidateRows.find((row: any) => {
      const raw = row?.raw && typeof row.raw === 'object' ? row.raw : {};
      const sourceSku = normalizeLookupToken(source?.parentSku || source?.product_code || source?.sku);
      const rowSku = normalizeLookupToken(row.product_code || row.sku || raw.product_code || raw.sku || raw.parentSku || raw.displaySku || raw.childSku);
      const sourceSize = normalizeSizeToken(source?.size);
      const rowSize = normalizeSizeToken(row.size || raw.size);

      if (orderId && normalizeUpperToken(String(row.order_id || '').trim()) !== orderId) {
        return false;
      }

      if (sourceSku && rowSku && sourceSku === rowSku) {
        if (!sourceSize || !rowSize || sourceSize === rowSize) return true;
      }

      return false;
    });

    return matched || null;
  };

  const updateOne = async (table: string, id: string, patch: Record<string, any>, source?: any) => {
    const query = client.from(table).update(patch);
    if (table === 'indubindu_order_items') {
      const matchedRow = await resolveSupabaseItemRow(source || { id });
      if (!matchedRow) {
        throw new Error(`No indubindu_order_items row was updated for ${String(source?.id || source?.barcode || id || '').trim()}.`);
      }
      const { error } = await query.eq('id', matchedRow.id);
      if (error) throw error;
      return;
    }

    const { error } = await query.eq('id', id);
    if (error) throw error;
  };

  if (pathname.startsWith('/items/') && data && data.id) {
    const patch = {
      workflow_status: data.currentStage,
      inventory_status: data.inventoryReviewed ? 'settled' : 'pending',
      inventory_used: !!data.inventoryAvailable,
      inventory_quantity_used: data.inventoryQuantityUsed || 0,
      item_notes: internalNote(data.itemNotes, data.adminNote),
      raw: data
    };
    await updateOne('indubindu_order_items', data.id, patch, data);

    const order = db.orders.find(entry => entry.id === data.orderId);
    if (order) {
      const orderPatch = {
        status: order.status,
        order_notes: internalNote(order.orderNotes, order.adminNote),
        awb_number: order.awbNumber || null,
        shipping_method: order.shippingMethod || null,
        raw: order,
      };
      await updateOne('indubindu_orders', order.id, orderPatch);
    }
  } else if (pathname.startsWith('/orders/') && data && data.id) {
    const patch = {
      status: data.status,
      order_notes: internalNote(data.orderNotes, data.adminNote),
      awb_number: data.awbNumber || null,
      shipping_method: data.shippingMethod || null,
      raw: data
    };
    await updateOne('indubindu_orders', data.id, patch);

    if (Array.isArray(data.items)) {
      for (const item of data.items) {
        const itemPatch = {
          workflow_status: item.currentStage,
          inventory_status: item.inventoryReviewed ? 'settled' : 'pending',
          inventory_used: !!item.inventoryAvailable,
          inventory_quantity_used: item.inventoryQuantityUsed || 0,
          item_notes: internalNote(item.itemNotes, item.adminNote),
          raw: item,
        };
        await updateOne('indubindu_order_items', item.id, itemPatch, item);
      }
    }
  }

  try {
    const channel = client.channel('dashboard-refresh');
    await channel.send({
      type: 'broadcast',
      event: 'refresh',
      payload: { timestamp: Date.now() },
    });
    client.removeChannel(channel);
  } catch (err) {
    console.warn('[broadcast] Failed to broadcast refresh signal:', err);
  }

  try {
    const refreshUrl = `${process.env.EXPO_PUBLIC_API_URL || 'https://indubindu.vercel.app'}/api/dashboard/refresh`;
    fetch(refreshUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timestamp: Date.now() })
    }).catch(err => {
      console.warn('[refresh] Background refresh fetch failed:', err);
    });
  } catch (err) {
    console.warn('[refresh] Failed to send Vercel refresh hit:', err);
  }
};


const normalizeDb = (db: MockDatabase): MockDatabase => ({
  users: db.users || [],
  inventory: db.inventory || [],
  fabricInventory: db.fabricInventory || clone(seedFabricInventory),
  productFabricRules: Array.isArray(db.productFabricRules) ? db.productFabricRules : [],
  items: (db.items || []).map((item) => {
    const resolvedStage = String(item.currentStage || item.workflowStatus || '').trim();
    return {
      ...item,
      currentStage: (resolvedStage || item.currentStage) as ManufacturingItem['currentStage'],
      workflowStatus: (resolvedStage || item.workflowStatus) as ManufacturingItem['workflowStatus'],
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
const DUAL_SET_PATTERN = /^KS\d{1,3}[A-Z]\d{2,5}D$/;

const splitProductionCodesForCatalogCode = (value: unknown) => {
  const code = String(value || '').trim().toUpperCase();
  return [code].filter(Boolean);
};

const displaySkuForPiece = (sourceSku: string, childSku: string) => {
  const source = String(sourceSku || '').trim().toUpperCase();
  const child = String(childSku || '').trim().toUpperCase();
  return source && child && source !== child ? `${source}-${child}` : child || source;
};

const subItemLabelForSku = (_value: unknown) => {
  return '';
};

const isDualSetSku = (value: unknown) => DUAL_SET_PATTERN.test(String(value || '').trim().toUpperCase());

const buildDualQrAlias = (barcode: string, piece: 'KK' | 'KP') => `${String(barcode || '').trim()}::${piece}`;

const stripDualQrAlias = (value: string) => stripPieceSuffix(value);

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

const APP_ALLOWED_ROLES = new Set<User['role']>(['cutting', 'tailor', 'handwork', 'qc']);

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
  const compact = normalizeUpperToken(stripDualQrAlias(value)).replace(/\s+/g, '');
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

  if (isDualSetSku(item.parentSku || item.sku)) {
    const canonical = String(item.barcode || buildCanonicalBarcode(item.orderId, item.id) || '').trim();
    if (canonical) {
      candidates.push(buildDualQrAlias(canonical, 'KK'));
      candidates.push(buildDualQrAlias(canonical, 'KP'));
    }
  }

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

const todayStamp = () => {
  const now = new Date();
  const kolkataTime = new Date(now.getTime() + 19800000);
  return kolkataTime.toISOString().slice(0, 10);
};

const isSameDay = (timestamp: string | undefined, day = todayStamp()) => {
  if (!timestamp) return false;
  try {
    const time = new Date(timestamp);
    if (isNaN(time.getTime())) return String(timestamp).slice(0, 10) === day;
    const kolkataTime = new Date(time.getTime() + 19800000);
    return kolkataTime.toISOString().slice(0, 10) === day;
  } catch {
    return String(timestamp).slice(0, 10) === day;
  }
};

// Per-role rates map: { stitching: { 'KURTAS': 120, ... }, cutting: {...}, qc: {...} }
// Populated from Supabase on startup/refresh. Keys are exact productType strings from items.
export const mockWagesRates: Record<string, Record<string, number>> = {
  stitching: {},
  cutting: {},
  qc: {},
};

const canonicalWageProductType = (value: unknown) => {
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
    .toLowerCase() || '__misc__';
};

export const syncMockWagesRates = async () => {
  const client = supabaseWriteClient || supabaseClient;
  if (!client) return;
  try {
    const { data } = await client
      .from('indubindu_wages_rates')
      .select('item_category, rate');
    if (data && data.length > 0) {
      // Reset before repopulating
      mockWagesRates.stitching = {};
      mockWagesRates.cutting = {};
      mockWagesRates.qc = {};
      data.forEach((row: any) => {
        const key = String(row.item_category || '');
        const sep = key.indexOf('__');
        if (sep < 0) return;
        const role = key.slice(0, sep);           // 'stitching' | 'cutting' | 'qc'
        const productType = canonicalWageProductType(key.slice(sep + 2));   // e.g. 'kurta_set', '__misc__'
        if (!mockWagesRates[role]) return;
        mockWagesRates[role][productType] = Number(row.rate ?? 0);
      });
    }
  } catch (err) {
    console.warn('Failed to load custom wages rates in mockBackend:', err);
  }
};

// ── Cancellation Notice helpers ────────────────────────────────────────────────

export type WorkerCancellationNotice = {
  id: string;
  itemId: string;
  orderId: string;
  orderNumber: string;
  productName: string;
  productImage?: string;
  sku?: string;
  size?: string;
  compensationEarnings: number;
  stageAtCancel: string;
  cancelledAt: string;
};

/**
 * Fetches undismissed cancellation notices for the given worker from Supabase.
 * Returns an empty array if the table doesn't exist or the worker has no notices.
 * Lightweight: hits only the small notices table filtered by worker_id + dismissed_at IS NULL.
 * compensationEarnings is computed dynamically from current wage rates (not the stored DB value)
 * so changes to wage prices are immediately reflected.
 */
export const fetchWorkerCancellationNotices = async (workerId: number, includeDismissed = false, workerRole?: User['role']): Promise<WorkerCancellationNotice[]> => {
  const client = supabaseWriteClient || supabaseClient;
  if (!client || !workerId) return [];
  try {
    let query = client
      .from('indubindu_worker_cancellation_notices')
      .select('id, item_id, order_id, order_number, product_name, compensation_earnings, stage_at_cancel, cancelled_at')
      .eq('worker_id', workerId);
    if (!includeDismissed) {
      query = query.is('dismissed_at', null);
    }
    const { data, error } = await query
      .order('cancelled_at', { ascending: false })
      .limit(includeDismissed ? 100 : 20);
    if (error) {
      if (error.code === '42P01' || /does not exist|schema cache/i.test(String(error.message || ''))) return [];
      throw error;
    }
    const notices = (data || []).map((row: any): WorkerCancellationNotice => ({
      id: String(row.id || ''),
      itemId: String(row.item_id || ''),
      orderId: String(row.order_id || ''),
      orderNumber: String(row.order_number || ''),
      productName: String(row.product_name || ''),
      compensationEarnings: Math.max(0, Number(row.compensation_earnings || 0)),
      stageAtCancel: String(row.stage_at_cancel || ''),
      cancelledAt: String(row.cancelled_at || ''),
    }));
    const itemIds = notices.map((notice) => notice.itemId).filter(Boolean);
    if (!itemIds.length) return notices;

    const itemRows = await fetchSupabaseRowsByIds('indubindu_order_items', 'id', itemIds);
    const itemById = new Map(itemRows.map((item: any) => {
      const raw = item?.raw && typeof item.raw === 'object' && !Array.isArray(item.raw) ? item.raw : {};
      return [String(item.id || '').trim(), item];
    }));

    return notices.map((notice) => {
      const item = itemById.get(notice.itemId) || {};
      const raw = item?.raw && typeof item.raw === 'object' && !Array.isArray(item.raw) ? item.raw : {};
      const imageUrl = String(item.image_url || raw.productImage || '').trim();
      const sku = String(item.sku || raw.displaySku || item.product_code || '').trim();
      const size = String(item.size || raw.size || 'NA').trim();

      // Dynamically recompute earnings from current wage rates so admin price changes are reflected
      let computedEarnings = notice.compensationEarnings;
      if (workerRole && workerRole !== 'handwork') {
        const productType = String(item.product_type || raw.productType || '').trim();
        const fakeItem = { productType } as ManufacturingItem;
        const dynamic = getWorkerItemEarningRate(workerRole, fakeItem);
        if (dynamic >= 0) computedEarnings = dynamic;
      }

      return {
        ...notice,
        compensationEarnings: computedEarnings,
        productImage: imageUrl || undefined,
        sku: sku || undefined,
        size: size || undefined,
        productName: notice.productName || String(item.product_name || '').trim() || 'Item',
      };
    });
  } catch (err) {
    console.warn('[cancel-notice] Failed to fetch cancellation notices:', err);
    return [];
  }
};

/**
 * Marks a cancellation notice as dismissed (so the popup doesn't show again).
 */
export const dismissCancellationNotice = async (noticeId: string): Promise<void> => {
  const client = supabaseWriteClient || supabaseClient;
  if (!client || !noticeId) return;
  try {
    await client
      .from('indubindu_worker_cancellation_notices')
      .update({ dismissed_at: new Date().toISOString() })
      .eq('id', noticeId);
  } catch (err) {
    console.warn('[cancel-notice] Failed to dismiss notice:', err);
  }
};

// ── End Cancellation Notice helpers ───────────────────────────────────────────

/**
 * Returns the wage for one completed item for the given worker role.
 * Uses the item's productType directly after canonicalizing case/camel/underscore variants.
 *   - 'handwork' always returns -1 (caller should hide wages for this role)
 *   - Blank/missing productType maps to the '__misc__' bucket
 *   - Returns 0 if the product type is not configured yet
 */
export const getWorkerItemEarningRate = (role: User['role'], item: ManufacturingItem): number => {
  if (role === 'handwork') return -1; // wages not tracked for hand workers
  const roleKey = role === 'tailor' ? 'stitching' : role; // tailor → stitching bucket
  const roleRates = mockWagesRates[roleKey];
  if (!roleRates) return 0;
  const productType = canonicalWageProductType(item.productType);

  if (roleRates[productType] !== undefined) {
    return roleRates[productType];
  }

  const normPT = productType.replace(/_/g, '');
  const matchedKey = Object.keys(roleRates).find(
    (key) => canonicalWageProductType(key).replace(/_/g, '') === normPT
  );
  if (matchedKey) {
    return roleRates[matchedKey];
  }

  return roleRates['__misc__'] ?? 0;
};


const isTerminalStage = (stage?: string) => TERMINAL_STAGES.has(String(stage || ''));

const isWorkerBusyWithItem = (worker: User, item: ManufacturingItem) =>
  item.assignedWorkerId !== undefined && item.assignedWorkerId !== null && Number(item.assignedWorkerId) === Number(worker.id) && (WORKER_QUEUE_STAGES[worker.role] || []).includes(item.currentStage);

const resolveOriginalTailorForRework = (db: MockDatabase, item: ManufacturingItem): User | undefined => {
  const timeline = Array.isArray(item.stageTimeline) ? [...item.stageTimeline].reverse() : [];
  for (const event of timeline) {
    if (!['inStitching', 'readyForStitching'].includes(String(event.stage || ''))) continue;
    const workerId = Number(event.workerId || 0);
    const worker = db.users.find(entry => entry.id === workerId && entry.role === 'tailor');
    if (worker) return worker;
  }

  return db.users.find(entry => entry.id === Number(item.assignedWorkerId || 0) && entry.role === 'tailor');
};

const getWorkerRoleEarningRate = (role: User['role']) => DAILY_EARNING_RATE[role] || 0;

const getWorkerWorkEvents = (db: MockDatabase, workerId: number) => db.items.flatMap(item => {
  const order = db.orders.find(entry => entry.id === item.orderId);
  if (order?.status === 'cancelled') return [];
  return (item.stageTimeline || [])
    .filter(stage => stage.workerId === workerId && !!stage.completedAt && stage.stage !== 'inRework' && stage.stage !== 'rework' && stage.stage !== 'readyForRework')
    .map(stage => ({ item, stage }));
});

const getWorkerEarningsToday = (db: MockDatabase, worker: User) => {
  const events = getWorkerWorkEvents(db, worker.id).filter(({ stage }) => isSameDay(stage.completedAt));
  return events.reduce((total, { item }) => total + getWorkerItemEarningRate(worker.role, item), 0);
};

const getRecentDateKeys = (days = 7) => {
  const keys: string[] = [];
  // Build the day keys in IST (UTC+5:30), matching todayStamp()/isSameDay() and the server's
  // Asia/Kolkata wage buckets — using device-local setDate() drifted off by a day near midnight.
  const istNow = new Date(Date.now() + 19800000);
  for (let index = days - 1; index >= 0; index -= 1) {
    const stamp = new Date(istNow);
    stamp.setUTCDate(istNow.getUTCDate() - index);
    keys.push(stamp.toISOString().slice(0, 10));
  }
  return keys;
};

const buildWorkerDailySeries = (db: MockDatabase, worker: User, days = 7) => {
  const keys = getRecentDateKeys(days);
  const seed = Object.fromEntries(keys.map((date) => [date, { date, completedItems: 0, earnings: 0 }]));
  const events = getWorkerWorkEvents(db, worker.id);

  events.forEach(({ item, stage }) => {
    const day = String(stage.completedAt || '').slice(0, 10);
    const row = seed[day];
    if (!row) return;
    row.completedItems += 1;
    row.earnings += getWorkerItemEarningRate(worker.role, item);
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
  const haystack = `${normalizeName(item.productName)} ${normalizeSku(item.childSku || item.sku)}`;
  return FABRIC_FREE_READMADE_TOKENS.some((token) => haystack.includes(token));
};

const getApplicableFabricRules = (db: MockDatabase, item: ManufacturingItem) => {
  const sku = normalizeSku(item.childSku || item.sku);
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
    message: `No fabric usage rules found for ${item.childSku || item.sku || item.productName}. Using fallback deduction.`,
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
    if (isSupabaseConfigured()) {
      try {
        const remote = await loadRemoteDb(mode);
        if (remote) {
          const base = normalizeDb(remote);
          const normalized = mode === 'factory' ? reconcileFactoryDb(base) : base;
          const standardized = enforceCanonicalBarcodeFormat(sanitizeDbConsistency(normalized));
          setMemoryDbForMode(mode, standardized);
          void syncMockWagesRates();
          return standardized;
        }
      } catch {
        // Fall back to cached data below.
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
    const remote = await loadRemoteDb(mode);
    if (remote) {
      const base = normalizeDb(remote);
      const normalized = mode === 'factory' ? reconcileFactoryDb(base) : base;
      const standardized = enforceCanonicalBarcodeFormat(sanitizeDbConsistency(normalized));
      setMemoryDbForMode(mode, standardized);
      void syncMockWagesRates();
      return standardized;
    }
  } catch {
    return null;
  }

  return null;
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
  const stamp = new Date(Date.now() + 19800000); // IST (UTC+5:30)
  stamp.setUTCDate(stamp.getUTCDate() - days);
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
      const orderId = /^\d+$/.test(rawOrderId) ? `O-${rawOrderId}` : rawOrderId;
      const rawLineItemToken = String(item.id || '').replace(/^gid:\/\/shopify\/LineItem\//, '').trim();
      const lineItemToken = (rawLineItemToken || String(itemIndex + 1))
        .replace(/[^a-zA-Z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '');
      const sourceSku = String(item.sku || item.variantSku || `${orderId}-${itemIndex + 1}`);
      const productionCodes = splitProductionCodesForCatalogCode(sourceSku);
      const totalPieces = quantity * productionCodes.length;

      for (let bundleIndex = 0; bundleIndex < quantity; bundleIndex += 1) {
        for (let pieceIndex = 0; pieceIndex < productionCodes.length; pieceIndex += 1) {
          const pieceOrdinal = (bundleIndex * productionCodes.length) + pieceIndex + 1;
          const itemId = `MI-SH-${orderId.replace(/^O-/, '')}-${lineItemToken}-${pieceOrdinal}`;
          const canonicalBarcode = buildCanonicalBarcode(orderId, itemId);
          const upstreamBarcode = String(item.sku || item.barcode || '').trim();
          const pieceSku = productionCodes[pieceIndex] || sourceSku;
          const displaySku = sourceSku;
          const legacyBarcodes = Array.from(new Set([
            upstreamBarcode && normalizeUpperToken(upstreamBarcode) !== normalizeUpperToken(canonicalBarcode) ? upstreamBarcode : '',
            isDualSetSku(sourceSku) ? buildDualQrAlias(canonicalBarcode, 'KK') : '',
            isDualSetSku(sourceSku) ? buildDualQrAlias(canonicalBarcode, 'KP') : '',
          ].filter(Boolean)));

          const defaultStage: ManufacturingItem['currentStage'] =
            status === 'shipped' ? 'shipped'
              : status === 'delivered' ? 'delivered'
                : status === 'cancelled' ? 'cancelled'
                  : 'confirmed';

          expanded.push({
            id: itemId,
            orderId,
            orderNumber: String(orderName || orderId),
            customerNote: String(orderNote || '').trim() || undefined,
            adminNote: undefined,
            productName: String(item.title || 'Shopify Item'),
            productImage: itemImages[0],
            productImages: itemImages,
            measurementImage: undefined,
            sku: displaySku,
            displaySku,
            parentSku: sourceSku,
            childSku: sourceSku,
            subItemLabel: undefined,
            size: String(item.variantTitle || item.size || 'N/A'),
            quantity: 1,
            bundleIndex: pieceOrdinal,
            bundleCount: totalPieces,
            bundleLabel: totalPieces > 1 ? `${pieceOrdinal}/${totalPieces}` : undefined,
            fabricConsumptionMeters: 1.5,
            barcode: canonicalBarcode || upstreamBarcode,
            legacyBarcodes: legacyBarcodes.length ? legacyBarcodes : undefined,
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
  const mergedItems: ManufacturingItem[] = incoming.items.map((item) => {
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

    const resolvedStage = String(previous.currentStage || previous.workflowStatus || item.currentStage || item.workflowStatus || '').trim();

    return {
      ...item,
      customerNote: item.customerNote || previous.customerNote,
      adminNote: previous.adminNote || item.adminNote || previous.sharedInstructions || item.sharedInstructions,
      currentStage: (resolvedStage || previous.currentStage || item.currentStage) as ManufacturingItem['currentStage'],
      workflowStatus: (resolvedStage || previous.workflowStatus || item.workflowStatus || previous.currentStage || item.currentStage) as ManufacturingItem['workflowStatus'],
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
    } as ManufacturingItem;
  });

  const mergedOrders: Order[] = incoming.orders.map((order) => {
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
    } as Order;
  });

  const mergedOrderIds = new Set(mergedOrders.map((order) => String(order.id || '')));
  const mergedItemsWithinWindow = mergedItems.filter((item) => mergedOrderIds.has(String(item.orderId || '')));

  const preservedOrders = existing.orders.filter((order) => {
    if (TERMINAL_STAGES.has(String(order.status || '').trim())) return false;
    return true;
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
  const remote = await hydrateDbFromRemote('shopify');
  if (remote) return remote;
  return loadDb('shopify');
};

// This pulls the ENTIRE active shop queue (all queue items + their orders/timelines + users) and
// rebuilds the in-memory DB. It used to refire on every queue focus, so a worker bouncing in and out
// of items re-downloaded the whole dataset many times a minute — the heaviest avoidable load at
// 50-100 phones. We now throttle + de-dupe: a fresh in-memory copy (within SUPABASE_CACHE_TTL_MS) is
// reused, and concurrent callers share one in-flight network pull. Pull-to-refresh passes { force }
// to always get a truly fresh copy.
let refreshInFlight: Promise<MockDatabase | null> | null = null;
let refreshInFlightMode: DataMode | null = null;

export const refreshActiveDatabase = async (options?: { force?: boolean }): Promise<MockDatabase | null> => {
  const force = options?.force === true;
  const mode = getDataMode();

  if (!force) {
    const cached = getMemoryDbForMode(mode);
    if (cached && isMemoryCacheFresh(mode)) {
      void syncMockWagesRates(); // keep rates current without re-pulling the whole queue
      return cached;
    }
    if (refreshInFlight && refreshInFlightMode === mode) {
      return refreshInFlight;
    }
  }

  const run = async (): Promise<MockDatabase | null> => {
    void syncMockWagesRates();
    const remote = await loadRemoteDb(mode);
    if (remote) {
      const base = normalizeDb(remote);
      const normalized = mode === 'factory' ? reconcileFactoryDb(base) : base;
      const standardized = enforceCanonicalBarcodeFormat(sanitizeDbConsistency(normalized));
      setMemoryDbForMode(mode, standardized);
      return standardized;
    }
    return loadDb(mode);
  };

  const promise = run().finally(() => {
    if (refreshInFlight === promise) {
      refreshInFlight = null;
      refreshInFlightMode = null;
    }
  });
  refreshInFlight = promise;
  refreshInFlightMode = mode;
  return promise;
};

const todayKey = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10); // IST (UTC+5:30), not UTC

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
    inQualityCheck: ['qc'],
    readyForPackaging: [],
    inPackaging: [],
    readyForShipping: [],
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
    inQualityCheck: ['qc'],
    readyForPackaging: [],
    inPackaging: [],
    readyForShipping: [],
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
  const workerItems = db.items.filter(item => (item.assignedWorkerId !== undefined && item.assignedWorkerId !== null && Number(item.assignedWorkerId) === Number(worker.id)) || item.stageTimeline.some(stage => Number(stage.workerId) === Number(worker.id)));
  const completedItems = workerItems.filter(item => ['readyForShipping', 'shipped', 'delivered'].includes(item.currentStage)).length;
  const delayedItems = workerItems.filter(item => new Date(item.dueDate) < new Date(todayKey()) && !['shipped', 'delivered'].includes(item.currentStage)).length;
  const leadHours = workerItems
    .map(item => {
      const first = item.stageTimeline.find(stage => Number(stage.workerId) === Number(worker.id) && stage.startedAt);
      const last = [...item.stageTimeline].reverse().find(stage => Number(stage.workerId) === Number(worker.id) && (stage.completedAt || stage.startedAt));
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
    activeItems: db.items.filter(item => item.assignedWorkerId !== undefined && item.assignedWorkerId !== null && Number(item.assignedWorkerId) === Number(worker.id)).length,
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
    readyForPackaging: 0,
    readyForShipping: db.items.filter(item => item.currentStage === 'readyForShipping').length,
    workers: db.users.filter(user => user.role !== 'admin').length,
    delayedOrders,
    delayedItems,
    qcRejectionRate: qcDecisions.length ? Math.round((qcDecisions.filter(item => !item.qcDecision?.approved).length / qcDecisions.length) * 100) : 0,
    tailorProductivity: productivityFor('tailor'),
    handworkProductivity: productivityFor('handwork'),
    packingProductivity: 0,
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
  if (order?.status === 'cancelled') {
    throw createError(config, 409, 'Cannot perform actions on a cancelled order.');
  }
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

  // Enforce forward-only DAG transitions for non-privileged actors.
  if (!isPrivilegedActor) {
    const allowed = ALLOWED_TRANSITIONS[previousStage];
    if (allowed !== undefined && !allowed.has(nextStage)) {
      throw createError(
        config,
        409,
        `Invalid transition: '${previousStage}' → '${nextStage}' is not a valid workflow step.`,
      );
    }
  }

  const requiresWorker = new Set(['inCutting', 'inStitching', 'inHandwork', 'inRework', 'rework', 'inPackaging']).has(nextStage);
  const allowedRolesForNextStage = getAssignableRolesForStage(nextStage);
  const requestedWorkerId = Number(body.workerId || 0);

  if (nextStage.startsWith('readyFor') && requestedWorkerId) {
    body.workerId = undefined;
    body.workerName = undefined;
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

  if (!isPrivilegedActor && item.assignedWorkerId && Number(item.assignedWorkerId) !== Number(actorWorkerId)) {
    throw createError(config, 409, 'This item is assigned to another worker.');
  }

  if (item.handworkRequired && item.currentStage === 'inStitching' && nextStage === 'readyForQc') {
    throw createError(config, 409, 'This item requires handwork before QC. Route it to handwork first.');
  }

  if (item.assignedWorkerId && body.workerId && Number(item.assignedWorkerId) !== Number(body.workerId) && item.currentStage !== 'readyForQc') {
    throw createError(config, 409, 'Item is already assigned to another worker. Unassign it first.');
  }

  const isReworkStage = ['readyForRework', 'inRework', 'rework'].includes(previousStage) || ['inRework', 'rework'].includes(nextStage);
  if (isReworkStage && body.workerId) {
    const originalTailor = resolveOriginalTailorForRework(db, item);
    if (originalTailor && Number(body.workerId) !== originalTailor.id) {
      throw createError(config, 409, `Rework items can only be handled by the original tailor (${originalTailor.name}).`);
    }
  }

  if (body.workerId && requiresWorker) {
    const workerId = Number(body.workerId);
    const workerRecord = db.users.find(entry => entry.id === workerId);
    if (workerRecord) {
      const isReworkStage = ['readyForRework', 'inRework', 'rework'].includes(previousStage) || ['inRework', 'rework'].includes(nextStage);
      
      if (!isReworkStage) {
        // Block starting a NORMAL item if there are pending reworks
        const pendingReworks = db.items.filter(entry => 
          entry.id !== item.id && 
          entry.assignedWorkerId !== undefined && entry.assignedWorkerId !== null && Number(entry.assignedWorkerId) === workerId &&
          ['readyForRework', 'inRework', 'rework'].includes(entry.currentStage)
        );
        if (pendingReworks.length > 0) {
          const firstRework = pendingReworks[0];
          throw createError(config, 409, `You have pending rework. Please complete item #${firstRework.id.split('-').pop() || firstRework.id} before starting new work.`);
        }
      }

      // Block ANY start if they have ANY active item (normal or rework)
      const activeAssignment = db.items.find(entry => 
        entry.id !== item.id && 
        isWorkerBusyWithItem(workerRecord, entry) &&
        !['readyForRework'].includes(entry.currentStage) // readyForRework is not active
      );
      if (activeAssignment) {
        throw createError(config, 409, `Finish active task first — worker still has an active item '${activeAssignment.productName || 'in progress'}'. Please complete it before starting another.`);
      }
    }
  }

  const now = new Date().toISOString();
  if (nextStage.startsWith('in')) {
    item.stageTimeline.push({ stage: nextStage as any, startedAt: now, workerId: body.workerId, workerName: body.workerName });
  } else if (item.currentStage.startsWith('in') && nextStage.startsWith('ready')) {
    const currentTimeline = [...item.stageTimeline].reverse().find(stage => stage.stage === item.currentStage && !stage.completedAt) || [...item.stageTimeline].reverse().find(stage => stage.stage === item.currentStage);
    if (currentTimeline) currentTimeline.completedAt = now;
    item.stageTimeline.push({ stage: nextStage as any, startedAt: now, workerId: body.workerId, workerName: body.workerName });
  } else {
    const latestStage = [...item.stageTimeline].reverse().find(stage => stage.stage === nextStage && !stage.completedAt);
    if (!latestStage) {
      item.stageTimeline.push({ stage: nextStage as any, startedAt: now, workerId: body.workerId, workerName: body.workerName });
    }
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
  const order = getOrderForItem(db, item);
  if (order?.status === 'cancelled') throw createError(config, 409, 'Cannot perform QC actions on a cancelled order.');
  if (isTerminalStage(item.currentStage)) throw createError(config, 409, 'Terminal-stage item cannot be QC processed.');
  if (item.currentStage !== 'readyForQc' && item.currentStage !== 'inQualityCheck') {
    throw createError(config, 409, 'QC can only be performed from the ready-for-QC or in-Quality-Check stage.');
  }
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
  const originalTailor = approved ? undefined : resolveOriginalTailorForRework(db, item);
  if (!approved && !originalTailor) {
    throw createError(config, 409, 'Cannot find the original tailor for rework assignment.');
  }
  const prevStage = item.currentStage;
  setItemStage(item, approved ? 'readyForShipping' : 'readyForRework');
  if (approved) {
    item.assignedWorkerId = undefined;
    item.assignedWorkerName = undefined;
  } else if (originalTailor) {
    item.assignedWorkerId = originalTailor.id;
    item.assignedWorkerName = originalTailor.name;
  }
  
  const currentQcEntry = item.stageTimeline.find(
    (entry) => (entry.stage === 'readyForQc' || entry.stage === 'inQualityCheck') && !entry.completedAt
  );
  if (currentQcEntry) {
    currentQcEntry.completedAt = item.qcDecision.inspectedAt;
    currentQcEntry.workerId = body.inspectorId;
    currentQcEntry.workerName = db.users.find(user => user.id === Number(body.inspectorId))?.name;
  } else {
    item.stageTimeline.push({
      stage: prevStage,
      completedAt: item.qcDecision.inspectedAt,
      workerId: body.inspectorId,
      workerName: db.users.find(user => user.id === Number(body.inspectorId))?.name,
    });
  }

  item.stageTimeline.push({
    stage: item.currentStage,
    startedAt: item.qcDecision.inspectedAt,
    workerId: item.assignedWorkerId,
    workerName: item.assignedWorkerName,
  });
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
  if (order?.status === 'cancelled') throw createError(config, 409, 'Cannot make inventory decisions on a cancelled order.');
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
    const inventorySku = item.childSku || item.sku;
    const fallbackInventory = db.inventory.find(entry => entry.sku === inventorySku && normalizeSizeToken(entry.size) === normalizeSizeToken(item.size) && entry.quantity > 0);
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
  if (order?.status === 'cancelled') throw createError(config, 409, 'Cannot assign workers to items of a cancelled order.');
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
  const isReworkStage = ['readyForRework', 'inRework', 'rework'].includes(item.currentStage);
  if (isReworkStage) {
    const originalTailor = resolveOriginalTailorForRework(db, item);
    if (originalTailor && Number(body.workerId) !== originalTailor.id) {
      throw createError(config, 409, `Rework items can only be handled by the original tailor (${originalTailor.name}).`);
    }
  }

  if (item.assignedWorkerId && Number(item.assignedWorkerId) !== Number(body.workerId)) throw createError(config, 409, 'Item is assigned to another worker. Unassign first.');

  const workerId = Number(body.workerId);
  if (!isReworkStage) {
    const pendingReworks = db.items.filter(entry => 
      entry.id !== item.id && 
      entry.assignedWorkerId !== undefined && entry.assignedWorkerId !== null && Number(entry.assignedWorkerId) === workerId &&
      ['readyForRework', 'inRework', 'rework'].includes(entry.currentStage)
    );
    if (pendingReworks.length > 0) {
      const firstRework = pendingReworks[0];
      throw createError(config, 409, `You have pending rework. Please complete item #${firstRework.id.split('-').pop() || firstRework.id} before starting new work.`);
    }
  }

  const activeAssignment = db.items.find(entry => 
    entry.id !== item.id && 
    isWorkerBusyWithItem(worker, entry) &&
    !['readyForRework'].includes(entry.currentStage)
  );
  if (activeAssignment) {
    throw createError(config, 409, `Finish active task first — worker still has an active item '${activeAssignment.productName || 'in progress'}'. Please complete it before assigning new work.`);
  }

  item.assignedWorkerId = body.workerId || undefined;
  item.assignedWorkerName = body.workerName || undefined;
  return item;
};

const applyUnassign = (db: MockDatabase, config: AxiosRequestConfig, itemId: string) => {
  const item = getItemByIdOrBarcode(db, itemId);
  if (!item) throw new Error('Item not found');
  const order = getOrderForItem(db, item);
  if (order?.status === 'cancelled') throw createError(config, 409, 'Cannot unassign workers from items of a cancelled order.');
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
  const order = getOrderForItem(db, item);
  if (order?.status === 'cancelled') throw createError(config, 409, 'Cannot update items of a cancelled order.');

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
  if (pathname === '/lookup') {
    const rawToken = url.searchParams.get('token') || '';
    const raw = String(rawToken || '').trim();
    if (!raw) {
      throw createError(config, 400, 'Token parameter is required');
    }

    const toOrderIdLocal = (value: string) => {
      const token = String(value || '').trim().toUpperCase();
      if (!token) return null;
      if (/^O-\d+$/.test(token)) return token;
      if (/^#\d+$/.test(token)) return `O-${token.slice(1)}`;
      if (/^\d+$/.test(token)) return `O-${token}`;
      return null;
    };

    const decodeSafeLocal = (value: string) => {
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    };

    const parseOrderItemScanLocal = (value: string) => {
      const compact = String(value || '').trim().replace(/\s+/g, '').toUpperCase();
      const match = compact.match(/^([A-Z0-9#-]+)[\-_|:/]+(MI-[A-Z0-9-]+)$/i);
      if (!match) return null;

      const orderId = toOrderIdLocal(match[1]) || match[1];
      const itemId = String(match[2] || '').toUpperCase();
      if (!orderId || !itemId) return null;
      return {
        orderId,
        itemId,
        canonicalBarcode: `${orderId}-${itemId}`,
      };
    };

    const extractScanTokensLocal = (value: string) => {
      const tokens = new Set<string>();

      const pushToken = (entry: string | null | undefined) => {
        const token = String(entry || '').trim();
        if (!token) return;

        const compact = token.replace(/\s+/g, '');
        const decoded = decodeSafeLocal(token);
        const decodedCompact = decoded.replace(/\s+/g, '');
        const stripped = stripPieceSuffix(token);
        const strippedCompact = stripped.replace(/\s+/g, '');
        const decodedStripped = stripPieceSuffix(decoded);
        const decodedStrippedCompact = decodedStripped.replace(/\s+/g, '');

        [
          token,
          compact,
          token.toUpperCase(),
          compact.toUpperCase(),
          decoded,
          decodedCompact,
          decoded.toUpperCase(),
          decodedCompact.toUpperCase(),
          stripped,
          strippedCompact,
          stripped.toUpperCase(),
          strippedCompact.toUpperCase(),
          decodedStripped,
          decodedStrippedCompact,
          decodedStripped.toUpperCase(),
          decodedStrippedCompact.toUpperCase(),
        ]
          .filter(Boolean)
          .forEach((candidate) => tokens.add(candidate));
      };

      pushToken(value);

      try {
        const urlObj = new URL(String(value || '').trim());
        const scanParamKeys = ['barcode', 'code', 'item', 'itemId', 'id', 'token', 'qr', 'value'];
        scanParamKeys.forEach((key) => pushToken(urlObj.searchParams.get(key)));

        const parts = urlObj.pathname.split('/').filter(Boolean);
        if (parts.length > 0) {
          pushToken(parts[parts.length - 1]);
        }
        if (parts.length > 1) {
          pushToken(parts[parts.length - 2]);
        }
      } catch {
        // not a URL
      }

      return Array.from(tokens);
    };

    const extractedTokens = extractScanTokensLocal(raw);
    const compact = raw.replace(/\s+/g, '');
    const upper = compact.toUpperCase();
    const parsedPair = extractedTokens
      .map((token) => parseOrderItemScanLocal(token))
      .find((value) => !!value) || null;

    const itemCandidates = Array.from(new Set([
      ...extractedTokens,
      parsedPair?.itemId,
      parsedPair?.canonicalBarcode,
    ].filter(Boolean) as string[]));

    const orderCandidates = new Set<string>();
    extractedTokens.forEach((token) => {
      const orderToken = toOrderIdLocal(token);
      if (orderToken) orderCandidates.add(orderToken);
    });
    const directOrder = toOrderIdLocal(upper);
    if (directOrder) orderCandidates.add(directOrder);
    if (parsedPair?.orderId) orderCandidates.add(parsedPair.orderId);

    // 1. Prioritize order lookup first if no item match detected and order candidates exist
    if (!parsedPair && orderCandidates.size > 0) {
      for (const orderId of orderCandidates) {
        const resolvedOrder = getOrderByLookup(db, orderId);
        if (resolvedOrder) {
          return createResponse(config, 200, {
            type: 'order',
            order: normalizeOrder(db, resolvedOrder),
            orderId: orderId,
          });
        }
      }
    }

    // 2. Look up items
    for (const candidate of itemCandidates) {
      const resolvedItem = getItemByIdOrBarcode(db, candidate);
      if (resolvedItem) {
        const resolvedBarcode = String(resolvedItem.barcode || candidate).trim();
        return createResponse(config, 200, {
          type: 'item',
          item: normalizeItem(db, resolvedItem),
          barcode: resolvedBarcode,
        });
      }
    }

    // 3. Fallback to order lookup
    for (const orderId of orderCandidates) {
      const resolvedOrder = getOrderByLookup(db, orderId);
      if (resolvedOrder) {
        return createResponse(config, 200, {
          type: 'order',
          order: normalizeOrder(db, resolvedOrder),
          orderId: orderId,
        });
      }
    }

    throw createError(config, 404, 'Item or order not found');
  }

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
    const completedBy = url.searchParams.get('completedBy');
    const orderId = url.searchParams.get('orderId');
    const barcode = url.searchParams.get('barcode');
    if (completedBy && !stage && !assignedTo && !orderId && !barcode) {
      const workerIdNum = Number(completedBy);
      const ledgerItems = Number.isFinite(workerIdNum) && workerIdNum > 0
        ? await fetchCompletedItemsForWorkerFromLedger(workerIdNum).catch(() => null)
        : null;
      if (ledgerItems) {
        const pagedLedgerItems = limit ? ledgerItems.slice(offset, offset + limit) : ledgerItems;
        return createResponse(config, 200, pagedLedgerItems);
      }
    }
    let result = db.items;
    if (stage) result = result.filter(item => getEffectiveStage(item) === stage);
    if (assignedTo) result = result.filter(item => String(item.assignedWorkerId) === assignedTo);
    if (completedBy) {
      const workerIdNum = Number(completedBy);
      result = result.filter(item => 
        item.stageTimeline?.some(stage => stage.workerId === workerIdNum && !!stage.completedAt && stage.stage !== 'inRework' && stage.stage !== 'rework' && stage.stage !== 'readyForRework')
      );
    }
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
    throw createError(config, 404, 'Item not found');
  }
  if (parts[0] === 'orders' && parts[1]) {
    const order = getOrderByLookup(db, parts[1]);
    if (order) return createResponse(config, 200, normalizeOrder(db, order));
    throw createError(config, 404, 'Order not found');
  }
  if (parts[0] === 'admin' && parts[1] === 'users') {
    const stateDb = await hydrateDbFromRemote('shopify') || await loadDb('shopify').catch(() => null);
    return createResponse(config, 200, stateDb?.users || db.users);
  }
  if (pathname === '/customers/history') {
    const q = url.searchParams.get('q') || '';
    const token = q.toLowerCase();
    
    const orderWithCustomer = db.orders.find(o => 
      o.customer.toLowerCase().includes(token) || 
      o.customerEmail?.toLowerCase().includes(token) || 
      o.phone.includes(token)
    );
    
    if (!orderWithCustomer) {
      return createResponse(config, 200, {
        customer: { name: q },
        totalOrders: 0,
        deliveredOrders: 0,
        rtoOrders: 0,
        cancelledOrders: 0,
        totalSpent: 0,
        previousProducts: [],
        page: 1,
        pageSize: 20,
        pageCount: 0,
        orders: []
      });
    }

    const customerName = orderWithCustomer.customer;
    const customerOrders = db.orders.filter(o => o.customer === customerName);
    
    const orders = customerOrders.map(o => ({
      id: o.id,
      orderNumber: o.orderNumber,
      createdAt: o.createdAt,
      status: o.status,
      fulfillmentStatus: o.status === 'shipped' || o.status === 'delivered' ? 'fulfilled' : 'unfulfilled',
      orderValue: o.orderValue,
      totalItems: o.totalItems,
      productNames: db.items.filter(i => i.orderId === o.id).map(i => i.productName),
      paymentType: o.paymentType
    }));

    const totalSpent = customerOrders.reduce((acc, o) => acc + (o.orderValue || 0), 0);
    const previousProducts = Array.from(new Set(db.items.filter(i => customerOrders.some(o => o.id === i.orderId)).map(i => i.productName)));

    return createResponse(config, 200, {
      customer: {
        name: customerName,
        email: orderWithCustomer.customerEmail,
        phone: orderWithCustomer.phone
      },
      totalOrders: customerOrders.length,
      deliveredOrders: customerOrders.filter(o => o.status === 'delivered').length,
      rtoOrders: customerOrders.filter(o => o.status === 'cancelled').length,
      cancelledOrders: customerOrders.filter(o => o.status === 'cancelled').length,
      totalSpent,
      previousProducts,
      page: 1,
      pageSize: 20,
      pageCount: 1,
      orders
    });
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
    const now = new Date().toISOString();
    const ACTIVE_WORK_STAGES_CANCEL = new Set(['inCutting', 'inStitching', 'inHandwork', 'inRework', 'inQualityCheck']);

    db.items.filter(entry => entry.orderId === order.id).forEach(entry => {
      // If worker was actively working, write a cancellation notice to Supabase
      if (ACTIVE_WORK_STAGES_CANCEL.has(entry.currentStage) && entry.assignedWorkerId != null) {
        const client = supabaseWriteClient || supabaseClient;
        if (client) {
          const workerRecord = db.users.find(u => u.id === Number(entry.assignedWorkerId));
          const compEarnings = workerRecord ? getWorkerItemEarningRate(workerRecord.role, entry) : 0;

          // Write cancellation notice (best-effort, non-blocking)
          (async () => {
            try {
              await client.from('indubindu_worker_cancellation_notices').upsert({
                id: `cancel-notice-${entry.id}-${now}`,
                worker_id: Number(entry.assignedWorkerId),
                item_id: String(entry.id),
                order_id: String(order.id),
                order_number: String(order.orderNumber || ''),
                product_name: String(entry.productName || ''),
                compensation_earnings: Math.max(0, compEarnings),
                stage_at_cancel: entry.currentStage,
                cancelled_at: now,
                dismissed_at: null,
                created_at: now,
              }, { onConflict: 'id' });
            } catch (err: any) {
              console.warn('[cancel-notice] mock write failed:', err?.message);
            }
          })();
        }
      }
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
      if (mode === 'shopify' && response.data) {
        await syncMutationToPostgres(db, pathname, response.data);
      }
    }
    return response;
  } catch (error) {
    if (error instanceof AxiosError) throw error;
    throw createError(config, 500, error instanceof Error ? error.message : 'Unknown mock backend error');
  }
};
