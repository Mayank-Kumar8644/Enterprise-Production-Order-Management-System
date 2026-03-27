import AsyncStorage from '@react-native-async-storage/async-storage';
import { AxiosError, type AxiosAdapter, type AxiosRequestConfig, type AxiosResponse } from 'axios';
import type { FactoryStats, InventoryMatch, ManufacturingItem, Order, User, Worker } from '../types';
import { DEFAULT_MEASUREMENT_IMAGE, seedInventory, seedItems, seedOrders, seedUsers } from './seedData';
import { getDataMode, type DataMode } from '../store/useDataModeStore';

export type MockDatabase = {
  users: User[];
  inventory: InventoryMatch[];
  items: ManufacturingItem[];
  orders: Order[];
  otps: Record<string, string>;
};

const FACTORY_STORAGE_KEY = 'indubindu.mock-db.v1';
const SHOPIFY_STORAGE_KEY = 'indubindu.shopify-db.v1';
const DEFAULT_OTP = '123456';
const SHOPIFY_PREVIEW_URL = process.env.EXPO_PUBLIC_SHOPIFY_PREVIEW_URL || 'http://127.0.0.1:3000/shopify/preview';
const ACTIVE_STAGES = new Set([
  'readyForCutting', 'inCutting', 'readyForStitching', 'inStitching',
  'readyForHandwork', 'inHandwork', 'readyForQc', 'rework',
  'readyForPackaging', 'readyForShipping',
]);

const PRIORITY_SCORE: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3 };
const PAYMENT_SCORE: Record<string, number> = { prepaid: 0, cod: 1 };

let memoryDb: MockDatabase | null = null;
let shopifyMemoryDb: MockDatabase | null = null;
let loadPromise: Promise<MockDatabase> | null = null;
let shopifyLoadPromise: Promise<MockDatabase> | null = null;

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

const freshDb = (): MockDatabase => ({
  users: clone(seedUsers),
  inventory: clone(seedInventory),
  items: clone(seedItems),
  orders: clone(seedOrders),
  otps: {},
});

const freshShopifyDb = (): MockDatabase => ({
  users: clone(seedUsers),
  inventory: [],
  items: [],
  orders: [],
  otps: {},
});

const persist = async (mode: DataMode = 'factory') => {
  const db = mode === 'shopify' ? shopifyMemoryDb : memoryDb;
  if (!db) return;
  await AsyncStorage.setItem(mode === 'shopify' ? SHOPIFY_STORAGE_KEY : FACTORY_STORAGE_KEY, JSON.stringify(db));
};

const loadDb = async (mode: DataMode = getDataMode()): Promise<MockDatabase> => {
  if (mode === 'shopify') {
    if (shopifyMemoryDb) return shopifyMemoryDb;
    if (!shopifyLoadPromise) {
      shopifyLoadPromise = (async () => {
        const raw = await AsyncStorage.getItem(SHOPIFY_STORAGE_KEY);
        if (raw) {
          try {
            shopifyMemoryDb = JSON.parse(raw) as MockDatabase;
          } catch {
            shopifyMemoryDb = freshShopifyDb();
          }
        } else {
          shopifyMemoryDb = freshShopifyDb();
        }
        await persist('shopify');
        return shopifyMemoryDb;
      })();
    }
    return shopifyLoadPromise;
  }

  if (memoryDb) return memoryDb;
  if (!loadPromise) {
    loadPromise = (async () => {
      const raw = await AsyncStorage.getItem(FACTORY_STORAGE_KEY);
      if (raw) {
        try {
          memoryDb = JSON.parse(raw) as MockDatabase;
        } catch {
          memoryDb = freshDb();
        }
      } else {
        memoryDb = freshDb();
      }
      await persist('factory');
      return memoryDb;
    })();
  }
  return loadPromise;
};

export const resetMockDatabase = async () => {
  memoryDb = freshDb();
  await persist('factory');
};

const mapShopifyFinancialStatusToPaymentType = (financialStatus: string | null | undefined): Order['paymentType'] => {
  const normalized = String(financialStatus || '').toLowerCase();
  if (normalized.includes('paid') || normalized.includes('partially')) return 'prepaid';
  return 'cod';
};

const mapShopifyFulfillmentStatusToOrderStatus = (fulfillmentStatus: string | null | undefined): Order['status'] => {
  const normalized = String(fulfillmentStatus || '').toLowerCase();
  if (normalized.includes('fulfilled')) return 'shipped';
  if (normalized.includes('partial')) return 'inManufacturing';
  return 'confirmed';
};

const toDatePlusDays = (value: string, days: number) => {
  const date = new Date(value || todayKey());
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
};

const buildShopifySnapshotDb = (payload: any): MockDatabase => {
  const products = Array.isArray(payload?.products) ? payload.products : [];
  const orders = Array.isArray(payload?.orders) ? payload.orders : [];

  const shopifyOrders: Order[] = orders.map((order: any, index: number) => {
    const lineItems = Array.isArray(order.lineItems) ? order.lineItems : [];
    const orderId = String(order.id || `shopify-order-${index + 1}`);
    const createdAt = String(order.createdAt || todayKey()).slice(0, 10);
    const paymentType = mapShopifyFinancialStatusToPaymentType(order.financialStatus || order.displayFinancialStatus);
    const status = mapShopifyFulfillmentStatusToOrderStatus(order.fulfillmentStatus || order.displayFulfillmentStatus);
    const items = lineItems.map((item: any, itemIndex: number) => ({
      id: `${orderId}-item-${itemIndex + 1}`,
      orderId,
      orderNumber: String(order.name || orderId),
      productName: String(item.title || 'Shopify Item'),
      productImage: undefined,
      productImages: [],
      measurementImage: DEFAULT_MEASUREMENT_IMAGE,
      sku: String(item.sku || item.variantSku || `${orderId}-${itemIndex + 1}`),
      size: String(item.variantTitle || item.size || 'N/A'),
      quantity: Number(item.quantity || 1),
      barcode: String(item.sku || item.barcode || `${orderId}-${itemIndex + 1}`),
      currentStage: status === 'shipped' ? 'shipped' : 'confirmed',
      handworkRequired: false,
      inventoryAvailable: false,
      assignedWorkerId: undefined,
      assignedWorkerName: undefined,
      priority: 'medium',
      customer: String(order.customer?.displayName || order.customer?.name || order.shippingAddress?.name || order.customer?.email || 'Shopify Customer'),
      customerPhone: String(order.customer?.phone || order.shippingAddress?.phone || ''),
      dueDate: toDatePlusDays(createdAt, 7),
      createdAt,
      stageTimeline: [],
      qcDecision: undefined,
      rejectionReason: undefined,
    } as ManufacturingItem));

    return {
      id: orderId,
      orderNumber: String(order.name || orderId),
      customer: String(order.customer?.displayName || order.customer?.name || order.shippingAddress?.name || 'Shopify Customer'),
      phone: String(order.customer?.phone || order.shippingAddress?.phone || ''),
      address: [order.shippingAddress?.address1, order.shippingAddress?.address2, order.shippingAddress?.city, order.shippingAddress?.province, order.shippingAddress?.zip, order.shippingAddress?.country].filter(Boolean).join(', '),
      pincode: String(order.shippingAddress?.zip || ''),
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
    users: clone(seedUsers),
    inventory: shopifyInventory,
    items: shopifyItems,
    orders: shopifyOrders,
    otps: {},
  };
};

export const syncShopifyDatabase = async () => {
  const response = await fetch(SHOPIFY_PREVIEW_URL);
  if (!response.ok) {
    throw new Error(`Failed to load Shopify preview data (${response.status})`);
  }
  const preview = await response.json();
  if (!preview?.ok) {
    throw new Error(preview?.message || 'Shopify preview endpoint returned an error');
  }

  shopifyMemoryDb = buildShopifySnapshotDb(preview);
  await persist('shopify');
  return shopifyMemoryDb;
};

const todayKey = () => new Date().toISOString().slice(0, 10);

const getOrderForItem = (db: MockDatabase, item: ManufacturingItem) => db.orders.find(order => order.id === item.orderId);
const getItemByIdOrBarcode = (db: MockDatabase, idOrBarcode: string) => db.items.find(item => item.id === idOrBarcode || item.barcode === idOrBarcode);

const normalizeItem = (db: MockDatabase, item: ManufacturingItem): ManufacturingItem => {
  const order = getOrderForItem(db, item);
  return {
    ...item,
    productImages: item.productImages || (item.productImage ? [item.productImage] : []),
    measurementImage: item.measurementImage || DEFAULT_MEASUREMENT_IMAGE,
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
  const ap = PRIORITY_SCORE[a.priority || 'low'];
  const bp = PRIORITY_SCORE[b.priority || 'low'];
  if (ap !== bp) return ap - bp;
  const apm = PAYMENT_SCORE[a.paymentType || 'prepaid'];
  const bpm = PAYMENT_SCORE[b.paymentType || 'prepaid'];
  if (apm !== bpm) return apm - bpm;
  return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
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

const isWorkerRoleAllowed = (item: ManufacturingItem, role: string) => getAssignableRoles(item).includes(role as User['role']);

const hasValidScan = (config: AxiosRequestConfig, item: ManufacturingItem) => {
  const data = parseBody(config.data);
  const headers = config.headers as Record<string, string | undefined> | undefined;
  const actorRole = String(data.actorRole || headers?.['x-actor-role'] || '').trim();
  if (actorRole === 'admin' || actorRole === 'manager') return true;
  const barcode = String(data.scanBarcode || headers?.['x-scan-barcode'] || '').trim();
  return barcode && barcode === item.barcode;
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

const getWorkerRows = (db: MockDatabase): Worker[] => db.users.filter(user => user.role !== 'admin').map(user => ({
  ...user,
  activeItems: db.items.filter(item => item.assignedWorkerId === user.id).length,
  completedToday: db.items.filter(item => item.stageTimeline.some(stage => stage.workerId === user.id && stage.completedAt)).length,
}));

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
    urgent: db.items.filter(item => item.priority === 'urgent').length,
    bottlenecks: db.items.filter(item => item.currentStage === 'rework').length,
    inCutting: db.items.filter(item => item.currentStage === 'inCutting').length,
    readyForCutting: db.items.filter(item => item.currentStage === 'readyForCutting').length,
    inStitching: db.items.filter(item => item.currentStage === 'inStitching').length,
    readyForStitching: db.items.filter(item => item.currentStage === 'readyForStitching').length,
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
    completedOrders: db.orders.filter(order => ['shipped', 'delivered'].includes(order.status)).length,
    completedItems,
    workerPerformance,
  };
};

const applyOrderConfirm = (db: MockDatabase, orderId: string) => {
  const order = db.orders.find(entry => entry.id === orderId);
  if (!order) throw new Error('Order not found');
  order.status = 'inManufacturing';
  db.items.filter(item => item.orderId === order.id).forEach(item => {
    item.currentStage = item.inventoryAvailable ? 'readyForQc' : 'readyForCutting';
  });
  return order;
};

const applyTransition = (db: MockDatabase, config: AxiosRequestConfig, itemId: string, body: Record<string, any>) => {
  const item = getItemByIdOrBarcode(db, itemId);
  if (!item) throw new Error('Item not found');
  const order = getOrderForItem(db, item);
  if (order && order.status === 'pendingConfirmation') throw createError(config, 409, 'Order must be confirmed before workflow actions.');
  if (!hasValidScan(config, item)) throw createError(config, 403, 'Scan the item QR before starting work.');

  if (body.workerId && body.actorRole && !['admin', 'manager'].includes(String(body.actorRole)) && !isWorkerRoleAllowed(item, String(body.actorRole))) {
    throw createError(config, 409, 'Your role cannot take this item at the current stage.');
  }

  if (item.assignedWorkerId && body.workerId && item.assignedWorkerId !== body.workerId && item.currentStage !== 'readyForQc') {
    throw createError(config, 409, 'Item is already assigned to another worker. Unassign it first.');
  }

  const now = new Date().toISOString();
  if (String(body.nextStage || '').startsWith('in')) {
    item.stageTimeline.push({ stage: body.nextStage, startedAt: now, workerId: body.workerId, workerName: body.workerName });
  } else if (item.currentStage.startsWith('in') && String(body.nextStage || '').startsWith('ready')) {
    const currentTimeline = item.stageTimeline.find(stage => stage.stage === item.currentStage);
    if (currentTimeline) currentTimeline.completedAt = now;
  }

  item.currentStage = body.nextStage;
  if (body.workerId) {
    item.assignedWorkerId = body.workerId;
    item.assignedWorkerName = body.workerName;
  }
  return item;
};

const applyQc = (db: MockDatabase, config: AxiosRequestConfig, itemId: string, body: Record<string, any>) => {
  const item = getItemByIdOrBarcode(db, itemId);
  if (!item) throw new Error('Item not found');
  if (!hasValidScan(config, item)) throw createError(config, 403, 'Scan the item QR before QC.');
  if (!body.approved && !(body.rejectionReason || '').trim()) throw createError(config, 400, 'Rejection reason is required when rejecting during QC.');
  item.qcDecision = {
    approved: !!body.approved,
    rejectionReason: body.approved ? undefined : (body.rejectionReason || undefined),
    inspectedAt: new Date().toISOString(),
    inspectorId: body.inspectorId || undefined,
  };
  item.rejectionReason = body.approved ? undefined : (body.rejectionReason || undefined);
  item.currentStage = body.approved ? 'readyForPackaging' : 'rework';
  return item;
};

const applyInventoryDecision = (db: MockDatabase, config: AxiosRequestConfig, itemId: string, body: Record<string, any>) => {
  const item = getItemByIdOrBarcode(db, itemId);
  if (!item) throw new Error('Item not found');
  const order = getOrderForItem(db, item);
  if (!['admin', 'manager'].includes(String(body.actorRole || '')) && !hasValidScan(config, item)) {
    throw createError(config, 403, 'Scan the item QR before making an inventory decision.');
  }
  item.inventoryAvailable = !!body.useInventory;
  item.inventorySource = body.useInventory ? 'readyStock' : undefined;
  if (order?.status !== 'pendingConfirmation') {
    item.currentStage = body.useInventory ? 'readyForQc' : 'readyForCutting';
    if (body.useInventory && body.inventoryId) {
      const invItem = db.inventory.find(entry => entry.id === body.inventoryId);
      if (invItem && invItem.quantity > 0) invItem.quantity -= 1;
    }
  }
  return item;
};

const applyAssignment = (db: MockDatabase, config: AxiosRequestConfig, itemId: string, body: Record<string, any>) => {
  const item = getItemByIdOrBarcode(db, itemId);
  if (!item) throw new Error('Item not found');
  const order = getOrderForItem(db, item);
  if (order && order.status === 'pendingConfirmation') throw createError(config, 409, 'Order must be confirmed before assignment.');
  if (!hasValidScan(config, item)) throw createError(config, 403, 'Scan the item QR before assignment.');
  const worker = db.users.find(entry => entry.id === Number(body.workerId));
  if (!worker) throw createError(config, 404, 'Worker not found');
  if (!['admin', 'manager'].includes(String(body.actorRole || '')) && !isWorkerRoleAllowed(item, worker.role)) throw createError(config, 409, 'That worker cannot be assigned at the current stage.');
  if (item.assignedWorkerId && item.assignedWorkerId !== body.workerId) throw createError(config, 409, 'Item is assigned to another worker. Unassign first.');
  item.assignedWorkerId = body.workerId || undefined;
  item.assignedWorkerName = body.workerName || undefined;
  return item;
};

const applyUnassign = (db: MockDatabase, config: AxiosRequestConfig, itemId: string) => {
  const item = getItemByIdOrBarcode(db, itemId);
  if (!item) throw new Error('Item not found');
  const order = getOrderForItem(db, item);
  if (order && order.status === 'pendingConfirmation') throw createError(config, 409, 'Order must be confirmed before assignment changes.');
  if (!hasValidScan(config, item)) throw createError(config, 403, 'Scan the item QR before unassigning.');
  item.assignedWorkerId = undefined;
  item.assignedWorkerName = undefined;
  return item;
};

const parseUrl = (config: AxiosRequestConfig) => {
  const raw = String(config.url || '');
  return new URL(raw, 'http://mock.local');
};

const getPathParts = (pathname: string) => pathname.split('/').filter(Boolean);

const handleGet = (db: MockDatabase, pathname: string, url: URL, config: AxiosRequestConfig) => {
  const parts = getPathParts(pathname);
  if (pathname === '/stats') return createResponse(config, 200, buildStats(db));
  if (pathname === '/orders') return createResponse(config, 200, db.orders.map(order => normalizeOrder(db, order)).sort(sortOrdersByPriority));
  if (pathname === '/inventory/all') return createResponse(config, 200, db.inventory);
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
    const stage = url.searchParams.get('stage');
    const assignedTo = url.searchParams.get('assignedTo');
    const orderId = url.searchParams.get('orderId');
    const barcode = url.searchParams.get('barcode');
    let result = db.items;
    if (stage) result = result.filter(item => item.currentStage === stage);
    if (assignedTo) result = result.filter(item => String(item.assignedWorkerId) === assignedTo);
    if (orderId) result = result.filter(item => item.orderId === orderId);
    if (barcode) result = result.filter(item => item.barcode === barcode);
    return createResponse(config, 200, result.map(item => normalizeItem(db, item)).sort(sortItemsByPriority));
  }
  if (parts[0] === 'items' && parts[1]) {
    const item = getItemByIdOrBarcode(db, parts[1]);
    if (!item) throw createError(config, 404, 'Item not found');
    return createResponse(config, 200, normalizeItem(db, item));
  }
  if (parts[0] === 'orders' && parts[1]) {
    const order = db.orders.find(entry => entry.id === parts[1]);
    if (!order) throw createError(config, 404, 'Order not found');
    return createResponse(config, 200, normalizeOrder(db, order));
  }
  if (parts[0] === 'admin' && parts[1] === 'users') return createResponse(config, 200, db.users);
  throw createError(config, 404, `Route not found: ${pathname}`);
};

const handlePost = (db: MockDatabase, pathname: string, config: AxiosRequestConfig) => {
  const body = parseBody(config.data);
  const parts = getPathParts(pathname);
  if (getDataMode() === 'shopify' && (pathname.startsWith('/orders/') || pathname.startsWith('/items/'))) {
    if (!pathname.startsWith('/auth/')) {
      throw createError(config, 409, 'Shopify mode is read only. Switch back to Factory mode to edit data.');
    }
  }
  if (pathname === '/auth/request-otp') {
    const clean = String(body.phone || '').replace(/\D/g, '').slice(-10);
    const user = db.users.find(entry => entry.phone.slice(-10) === clean);
    if (!user) throw createError(config, 404, 'Phone number not registered in the factory system.');
    db.otps[clean] = DEFAULT_OTP;
    return createResponse(config, 200, { message: 'OTP sent' });
  }
  if (pathname === '/auth/verify-otp') {
    const clean = String(body.phone || '').replace(/\D/g, '').slice(-10);
    const otp = String(body.otp || '');
    const user = db.users.find(entry => entry.phone.slice(-10) === clean);
    if (!user) throw createError(config, 404, 'Phone number not registered in the factory system.');
    if (db.otps[clean] !== otp && otp !== DEFAULT_OTP) throw createError(config, 401, 'Invalid OTP. Use 123456.');
    delete db.otps[clean];
    return createResponse(config, 200, { token: `token-${user.id}`, user });
  }
  if (pathname === '/auth/firebase-login') {
    const clean = String(body.phone || '').replace(/\D/g, '').slice(-10);
    const user = db.users.find(entry => entry.phone.slice(-10) === clean);
    if (!user) throw createError(config, 404, 'Phone number not registered in the factory system.');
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
    return createResponse(config, 200, order);
  }
  if (parts[0] === 'orders' && parts[2] === 'cancel') {
    const order = db.orders.find(entry => entry.id === parts[1]);
    if (!order) throw createError(config, 404, 'Order not found');
    order.status = 'cancelled';
    return createResponse(config, 200, order);
  }
  if (parts[0] === 'items' && parts[2] === 'transition') {
    return createResponse(config, 200, normalizeItem(db, applyTransition(db, config, parts[1], body)));
  }
  if (parts[0] === 'items' && parts[2] === 'qc') {
    return createResponse(config, 200, normalizeItem(db, applyQc(db, config, parts[1], body)));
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
  if (parts[0] === 'admin' && parts[1] === 'users' && !parts[2]) {
    const nextId = db.users.reduce((max, user) => Math.max(max, user.id), 0) + 1;
    const newUser = { id: nextId, ...body } as User;
    db.users.push(newUser);
    return createResponse(config, 200, newUser);
  }
  throw createError(config, 404, `Route not found: ${pathname}`);
};

const handleDelete = (db: MockDatabase, pathname: string, config: AxiosRequestConfig) => {
  const parts = getPathParts(pathname);
  if (getDataMode() === 'shopify') {
    throw createError(config, 409, 'Shopify mode is read only. Switch back to Factory mode to edit data.');
  }
  if (parts[0] === 'admin' && parts[1] === 'users' && parts[2]) {
    db.users = db.users.filter(user => String(user.id) !== parts[2]);
    return createResponse(config, 200, { success: true });
  }
  throw createError(config, 404, `Route not found: ${pathname}`);
};

export const mockAxiosAdapter: AxiosAdapter = async (config) => {
  const mode = getDataMode();
  const db = await loadDb(mode);
  const url = parseUrl(config);
  const pathname = url.pathname.replace(/\/$/, '') || '/';
  const method = String(config.method || 'get').toLowerCase();

  try {
    let response: AxiosResponse<any>;
    if (method === 'get') response = handleGet(db, pathname, url, config);
    else if (method === 'post') response = handlePost(db, pathname, config);
    else if (method === 'delete') response = handleDelete(db, pathname, config);
    else if (method === 'put') response = createResponse(config, 200, { success: true });
    else throw createError(config, 405, `Unsupported method: ${method}`);

    await persist(mode);
    return response;
  } catch (error) {
    if (error instanceof AxiosError) throw error;
    throw createError(config, 500, error instanceof Error ? error.message : 'Unknown mock backend error');
  }
};
