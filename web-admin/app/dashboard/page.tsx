'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import { BrandMotion } from '@/components/BrandMotion';
import { StatCard } from '@/components/StatCard';
import { apiDelete, apiGet, apiPatch, apiPost, getWebStateId, type WebStateId } from '@/lib/client/api';
import { displayCatalogCode, displaySizeLabel, sortSizes } from '@/lib/client/catalog';
import { shopifyThumb } from '@/lib/client/imageUrl';
import { formatTimelineActorLabel } from '@/lib/shared/timelineDisplay';
import type { DashboardStats, FabricInventory, FabricStock, FabricUsedByProduct, ProductFabricRule, StageTimelineEntry, User, UserRole } from '@/lib/server/domain';
import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';
import { createClient } from '@supabase/supabase-js';

let globalSupabaseClient: any = null;

type InventoryRow = {
  id: string;
  sku: string;
  size: string;
  quantity: number;
  source: string;
  customSize?: string;
  isManualQuantity?: boolean;
  productId?: string;
  productHandle?: string;
  productTitle?: string;
  productVendor?: string;
  productType?: string;
  productTags?: string[];
  variantTitle?: string;
  variantPrice?: number;
  variantBarcode?: string;
  imageUrl?: string;
  descriptionHtml?: string;
  onlineStoreUrl?: string;
};

type FabricRow = FabricInventory;

type TeamUser = User & {
  isActive?: boolean;
  activeItems?: number;
  completedToday?: number;
  earningsToday?: number;
  earningsWeek?: number;
  earningsMonth?: number;
  productivityScore?: number;
  totalCompleted?: number;
  averageLeadHours?: number;
  dailySeries?: Array<{ date: string; completedItems: number; earnings: number }>;
};

type Worker = TeamUser;

type QcDecision = {
  approved: boolean;
  rejectionReason?: string;
};

type ItemRow = {
  id: string;
  orderId: string;
  productName: string;
  customerNote?: string;
  adminNote?: string;
  productImage?: string;
  sku: string;
  parentSku?: string;
  childSku?: string;
  displaySku?: string;
  subItemLabel?: string;
  size: string;
  quantity: number;
  barcode: string;
  currentStage: string;
  workflowStatus?: string;
  assignedWorkerId?: number;
  assignedWorkerName?: string;
  itemNotes?: string;
  priority?: string;
  inventoryUsed?: boolean;
  inventoryQuantityUsed?: number;
  inventorySource?: string;
  inventoryStatus?: 'pending' | 'in_stock' | 'out_of_stock';
  qrGeneratedAt?: string;
  qrGeneratedBy?: number;
  qrDownloadedAt?: string;
  qrQueueRemovedAt?: string;
  qcQueueRemovedAt?: string;
  createdAt?: string;
  updatedAt?: string;
  qcDecision?: QcDecision;
  previouslyRejected?: boolean;
  holdResolvedPending?: boolean;
  stageTimeline?: StageTimelineEntry[];
  productionCodes?: string[];
};

type OrderRow = {
  id: string;
  shopifyOrderId?: string;
  orderNumber: string;
  customer: string;
  customerNote?: string;
  phone?: string;
  customerEmail?: string;
  customerOrderCount?: number;
  shopifyCustomerUrl?: string;
  address?: string;
  pincode?: string;
  paymentType: string;
  financialStatus?: string;
  fulfillmentStatus?: string;
  orderValue: number;
  status: string;
  orderNotes?: string;
  adminNote?: string;
  totalItems?: number;
  dueDate: string;
  createdAt?: string;
  sizeVerified?: boolean;
  shippingMethod?: string;
  awbNumber?: string;
  cancelReason?: string;
  cancelledAt?: string;
  items: ItemRow[];
};

type DashboardPayload = {
  stats: DashboardStats;
  codPendingOrders: OrderRow[];
  prepaidPendingOrders: OrderRow[];
  allOrders: OrderRow[];
  workers: Worker[];
  fabricInventory: FabricRow[];
  productFabricRules: ProductFabricRule[];
  readyInventory: InventoryRow[];
  archivedMetrics?: {
    archivedOrderCount: number;
    archivedShippedCount: number;
    archivedCancelledCount: number;
    archivedDeliveredCount: number;
    productCounts: Record<string, number>;
    qcDecisionCount: number;
    qcRejectedCount: number;
  };
};

type OrdersListPayload = {
  orders: OrderRow[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
};

const mergeOrdersListPayloads = (base: OrdersListPayload | null, next: OrdersListPayload): OrdersListPayload => {
  if (!base) return next;
  const rows = new Map<string, OrderRow>();
  [...base.orders, ...next.orders].forEach((order) => rows.set(order.id, order));
  const orders = Array.from(rows.values()).sort((a, b) => {
    const createdDiff = (Date.parse(String(b.createdAt || '')) || 0) - (Date.parse(String(a.createdAt || '')) || 0);
    if (createdDiff !== 0) return createdDiff;
    return String(b.orderNumber || '').localeCompare(String(a.orderNumber || ''));
  });
  const pageSize = Math.max(base.pageSize || 0, next.pageSize || 0, orders.length || WORKBENCH_ORDER_PAGE_SIZE);
  const total = Math.max(orders.length, Number(base.total || 0) + Number(next.total || 0));
  return {
    orders,
    total,
    page: 1,
    pageSize,
    pageCount: Math.max(1, Math.ceil(total / Math.max(1, pageSize))),
  };
};

const emptyOrdersListPayload = (pageSize = WORKBENCH_ORDER_PAGE_SIZE): OrdersListPayload => ({
  orders: [],
  total: 0,
  page: 1,
  pageSize,
  pageCount: 1,
});

type OrderDetailsPayload = {
  order?: OrderRow;
  readyInventory?: InventoryRow[];
};

type OrderDatePreset = 'all' | 'today' | 'yesterday' | 'week' | 'month' | 'rollingTwoMonths' | 'year' | 'custom';
type ShipmentDatePreset = OrderDatePreset;
type OrderStatusFilter = 'all' | 'pendingConfirmation' | 'confirmed' | 'inManufacturing' | 'onHold' | 'readyForShipping' | 'shipped' | 'delivered' | 'cancelled';
type ShipmentTab = 'all' | 'partiallyReady' | 'readyForShipping';

type SessionUser = {
  id: number;
  name: string;
  role: string;
  phone?: string;
  email?: string;
  interface: 'admin' | 'manager';
};

type ShopifyCustomerSummary = {
  totalOrders?: number;
  shopifyCustomerUrl?: string;
};

type ViewTab =
  | 'home'
  | 'orders'
  | 'manufacturing'
  | 'inventory'
  | 'fabric'
  | 'workbench'
  | 'review'
  | 'manage'
  | 'wages'
  | 'team'
  | 'reports'
  | 'codes';

type OrdersTab = 'all' | 'cod' | 'prepaid';

type ManufacturingTab = 'pending' | 'all' | 'qr' | 'master-cutter' | 'tailor' | 'handwork' | 'qc' | 'hold' | 'noFabric';

type ReviewFilter = 'queue' | 'all' | 'cod' | 'prepaid' | 'inventory' | 'not-inventory';

type UserFormState = {
  name: string;
  phone: string;
  email: string;
  role: string;
  employeeId: string;
  bankId: string;
  isActive: boolean;
};

const itemFreshness = (item: Pick<ItemRow, 'updatedAt' | 'createdAt' | 'stageTimeline'> | null | undefined) => {
  if (!item) return 0;
  const timeline = Array.isArray(item.stageTimeline) ? item.stageTimeline : [];
  const timelineTime = timeline.reduce((latest, entry) => {
    const stamp = Date.parse(String(entry.completedAt || entry.startedAt || '')) || 0;
    return Math.max(latest, stamp);
  }, 0);
  return Math.max(
    Date.parse(String(item.updatedAt || '')) || 0,
    timelineTime,
    Date.parse(String(item.createdAt || '')) || 0,
  );
};

// Merge a freshly fetched order list with what we already have on screen.
//
// IMPORTANT: for any order NOT currently mid-optimistic-update (i.e. not "dirty"),
// we take the server's version verbatim. We only fall back to the timestamp-based
// freshness guard for orders the user just acted on and whose server confirmation
// may not yet be reflected. The old code compared absolute timestamps for EVERY
// item, which — on an admin machine whose clock runs fast — made `previous` look
// "newer" forever and permanently discarded valid server updates (stale-until-
// manual-refresh). Trusting the server for clean orders makes the merge immune to
// client clock skew.
// How long after a client-side optimistic patch we keep protecting that order/item from being
// reverted by an in-flight server snapshot that was read before the write committed.
const OPTIMISTIC_PATCH_WINDOW_MS = 15000;

const mergeFreshOrderList = (
  incoming: OrderRow[],
  previousItems: Map<string, ItemRow>,
  dirtyOrderIds: Set<string>,
  dirtyItemIds: Set<string>,
) => {
  return incoming.map((order) => {
    const orderDirty = dirtyOrderIds.has(order.id);
    // An order is also "dirty" if it contains an item the user just acted on directly (e.g. routed
    // for cutting/QC via applyItemPatch). Those routes never register an order-level optimistic
    // patch, so without this a background fetch whose DB snapshot was read BEFORE the route
    // committed clobbers the freshly-routed item straight back to `confirmed` — the item "bounces"
    // back to Inventory Check, that stale payload is persisted to the dashboard cache, and the next
    // poll/signal then re-advances it (re-showing its QR). See routeFromInventoryCheck.
    const hasDirtyItem = !orderDirty && order.items.some((item) => dirtyItemIds.has(item.id));
    if (!orderDirty && !hasDirtyItem) return order;
    const items = order.items.map((item) => {
      // Only freshness-guard the protected items: for a fully order-dirty order that's every item;
      // otherwise just the specific routed item(s). Both `previous` and `incoming` timestamps are
      // server-authoritative, so this compare is immune to admin client clock skew (the reason the
      // guard is scoped rather than applied to every item on every merge).
      if (!orderDirty && !dirtyItemIds.has(item.id)) return item;
      const previous = previousItems.get(item.id);
      return previous && itemFreshness(previous) > itemFreshness(item) ? previous : item;
    });
    // If keeping a fresher routed item left it past Inventory Check, the parent order cannot still be
    // `confirmed` (a stale snapshot would otherwise keep the order in the Inventory Check list while
    // its item shows cutting). Reconcile to match the optimistic applyItemPatch behaviour.
    const status = order.status === 'confirmed'
      && items.some((item) => ITEM_STAGES_AFTER_INVENTORY_CHECK.has(String(item.currentStage || item.workflowStatus || '')))
      ? 'inManufacturing'
      : order.status;
    return { ...order, status, items };
  });
};

const mergeFreshReadyInventory = (
  incoming: InventoryRow[],
  previous: InventoryRow[],
  dirtyInventoryIds: Set<string>,
) => {
  // The dashboard inventory query is timeboxed server-side and returns [] on timeout (common under
  // cross-region latency). Never let an empty snapshot wipe a list we already have — keep what we hold.
  if ((!incoming || incoming.length === 0) && previous.length > 0) return previous;
  const previousById = new Map(previous.map((row) => [row.id, row] as const));
  const incomingIds = new Set(incoming.map((row) => row.id));
  // For a just-saved row, prefer the optimistic value we already hold over a possibly-stale snapshot.
  const merged = incoming.map((row) =>
    dirtyInventoryIds.has(row.id) && previousById.has(row.id)
      ? { ...row, ...previousById.get(row.id)! }
      : row);
  // Re-attach recently-saved rows the snapshot dropped (stale/timed-out read) so they don't vanish.
  previous.forEach((row) => {
    if (dirtyInventoryIds.has(row.id) && !incomingIds.has(row.id)) merged.push(row);
  });
  return merged;
};

const mergeFreshDashboardPayload = (
  previous: DashboardPayload | null,
  incoming: DashboardPayload,
  dirtyOrderIds: Set<string>,
  dirtyItemIds: Set<string>,
  dirtyInventoryIds: Set<string>,
) => {
  if (!previous) return incoming;
  const previousItems = new Map(previous.allOrders.flatMap((order) => order.items.map((item) => [item.id, item] as const)));
  return {
    ...incoming,
    allOrders: mergeFreshOrderList(incoming.allOrders, previousItems, dirtyOrderIds, dirtyItemIds),
    codPendingOrders: mergeFreshOrderList(incoming.codPendingOrders, previousItems, dirtyOrderIds, dirtyItemIds),
    prepaidPendingOrders: mergeFreshOrderList(incoming.prepaidPendingOrders, previousItems, dirtyOrderIds, dirtyItemIds),
    readyInventory: mergeFreshReadyInventory(incoming.readyInventory || [], previous.readyInventory || [], dirtyInventoryIds),
  };
};

type CodeRow = {
  id: string;
  label: string;
  value: string;
  orderNumber: string;
  sku: string;
  size: string;
  quantity: number;
  orderStatus: string;
  createdAt?: string;
  inventoryTag: 'IN-Y' | 'IN-N' | 'IN-P';
  productionCodes: string[];
  customerName?: string;
  customSize?: string;
  itemNote?: string;
};

type CodeMode = 'barcode' | 'qr';
type CodeFilterPreset = 'all' | 'recent' | 'not-manufacturing' | 'today' | 'yesterday' | 'week';

const ACTIVE_ASSIGNMENT_STAGES = new Set([
  'inCutting',
  'inStitching',
  'inHandwork',
  'inRework',
  'readyForRework',
  'rework',
  'inPackaging',
]);

const formatShopifyDateTime = (value?: string) => {
  if (!value) return 'N/A';
  const stamp = new Date(value);
  if (Number.isNaN(stamp.getTime())) return 'N/A';
  const today = new Date();
  // Day boundaries and Today/Yesterday labels are in IST (the shop's day), not the viewer's browser TZ.
  const istDayStart = (d: Date) => {
    const shifted = new Date(d.getTime() + 19800000);
    return Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
  };
  const diffDays = Math.round((istDayStart(today) - istDayStart(stamp)) / (24 * 60 * 60 * 1000));
  const time = new Intl.DateTimeFormat('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  }).format(stamp);
  if (diffDays === 0) return `Today at ${time}`;
  if (diffDays === 1) return `Yesterday at ${time}`;

  return new Intl.DateTimeFormat('en-US', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).format(stamp) + ` at ${time}`;
};

const formatFulfillmentLabel = (value?: string) => {
  const token = String(value || '').trim();
  if (!token) return 'Unfulfilled';
  return token
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (match) => match.toUpperCase());
};

const DASHBOARD_CACHE_KEY = 'indubindu:web-admin:dashboard-cache';
const DASHBOARD_CACHE_VERSION = 2;
const DASHBOARD_VERSION_KEY = 'indubindu:web-admin:dashboard-version';

type DashboardCacheSnapshot = {
  version: number;
  payload: DashboardPayload;
  currentUser: SessionUser | null;
  viewTab: ViewTab;
  activeOrderId: string | null;
  savedAt: string;
};

const isDashboardPayload = (value: unknown): value is DashboardPayload => {
  if (!value || typeof value !== 'object') return false;
  const payload = value as Partial<DashboardPayload>;
  return Array.isArray(payload.allOrders)
    && Array.isArray(payload.readyInventory)
    && Array.isArray(payload.workers)
    && Array.isArray(payload.fabricInventory)
    && Array.isArray(payload.productFabricRules)
    && Array.isArray(payload.codPendingOrders)
    && Array.isArray(payload.prepaidPendingOrders)
    && typeof payload.stats === 'object'
    && payload.stats !== null;
};

const readDashboardCache = (): DashboardCacheSnapshot | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(DASHBOARD_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DashboardCacheSnapshot> | null;
    if (parsed?.version !== DASHBOARD_CACHE_VERSION || !isDashboardPayload(parsed.payload)) {
      window.localStorage.removeItem(DASHBOARD_CACHE_KEY);
      return null;
    }
    return {
      version: DASHBOARD_CACHE_VERSION,
      payload: parsed.payload,
      currentUser: (parsed.currentUser as SessionUser | null) || null,
      viewTab: (parsed.viewTab as ViewTab) || 'orders',
      activeOrderId: typeof parsed.activeOrderId === 'string' ? parsed.activeOrderId : null,
      savedAt: String(parsed.savedAt || ''),
    };
  } catch {
    return null;
  }
};

const writeDashboardCache = (snapshot: DashboardCacheSnapshot) => {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DASHBOARD_CACHE_KEY, JSON.stringify({
      ...snapshot,
      version: DASHBOARD_CACHE_VERSION,
    }));
  } catch {
    // Ignore storage failures.
  }
};

const ORDER_CACHE_PREFIX = 'indubindu:web-admin:order-cache:';

const ITEM_STAGES_AFTER_INVENTORY_CHECK = new Set([
  'readyForCutting',
  'inCutting',
  'readyForStitching',
  'inStitching',
  'readyForQc',
  'inQualityCheck',
  'readyForRework',
  'inRework',
  'readyForShipping',
]);

const mergeCachedOrderItem = (updatedItem: ItemRow) => {
  if (typeof window === 'undefined' || !updatedItem.orderId) return;
  try {
    const cacheKey = `${ORDER_CACHE_PREFIX}${updatedItem.orderId}`;
    const raw = window.localStorage.getItem(cacheKey);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    const order = parsed?.order;
    if (!order || !Array.isArray(order.items)) return;

    const mergedItems = order.items.map((item: ItemRow) => (
      item.id === updatedItem.id
        ? { ...item, ...updatedItem, assignedWorkerId: updatedItem.assignedWorkerId, assignedWorkerName: updatedItem.assignedWorkerName }
        : item
    ));
    const stage = String(updatedItem.currentStage || updatedItem.workflowStatus || '');
    const nextOrderStatus = order.status === 'confirmed' && ITEM_STAGES_AFTER_INVENTORY_CHECK.has(stage)
      ? 'inManufacturing'
      : order.status;

    window.localStorage.setItem(cacheKey, JSON.stringify({
      ...parsed,
      order: {
        ...order,
        status: nextOrderStatus,
        items: mergedItems,
      },
      savedAt: new Date().toISOString(),
    }));
  } catch {
    // Cache is only an instant-render hint; live API remains authoritative.
  }
};

const updateDashboardCacheWithItem = (updatedItem: ItemRow, savedAt = new Date().toISOString()) => {
  if (typeof window === 'undefined' || !updatedItem?.id) return;
  try {
    const raw = window.localStorage.getItem(DASHBOARD_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed?.payload || typeof parsed.payload !== 'object') return;

    const mergeItem = (item: ItemRow) => item.id === updatedItem.id
      ? { ...item, ...updatedItem, assignedWorkerId: updatedItem.assignedWorkerId, assignedWorkerName: updatedItem.assignedWorkerName }
      : item;
    const mergeOrderForItem = (order: OrderRow) => {
      const hasItem = Array.isArray(order.items) && order.items.some((item) => item.id === updatedItem.id);
      if (!hasItem) return order;
      const stage = String(updatedItem.currentStage || updatedItem.workflowStatus || '');
      return {
        ...order,
        status: order.status === 'confirmed' && ITEM_STAGES_AFTER_INVENTORY_CHECK.has(stage)
          ? 'inManufacturing'
          : order.status,
        items: order.items.map(mergeItem),
      };
    };

    parsed.payload = {
      ...parsed.payload,
      allOrders: Array.isArray(parsed.payload.allOrders) ? parsed.payload.allOrders.map(mergeOrderForItem) : parsed.payload.allOrders,
      codPendingOrders: Array.isArray(parsed.payload.codPendingOrders) ? parsed.payload.codPendingOrders.map(mergeOrderForItem) : parsed.payload.codPendingOrders,
      prepaidPendingOrders: Array.isArray(parsed.payload.prepaidPendingOrders) ? parsed.payload.prepaidPendingOrders.map(mergeOrderForItem) : parsed.payload.prepaidPendingOrders,
    };
    parsed.savedAt = savedAt;
    window.localStorage.setItem(DASHBOARD_CACHE_KEY, JSON.stringify(parsed));
  } catch {
    // Cache is only a fast-render hint; live API remains authoritative.
  }
};

const updateDashboardCacheWithInventory = (updatedRow: Partial<InventoryRow> | null | undefined, savedAt = new Date().toISOString()) => {
  if (typeof window === 'undefined' || !updatedRow?.id) return;
  try {
    const raw = window.localStorage.getItem(DASHBOARD_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed?.payload || typeof parsed.payload !== 'object') return;
    const list: InventoryRow[] = Array.isArray(parsed.payload.readyInventory) ? parsed.payload.readyInventory : [];
    parsed.payload = {
      ...parsed.payload,
      readyInventory: list.some((row) => row.id === updatedRow.id)
        ? list.map((row) => row.id === updatedRow.id ? { ...row, ...updatedRow } : row)
        : [...list, updatedRow as InventoryRow],
    };
    parsed.savedAt = savedAt;
    window.localStorage.setItem(DASHBOARD_CACHE_KEY, JSON.stringify(parsed));
  } catch {
    // Cache is only a fast-render hint; live API remains authoritative.
  }
};

const bumpDashboardVersion = (stamp = Date.now()) => {
  if (typeof window === 'undefined') return new Date(stamp).toISOString();
  const iso = new Date(stamp).toISOString();
  try {
    window.localStorage.setItem(DASHBOARD_VERSION_KEY, String(stamp));
  } catch {
    // Ignore storage failures.
  }
  return iso;
};

const WORKER_REQUIRED_STAGES = new Set([
  'inCutting',
  'inStitching',
  'inHandwork',
  'inRework',
  'readyForRework',
  'rework',
  'inPackaging',
]);

const ASSIGNABLE_ROLE_BY_STAGE: Record<string, string[]> = {
  readyForCutting: ['cutting'],
  inCutting: ['cutting'],
  readyForStitching: ['tailor'],
  inStitching: ['tailor'],
  readyForRework: ['tailor'],
  inRework: ['tailor'],
  rework: ['tailor'],
  readyForHandwork: ['handwork'],
  inHandwork: ['handwork'],
  readyForQc: ['qc'],
  inQualityCheck: ['qc'],
  readyForPackaging: ['packing'],
  inPackaging: ['packing'],
  readyForShipping: ['packing'],
};

type InventoryGroupedRow = {
  sku: string;
  productName?: string;
  quantity: number;
  image?: string;
  sizes: Array<{ size: string; quantity: number }>;
  sources: string[];
};

const PDF_PAGE_MARGIN_MM = 10;
const CODES_PAGE_SIZE = 60;
const PDF_EXPORT_BATCH_SIZE = 350;

const renderCodeDataUrl = async (
  canvas: HTMLCanvasElement,
  mode: CodeMode,
  value: string,
  barcodeRenderer?: ((element: HTMLCanvasElement, content: string, options: Record<string, unknown>) => void) | null,
  qrRenderer?: { toCanvas: (element: HTMLCanvasElement, content: string, options: Record<string, unknown>) => Promise<void> } | null,
) => {
  if (mode === 'barcode') {
    if (!barcodeRenderer) throw new Error('Barcode renderer unavailable.');
    canvas.width = 900;
    canvas.height = 240;
    barcodeRenderer(canvas, value, {
      format: 'CODE128',
      displayValue: false,
      margin: 0,
      width: 2,
      height: 120,
      lineColor: '#111111',
      background: '#ffffff',
    });
  } else {
    if (!qrRenderer) throw new Error('QR renderer unavailable.');
    canvas.width = 360;
    canvas.height = 360;
    await qrRenderer.toCanvas(canvas, value, {
      width: 320,
      margin: 1,
      errorCorrectionLevel: 'H',
      color: {
        dark: '#111111',
        light: '#ffffff',
      },
    });
  }

  return canvas.toDataURL('image/png');
};

// Handwork is no longer a role — removed from the roles selectable when adding/editing a worker.
const MANAGER_TEAM_ROLES = ['manager', 'cutting', 'tailor', 'qc'];
const MANUFACTURING_TEAM_ROLES = ['cutting', 'tailor', 'qc'];
const TEAM_PAGE_SIZE = 6;
const REVIEW_PAGE_SIZE = 8;
const WORKBENCH_ORDER_PAGE_SIZE = 50;
const READY_INVENTORY_PAGE_SIZE = 12;
const SHIPMENT_PAGE_SIZE = 50;
const WAGES_PAGE_SIZE = 100;
const FABRIC_PAGE_SIZE = 25;
const TERMINAL_ITEM_STAGES = new Set(['shipped', 'delivered', 'cancelled']);
const TERMINAL_ORDER_STATUSES = new Set(['shipped', 'delivered', 'cancelled']);

// Public storefront URL for a product, derived from its title (same slug logic as the order detail
// page). Used so product links open the live indubindu.com product instead of the internal page.
const getPublicProductUrl = (productName?: string) => {
  const slug = String(productName || '')
    .trim()
    .toLowerCase()
    .replace(/['"]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug ? `https://www.indubindu.com/products/${slug}` : null;
};

const normalizeInventorySizeToken = (value: unknown) => String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '');
const normalizeText = (value: unknown) => String(value || '').trim();
const normalizeSize = normalizeInventorySizeToken;

const CUSTOM_SIZE_SEP = ':::';

const parseCustomSize = (value: string | undefined) => {
  // NOTE: do NOT trim here. This runs on every keystroke to populate the Top/Bottom inputs; trimming
  // would strip a space the moment it is typed (a space is momentarily trailing), making it impossible
  // to type spaces in the boxes. Whitespace is normalized once at save time (finalizeCustomSize).
  const str = String(value ?? '');
  if (str.includes(CUSTOM_SIZE_SEP)) {
    const [top, btm = ''] = str.split(CUSTOM_SIZE_SEP);
    return { top, btm };
  }
  return { top: str, btm: '' };
};

const combineCustomSize = (top: string, btm: string) => {
  // Keep the separator while a bottom value is being entered so the two halves stay independent.
  // No trimming during editing (see parseCustomSize) — spaces must survive each keystroke.
  if (!btm) return top;
  return `${top}${CUSTOM_SIZE_SEP}${btm}`;
};

// Trim each half only when persisting, so stored values stay clean without breaking live typing.
const finalizeCustomSize = (value: string | undefined) => {
  const { top, btm } = parseCustomSize(value);
  const t = top.trim();
  const b = btm.trim();
  return b ? `${t}${CUSTOM_SIZE_SEP}${b}` : t;
};

const extractCatalogCode = (value: unknown) => {
  const token = String(value || '').trim();
  const matches = token.match(/\b[A-Z]{1,4}\d{1,3}[A-Z]\d{2,5}[A-Z]?\b/gi);
  return matches?.length ? String(matches[matches.length - 1]).toUpperCase() : '';
};

const productionCodesForCatalogCode = (value: unknown) => {
  const code = extractCatalogCode(value) || String(value || '').trim().toUpperCase();
  return code ? [code] : [];
};

const displayDualSku = (value: unknown) => {
  const raw = String(value || '').trim().toUpperCase();
  const match = raw.match(/(KS\d{1,3}[A-Z]\d{2,5}D)/);
  if (match) return match[1];
  if (raw.includes('-')) return raw.replace(/\s*-\s*/g, '-');
  const codes = productionCodesForCatalogCode(value).filter(Boolean);
  return codes.length > 1 ? codes.join('-') : (codes[0] || String(value || '').trim());
};

/** Returns the KS body segment if this SKU is a dual Kurta+Pants set, else null. */
const extractDualBody = (value: unknown): string | null => {
  const code = String(value || '').trim().toUpperCase();
  if (!code.includes('KS')) return null;
  const match = code.match(/KS(\d{1,3}[A-Z]\d{2,5})D/);
  if (match) return match[1];
  // Fallback for non-standard KS SKUs
  const idx = code.indexOf('KS');
  let body = code.slice(idx + 2);
  if (body.endsWith('D')) body = body.slice(0, -1);
  body = body.replace(/^[^A-Z0-9]+|[^A-Z0-9]+$/gi, '');
  return body || 'SET';
};

const buildDualQrValue = (barcode: string, piece: 'KK' | 'KP') => `${String(barcode || '').trim()}::${piece}`;

const getInventorySku = (item: Pick<ItemRow, 'childSku' | 'sku'>) => String(item.childSku || item.sku || '').trim();

const stageOptions = [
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
  'readyForShipping',
  'shipped',
  'delivered',
];

const workflowBuckets = {
  cutting: ['readyForCutting', 'inCutting'],
  stitching: ['readyForStitching', 'inStitching'],
  handwork: ['readyForHandwork', 'inHandwork'],
  qc: ['readyForQc', 'inQualityCheck', 'readyForRework', 'inRework', 'rework'],
  packing: ['readyForShipping'],
};

const MANUFACTURING_ALL_STAGES = new Set([
  'confirmed',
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
  'readyForShipping',
  'shipped',
  'delivered',
]);

const getCutterNameForItem = (item: ItemRow) => {
  const timeline = Array.isArray(item.stageTimeline) ? item.stageTimeline : [];
  const cutterStage = [...timeline].reverse().find((entry) => String(entry.stage || '') === 'inCutting' && String(entry.workerName || '').trim());
  if (cutterStage?.workerName) return String(cutterStage.workerName).trim();
  if (String(item.currentStage || item.workflowStatus || '') === 'inCutting' && String(item.assignedWorkerName || '').trim()) {
    return String(item.assignedWorkerName).trim();
  }
  return 'Unassigned';
};

const getAssignedNameForStage = (item: ItemRow) => {
  return String(item.assignedWorkerName || '').trim() || 'Unassigned';
};

const getQcStatusLabel = (item: ItemRow) => {
  const stage = String(item.currentStage || item.workflowStatus || '').trim();
  if (stage === 'readyForQc') return 'To be checked';
  if (stage === 'inQualityCheck') return 'In Quality Check';
  if (['readyForRework', 'inRework', 'rework'].includes(stage)) return 'Rejected';
  if (!item.qcDecision) return 'To be checked';
  return item.qcDecision.approved ? 'Accepted' : 'Rejected';
};

const getQcStatusClassName = (item: ItemRow) => {
  const label = getQcStatusLabel(item);
  if (label === 'Accepted') return 'status-confirmed';
  if (label === 'Rejected') return 'status-cancelled';
  return 'status-pending';
};

const BulkStatusIndicator = ({ status, error }: { status?: 'processing' | 'success' | 'error', error?: string }) => {
  if (!status) return null;
  if (status === 'processing') return <span title="Processing" className="notice-spinner" style={{ display: 'inline-block', width: 14, height: 14, verticalAlign: 'middle', marginLeft: 6 }} />;
  if (status === 'success') return <span title="Success" style={{ display: 'inline-block', width: 12, height: 12, backgroundColor: 'var(--success)', borderRadius: '50%', verticalAlign: 'middle', marginLeft: 6 }} />;
  if (status === 'error') return <span title={error || 'Error'} style={{ display: 'inline-block', width: 12, height: 12, backgroundColor: 'var(--error)', borderRadius: '50%', verticalAlign: 'middle', marginLeft: 6, cursor: 'help' }} />;
  return null;
};

const getShipmentSummary = (order: OrderRow) => {
  // Removed/replaced(old) items are out of the order — exclude them from EVERY shipment count (ready,
  // active, total, shipped). Otherwise a single-item order whose item was replaced reads as "1 of 2 →
  // partially ready" because the dead removed row is still counted. The replacement (a normal item) and
  // any noFabric item (legitimately not-ready, so it keeps the order partial) are kept.
  const items = (Array.isArray(order.items) ? order.items : [])
    .filter((item) => !(item as any).removed && String(item.currentStage || item.workflowStatus || '').trim() !== 'removed');
  const orderStatus = String(order.status || '').trim();
  const terminalOrder = TERMINAL_ORDER_STATUSES.has(orderStatus);
  const normalizeShipmentStage = (item: ItemRow) => {
    const stage = String(item.currentStage || item.workflowStatus || '').trim();
    if (stage === 'readyForPackaging' || stage === 'inPackaging') return 'readyForShipping';
    return stage;
  };
  const formatShipmentItemLabel = (item: ItemRow) => {
    const sizeLabel = displaySizeLabel(item.size || '');
    return sizeLabel && sizeLabel !== 'N/A'
      ? `${item.productName} (${sizeLabel})`
      : item.productName;
  };
  const readyItems = items.filter((item) => normalizeShipmentStage(item) === 'readyForShipping');
  const shippedItems = items.filter((item) => ['shipped', 'delivered'].includes(String(item.currentStage || item.workflowStatus || '').trim()));
  const activeItems = items.filter(
    (item) => !['shipped', 'delivered', 'cancelled'].includes(String(item.currentStage || item.workflowStatus || '').trim())
  );
  const totalCount = items.length;
  const readyCount = readyItems.length;
  const totalActiveCount = activeItems.length;
  const readyActiveCount = activeItems.filter((item) => normalizeShipmentStage(item) === 'readyForShipping').length;
  const latestReadyAt = items.reduce((latest, item) => {
    const stageTimeline = Array.isArray(item.stageTimeline) ? item.stageTimeline : [];
    const itemReadyAt = [...stageTimeline]
      .reverse()
      .find((entry) => {
        const itemStage = normalizeShipmentStage(item);
        const timelineStage = String(entry.stage || '').trim();
        return itemStage === 'readyForShipping' && (timelineStage === 'readyForShipping' || timelineStage === 'readyForPackaging' || timelineStage === 'inPackaging');
      })
      ?.startedAt
      || '';
    const stamp = Date.parse(itemReadyAt);
    return Number.isFinite(stamp) && stamp > latest ? stamp : latest;
  }, 0);

  const shipmentStatus = orderStatus === 'cancelled'
    ? 'pending'
    : terminalOrder
    ? 'shipped'
    : readyActiveCount > 0 && readyActiveCount < totalActiveCount
      ? 'partiallyReady'
      : readyActiveCount > 0 && totalActiveCount > 0
        ? 'readyForShipping'
        : shippedItems.length === totalCount && totalCount > 0
          ? 'shipped'
          : 'pending';

  const itemsReadyLabel = shipmentStatus === 'readyForShipping'
    ? `${totalCount}`
    : shipmentStatus === 'shipped'
      ? `${totalCount}`
      : `${readyCount}/${totalCount || 0}`;

  const readyItemSummary = shipmentStatus === 'partiallyReady'
    ? readyItems.map(formatShipmentItemLabel).join(', ')
    : shipmentStatus === 'readyForShipping'
      ? `${totalCount} item${totalCount === 1 ? '' : 's'} ready`
      : shipmentStatus === 'shipped'
        ? `${items.length} item${items.length === 1 ? '' : 's'} shipped`
        : `${readyCount} item${readyCount === 1 ? '' : 's'} ready`;

  return {
    shipmentStatus,
    itemsReadyLabel,
    readyItemSummary,
    readyCount,
    totalCount,
    hasSelectableRows: shipmentStatus === 'readyForShipping',
    latestReadyAt,
  };
};

const formatStageLabel = (value?: string) => {
  const token = String(value || '').trim();
  if (!token) return 'Unknown';
  return token
    .replace(/([A-Z])/g, ' $1')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^./, (match) => match.toUpperCase());
};

async function pMap<T, R>(
  items: T[],
  mapper: (item: T) => Promise<R>,
  concurrency = 6
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  const queue = items.map((item, index) => ({ item, index }));
  const worker = async () => {
    while (queue.length > 0) {
      const current = queue.shift();
      if (!current) break;
      results[current.index] = await mapper(current.item);
    }
  };
  await Promise.all(Array.from({ length: concurrency }).map(() => worker()));
  return results;
}

function DashboardPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [isMounted, setIsMounted] = useState(false);
  const [payload, setPayload] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [bulkStatuses, setBulkStatuses] = useState<Record<string, { status: 'processing' | 'success' | 'error', error?: string }>>({});
  const [error, setError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<SessionUser | null>(null);
  const [stateId] = useState<WebStateId>('shopify-cache');
  const [viewTab, setViewTab] = useState<ViewTab>('orders');
  const [ordersTab, setOrdersTab] = useState<OrdersTab>('cod');
  const [manufacturingTab, setManufacturingTab] = useState<ManufacturingTab>('qr');
  const [selectedOrderRows, setSelectedOrderRows] = useState<Record<string, boolean>>({});
  const [selectedPendingItems, setSelectedPendingItems] = useState<Record<string, boolean>>({});
  const [selectedManufacturingItems, setSelectedManufacturingItems] = useState<Record<string, boolean>>({});
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>('queue');
  const [reviewSearch, setReviewSearch] = useState('');
  const [reviewPage, setReviewPage] = useState(1);
  const [orderPage, setOrderPage] = useState(1);
  const [readyInventoryPage, setReadyInventoryPage] = useState(1);
  const [inventorySearchDraft, setInventorySearchDraft] = useState('');
  const [inventorySearch, setInventorySearch] = useState('');
  const [inventoryQtyDraft, setInventoryQtyDraft] = useState<Record<string, string>>({});
  const [inventorySizeDraft, setInventorySizeDraft] = useState<Record<string, string>>({});
  const [savingInventoryRowIds, setSavingInventoryRowIds] = useState<Record<string, boolean>>({});
  const [savingInventoryBulk, setSavingInventoryBulk] = useState(false);
  const [routingInventoryItemIds, setRoutingInventoryItemIds] = useState<Record<string, boolean>>({});
  const routingInventoryItemIdsRef = useRef<Record<string, boolean>>({});
  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');
  const activeOrdersRequestKeyRef = useRef('');
  const ordersSearchCacheRef = useRef(new Map<string, OrdersListPayload>());
  const prevTabRef = useRef<ViewTab | undefined>(undefined);

  const commitSearch = useCallback(() => {
    const nextSearch = searchDraft.trim();
    // Only commit if there are alphanumeric characters, otherwise keep search empty
    const hasAlphanumeric = /[a-zA-Z0-9]/.test(nextSearch);
    setSearch((current) => {
      const target = hasAlphanumeric ? nextSearch : '';
      return current === target ? current : target;
    });
  }, [searchDraft]);

  const handleSearchKeyDown = useCallback((event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    commitSearch();
  }, [commitSearch]);

  // Reset/Clear search if searchDraft is modified (deleting characters or typing new ones clears search results instantly)
  useEffect(() => {
    if (!/[a-zA-Z0-9]/.test(searchDraft)) {
      setSearch('');
      return;
    }
    if (search && searchDraft !== search) {
      setSearch('');
    }
  }, [searchDraft, search]);

  // Debounce inventory search so the useMemo filter runs once after typing stops, not on every keystroke
  useEffect(() => {
    if (!/[a-zA-Z0-9]/.test(inventorySearchDraft)) {
      setInventorySearch('');
      return;
    }
    const timer = setTimeout(() => setInventorySearch(inventorySearchDraft), 300);
    return () => clearTimeout(timer);
  }, [inventorySearchDraft]);

  const [manufacturingSearchDraft, setManufacturingSearchDraft] = useState('');
  const [manufacturingSearch, setManufacturingSearch] = useState('');

  // Debounce manufacturing search — prevents re-filtering on every keystroke
  useEffect(() => {
    if (!/[a-zA-Z0-9]/.test(manufacturingSearchDraft)) {
      setManufacturingSearch('');
      return;
    }
    const timer = setTimeout(() => setManufacturingSearch(manufacturingSearchDraft), 300);
    return () => clearTimeout(timer);
  }, [manufacturingSearchDraft]);
  const [filterPayment, setFilterPayment] = useState<'all' | 'cod' | 'prepaid'>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [filterSku, setFilterSku] = useState('');
  const [filterFrom, setFilterFrom] = useState('');
  const [filterTo, setFilterTo] = useState('');
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [pincode, setPincode] = useState('');
  const [shippingMethod, setShippingMethod] = useState('');
  const [awbNumber, setAwbNumber] = useState('');
  const [itemStageDraft, setItemStageDraft] = useState<Record<string, string>>({});
  const [itemSizeDraft, setItemSizeDraft] = useState<Record<string, string>>({});
  const [itemNoteDraft, setItemNoteDraft] = useState<Record<string, string>>({});
  const [itemWorkerDraft, setItemWorkerDraft] = useState<Record<string, string>>({});
  const [savingItemNoteIds, setSavingItemNoteIds] = useState<Record<string, boolean>>({});
  const [activeCustomerSummary, setActiveCustomerSummary] = useState<ShopifyCustomerSummary | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [barcodeSearch, setBarcodeSearch] = useState('');
  const [focusedItemId, setFocusedItemId] = useState<string | null>(null);
  const [teamUsers, setTeamUsers] = useState<TeamUser[]>([]);
  const [teamLoading, setTeamLoading] = useState(false);
  const [teamLoaded, setTeamLoaded] = useState(false);
  const [teamSearch, setTeamSearch] = useState('');
  const [teamRoleFilter, setTeamRoleFilter] = useState('all');
  const [teamPage, setTeamPage] = useState(1);
  const [ordersList, setOrdersList] = useState<OrdersListPayload | null>(null);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [olderOrdersLoading, setOlderOrdersLoading] = useState(false);
  const [ordersRefreshTick, setOrdersRefreshTick] = useState(0);
  const [orderStatusFilter, setOrderStatusFilter] = useState<OrderStatusFilter>('all');
  const [orderDatePreset, setOrderDatePreset] = useState<OrderDatePreset>('all');
  const [orderDateFrom, setOrderDateFrom] = useState('');
  const [orderDateTo, setOrderDateTo] = useState('');
  const [orderPageDraft, setOrderPageDraft] = useState('1');
  const [showUserModal, setShowUserModal] = useState(false);
  const [editingUserId, setEditingUserId] = useState<number | null>(null);
  const [userForm, setUserForm] = useState<UserFormState>({
    name: '',
    phone: '',
    email: '',
    role: 'tailor',
    employeeId: '',
    bankId: '',
    isActive: true,
  });
  const [workerProfile, setWorkerProfile] = useState<TeamUser | null>(null);
  const [editingProfileName, setEditingProfileName] = useState('');
  const [editingProfilePhone, setEditingProfilePhone] = useState('');
  const [editingProfileEmail, setEditingProfileEmail] = useState('');
  const [editingProfileRole, setEditingProfileRole] = useState<UserRole>('tailor');
  const [editingProfileEmpId, setEditingProfileEmpId] = useState('');
  const [codeMode, setCodeMode] = useState<CodeMode>('barcode');
  const [codeSearch, setCodeSearch] = useState('');
  const [codeFilterPreset, setCodeFilterPreset] = useState<CodeFilterPreset>('all');
  const [recentGeneratedCodeIds, setRecentGeneratedCodeIds] = useState<string[]>([]);
  const [codePage, setCodePage] = useState(1);
  const [selectedCodes, setSelectedCodes] = useState<Record<string, boolean>>({});
  const [manageSearchDraft, setManageSearchDraft] = useState('');
  const [manageSearch, setManageSearch] = useState('');

  // Debounce manage/shipment search — prevents re-filtering on every keystroke
  useEffect(() => {
    if (!/[a-zA-Z0-9]/.test(manageSearchDraft)) {
      setManageSearch('');
      return;
    }
    const timer = setTimeout(() => setManageSearch(manageSearchDraft), 300);
    return () => clearTimeout(timer);
  }, [manageSearchDraft]);
  const [manageStatusFilter, setManageStatusFilter] = useState<ShipmentTab>('all');
  const [manageDatePreset, setManageDatePreset] = useState<ShipmentDatePreset>('all');
  const [manageFrom, setManageFrom] = useState('');
  const [manageTo, setManageTo] = useState('');
  const [wagesSearch, setWagesSearch] = useState('');
  const [wagesDatePreset, setWagesDatePreset] = useState<OrderDatePreset>('today');
  const [wagesFrom, setWagesFrom] = useState('');
  const [wagesTo, setWagesTo] = useState('');
  const [wagesPage, setWagesPage] = useState(1);
  const [wagesPageDraft, setWagesPageDraft] = useState('1');
  const [selectedWagesWorkers, setSelectedWagesWorkers] = useState<Record<number, boolean>>({});
  const [exportingWages, setExportingWages] = useState(false);
  const [showWagesRatesConfig, setShowWagesRatesConfig] = useState(false);
  const [wagesConfigTab, setWagesConfigTab] = useState<'stitching' | 'cutting' | 'qc' | 'rejection'>('stitching');
  // Fabric Inventory (see fabric.md v2)
  const [fabricTab, setFabricTab] = useState<'fabrics' | 'warnings'>('fabrics');
  const [fabricList, setFabricList] = useState<FabricStock[]>([]);
  const [fabricLoading, setFabricLoading] = useState(false);
  const [fabricThresholdDraft, setFabricThresholdDraft] = useState<Record<string, string>>({});
  const [fabricRestockDraft, setFabricRestockDraft] = useState<Record<string, string>>({});
  const [fabricBusy, setFabricBusy] = useState<Record<string, boolean>>({});
  const [fabricUsedByModal, setFabricUsedByModal] = useState<{ code: string; products: FabricUsedByProduct[]; loading: boolean } | null>(null);
  const [fabricImageZoom, setFabricImageZoom] = useState<{ url: string; label: string } | null>(null);
  const [fabricImageEdit, setFabricImageEdit] = useState<{ code: string; url: string } | null>(null);
  const [fabricSyncingRules, setFabricSyncingRules] = useState(false);
  const [fabricSyncingCatalog, setFabricSyncingCatalog] = useState(false);
  // No Fabric tab (items flagged by the view-only app user; resolved here via remove / replace SKU).
  // The list is derived from the dashboard payload (noFabricRows), not a separate fetch.
  const [selectedNoFabric, setSelectedNoFabric] = useState<Record<string, boolean>>({});
  const [noFabricReplaceDraft, setNoFabricReplaceDraft] = useState<Record<string, string>>({});
  const [noFabricBusy, setNoFabricBusy] = useState<Record<string, boolean>>({});
  const [fabricSearch, setFabricSearch] = useState('');
  const [fabricPage, setFabricPage] = useState(1);
  const [wagesProductTypes, setWagesProductTypes] = useState<string[]>([]);
  // canonical key → original Shopify product-type label (shown verbatim for clarity)
  const [wagesProductTypeLabels, setWagesProductTypeLabels] = useState<Record<string, string>>({});
  const [wagesRates, setWagesRates] = useState<{ stitching: Record<string, number>; cutting: Record<string, number>; qc: Record<string, number> }>({
    stitching: {},
    cutting: {},
    qc: {},
  });
  const [savingWagesRates, setSavingWagesRates] = useState(false);
  // Single global rejection wage: +this to QC on every rejection, -this from the tailor on every rework.
  const [rejectionRate, setRejectionRate] = useState(0);
  const [managePages, setManagePages] = useState<Record<ShipmentTab, number>>({
    all: 1,
    partiallyReady: 1,
    readyForShipping: 1,
  });
  const [managePageDrafts, setManagePageDrafts] = useState<Record<ShipmentTab, string>>({
    all: '1',
    partiallyReady: '1',
    readyForShipping: '1',
  });
  const [selectedManageOrders, setSelectedManageOrders] = useState<Record<string, boolean>>({});
  const [selectedManageItems, setSelectedManageItems] = useState<Record<string, boolean>>({});
  const selectedManageOrderCount = useMemo(() => {
    return Object.keys(selectedManageOrders).filter((id) => selectedManageOrders[id]).length;
  }, [selectedManageOrders]);
  const [exportingCodes, setExportingCodes] = useState(false);
  const [exportProgressLabel, setExportProgressLabel] = useState('');
  const [toasts, setToasts] = useState<Array<{ id: string, type: 'info' | 'success' | 'error', message: string, persist?: boolean }>>([]);
  const [actionStates, setActionStates] = useState<Record<string, 'processing' | 'success'>>({});
  const optimisticPatchesRef = useRef<Record<string, { timestamp: number, patch: any }>>({});
  // itemId → wall-clock ms of the last client-side applyItemPatch. Routing/QC patches an item
  // without an order-level optimistic patch, so this lets the dashboard merge protect just-acted-on
  // items from being reverted by a server snapshot read before the write committed (the cutting/QC
  // "bounce back to Inventory Check" report). Entries are honoured only inside OPTIMISTIC_PATCH_WINDOW_MS.
  const recentlyPatchedItemsRef = useRef<Record<string, number>>({});
  // Same idea for manually-saved inventory rows: a save bumps the shared refresh version, which fires a
  // background dashboard re-fetch. Without this, that fetch (which may have read the row before the write
  // committed, or timed out and returned an empty inventory list) overwrites the just-saved quantity with
  // a stale 0 — the "I save 10, refresh, and it falls back to zero" bug. Honoured for OPTIMISTIC_PATCH_WINDOW_MS.
  const recentlyPatchedInventoryRef = useRef<Record<string, number>>({});
  const [syncingOrders, setSyncingOrders] = useState(false);
  const [backgroundRefreshing, setBackgroundRefreshing] = useState(false);
  const activeOrderIdRef = useRef<string | null>(null);
  const dashboardLoadSeqRef = useRef(0);
  const dashboardRefreshInFlightRef = useRef(false);
  const dashboardSignalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Last version we have SUCCESSFULLY loaded. Only advanced after a fetch succeeds so a
  // failed/slow background refresh can never wedge the dashboard on stale data.
  const dashboardSignalVersionRef = useRef(0);
  // Highest version a signal has asked us to reach (may be ahead of the loaded version
  // while a refresh is in flight or retrying).
  const dashboardTargetVersionRef = useRef(0);
  // Selective-refresh buffer: when a scoped (item-update) signal arrives we collect the
  // changed item/worker ids over a short debounce window and patch just those, instead of
  // refetching the whole dashboard. A burst of N worker scans coalesces into a handful of
  // tiny fetches rather than N full reloads (the old 20-30s "always refreshing" behaviour).
  const scopedSignalBufferRef = useRef<{ items: Set<string>; workers: Set<number>; targetVersion: number } | null>(null);
  const scopedSignalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ensureWritableState = useCallback(() => true, []);

  const isAdminView = currentUser?.interface === 'admin' || currentUser?.interface === 'manager';
  const isShopifyReadOnly = false;
  const canAssignWorkers = currentUser?.role === 'admin'
    || currentUser?.role === 'manager';
  const canManageTeamUsers = currentUser?.role === 'admin'
    || currentUser?.role === 'manager';

  const manageableRoles = useMemo(() => {
    if (currentUser?.role === 'admin') return [...MANAGER_TEAM_ROLES];
    if (currentUser?.role === 'manager') return [...MANAGER_TEAM_ROLES];
    return [] as string[];
  }, [currentUser?.role]);

  const canManageMember = useCallback((user: TeamUser) => {
    if (currentUser?.role === 'admin') return user.role !== 'admin';
    if (currentUser?.role === 'manager') return MANAGER_TEAM_ROLES.includes(user.role);
    return false;
  }, [currentUser?.role]);

  const showNotice = useCallback((type: 'info' | 'success' | 'error', message: string, options?: { persist?: boolean; durationMs?: number; id?: string }) => {
    const toastId = options?.id || Math.random().toString(36).substring(7);
    setToasts((prev) => {
      const existing = prev.find(t => t.id === toastId);
      if (existing) {
        return prev.map(t => t.id === toastId ? { ...t, type, message, persist: options?.persist } : t);
      }
      return [...prev, { id: toastId, type, message, persist: options?.persist }];
    });

    if (!options?.persist) {
      const duration = Math.max(1400, Number(options?.durationMs || 2800));
      setTimeout(() => {
        setToasts((prev) => prev.filter(t => t.id !== toastId));
      }, duration);
    }
    return toastId;
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter(t => t.id !== id));
  }, []);

  const navigateTab = useCallback((tab: ViewTab) => {
    setViewTab(tab);
    const params = new URLSearchParams();
    if (tab !== 'orders') params.set('tab', tab);
    const query = params.toString();
    const path = query ? `/dashboard?${query}` : '/dashboard';
    router.push(path);
  }, [router]);

  // Real URL for each top-level tab so the nav items are true links (right-click → open in new tab,
  // middle-click, etc.). Left-click still does the in-app switch via navigateTab (preventDefault).
  // Orders is the default tab, so it lives at the bare /dashboard URL.
  const tabHref = useCallback((tab: ViewTab) => (tab === 'orders' ? '/dashboard' : `/dashboard?tab=${tab}`), []);

  const renderNavSidebar = useCallback(() => {
    const navTabs: Array<{ tab: ViewTab; label: string }> = [
      { tab: 'orders', label: 'Orders' },
      { tab: 'manufacturing', label: 'Manufacturing' },
      { tab: 'manage', label: 'Shipment' },
      { tab: 'inventory', label: 'Inventory' },
      ...(canManageTeamUsers ? [{ tab: 'team' as ViewTab, label: 'Team' }] : []),
      { tab: 'wages' as ViewTab, label: 'Wages' },
      { tab: 'fabric' as ViewTab, label: 'Fabric' },
      { tab: 'home', label: 'Home' },
    ];
    return (
      <aside className="shopify-sidebar">
        {navTabs.map(({ tab, label }) => (
          <Link
            key={tab}
            className={viewTab === tab ? 'shopify-nav-btn active' : 'shopify-nav-btn'}
            href={tabHref(tab)}
            onClick={(event) => { event.preventDefault(); navigateTab(tab); }}
          >
            {label}
          </Link>
        ))}
      </aside>
    );
  }, [viewTab, canManageTeamUsers, navigateTab, tabHref]);

  // ---- Fabric Inventory (see fabric.md v2) ----
  const loadFabrics = useCallback(async () => {
    setFabricLoading(true);
    try {
      const data = await apiGet<{ fabrics: FabricStock[] }>('/api/fabric', stateId);
      setFabricList(Array.isArray(data?.fabrics) ? data.fabrics : []);
    } catch (err) {
      showNotice('error', (err as Error).message || 'Failed to load fabric inventory.', { durationMs: 5000 });
    } finally {
      setFabricLoading(false);
    }
  }, [stateId, showNotice]);

  // Lazily load the list the first time the Fabric tab is opened (and refresh on each open).
  useEffect(() => {
    if (viewTab === 'fabric') void loadFabrics();
  }, [viewTab, loadFabrics]);

  // Auto-refresh the fabric list when the dashboard receives an update (realtime signal / poll) while
  // the Fabric tab is open, so deductions from a stitching scan appear without a manual Refresh.
  useEffect(() => {
    if (viewTab === 'fabric' && payload) void loadFabrics();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload]);

  const openFabricUsedBy = useCallback(async (code: string) => {
    setFabricUsedByModal({ code, products: [], loading: true });
    try {
      const data = await apiGet<{ products: FabricUsedByProduct[] }>(`/api/fabric/${encodeURIComponent(code)}/products`, stateId);
      setFabricUsedByModal({ code, products: Array.isArray(data?.products) ? data.products : [], loading: false });
    } catch (err) {
      showNotice('error', (err as Error).message || 'Failed to load products.', { durationMs: 4000 });
      setFabricUsedByModal({ code, products: [], loading: false });
    }
  }, [stateId, showNotice]);

  const saveFabricThreshold = useCallback(async (code: string) => {
    const raw = fabricThresholdDraft[code];
    if (raw === undefined) return;
    const threshold = Math.max(0, Number(raw) || 0);
    setFabricBusy((prev) => ({ ...prev, [code]: true }));
    try {
      const updated = await apiPatch<FabricStock>('/api/fabric', { code, threshold }, stateId);
      setFabricList((prev) => prev.map((f) => (f.code === code ? { ...f, threshold: updated.threshold } : f)));
      setFabricThresholdDraft((prev) => { const next = { ...prev }; delete next[code]; return next; });
      showNotice('success', `Threshold for ${code} saved.`, { durationMs: 2000 });
    } catch (err) {
      showNotice('error', (err as Error).message || 'Failed to save threshold.', { durationMs: 4000 });
    } finally {
      setFabricBusy((prev) => { const next = { ...prev }; delete next[code]; return next; });
    }
  }, [fabricThresholdDraft, stateId, showNotice]);

  // Per-row, fully parallel restock (like Inventory): clears the input immediately so the manager can
  // fire Add on many rows back-to-back; each saves independently and reconciles on its own.
  const restockFabric = useCallback(async (code: string) => {
    const amount = Number(fabricRestockDraft[code]);
    if (!Number.isFinite(amount) || amount === 0) {
      showNotice('info', 'Enter a non-zero amount (use a negative value to deduct).', { durationMs: 2500 });
      return;
    }
    setFabricBusy((prev) => ({ ...prev, [code]: true }));
    setFabricRestockDraft((prev) => { const next = { ...prev }; delete next[code]; return next; });
    try {
      const updated = await apiPost<FabricStock>('/api/fabric/restock', { code, amount }, stateId);
      setFabricList((prev) => prev.map((f) => (f.code === code ? { ...f, total: updated.total, current: updated.current } : f)));
      // A negative amount is a manual deduction from current only (total untouched) — used when an
      // automatic deduction didn't land. A positive amount adds to both total and current.
      showNotice('success', amount < 0 ? `Deducted ${Math.abs(amount)} from current of ${code}.` : `Added ${amount} to ${code}.`, { durationMs: 1600 });
    } catch (err) {
      setFabricRestockDraft((prev) => ({ ...prev, [code]: String(amount) }));
      showNotice('error', (err as Error).message || 'Failed to restock fabric.', { durationMs: 4000 });
    } finally {
      setFabricBusy((prev) => { const next = { ...prev }; delete next[code]; return next; });
    }
  }, [fabricRestockDraft, stateId, showNotice]);

  // Shopify CDN images are full-size; request a small, center-cropped variant for table thumbnails so
  // they decode fast and don't flash/repaint on scroll. Non-Shopify URLs are returned unchanged.
  const cdnThumb = useCallback((url: string, size: number) => {
    if (!url || !/cdn\.shopify\.com/i.test(url)) return url;
    const sep = url.includes('?') ? '&' : '?';
    return `${url}${sep}width=${size}&height=${size}&crop=center`;
  }, []);

  const saveFabricImage = useCallback(async () => {
    if (!fabricImageEdit) return;
    const { code, url } = fabricImageEdit;
    try {
      const updated = await apiPatch<FabricStock>('/api/fabric', { code, imageUrl: url.trim() }, stateId);
      setFabricList((prev) => prev.map((f) => (f.code === code ? { ...f, imageUrl: updated.imageUrl } : f)));
      setFabricImageEdit(null);
      showNotice('success', `Image for ${code} saved.`, { durationMs: 2500 });
    } catch (err) {
      showNotice('error', (err as Error).message || 'Failed to save image.', { durationMs: 4000 });
    }
  }, [fabricImageEdit, stateId, showNotice]);

  const refreshFabricRules = useCallback(async () => {
    setFabricSyncingRules(true);
    try {
      const res = await apiPost<{ count: number }>('/api/fabric/refresh-rules', {}, stateId);
      showNotice('success', `Synced fabric rules for ${res?.count || 0} product(s).`, { durationMs: 3500 });
      await loadFabrics();
    } catch (err) {
      showNotice('error', (err as Error).message || 'Failed to sync fabric rules.', { durationMs: 4500 });
    } finally {
      setFabricSyncingRules(false);
    }
  }, [stateId, showNotice, loadFabrics]);

  // Pull new/changed fabrics from the Shopify "Fabrics" collection into the inventory (incremental).
  const syncFabricsFromShopify = useCallback(async () => {
    setFabricSyncingCatalog(true);
    try {
      const res = await apiPost<{ created: number; imagesUpdated: number }>('/api/fabric/sync-collection', {}, stateId);
      showNotice('success', `Fabrics synced: ${res?.created || 0} new, ${res?.imagesUpdated || 0} updated.`, { durationMs: 3500 });
      await loadFabrics();
    } catch (err) {
      showNotice('error', (err as Error).message || 'Failed to sync fabrics from Shopify.', { durationMs: 4500 });
    } finally {
      setFabricSyncingCatalog(false);
    }
  }, [stateId, showNotice, loadFabrics]);

  // No Fabric tab is payload-fed (see noFabricRows + handlers declared after manufacturingRows below) —
  // no separate fetch, so it opens instantly like the Hold tab and a flag from the app moves the item
  // live via the normal scoped-signal patch.

  const fabricFiltered = useMemo(() => {
    const q = fabricSearch.trim().toLowerCase();
    return q ? fabricList.filter((f) => f.code.toLowerCase().includes(q)) : fabricList;
  }, [fabricList, fabricSearch]);
  const fabricWarnings = useMemo(() => fabricFiltered.filter((f) => f.current < f.threshold), [fabricFiltered]);
  const fabricActiveList = fabricTab === 'warnings' ? fabricWarnings : fabricFiltered;
  const fabricPageCount = Math.max(1, Math.ceil(fabricActiveList.length / FABRIC_PAGE_SIZE));
  const fabricPageRows = fabricActiveList.slice((Math.min(fabricPage, fabricPageCount) - 1) * FABRIC_PAGE_SIZE, (Math.min(fabricPage, fabricPageCount) - 1) * FABRIC_PAGE_SIZE + FABRIC_PAGE_SIZE);
  useEffect(() => { setFabricPage(1); }, [fabricTab, fabricSearch]);

  // Clear all searches and URL q parameter when switching tabs
  useEffect(() => {
    if (prevTabRef.current === undefined) {
      prevTabRef.current = viewTab;
      return;
    }

    if (viewTab !== prevTabRef.current) {
      setSearchDraft('');
      setSearch('');
      setManufacturingSearchDraft('');
      setManufacturingSearch('');
      setInventorySearchDraft('');
      setInventorySearch('');
      setManageSearchDraft('');
      setManageSearch('');
      setWagesSearch('');
      setTeamSearch('');
      setReviewSearch('');

      prevTabRef.current = viewTab;

      // Update URL to remove "q" parameter
      const params = new URLSearchParams(window.location.search);
      params.delete('q');
      if (viewTab === 'orders') {
        params.delete('tab');
      } else {
        params.set('tab', viewTab);
      }
      const query = params.toString();
      const path = query ? `/dashboard?${query}` : '/dashboard';
      router.push(path);
    }
  }, [viewTab, router]);

  useEffect(() => {
    const cachedDashboard = readDashboardCache();
    if (cachedDashboard) {
      setPayload(cachedDashboard.payload);
      setCurrentUser(cachedDashboard.currentUser);
      setViewTab(cachedDashboard.viewTab || 'orders');
      activeOrderIdRef.current = cachedDashboard.activeOrderId || null;
      setActiveOrderId(cachedDashboard.activeOrderId || null);
    }
    setIsMounted(true);
  }, []);

  const currentTab = searchParams.get('tab');
  const currentOrderQuery = searchParams.get('q');
  useEffect(() => {
    const token = String(currentTab || '').trim();
    const path = typeof window !== 'undefined' ? window.location.pathname : '/dashboard';
    const fromPath = path.endsWith('/orders') ? 'orders'
      : path.endsWith('/manufacturing') ? 'manufacturing'
        : path.endsWith('/inventory') ? 'inventory'
          : '';
    const nextTab = token || fromPath || 'orders';
    const allowedTabs: ViewTab[] = ['home', 'orders', 'manufacturing', 'inventory', 'workbench', 'review', 'manage', 'team', 'wages', 'reports', 'codes'];
    if (allowedTabs.includes(nextTab as ViewTab)) {
      setViewTab(nextTab as ViewTab);
    }
    const nextSearch = String(currentOrderQuery || '').trim();
    setSearch(nextSearch);
    setSearchDraft(nextSearch);
  }, [currentOrderQuery, currentTab]);

  const openWorkerProfile = useCallback((worker: TeamUser | Worker) => {
    const teamMatch = teamUsers.find((member) => member.id === worker.id);
    const profile: TeamUser = {
      id: worker.id,
      name: worker.name,
      role: teamMatch?.role || worker.role,
      phone: teamMatch?.phone || ('phone' in worker ? String(worker.phone || '') : ''),
      email: teamMatch?.email || ('email' in worker ? String(worker.email || '') : ''),
      employeeId: teamMatch?.employeeId || ('employeeId' in worker ? String(worker.employeeId || '') : ''),
      bankId: teamMatch?.bankId || ('bankId' in worker ? String((worker as any).bankId || '') : ''),
      isActive: teamMatch?.isActive,
      activeItems: Number(worker.activeItems || teamMatch?.activeItems || 0),
      completedToday: Number(worker.completedToday || teamMatch?.completedToday || 0),
      earningsToday: Number(worker.earningsToday || teamMatch?.earningsToday || 0),
      earningsWeek: Number(worker.earningsWeek || teamMatch?.earningsWeek || 0),
      earningsMonth: Number(worker.earningsMonth || teamMatch?.earningsMonth || 0),
      productivityScore: Number(worker.productivityScore || teamMatch?.productivityScore || 0),
      totalCompleted: Number(worker.totalCompleted || teamMatch?.totalCompleted || 0),
      averageLeadHours: Number(worker.averageLeadHours || teamMatch?.averageLeadHours || 0),
      dailySeries: (worker.dailySeries && worker.dailySeries.length ? worker.dailySeries : teamMatch?.dailySeries) || [],
    };
    setWorkerProfile(profile);
    setEditingProfileName(profile.name || '');
    setEditingProfilePhone(String(profile.phone || '').replace(/\D/g, '').slice(-10));
    setEditingProfileEmail(profile.email || '');
    setEditingProfileRole(profile.role || 'tailor');
    setEditingProfileEmpId(profile.employeeId || '');
    setWorkerProfile((prev) => prev ? { ...prev, bankId: String(profile.bankId || '').trim() } : prev);
  }, [teamUsers]);

  const saveProfileDetails = useCallback(async () => {
    if (!workerProfile) return;
    if (!ensureWritableState()) return;

    const cleanName = String(editingProfileName || '').trim();
    const cleanPhone = String(editingProfilePhone || '').replace(/\D/g, '').slice(-10);
    const cleanEmail = String(editingProfileEmail || '').trim().toLowerCase();

    const hasValidPhone = cleanPhone.length === 10;
    const hasValidEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail);

    if (!cleanName || (!hasValidPhone && !hasValidEmail)) {
      showNotice('error', 'Please enter a valid name and either a 10-digit phone number or email.');
      return;
    }

    if (!manageableRoles.includes(editingProfileRole)) {
      showNotice('error', 'You do not have permission to assign this role.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        name: cleanName,
        phone: hasValidPhone ? cleanPhone : '',
        email: hasValidEmail ? cleanEmail : '',
        role: editingProfileRole,
        employeeId: editingProfileEmpId,
        bankId: workerProfile.bankId || '',
      };

      const nextUsers = await apiPatch<TeamUser[]>(`/api/users/${workerProfile.id}`, payload, stateId);
      setTeamUsers(nextUsers);
      setWorkerProfile(prev => prev ? { ...prev, ...payload } : null);
      showNotice('success', 'Profile details updated successfully.');
    } catch (err) {
      showNotice('error', (err as Error).message || 'Could not save profile details.');
    } finally {
      setSaving(false);
    }
  }, [workerProfile, editingProfileName, editingProfilePhone, editingProfileEmail, editingProfileRole, editingProfileEmpId, stateId, ensureWritableState, manageableRoles, showNotice]);

  const redirectToLogin = useCallback(() => {
    router.replace('/login');
  }, [router]);

  const loadTeamUsers = useCallback(async (selectedStateId: WebStateId) => {
    setTeamLoading(true);
    try {
      const users = await apiGet<TeamUser[]>('/api/users', selectedStateId);
      setTeamUsers(users);
      return users;
    } catch (err) {
      const message = (err as Error).message || 'Unable to load team users.';
      if (/forbidden|unauthorized/i.test(message)) {
        setTeamUsers([]);
        return [];
      }

      setError(message);
      return [];
    } finally {
      setTeamLoaded(true);
      setTeamLoading(false);
    }
  }, []);

  const loadDashboard = useCallback(async (selectedStateId?: WebStateId, forceSync?: boolean, silent?: boolean) => {
    if (silent && !forceSync && dashboardRefreshInFlightRef.current) return null;
    dashboardRefreshInFlightRef.current = true;
    const requestSeq = dashboardLoadSeqRef.current + 1;
    dashboardLoadSeqRef.current = requestSeq;
    const activeStateId = selectedStateId || getWebStateId();
    if (!silent) {
      setLoading(true);
      setError(null);
    } else {
      setBackgroundRefreshing(true);
    }
    try {
      const dashboardPath = forceSync ? '/api/dashboard?sync=1' : '/api/dashboard';
      const data = await apiGet<DashboardPayload>(dashboardPath, activeStateId);
      const [auth, teamSnapshot] = silent
        ? [null, null] as const
        : await Promise.all([
          apiGet<{ user: SessionUser }>('/api/auth/me', activeStateId),
          canManageTeamUsers ? apiGet<TeamUser[]>('/api/users', activeStateId).catch(() => null) : Promise.resolve(null),
        ]);

      if (auth?.user) setCurrentUser(auth.user);

      if (requestSeq !== dashboardLoadSeqRef.current) return null;
      // Orders the user acted on very recently still have an in-flight optimistic
      // update; protect only those from being clobbered by this background payload.
      const dirtyNow = Date.now();
      const dirtyOrderIds = new Set(
        Object.entries(optimisticPatchesRef.current)
          .filter(([, value]) => dirtyNow - Number(value?.timestamp || 0) < OPTIMISTIC_PATCH_WINDOW_MS)
          .map(([orderId]) => orderId),
      );
      // Items the user routed/acted on within the protection window. Also prune expired entries so
      // the ref doesn't grow unbounded across a long-lived dashboard session.
      const dirtyItemIds = new Set<string>();
      for (const [itemId, stamp] of Object.entries(recentlyPatchedItemsRef.current)) {
        if (dirtyNow - Number(stamp || 0) < OPTIMISTIC_PATCH_WINDOW_MS) dirtyItemIds.add(itemId);
        else delete recentlyPatchedItemsRef.current[itemId];
      }
      // Inventory rows the user saved within the window — protect them from this payload (which may be
      // pre-write or a timed-out empty list) clobbering the saved quantity.
      const dirtyInventoryIds = new Set<string>();
      for (const [invId, stamp] of Object.entries(recentlyPatchedInventoryRef.current)) {
        if (dirtyNow - Number(stamp || 0) < OPTIMISTIC_PATCH_WINDOW_MS) dirtyInventoryIds.add(invId);
        else delete recentlyPatchedInventoryRef.current[invId];
      }
      let mergedPayload = data;
      setPayload((previous) => {
        mergedPayload = mergeFreshDashboardPayload(previous, data, dirtyOrderIds, dirtyItemIds, dirtyInventoryIds);
        return mergedPayload;
      });
      if (auth?.user && !['admin', 'manager'].includes(auth.user.role)) {
        setTeamUsers([]);
        setTeamLoaded(false);
      } else if (Array.isArray(teamSnapshot)) {
        setTeamUsers(teamSnapshot);
        setTeamLoaded(true);
      }

      const firstOrder = mergedPayload.codPendingOrders[0] || mergedPayload.prepaidPendingOrders[0] || mergedPayload.allOrders[0] || null;
      setActiveOrderId((prev) => prev || firstOrder?.id || null);
      return mergedPayload;
    } catch (err) {
      const message = (err as Error).message || 'Failed to load dashboard';
      if (/unauthorized/i.test(message)) {
        redirectToLogin();
        return null;
      }
      if (!silent) {
        setError(message);
        showNotice('error', message, { durationMs: 5000 });
      }
      return null;
    } finally {
      dashboardRefreshInFlightRef.current = false;
      if (!silent) {
        setLoading(false);
      } else {
        setBackgroundRefreshing(false);
      }
    }
  }, [redirectToLogin, showNotice, canManageTeamUsers]);

  const summarizeOrderSync = useCallback((before: DashboardPayload | null, after: DashboardPayload) => {
    const beforeTotal = Number(before?.stats.totalOrders || 0);
    const afterTotal = Number(after.stats.totalOrders || 0);
    if (!before || beforeTotal <= 0) {
      return `Sync complete. Current total orders: ${afterTotal}.`;
    }
    const delta = afterTotal - beforeTotal;
    if (delta > 0) return `Sync complete. ${delta} new total orders.`;
    if (delta < 0) return `Sync complete. Total active order count changed by ${delta}.`;
    return 'Sync complete. Total order count unchanged; status updates were checked.';
  }, []);

  const syncLatestOrders = useCallback(async () => {
    if (syncingOrders) return;
    const before = payload;

    setSyncingOrders(true);
    const syncToastId = 'orders-sync-status';
    showNotice('info', 'Syncing latest orders from Shopify...', { persist: true, id: syncToastId });
    try {
      const data = await loadDashboard(stateId, true, true);
      if (data) {
        setOrdersRefreshTick((value) => value + 1);
        showNotice('success', `${summarizeOrderSync(before, data)} Displayed order rows are refreshing now.`, { durationMs: 4200, id: syncToastId });
      } else {
        showNotice('info', 'Sync did not finish. Keeping the current dashboard state.', { durationMs: 3600, id: syncToastId });
      }
    } catch (err) {
      const message = (err as Error).message || 'Sync failed.';
      setError(message);
      showNotice('error', message, { durationMs: 6000, id: syncToastId });
    } finally {
      setSyncingOrders(false);
    }
  }, [syncingOrders, payload, loadDashboard, stateId, showNotice, summarizeOrderSync]);

  const applyItemPatch = useCallback((updatedItem: ItemRow | null | undefined) => {
    if (!updatedItem?.id) return;
    const cacheSavedAt = bumpDashboardVersion();
    // Mark this item as recently acted-on so the next background merge protects it from a stale
    // in-flight server snapshot (prevents the routed item bouncing back to Inventory Check).
    recentlyPatchedItemsRef.current[updatedItem.id] = Date.now();
    setItemStageDraft((prev) => ({ ...prev, [updatedItem.id]: updatedItem.currentStage }));
    setItemSizeDraft((prev) => ({ ...prev, [updatedItem.id]: updatedItem.size || '' }));
    setItemNoteDraft((prev) => ({ ...prev, [updatedItem.id]: updatedItem.itemNotes || '' }));
    setItemWorkerDraft((prev) => ({ ...prev, [updatedItem.id]: updatedItem.assignedWorkerId ? String(updatedItem.assignedWorkerId) : '' }));
    // The patched item is always a full mapDbItem (from /api/items/[id], apiPatch<ItemRow>, or
    // order.items) — never a partial. mapDbItem emits assignedWorkerId/Name as `undefined` once a
    // worker is cleared (item left an in* stage), and JSON.stringify DROPS undefined keys, so the
    // wire payload omits them. A plain `{ ...item, ...updatedItem }` shallow merge would then keep
    // the STALE assignment forever — which is why a worker's "current assignment" in the Wages tab
    // kept showing finished/handed-off orders and only cleared on a full reload (75s poll). Force
    // the assignment fields from the authoritative patch so a cleared worker clears instantly,
    // matching how the manufacturing tab already reflects the stage change.
    const mergeItem = (item: ItemRow) => item.id === updatedItem.id
      ? { ...item, ...updatedItem, assignedWorkerId: updatedItem.assignedWorkerId, assignedWorkerName: updatedItem.assignedWorkerName }
      : item;
    const mergeOrderForItem = (order: OrderRow) => {
      const hasItem = order.items.some((item) => item.id === updatedItem.id);
      const stage = String(updatedItem.currentStage || updatedItem.workflowStatus || '');
      const nextStatus = order.status === 'confirmed' && ITEM_STAGES_AFTER_INVENTORY_CHECK.has(stage)
        ? 'inManufacturing'
        : order.status;
      if (!hasItem) {
        // A brand-new item (e.g. a No Fabric replacement) doesn't exist in any order yet — append it to
        // its OWN order so it shows live (in Inventory Check) without a full reload. Other orders are
        // left untouched, and items whose order isn't loaded are simply dropped, exactly as before.
        if (String((updatedItem as any).orderId || '') !== order.id) return order;
        return { ...order, status: nextStatus, items: [...order.items, updatedItem] };
      }
      return { ...order, status: nextStatus, items: order.items.map(mergeItem) };
    };
    setPayload((prev) => prev ? {
      ...prev,
      allOrders: prev.allOrders.map(mergeOrderForItem),
      codPendingOrders: prev.codPendingOrders.map(mergeOrderForItem),
      prepaidPendingOrders: prev.prepaidPendingOrders.map(mergeOrderForItem),
    } : prev);
    mergeCachedOrderItem(updatedItem);
    updateDashboardCacheWithItem(updatedItem, cacheSavedAt);
  }, []);

  const applyInventoryPatch = useCallback((updatedRow: Partial<InventoryRow> | null | undefined) => {
    if (!updatedRow?.id) return;
    // Protect this row from the background refresh that the save itself triggers (see ref comment).
    recentlyPatchedInventoryRef.current[updatedRow.id] = Date.now();
    const cacheSavedAt = bumpDashboardVersion();
    updateDashboardCacheWithInventory(updatedRow, cacheSavedAt);
    setPayload((prev) => prev ? {
      ...prev,
      readyInventory: prev.readyInventory.some((row) => row.id === updatedRow.id)
        ? prev.readyInventory.map((row) => row.id === updatedRow.id ? { ...row, ...updatedRow } : row)
        : [...prev.readyInventory, updatedRow as InventoryRow],
    } : prev);
  }, []);

  const applyOrderPatch = useCallback((updatedOrder: OrderRow | null | undefined) => {
    if (!updatedOrder?.id) return;
    setPayload((prev) => {
      if (!prev) return prev;
      const mergeOrder = (order: OrderRow) => order.id === updatedOrder.id ? { ...order, ...updatedOrder } : order;
      const exists = prev.allOrders.some((order) => order.id === updatedOrder.id);
      return {
        ...prev,
        allOrders: exists ? prev.allOrders.map(mergeOrder) : [updatedOrder, ...prev.allOrders],
        codPendingOrders: prev.codPendingOrders.filter((order) => order.id !== updatedOrder.id),
        prepaidPendingOrders: prev.prepaidPendingOrders.filter((order) => order.id !== updatedOrder.id),
      };
    });
    setOrdersList((prev) => {
      if (!prev) return prev;
      const hasOrder = prev.orders.some((order) => order.id === updatedOrder.id);
      if (!hasOrder) return prev;
      const shouldRemainInCurrentList = updatedOrder.status === 'pendingConfirmation';
      return {
        ...prev,
        orders: shouldRemainInCurrentList
          ? prev.orders.map((order) => order.id === updatedOrder.id ? { ...order, ...updatedOrder } : order)
          : prev.orders.filter((order) => order.id !== updatedOrder.id),
        total: shouldRemainInCurrentList ? prev.total : Math.max(0, Number(prev.total || 0) - 1),
      };
    });
  }, []);

  // Merge one worker's fresh earnings/completion totals into the dashboard's workers
  // array without a full reload — used so a scanning worker's wages update the instant
  // their stage write lands. Only patches workers already known to the dashboard; a
  // brand-new worker is picked up by the next full load.
  const applyWorkerPatch = useCallback((updatedWorker: Partial<Worker> | null | undefined) => {
    const workerId = Number(updatedWorker?.id || 0);
    if (!workerId) return;
    setPayload((prev) => {
      if (!prev) return prev;
      if (!prev.workers.some((worker) => Number(worker.id) === workerId)) return prev;
      return {
        ...prev,
        workers: prev.workers.map((worker) => Number(worker.id) === workerId ? { ...worker, ...updatedWorker } : worker),
      };
    });
  }, []);

  const refreshFromDashboardSignal = useCallback((version?: number) => {
    const numericVersion = Number(version || 0);
    if (numericVersion > 0) {
      // Already loaded this version (or newer)? Nothing to do.
      if (numericVersion <= dashboardSignalVersionRef.current) return;
      // Record the version we need to reach, but do NOT commit it yet — committing
      // only after a successful fetch is what makes a failed refresh self-heal: the
      // next poll/realtime tick still sees an unmet target and retries instead of
      // skipping forever (the old "stuck until logout/login" bug).
      dashboardTargetVersionRef.current = Math.max(dashboardTargetVersionRef.current, numericVersion);
    }
    if (dashboardSignalTimerRef.current) clearTimeout(dashboardSignalTimerRef.current);
    dashboardSignalTimerRef.current = setTimeout(() => {
      const targetAtFetch = dashboardTargetVersionRef.current;
      void loadDashboard(stateId, false, true).then((result) => {
        // Commit the version only on a successful load. On failure (null) we leave the
        // committed version behind the target so the safety-net poll retries.
        if (result) {
          dashboardSignalVersionRef.current = Math.max(dashboardSignalVersionRef.current, targetAtFetch);
        }
      });
      setOrdersRefreshTick((value) => value + 1);
    }, 350);
  }, [loadDashboard, stateId]);

  // Above this many distinct items changed in one debounce window, a single full reload is
  // cheaper than many per-item fetches — so we escalate to loadDashboard instead.
  const SELECTIVE_REFRESH_ITEM_CAP = 25;

  const flushScopedRefresh = useCallback(() => {
    const buffer = scopedSignalBufferRef.current;
    scopedSignalBufferRef.current = null;
    if (!buffer) return;
    const targetAtFetch = buffer.targetVersion;
    const itemIds = Array.from(buffer.items);
    const workerIds = Array.from(buffer.workers);

    // Mass change (e.g. a bulk route surfacing as many item signals) → one full reload.
    if (itemIds.length > SELECTIVE_REFRESH_ITEM_CAP) {
      void loadDashboard(stateId, false, true).then((result) => {
        if (result) dashboardSignalVersionRef.current = Math.max(dashboardSignalVersionRef.current, targetAtFetch);
      });
      return;
    }

    void (async () => {
      // Patch each changed item plus its order (the item endpoint returns both), and the
      // wages of every worker the change touched. All run concurrently; a single failed
      // fetch is swallowed so the 75s safety-net poll can reconcile it later.
      await Promise.all(itemIds.map(async (itemId) => {
        try {
          const res = await apiGet<{ item?: ItemRow; order?: OrderRow }>(`/api/items/${encodeURIComponent(itemId)}`, stateId);
          if (res?.order) applyOrderPatch(res.order);
          if (res?.item) applyItemPatch(res.item);
        } catch {
          /* leave to safety-net poll */
        }
      }));
      await Promise.all(workerIds.map(async (workerId) => {
        try {
          const res = await apiGet<{ worker?: Partial<Worker> }>(`/api/workers/${workerId}`, stateId);
          if (res?.worker) applyWorkerPatch(res.worker);
        } catch {
          /* leave to safety-net poll */
        }
      }));
      // Only commit the version if no item fetch was dropped above (we can't easily tell, so
      // commit optimistically — the poll still catches a truly stale row within 75s).
      dashboardSignalVersionRef.current = Math.max(dashboardSignalVersionRef.current, targetAtFetch);
      setOrdersRefreshTick((value) => value + 1);
    })();
  }, [loadDashboard, stateId, applyItemPatch, applyOrderPatch, applyWorkerPatch]);

  // Entry point for realtime signals that carry a scoped payload. If the payload names a
  // specific item we buffer + debounce a selective patch; anything else (no item id, broad
  // reasons like sync/bulk/order actions) falls back to the whole-dashboard refresh.
  const refreshScopedFromSignal = useCallback((version: number, signalPayload: any) => {
    const numericVersion = Number(version || 0);
    if (numericVersion > 0 && numericVersion <= dashboardSignalVersionRef.current) return;
    // Live in-place fabric patch: a deduction signal carries the consumed (code, amount) deltas, so we
    // lower the matching fabrics' current immediately — no refetch — exactly like the order-scan patch.
    // The fabric-tab payload effect still reloads authoritative numbers shortly after, reconciling.
    const fabricDeltas = Array.isArray(signalPayload?.fabricDeductions) ? signalPayload.fabricDeductions : [];
    if (fabricDeltas.length) {
      setFabricList((prev) => {
        if (!prev.length) return prev;
        const delta = new Map<string, number>();
        for (const d of fabricDeltas) {
          const code = String(d?.fabric_code || '');
          const amt = Number(d?.amount) || 0;
          if (code && amt) delta.set(code, (delta.get(code) || 0) + amt);
        }
        if (!delta.size) return prev;
        return prev.map((f) => (delta.has(f.code) ? { ...f, current: f.current - (delta.get(f.code) || 0) } : f));
      });
    }
    // Accept both a single `itemId` (item-scan signals) and an `itemIds` array (order-action
    // signals such as bulk confirm). Either form takes the lightweight per-item patch path;
    // if neither is present we fall back to the full dashboard reload exactly as before, so any
    // non-scoped signal is completely unchanged. flushScopedRefresh still escalates to a full
    // reload when the buffered item count exceeds SELECTIVE_REFRESH_ITEM_CAP, and the 75s poll
    // remains the backstop — so an oversized or dropped scoped signal can never strand the UI.
    const scopedItemIds = [
      ...(signalPayload?.itemId ? [String(signalPayload.itemId)] : []),
      ...(Array.isArray(signalPayload?.itemIds)
        ? signalPayload.itemIds.map((raw: any) => String(raw || '')).filter(Boolean)
        : []),
    ];
    if (!scopedItemIds.length) {
      refreshFromDashboardSignal(numericVersion);
      return;
    }
    if (numericVersion > 0) {
      dashboardTargetVersionRef.current = Math.max(dashboardTargetVersionRef.current, numericVersion);
    }
    const buffer = scopedSignalBufferRef.current || { items: new Set<string>(), workers: new Set<number>(), targetVersion: 0 };
    scopedItemIds.forEach((id) => buffer.items.add(id));
    (Array.isArray(signalPayload?.workerIds) ? signalPayload.workerIds : []).forEach((raw: any) => {
      const workerId = Number(raw) || 0;
      if (workerId) buffer.workers.add(workerId);
    });
    buffer.targetVersion = Math.max(buffer.targetVersion, dashboardTargetVersionRef.current, numericVersion);
    scopedSignalBufferRef.current = buffer;
    if (scopedSignalTimerRef.current) clearTimeout(scopedSignalTimerRef.current);
    scopedSignalTimerRef.current = setTimeout(() => flushScopedRefresh(), 300);
  }, [refreshFromDashboardSignal, flushScopedRefresh]);

  useEffect(() => {
    void (async () => {
      // Fetch latest cached state from Supabase on initial load/F5 page refresh (instant load)
      await loadDashboard(stateId, false, false);
      try {
        const signal = await apiGet<{ version?: number }>('/api/dashboard/refresh', stateId);
        // We just did a full load, so the loaded version IS the current version.
        dashboardSignalVersionRef.current = Number(signal.version || 0);
        dashboardTargetVersionRef.current = Number(signal.version || 0);
      } catch {
        // The realtime channel and lightweight poll will retry signal reads.
      }
    })();
  }, [loadDashboard, stateId]);

  useEffect(() => {
    activeOrderIdRef.current = activeOrderId;
  }, [activeOrderId]);

  useEffect(() => {
    if (!payload) return;
    writeDashboardCache({
      version: DASHBOARD_CACHE_VERSION,
      payload,
      currentUser,
      viewTab,
      activeOrderId: activeOrderIdRef.current,
      savedAt: new Date().toISOString(),
    });
  }, [payload, currentUser, viewTab]);

  useEffect(() => {
    // Safety-net poll. Supabase Realtime (postgres_changes on the signal table) is the
    // primary, near-instant path; this poll only covers a dropped realtime connection
    // and retries any signal whose load previously failed. We pause it while the tab is
    // hidden and use a slow interval so an always-open admin tab does not burn through
    // Vercel's serverless invocation budget (was a fixed 20s = ~130k calls/month/tab).
    const POLL_MS = 75000;
    const pollOnce = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void apiGet<{ version?: number }>('/api/dashboard/refresh', stateId)
        .then((signal) => refreshFromDashboardSignal(Number(signal.version || 0)))
        .catch(() => undefined);
    };
    const timer = setInterval(pollOnce, POLL_MS);
    // When the tab becomes visible again, reconcile immediately instead of waiting out
    // the slow interval.
    const onVisible = () => { if (document.visibilityState === 'visible') pollOnce(); };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refreshFromDashboardSignal, stateId]);

  useEffect(() => {
    let lastSeenVersion = typeof window !== 'undefined'
      ? window.localStorage.getItem(DASHBOARD_VERSION_KEY) || ''
      : '';

    const refreshIfVersionChanged = () => {
      if (typeof window === 'undefined') return;
      const currentVersion = window.localStorage.getItem(DASHBOARD_VERSION_KEY) || '';
      if (!currentVersion || currentVersion === lastSeenVersion) return;
      lastSeenVersion = currentVersion;
      refreshFromDashboardSignal();
    };

    const onStorage = (event: StorageEvent) => {
      if (event.key === DASHBOARD_VERSION_KEY) refreshIfVersionChanged();
    };
    const onFocus = () => refreshIfVersionChanged();
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', onFocus);
    window.addEventListener('pageshow', onFocus);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pageshow', onFocus);
    };
  }, [refreshFromDashboardSignal]);

  const supabaseUrl = (payload as any)?._supabase?.url;
  const supabaseAnonKey = (payload as any)?._supabase?.anonKey;

  useEffect(() => {
    if (!supabaseUrl || !supabaseAnonKey) return;

    if (!globalSupabaseClient) {
      globalSupabaseClient = createClient(supabaseUrl, supabaseAnonKey);
    }
    const client = globalSupabaseClient;
    const channel = client.channel('dashboard-refresh');
    
    channel
      .on('broadcast', { event: 'refresh' }, () => {
        refreshFromDashboardSignal();
      })
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'indubindu_dashboard_refresh_signals', filter: 'id=eq.global' },
        (event: any) => {
          const row = (event.new as any) || {};
          // Use the scoped payload (itemId/orderId/stage/workerIds) for a selective patch;
          // falls back to a full reload internally when the payload isn't item-scoped.
          refreshScopedFromSignal(Number(row?.version || 0), row?.payload || null);
        }
      )
      .subscribe((status: any) => {
        if (status === 'SUBSCRIBED') {
          console.log('[dashboard] Subscribed to shared refresh signal');
        }
      })

    return () => {
      if (dashboardSignalTimerRef.current) clearTimeout(dashboardSignalTimerRef.current);
      if (scopedSignalTimerRef.current) clearTimeout(scopedSignalTimerRef.current);
      void client.removeChannel(channel);
    };
  }, [supabaseUrl, supabaseAnonKey, refreshFromDashboardSignal, refreshScopedFromSignal]);

  const dashboardLoadingShell = (
    <main className="page-shell">
      <header className="page-header">
        <BrandMotion />
        <div className="header-actions">
          <div className="user-chip">
            <strong>{currentUser?.name || 'User'}</strong>
            <span>{isAdminView ? 'Admin Interface' : 'Manager Interface'} • {stateId}</span>
          </div>
          <button className="ghost-btn" onClick={() => void logout()} disabled={saving}>Logout</button>
        </div>
      </header>

      <section className="shopify-shell">
        {renderNavSidebar()}

        <div className="shopify-main">
          <section className="panel shopify-orders-panel">
            <p className="loading-text">Loading dashboard...</p>
          </section>
        </div>
      </section>
    </main>
  );

  useEffect(() => {
    setTeamLoaded(false);
  }, [stateId]);

  useEffect(() => {
    if (viewTab !== 'team' && viewTab !== 'wages') return;
    if (!canManageTeamUsers) return;
    if (teamLoading || teamLoaded) return;
    void loadTeamUsers(stateId);
  }, [viewTab, canManageTeamUsers, teamLoading, teamLoaded, loadTeamUsers, stateId]);

  useEffect(() => {
    if (viewTab !== 'wages') return;
    async function loadRates() {
      try {
        const response = await fetch('/api/wages');
        if (response.ok) {
          const data = await response.json();
          if (data?.data) {
            const { productTypes, rates, labels, rejectionRate: loadedRejectionRate } = data.data;
            if (Array.isArray(productTypes)) setWagesProductTypes(productTypes);
            if (labels && typeof labels === 'object') setWagesProductTypeLabels(labels);
            if (rates && typeof rates === 'object') {
              setWagesRates({
                stitching: rates.stitching || {},
                cutting: rates.cutting || {},
                qc: rates.qc || {},
              });
            }
            setRejectionRate(Number(loadedRejectionRate || 0) || 0);
          }
        }
      } catch (err) {
        console.error('Failed to load wages rates:', err);
      }
    }
    void loadRates();
  }, [viewTab]);

  // Worker wages on the list are computed fresh from the DB by /api/dashboard, but the open
  // dashboard only recomputes them on the 75s safety-net poll (or a scoped signal that names the
  // worker). That let the Wages LIST lag behind reality — a worker who had completed 4 items showed
  // only the 2 from the last poll (Rs 120 instead of Rs 240) — while the per-worker detail page,
  // which fetches fresh on every open, showed the correct total. Re-pull a fresh snapshot whenever
  // the Wages tab is opened so the list matches the detail the moment the manager looks at it.
  useEffect(() => {
    if (viewTab !== 'wages') return;
    void loadDashboard(stateId, false, true);
  }, [viewTab, loadDashboard, stateId]);

  const logout = async () => {
    setSaving(true);
    try {
      await apiPost('/api/auth/logout', {});
    } finally {
      setSaving(false);
      redirectToLogin();
    }
  };

  const currentOrders = useMemo(() => {
    if (!payload) return [];
    const base = payload.allOrders;
    const token = search.trim().toLowerCase();
    const skuToken = filterSku.trim().toLowerCase();

    return base
      .filter((order) => (filterPayment === 'all' ? true : order.paymentType === filterPayment))
      .filter((order) => (filterStatus === 'all' ? true : order.status === filterStatus))
      .filter((order) => {
        if (!filterFrom && !filterTo) return true;
        const t = new Date(order.dueDate).getTime();
        const from = filterFrom ? new Date(filterFrom).getTime() : Number.NEGATIVE_INFINITY;
        const to = filterTo ? new Date(filterTo).getTime() : Number.POSITIVE_INFINITY;
        return t >= from && t <= to;
      })
      .filter((order) => {
        if (!skuToken) return true;
        return order.items.some((item) => item.sku.toLowerCase().includes(skuToken));
      })
      .filter((order) => {
        if (!token) return true;
        const row = [
          order.id,
          order.orderNumber,
          order.customer,
          order.phone,
          order.customerEmail,
          order.address,
          order.status,
          ...order.items.map((item) => `${item.productName} ${item.sku} ${item.barcode}`),
        ].join(' ').toLowerCase();
        return row.includes(token);
      })
      .sort((a, b) => {
        const dueDiff = (Date.parse(String(a.dueDate || '')) || 0) - (Date.parse(String(b.dueDate || '')) || 0);
        if (dueDiff !== 0) return dueDiff;
        if (a.paymentType !== b.paymentType) return a.paymentType === 'prepaid' ? -1 : 1;
        return String(b.orderNumber || '').localeCompare(String(a.orderNumber || ''));
      });
  }, [payload, search, filterPayment, filterStatus, filterSku, filterFrom, filterTo]);

  const orderPageCount = useMemo(() => {
    return Math.max(1, Math.ceil(currentOrders.length / WORKBENCH_ORDER_PAGE_SIZE));
  }, [currentOrders.length]);

  const pagedCurrentOrders = useMemo(() => {
    const safePage = Math.min(orderPage, orderPageCount);
    const offset = (safePage - 1) * WORKBENCH_ORDER_PAGE_SIZE;
    return currentOrders.slice(offset, offset + WORKBENCH_ORDER_PAGE_SIZE);
  }, [currentOrders, orderPage, orderPageCount]);

  useEffect(() => {
    setOrderPage((prev) => Math.min(prev, orderPageCount));
  }, [orderPageCount]);

  useEffect(() => {
    setOrderPage(1);
  }, [search, filterPayment, filterStatus, filterSku, filterFrom, filterTo, stateId]);

  const activeOrder = useMemo(() => {
    if (!payload) return null;
    const all = currentOrders;
    return all.find((entry) => entry.id === activeOrderId) || all[0] || null;
  }, [payload, currentOrders, activeOrderId]);

  const hasPendingInventoryDecision = useMemo(() => {
    if (!activeOrder) return false;
    // Ignore removed/replaced(old) items — only live items can need an inventory decision.
    return activeOrder.items.some((item) => !(item as any).removed
      && String(item.currentStage || item.workflowStatus || '') !== 'removed'
      && typeof item.inventoryUsed !== 'boolean');
  }, [activeOrder]);

  useEffect(() => {
    if (!activeOrder) return;
    setAddress(activeOrder.address || '');
    setPhone(activeOrder.phone || '');
    setPincode(activeOrder.pincode || '');
    setShippingMethod(activeOrder.shippingMethod || '');
    setAwbNumber(activeOrder.awbNumber || '');
    setItemStageDraft(Object.fromEntries(activeOrder.items.map((item) => [item.id, item.currentStage])));
    setItemSizeDraft(Object.fromEntries(activeOrder.items.map((item) => [item.id, item.size || ''])));
    setItemNoteDraft(Object.fromEntries(activeOrder.items.map((item) => [item.id, item.itemNotes || ''])));
    setItemWorkerDraft(Object.fromEntries(activeOrder.items.map((item) => [item.id, item.assignedWorkerId ? String(item.assignedWorkerId) : ''])));
    setFocusedItemId(activeOrder.items[0]?.id || null);
  }, [activeOrder]);

  const saveItem = async (item: ItemRow) => {
    if (!ensureWritableState()) return;

    setSaving(true);
    setError(null);
    try {
      const nextStage = itemStageDraft[item.id];
      const nextSize = String(itemSizeDraft[item.id] ?? item.size ?? '').trim();
      const itemNotes = itemNoteDraft[item.id];
      const inventoryDecisionPending = typeof item.inventoryUsed !== 'boolean';
      const stageForAssignment = nextStage || item.currentStage;
      let selectedWorkerId = itemWorkerDraft[item.id] ? Number(itemWorkerDraft[item.id]) : undefined;
      if (!ACTIVE_ASSIGNMENT_STAGES.has(stageForAssignment)) {
        selectedWorkerId = undefined;
      }

      const batchPayload: Record<string, unknown> = {};
      if (nextSize && nextSize !== item.size) {
        batchPayload.size = nextSize;
      }

      if (nextStage && nextStage !== item.currentStage) {
        batchPayload.nextStage = nextStage;
      }

      let assignmentAction: 'assign' | 'unassign' | null = null;

      if (inventoryDecisionPending && (
        (nextStage && nextStage !== item.currentStage)
        || Number(selectedWorkerId || 0) !== Number(item.assignedWorkerId || 0)
      )) {
        throw new Error('Decide inventory first (In Inventory / Not In Inventory) before stage or worker updates.');
      }

      if (canAssignWorkers) {
        const orderStatusForAssignment = activeOrder?.status || '';
        const allowedRoles = ASSIGNABLE_ROLE_BY_STAGE[stageForAssignment] || [];
        const existingWorker = payload?.workers.find((worker) => Number(worker.id) === Number(item.assignedWorkerId || 0));
        const selectedWorker = payload?.workers.find((worker) => Number(worker.id) === Number(selectedWorkerId || 0));

        if (selectedWorkerId) {
          if (!ACTIVE_ASSIGNMENT_STAGES.has(stageForAssignment)) {
            throw new Error(`Worker cannot be selected in ${stageForAssignment}. Move to an in-stage first.`);
          }
          if (['pendingConfirmation', 'cancelled', 'delivered'].includes(orderStatusForAssignment)) {
            throw new Error(`Order status ${orderStatusForAssignment} does not allow assignment.`);
          }
          if (allowedRoles.length && selectedWorker && !allowedRoles.includes(selectedWorker.role)) {
            throw new Error(`Selected worker role does not match ${stageForAssignment}.`);
          }
          if (Number(item.assignedWorkerId || 0) !== Number(selectedWorkerId)) {
            assignmentAction = 'assign';
          }
        } else if (item.assignedWorkerId && !WORKER_REQUIRED_STAGES.has(stageForAssignment)) {
          assignmentAction = 'unassign';
        }

        if (WORKER_REQUIRED_STAGES.has(stageForAssignment)) {
          if (['pendingConfirmation', 'cancelled', 'delivered'].includes(orderStatusForAssignment)) {
            throw new Error(`Order status ${orderStatusForAssignment} does not allow assignment.`);
          }
          const effectiveWorkerRole = selectedWorker?.role || existingWorker?.role;
          if (!effectiveWorkerRole) {
            throw new Error(`Please select a ${allowedRoles[0] || 'worker'} to move item to ${stageForAssignment}.`);
          }
          if (allowedRoles.length && !allowedRoles.includes(effectiveWorkerRole)) {
            throw new Error(`Please select a ${allowedRoles[0] || 'worker'} for ${stageForAssignment}.`);
          }
        }
      }

      if ((itemNotes || '') !== (item.itemNotes || '')) {
        batchPayload.itemNotes = itemNotes;
      }

      if (assignmentAction === 'assign') {
        batchPayload.assignmentAction = 'assign';
        batchPayload.workerId = selectedWorkerId;
      } else if (assignmentAction === 'unassign') {
        batchPayload.assignmentAction = 'unassign';
      }

      if (!Object.keys(batchPayload).length) {
        showNotice('info', 'No item changes to save.');
        return;
      }

      const updatedItem = await apiPatch<ItemRow>(`/api/items/${item.id}`, {
        batch: batchPayload,
      }, stateId);
      applyItemPatch(updatedItem);
      if (activeOrder) setActiveOrderId(activeOrder.id);
      setFocusedItemId(item.id);
      showNotice('success', 'Item updated successfully.');
    } catch (err) {
      const message = (err as Error).message || 'Could not save item update';
      setError(message);
      showNotice('error', message, { durationMs: 5000 });
    } finally {
      setSaving(false);
    }
  };

  const saveItemNote = useCallback(async (item: ItemRow) => {
    if (!ensureWritableState()) return;

    const nextNote = String(itemNoteDraft[item.id] || '').trim();
    if (nextNote === String(item.itemNotes || '').trim()) {
      showNotice('info', 'No note changes to save.');
      return;
    }

    setSavingItemNoteIds((prev) => ({ ...prev, [item.id]: true }));
    setError(null);
    try {
      const updatedItem = await apiPatch<ItemRow>(`/api/items/${item.id}`, {
        itemNotes: nextNote,
      }, stateId);
      applyItemPatch(updatedItem);
      showNotice('success', 'Item note updated.');
    } catch (err) {
      const message = (err as Error).message || 'Could not save item note.';
      setError(message);
      showNotice('error', message, { durationMs: 5000 });
    } finally {
      setSavingItemNoteIds((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    }
  }, [applyItemPatch, ensureWritableState, itemNoteDraft, showNotice, stateId]);

  const decideInventory = async (item: ItemRow, useInventory: boolean) => {
    if (!payload) return;
    if (!ensureWritableState()) return;

    setSaving(true);
    setError(null);
    try {
      const candidate = payload.readyInventory.find(
        (inv) => inv.sku === item.sku && inv.size === item.size && inv.quantity > 0
      );

      let inventoryId: string | undefined;
      let inventoryQuantityUsed: number | undefined;

      if (useInventory) {
        if (!candidate) {
          throw new Error('No ready inventory found for this SKU/size.');
        }

        const totalQty = Math.max(1, Math.floor(Number(item.quantity || 1)));
        const availableQty = Math.max(0, Math.floor(Number(candidate.quantity || 0)));
        const maxQty = Math.min(totalQty, availableQty);
        if (maxQty <= 0) {
          throw new Error('Selected ready inventory has no available quantity.');
        }

        inventoryId = candidate.id;
        if (maxQty === 1 && totalQty === 1) {
          inventoryQuantityUsed = 1;
        } else {
          const input = window.prompt(
            `Enter quantity to route from inventory (max ${maxQty}, item qty ${totalQty})`,
            String(maxQty)
          );
          if (input === null) return;

          const parsed = Math.floor(Number(input));
          if (!Number.isFinite(parsed) || parsed < 1) {
            throw new Error('Please enter a valid quantity greater than 0.');
          }
          inventoryQuantityUsed = Math.min(parsed, maxQty);
        }
      }

      const updatedItem = await apiPatch<ItemRow>(`/api/items/${item.id}`, {
        action: 'inventory-decision',
        useInventory,
        inventoryId,
        inventoryQuantityUsed,
      }, stateId);
      applyItemPatch(updatedItem);
      if (activeOrder) setActiveOrderId(activeOrder.id);
      setFocusedItemId(item.id);
      showNotice('success', 'Inventory decision saved.');
    } catch (err) {
      const message = (err as Error).message || 'Inventory decision failed';
      setError(message);
      showNotice('error', message, { durationMs: 5000 });
    } finally {
      setSaving(false);
    }
  };

  const routeManufacturingItem = useCallback(async (item: ItemRow, nextStage: 'readyForCutting' | 'readyForQc') => {
    if (!payload) return null;
    const isQc = nextStage === 'readyForQc';
    // Cutting NEVER consults or consumes ready stock — it simply queues the item to be cut. Only the
    // QC ("use stock") path matches inventory and deducts it. (Previously cutting also looked up a
    // matching variant and deducted it whenever the size happened to match — a bug.)
    const candidates = isQc
      ? (payload.readyInventory || [])
          .filter((inv) => String(inv.sku || '').trim() === String(item.sku || '').trim() && Number(inv.quantity || 0) > 0)
          .sort((a, b) => {
            const aExact = normalizeInventorySizeToken(a.size) === normalizeInventorySizeToken(item.size) ? 0 : 1;
            const bExact = normalizeInventorySizeToken(b.size) === normalizeInventorySizeToken(item.size) ? 0 : 1;
            if (aExact !== bExact) return aExact - bExact;
            return displaySizeLabel(a.size).localeCompare(displaySizeLabel(b.size));
          })
      : [];
    const exactCandidate = isQc
      ? candidates.find((inv) => normalizeInventorySizeToken(inv.size) === normalizeInventorySizeToken(item.size))
      : undefined;
    if (isQc && !exactCandidate) {
      throw new Error('QC routing is only available when the exact size exists in inventory.');
    }
    // Each order item is a single piece, so a QC route deducts exactly ONE unit of ready stock.
    const useInventory = isQc && !!exactCandidate;
    const inventoryQuantityUsed = useInventory ? 1 : 0;

    const result = await apiPost<{ items: ItemRow[]; count: number }>('/api/items/batch', {
      action: 'bulk-route',
      items: [{
        itemId: item.id,
        nextStage,
        useInventory,
        inventoryId: useInventory ? exactCandidate!.id : null,
        inventoryQuantityUsed,
        workerId: currentUser?.id,
      }],
    }, stateId);
    const updatedItem = (result.items || []).find((row) => row.id === item.id) || result.items?.[0];
    if (!updatedItem) {
      void loadDashboard(stateId, false, true);
      throw new Error(isQc
        ? 'No matching ready inventory is available for this SKU/size.'
        : 'This item was already routed. Refreshing the dashboard...');
    }

    applyItemPatch(updatedItem);
    if (useInventory && exactCandidate) {
      applyInventoryPatch({
        ...exactCandidate,
        quantity: Math.max(0, Math.floor(Number(exactCandidate.quantity || 0)) - inventoryQuantityUsed),
        isManualQuantity: true,
      });
    }
    return { updatedItem, matchedInventory: useInventory ? exactCandidate : undefined };
  }, [payload, stateId, currentUser?.id, applyItemPatch, applyInventoryPatch, loadDashboard]);

  const routeFromInventoryCheck = useCallback(async (item: ItemRow, nextStage: 'readyForCutting' | 'readyForQc') => {
    if (!ensureWritableState()) return;
    if (routingInventoryItemIdsRef.current[item.id]) return;

    routingInventoryItemIdsRef.current = { ...routingInventoryItemIdsRef.current, [item.id]: true };
    setRoutingInventoryItemIds((prev) => ({ ...prev, [item.id]: true }));
    setError(null);
    try {
      const result = await routeManufacturingItem(item, nextStage);
      showNotice(
        'success',
        nextStage === 'readyForCutting'
          ? 'Sent for cutting.'
          : result?.matchedInventory
            ? 'Sent for QC and one unit deducted from ready stock.'
            : 'Sent for QC.'
      );
    } catch (err) {
      const message = (err as Error).message || 'Routing failed.';
      setError(message);
      showNotice('error', message, { durationMs: 5000 });
    } finally {
      setRoutingInventoryItemIds((prev) => {
        const next = { ...prev };
        delete next[item.id];
        routingInventoryItemIdsRef.current = next;
        return next;
      });
    }
  }, [ensureWritableState, routeManufacturingItem, showNotice]);

  const submitQcDecision = useCallback(async (item: ItemRow, approved: boolean, rejectionReason?: string) => {
    if (!payload) return null;
    const updatedItem = await apiPatch<ItemRow>(`/api/items/${item.id}`, {
      action: 'qc',
      approved,
      rejectionReason: approved ? undefined : rejectionReason,
      inspectorId: currentUser?.id,
    }, stateId);

    applyItemPatch(updatedItem);
    if (activeOrder) setActiveOrderId(activeOrder.id);
    setFocusedItemId(item.id);
    return updatedItem;
  }, [payload, stateId, currentUser?.id, applyItemPatch, activeOrder]);

  const runQc = async (item: ItemRow, approved: boolean) => {
    if (!ensureWritableState()) return;

    setSaving(true);
    setError(null);
    try {
      const rejectionReason = approved
        ? undefined
        : window.prompt('Enter QC rejection reason', 'Quality issue') || 'QC rejection';

      await submitQcDecision(item, approved, rejectionReason);
      showNotice('success', approved ? 'QC approved and updated.' : 'QC rejection saved.');
    } catch (err) {
      const message = (err as Error).message || 'QC action failed';
      setError(message);
      showNotice('error', message, { durationMs: 5000 });
    } finally {
      setSaving(false);
    }
  };

  const runOrderAction = async (orderId: string, action: 'confirm' | 'ship' | 'deliver' | 'cancel' | 'restore') => {
    if (!ensureWritableState()) return;

    const actionKey = `${orderId}-${action}`;
    setActionStates((prev) => ({ ...prev, [actionKey]: 'processing' }));
    setError(null);

    // Optimistic Update
    const currentOrder = payload?.allOrders.find(o => o.id === orderId);
    const previousStatus = currentOrder?.status;

    if (action === 'cancel') {
      if (typeof window !== 'undefined' && !window.confirm('Cancel this order? Any worker actively working on it will be notified.')) {
        setActionStates((prev) => { const next = { ...prev }; delete next[actionKey]; return next; });
        return;
      }
    }

    if (currentOrder) {
      const optimisticOrder = { ...currentOrder };
      if (action === 'ship') optimisticOrder.status = 'shipped';
      else if (action === 'deliver') optimisticOrder.status = 'delivered';
      else if (action === 'confirm') optimisticOrder.status = 'confirmed';
      else if (action === 'cancel') {
        optimisticOrder.status = 'cancelled';
      }
      else if (action === 'restore') optimisticOrder.status = 'pendingConfirmation';
      
      applyOrderPatch(optimisticOrder);
      optimisticPatchesRef.current[orderId] = { timestamp: Date.now(), patch: optimisticOrder };
    }

    const toastId = showNotice('info', 'Updating order...', { persist: true });

    try {
      const apiPayload: Record<string, unknown> = { action };

      if (action === 'ship' || action === 'deliver') {
        apiPayload.workerId = currentUser?.id;
        apiPayload.workerName = currentUser?.name;
      }

      if (action === 'ship') {
        apiPayload.shippingMethod = shippingMethod || activeOrder?.shippingMethod || undefined;
        apiPayload.awbNumber = awbNumber || activeOrder?.awbNumber || undefined;
      }

      const updated = await apiPatch<OrderDetailsPayload>(`/api/orders/${orderId}`, apiPayload, stateId);
      
      setActionStates((prev) => ({ ...prev, [actionKey]: 'success' }));
      setTimeout(() => {
         setActionStates((prev) => { const next = { ...prev }; delete next[actionKey]; return next; });
      }, 1000);

      const updatedOrder = updated?.order;
      if (updatedOrder) {
        applyOrderPatch(updatedOrder);
        (updatedOrder.items || []).forEach((item) => applyItemPatch(item));
        optimisticPatchesRef.current[orderId] = { timestamp: Date.now(), patch: updatedOrder };
      } else {
        await loadOrdersPage();
      }
      bumpDashboardVersion();
      
      showNotice('success', 'Order status updated.', { id: toastId });
    } catch (err) {
      if (currentOrder && previousStatus) {
         applyOrderPatch({ ...currentOrder, status: previousStatus });
      }
      setActionStates((prev) => { const next = { ...prev }; delete next[actionKey]; return next; });
      
      const message = (err as Error).message || 'Could not update order.';
      setError(message);
      showNotice('error', message, { persist: true, id: toastId });
    }
  };

  const saveOrderDetails = async () => {
    if (!activeOrder || !ensureWritableState()) return;

    const unchanged =
      String(address || '') === String(activeOrder.address || '')
      && String(phone || '') === String(activeOrder.phone || '')
      && String(pincode || '') === String(activeOrder.pincode || '')
      && String(shippingMethod || '') === String(activeOrder.shippingMethod || '')
      && String(awbNumber || '') === String(activeOrder.awbNumber || '');
    if (unchanged) {
      showNotice('info', 'No order detail changes to save.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const updated = await apiPatch<OrderDetailsPayload>(`/api/orders/${activeOrder.id}`, {
        action: 'update',
        address,
        phone,
        pincode,
        shippingMethod,
        awbNumber,
      }, stateId);
      if (updated?.order) {
        applyOrderPatch(updated.order);
        (updated.order.items || []).forEach((item) => applyItemPatch(item));
      }
      setActiveOrderId(activeOrder.id);
      bumpDashboardVersion();
      showNotice('success', 'Order details updated.');
    } catch (err) {
      const message = (err as Error).message || 'Could not save order details.';
      setError(message);
      showNotice('error', message, { durationMs: 5000 });
    } finally {
      setSaving(false);
    }
  };

  const loadCustomerSummary = async () => {
    if (!activeOrder) return;

    setHistoryLoading(true);
    setError(null);
    try {
      const response = await apiGet<OrderDetailsPayload>(`/api/orders/${encodeURIComponent(activeOrder.id)}`, stateId);
      setActiveCustomerSummary({
        totalOrders: response.order?.customerOrderCount,
        shopifyCustomerUrl: response.order?.shopifyCustomerUrl,
      });
    } catch (err) {
      setActiveCustomerSummary(null);
      console.warn('Unable to load Shopify customer summary:', (err as Error).message);
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    if (!activeOrder) return;
    setActiveCustomerSummary(null);
    void loadCustomerSummary();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeOrder?.id]);

  const onBarcodeJump = () => {
    if (!payload) return;
    const token = barcodeSearch.trim().toLowerCase();
    if (!token) return;
    for (const order of payload.allOrders) {
      const matched = order.items.find((item) => item.barcode.toLowerCase() === token || item.id.toLowerCase() === token);
      if (matched) {
        setActiveOrderId(order.id);
        setFocusedItemId(matched.id);
        setBarcodeSearch('');
        return;
      }
    }
    setError('No item found with that barcode/id.');
  };

  const analytics = useMemo(() => {
    if (!payload) return null;
    const archived = payload.archivedMetrics || {
      archivedOrderCount: 0,
      archivedShippedCount: 0,
      archivedCancelledCount: 0,
      archivedDeliveredCount: 0,
      productCounts: {},
      qcDecisionCount: 0,
      qcRejectedCount: 0,
    };
    // Exclude removed/replaced(old) items from product metrics — they were never produced.
    const allItems = payload.allOrders.flatMap((order) => order.items)
      .filter((item) => !(item as any).removed && String(item.currentStage || item.workflowStatus || '') !== 'removed');
    const byProduct = new Map<string, number>();
    allItems.forEach((item) => {
      byProduct.set(item.productName, (byProduct.get(item.productName) || 0) + 1);
    });
    Object.entries(archived.productCounts || {}).forEach(([name, count]) => {
      byProduct.set(name, (byProduct.get(name) || 0) + Number(count || 0));
    });

    const productRows = Array.from(byProduct.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);

    const fastMoving = productRows.slice(0, 3);
    const slowMoving = [...productRows].reverse().slice(0, 3);

    const qcRows = allItems.filter((item) => item.qcDecision);
    const rejected = qcRows.filter((item) => item.qcDecision && !item.qcDecision.approved).length + Number(archived.qcRejectedCount || 0);
    const qcTotal = qcRows.length + Number(archived.qcDecisionCount || 0);
    const qcRejectionRate = qcTotal ? Math.round((rejected / qcTotal) * 100) : 0;

    const stageCounts = allItems.reduce<Record<string, number>>((acc, item) => {
      const stage = item.currentStage || 'unknown';
      acc[stage] = (acc[stage] || 0) + 1;
      return acc;
    }, {});

    const now = new Date();
    const dayMs = 24 * 60 * 60 * 1000;
    const weekWindowStart = now.getTime() - (7 * dayMs);
    const monthWindowStart = now.getTime() - (30 * dayMs);
    const ordersWithCreatedAt = payload.allOrders.filter((order) => !!order.createdAt);
    const weekOrders = ordersWithCreatedAt.filter((order) => (Date.parse(String(order.createdAt || '')) || 0) >= weekWindowStart).length;
    const monthOrders = ordersWithCreatedAt.filter((order) => (Date.parse(String(order.createdAt || '')) || 0) >= monthWindowStart).length;
    const avgPerDay = monthOrders ? Number((monthOrders / 30).toFixed(2)) : 0;
    const avgPerWeek = monthOrders ? Number(((monthOrders / 30) * 7).toFixed(2)) : 0;
    const avgPerMonth = monthOrders;

    return {
      fastMoving,
      slowMoving,
      qcRejectionRate,
      stageCounts,
      weekOrders,
      avgPerDay,
      avgPerWeek,
      avgPerMonth,
    };
  }, [payload]);

  // Pre-compute per-order searchable string once when payload changes.
  // The filter loop then just reads from this Map instead of rebuilding strings per search character.
  const manageOrderSearchIndex = useMemo(() => {
    if (!payload) return new Map<string, string>();
    return new Map(
      payload.allOrders.map((order) => [
        order.id,
        [
          order.orderNumber,
          order.customer,
          order.phone,
          order.customerEmail,
          order.status,
          ...order.items.map((item) => `${item.productName} ${item.sku} ${item.barcode}`),
        ].join(' ').toLowerCase(),
      ]),
    );
  }, [payload]);

  const manageOrders = useMemo(() => {
    if (!payload) return [] as OrderRow[];
    const token = manageSearch.trim().toLowerCase();
    const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const endOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
    const now = new Date();
    let from = Number.NEGATIVE_INFINITY;
    let to = Number.POSITIVE_INFINITY;

    if (manageDatePreset === 'today') {
      from = startOfDay(now).getTime();
      to = endOfDay(now).getTime();
    } else if (manageDatePreset === 'yesterday') {
      const yesterday = new Date(now);
      yesterday.setDate(now.getDate() - 1);
      from = startOfDay(yesterday).getTime();
      to = endOfDay(yesterday).getTime();
    } else if (manageDatePreset === 'week') {
      from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7).getTime();
    } else if (manageDatePreset === 'month') {
      from = new Date(now.getFullYear(), now.getMonth() - 1, now.getDate()).getTime();
    } else if (manageDatePreset === 'year') {
      from = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate()).getTime();
    } else if (manageDatePreset === 'custom') {
      from = manageFrom ? startOfDay(new Date(manageFrom)).getTime() : Number.NEGATIVE_INFINITY;
      to = manageTo ? endOfDay(new Date(manageTo)).getTime() : Number.POSITIVE_INFINITY;
    }

    return payload.allOrders
      .map((order) => ({ order, summary: getShipmentSummary(order) }))
      .filter(({ order, summary }) => {
        if (manageStatusFilter === 'all') {
          return ['partiallyReady', 'readyForShipping', 'shipped'].includes(summary.shipmentStatus);
        }
        if (manageStatusFilter === 'partiallyReady') return summary.shipmentStatus === 'partiallyReady';
        if (manageStatusFilter === 'readyForShipping') return summary.shipmentStatus === 'readyForShipping';
        return order.status === manageStatusFilter;
      })
      .filter(({ order }) => {
        const dueStamp = Date.parse(String(order.dueDate || '')) || 0;
        return dueStamp >= from && dueStamp <= to;
      })
      .filter(({ order, summary }) => {
        if (!token) return true;
        // Use pre-computed index to avoid O(n×items) string join per keystroke
        const base = manageOrderSearchIndex.get(order.id) || '';
        const extra = `${summary.shipmentStatus} ${summary.readyItemSummary}`.toLowerCase();
        return (base + ' ' + extra).includes(token);
      })
      .sort((left, right) => {
        const a = left.order;
        const b = right.order;
        const aReady = left.summary.latestReadyAt || 0;
        const bReady = right.summary.latestReadyAt || 0;
        if (aReady !== bReady) return bReady - aReady;
        const dueDiff = (Date.parse(a.dueDate || '') || 0) - (Date.parse(b.dueDate || '') || 0);
        if (dueDiff !== 0) return dueDiff;
        if (a.paymentType !== b.paymentType) return a.paymentType === 'prepaid' ? -1 : 1;
        return String(a.orderNumber || '').localeCompare(String(b.orderNumber || ''));
      })
      .map(({ order }) => order);
  }, [payload, manageSearch, manageStatusFilter, manageDatePreset, manageFrom, manageTo, manageOrderSearchIndex]);

  const wagesDateRange = useMemo(() => {
    const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const endOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
    const now = new Date();
    let from: Date | null = null;
    let to: Date | null = null;

    if (wagesDatePreset === 'today') {
      from = startOfDay(now);
      to = endOfDay(now);
    } else if (wagesDatePreset === 'yesterday') {
      const yesterday = new Date(now);
      yesterday.setDate(now.getDate() - 1);
      from = startOfDay(yesterday);
      to = endOfDay(yesterday);
    } else if (wagesDatePreset === 'week') {
      // Monday→Sunday of the current week (matches the mobile app), not last 7 days.
      from = startOfDay(now);
      const dow = from.getDay();
      from.setDate(from.getDate() - (dow === 0 ? 6 : dow - 1));
      to = endOfDay(now);
    } else if (wagesDatePreset === 'month') {
      from = startOfDay(new Date(now.getFullYear(), now.getMonth(), 1));
      to = endOfDay(now);
    } else if (wagesDatePreset === 'rollingTwoMonths') {
      from = startOfDay(new Date(now.getFullYear(), now.getMonth() - 1, 1));
      to = endOfDay(now);
    } else if (wagesDatePreset === 'year') {
      from = new Date(now);
      from.setFullYear(now.getFullYear() - 1);
      to = now;
    } else if (wagesDatePreset === 'custom') {
      from = wagesFrom ? startOfDay(new Date(wagesFrom)) : null;
      to = wagesTo ? endOfDay(new Date(wagesTo)) : null;
    }

    return {
      dateFrom: from && !Number.isNaN(from.getTime()) ? from.toISOString() : '',
      dateTo: to && !Number.isNaN(to.getTime()) ? to.toISOString() : '',
    };
  }, [wagesDatePreset, wagesFrom, wagesTo]);

  const wagesRows = useMemo(() => {
    if (!payload) return [] as Array<TeamUser & { completedInRange: number; earningsInRange: number; activeAssignment: string }>;
    const token = wagesSearch.trim().toLowerCase();
    const from = wagesDateRange.dateFrom ? Date.parse(wagesDateRange.dateFrom) : Number.NEGATIVE_INFINITY;
    const to = wagesDateRange.dateTo ? Date.parse(wagesDateRange.dateTo) : Number.POSITIVE_INFINITY;
    const allItems = payload.allOrders.flatMap((order) => order.items);
    const usersById = new Map(teamUsers.map((user) => [Number(user.id), user]));
    const workersById = new Map((payload.workers || []).map((worker) => [Number(worker.id), worker]));
    const workerIds = new Set<number>((
      [
        ...Array.from(usersById.keys()),
        ...Array.from(workersById.keys()),
      ].filter((id) => {
        const numId = Number(id);
        if (!Number.isFinite(numId)) return false;
        const user = usersById.get(numId);
        const worker = workersById.get(numId);
        const role = String(user?.role || worker?.role || '').trim().toLowerCase();
        return role !== 'admin' && role !== 'manager';
      }) as number[]
    ));

    return Array.from(workerIds)
      .map((workerId) => {
        const user = usersById.get(workerId);
        const worker = workersById.get(workerId);
        const mergedWorker = {
          ...(worker || {}),
          ...(user || {}),
          activeItems: worker?.activeItems ?? user?.activeItems ?? 0,
          completedToday: worker?.completedToday ?? user?.completedToday ?? 0,
          earningsToday: worker?.earningsToday ?? user?.earningsToday ?? 0,
          earningsWeek: worker?.earningsWeek ?? user?.earningsWeek ?? 0,
          earningsMonth: worker?.earningsMonth ?? user?.earningsMonth ?? 0,
          productivityScore: worker?.productivityScore ?? user?.productivityScore ?? 0,
          dailySeries: worker?.dailySeries ?? user?.dailySeries ?? [],
        } as TeamUser;
        const matchingItems = allItems.filter((item) => {
          const timeline = Array.isArray(item.stageTimeline) ? item.stageTimeline : [];
          return timeline.some((entry) => {
            const stamp = Date.parse(String(entry.completedAt || ''));
            if (Number.isNaN(stamp) || stamp < from || stamp > to) return false;
            return Number(entry.workerId || 0) === workerId;
          });
        });
        const dailySeries = Array.isArray(mergedWorker.dailySeries) ? mergedWorker.dailySeries : [];
        const completedInRange = dailySeries.reduce((sum, row) => {
          const stamp = Date.parse(`${row.date}T00:00:00`);
          if (Number.isNaN(stamp) || stamp < from || stamp > to) return sum;
          return sum + Number(row.completedItems || 0);
        }, 0);
        const earningsInRange = dailySeries.reduce((sum, row) => {
          const stamp = Date.parse(`${row.date}T00:00:00`);
          if (Number.isNaN(stamp) || stamp < from || stamp > to) return sum;
          return sum + Number(row.earnings || 0);
        }, 0);
        const activeAssignment = allItems
          .filter((item) => Number(item.assignedWorkerId || 0) === workerId)
          .filter((item) => !['shipped', 'delivered', 'cancelled'].includes(String(item.currentStage || item.workflowStatus || '').trim()))
          .map((item) => `${item.orderId} • ${item.productName} • ${item.currentStage}`)
          .slice(0, 3)
          .join(' | ') || 'Unassigned';
        return {
          ...mergedWorker,
          id: workerId,
          completedInRange,
          earningsInRange,
          activeAssignment,
          matchingItemsCount: matchingItems.length,
        };
      })
      .filter((worker) => {
        if (!token) return true;
        return [
          worker.name,
          worker.phone,
          worker.email,
          worker.employeeId,
          worker.bankId,
          worker.role,
          worker.activeAssignment,
        ].join(' ').toLowerCase().includes(token);
      })
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));
  }, [payload, teamUsers, wagesDateRange.dateFrom, wagesDateRange.dateTo, wagesSearch]);

  const wagesPageCount = useMemo(() => Math.max(1, Math.ceil(wagesRows.length / WAGES_PAGE_SIZE)), [wagesRows.length]);
  const pagedWagesRows = useMemo(() => {
    const start = (Math.min(wagesPage, wagesPageCount) - 1) * WAGES_PAGE_SIZE;
    return wagesRows.slice(start, start + WAGES_PAGE_SIZE);
  }, [wagesPage, wagesPageCount, wagesRows]);

  useEffect(() => {
    setWagesPage(1);
    setWagesPageDraft('1');
  }, [wagesSearch, wagesDatePreset, wagesFrom, wagesTo]);

  useEffect(() => {
    setWagesPageDraft(String(Math.min(wagesPage, wagesPageCount)));
  }, [wagesPage, wagesPageCount]);

  // Rows eligible for selection/export (handwork is hidden in the table, so it is
  // never selectable). Select-all spans every filtered worker, not just the page.
  const selectableWagesRows = useMemo(
    () => wagesRows.filter((worker) => worker.role !== 'handwork'),
    [wagesRows],
  );
  const selectedWagesWorkerIds = useMemo(
    () => selectableWagesRows.filter((worker) => selectedWagesWorkers[Number(worker.id)]).map((worker) => Number(worker.id)),
    [selectableWagesRows, selectedWagesWorkers],
  );
  const toggleAllWagesWorkers = useCallback(() => {
    if (!selectableWagesRows.length) {
      showNotice('info', 'No workers to select.');
      return;
    }
    const allSelected = selectableWagesRows.every((worker) => selectedWagesWorkers[Number(worker.id)]);
    const next: Record<number, boolean> = {};
    if (!allSelected) {
      selectableWagesRows.forEach((worker) => { next[Number(worker.id)] = true; });
    }
    setSelectedWagesWorkers(next);
  }, [selectableWagesRows, selectedWagesWorkers, showNotice]);

  const exportSelectedWages = useCallback(async () => {
    if (!selectedWagesWorkerIds.length) {
      showNotice('info', 'Select at least one worker to export.');
      return;
    }
    setExportingWages(true);
    try {
      // The wages table already shows each worker's authoritative period total
      // (`earningsInRange`, derived from the server wage ledger's daily series for the exact
      // selected range — cancellations included, §16.3). No need to re-fetch per worker or
      // re-parse individual orders; that per-worker fan-out is what made exporting many
      // workers slow. Read the already-computed value straight off the selected rows.
      const orderedSelected = selectableWagesRows.filter((worker) => selectedWagesWorkers[Number(worker.id)]);
      const rows: Array<Record<string, string | number>> = [];
      orderedSelected.forEach((worker) => {
        const earnings = Math.round(Number(worker.earningsInRange) || 0);
        if (earnings <= 0) return; // no earnings in this period → omit from the payment sheet
        const tds = Math.round(earnings * 0.01); // 1% TDS
        const payable = earnings - tds; // ~99% of earnings
        const name = worker.name || `Worker-${worker.id}`;
        rows.push({
          'S.No.': rows.length + 1,
          WORKER: name,
          EARNINGS: earnings,
          TDS: tds,
          PAYABLE: payable,
          BENEFICIARYID: String((worker as any).bankId || '').trim(),
          REMARKS: `PAYMENT ${name}`,
        });
      });

      if (!rows.length) {
        showNotice('info', 'No wage entries for the selected workers in this period.');
        return;
      }

      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(
        workbook,
        XLSX.utils.json_to_sheet(rows, { header: ['S.No.', 'WORKER', 'EARNINGS', 'TDS', 'PAYABLE', 'BENEFICIARYID', 'REMARKS'] }),
        'Wages',
      );
      XLSX.writeFile(workbook, `Wages_${rows.length}-workers_${new Date().toISOString().slice(0, 10)}.xlsx`);
      showNotice('success', `Exported wages for ${rows.length} worker(s).`, { durationMs: 5000 });
    } catch (err) {
      console.error(err);
      showNotice('error', 'Failed to export wages.');
    } finally {
      setExportingWages(false);
    }
  }, [selectedWagesWorkerIds, selectableWagesRows, selectedWagesWorkers, showNotice]);

  const managePageCount = useMemo(
    () => Math.max(1, Math.ceil(manageOrders.length / SHIPMENT_PAGE_SIZE)),
    [manageOrders.length],
  );

  const activeManagePage = Math.min(managePages[manageStatusFilter] || 1, managePageCount);

  const pagedManageOrders = useMemo(() => {
    const start = (activeManagePage - 1) * SHIPMENT_PAGE_SIZE;
    return manageOrders.slice(start, start + SHIPMENT_PAGE_SIZE);
  }, [activeManagePage, manageOrders]);

  const goToManagePage = useCallback(() => {
    const raw = managePageDrafts[manageStatusFilter] || '1';
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) return;
    const nextPage = Math.min(Math.max(parsed, 1), managePageCount);
    setManagePages((prev) => ({ ...prev, [manageStatusFilter]: nextPage }));
    setManagePageDrafts((prev) => ({ ...prev, [manageStatusFilter]: String(nextPage) }));
  }, [managePageCount, managePageDrafts, manageStatusFilter]);

  useEffect(() => {
    setManagePages((prev) => ({ ...prev, [manageStatusFilter]: 1 }));
    setManagePageDrafts((prev) => ({ ...prev, [manageStatusFilter]: '1' }));
  }, [manageDatePreset, manageFrom, manageTo, manageSearch, manageStatusFilter]);

  const manageOrderById = useMemo(() => {
    return Object.fromEntries(manageOrders.map((order) => [order.id, order]));
  }, [manageOrders]);

  const handleToggleManageOrder = useCallback((order: OrderRow, checked: boolean) => {
    setSelectedManageOrders((prev) => ({ ...prev, [order.id]: checked }));
    setSelectedManageItems((prev) => {
      const next = { ...prev };
      order.items.forEach((item) => {
        if (TERMINAL_ITEM_STAGES.has(String(item.currentStage || ''))) return;
        next[item.id] = checked;
      });
      return next;
    });
  }, []);

  const toggleAllManageOrders = useCallback(() => {
    const allChecked = pagedManageOrders.length > 0 && pagedManageOrders.every((order) => !!selectedManageOrders[order.id]);
    const targetState = !allChecked;

    setSelectedManageOrders((prev) => {
      const next = { ...prev };
      pagedManageOrders.forEach((order) => {
        next[order.id] = targetState;
      });
      return next;
    });

    setSelectedManageItems((prev) => {
      const next = { ...prev };
      pagedManageOrders.forEach((order) => {
        order.items.forEach((item) => {
          if (TERMINAL_ITEM_STAGES.has(String(item.currentStage || ''))) return;
          next[item.id] = targetState;
        });
      });
      return next;
    });
  }, [pagedManageOrders, selectedManageOrders]);

  const isBulkShipDisabled = useMemo(() => {
    const selectedIds = Object.keys(selectedManageOrders).filter(id => selectedManageOrders[id]);
    if (selectedIds.length === 0) return true;
    
    return selectedIds.some(id => {
      const order = manageOrderById[id] || payload?.allOrders.find(o => o.id === id);
      if (!order) return true;
      const summary = getShipmentSummary(order);
      return summary.shipmentStatus !== 'readyForShipping';
    });
  }, [selectedManageOrders, manageOrderById, payload?.allOrders]);

  const exportToXlsx = useCallback(() => {
    const orderIds = Object.keys(selectedManageOrders).filter((id) => selectedManageOrders[id]);
    if (!orderIds.length) {
      showNotice('info', 'Select at least one order to export.');
      return;
    }

    const rows = orderIds.map((orderId) => {
      const order = manageOrderById[orderId] || payload?.allOrders.find((entry) => entry.id === orderId);
      if (!order) return null;
      const summary = getShipmentSummary(order);
      const status = ['readyForShipping', 'shipped'].includes(summary.shipmentStatus) ? 'Complete' : 'Partial';
      return {
        'Order Number': order.orderNumber,
        'Shopify order': `${order.orderNumber} OR`,
        Status: status,
        'Items Ready': summary.readyCount,
        'Total Items': summary.totalCount,
        'Ready Label': summary.itemsReadyLabel,
      };
    }).filter(Boolean) as Array<{
      'Order Number': string;
      'Shopify order': string;
      Status: string;
      'Items Ready': number;
      'Total Items': number;
      'Ready Label': string;
    }>;

    if (!rows.length) {
      showNotice('error', 'No valid order numbers found to export.');
      return;
    }

    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Orders');
    XLSX.writeFile(workbook, `Selected_Orders_${new Date().toISOString().slice(0, 10)}.xlsx`);
    showNotice('success', `Exported ${rows.length} order(s) to XLSX.`);
  }, [selectedManageOrders, manageOrderById, payload?.allOrders, showNotice]);

  const bulkMarkShipped = useCallback(async () => {
    const orderIds = Object.keys(selectedManageOrders).filter((id) => selectedManageOrders[id]);
    const itemIds = Object.keys(selectedManageItems).filter((id) => selectedManageItems[id]);
    if (!orderIds.length && !itemIds.length) {
      showNotice('info', 'Select at least one order or item first.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const selectedOrderSet = new Set(orderIds);
      const selectedItemSet = new Set(itemIds);
      const errors: string[] = [];
      let shippedCount = 0;

      const eligibleOrders = orderIds.map(orderId => manageOrderById[orderId] || payload?.allOrders.find((entry) => entry.id === orderId))
        .filter((order): order is OrderRow => !!order && !TERMINAL_ORDER_STATUSES.has(String(order.status || '')));

      const newStatuses: Record<string, any> = {};
      eligibleOrders.forEach(o => newStatuses[o.id] = { status: 'processing' });

      const eligibleItems = Array.from(selectedItemSet).map(itemId => {
        const ownerOrder = payload?.allOrders.find((order) => order.items.some((entry) => entry.id === itemId));
        const ownerItem = ownerOrder?.items.find((entry) => entry.id === itemId);
        return { ownerOrder, ownerItem, itemId };
      }).filter(({ ownerOrder, ownerItem }) => 
        ownerOrder && ownerItem && !selectedOrderSet.has(ownerOrder.id) && !TERMINAL_ORDER_STATUSES.has(String(ownerOrder.status || '')) && !TERMINAL_ITEM_STAGES.has(String(ownerItem.currentStage || ''))
      );

      eligibleItems.forEach(i => newStatuses[i.itemId] = { status: 'processing' });
      setBulkStatuses(prev => ({ ...prev, ...newStatuses }));

      await pMap(eligibleOrders, async (order) => {
        try {
          const updated = await apiPatch<OrderDetailsPayload>(`/api/orders/${order.id}`, {
            action: 'ship',
            workerId: currentUser?.id,
            workerName: currentUser?.name,
          }, stateId);
          if (updated?.order) {
            applyOrderPatch(updated.order);
            (updated.order.items || []).forEach((item) => applyItemPatch(item));
          }
          shippedCount += 1;
          setBulkStatuses(prev => ({ ...prev, [order.id]: { status: 'success' } }));
        } catch (error) {
          const msg = (error as Error).message || 'failed to mark shipped';
          errors.push(`Order ${order.orderNumber || order.id}: ${msg}`);
          setBulkStatuses(prev => ({ ...prev, [order.id]: { status: 'error', error: msg } }));
        }
      }, 6);

      await pMap(eligibleItems, async ({ ownerOrder, ownerItem, itemId }) => {
        try {
          const updatedItem = await apiPatch<ItemRow>(`/api/items/${itemId}`, {
            action: 'transition',
            nextStage: 'shipped',
          }, stateId);
          applyItemPatch(updatedItem);
          shippedCount += 1;
          setBulkStatuses(prev => ({ ...prev, [itemId]: { status: 'success' } }));
        } catch (error) {
          const msg = (error as Error).message || 'failed to mark shipped';
          errors.push(`Item ${ownerItem!.sku || itemId}: ${msg}`);
          setBulkStatuses(prev => ({ ...prev, [itemId]: { status: 'error', error: msg } }));
        }
      }, 6);

      if (!shippedCount && !errors.length) {
        showNotice('info', 'No eligible rows found. Terminal rows are skipped automatically.');
        setBulkStatuses({});
        return;
      }

      setSelectedManageOrders({});
      setSelectedManageItems({});
      if (errors.length) {
        showNotice('error', `Bulk ship partially completed (${shippedCount} updated). First issue: ${errors[0]}`, { durationMs: 8000 });
      } else {
        showNotice('success', `Bulk ship completed (${shippedCount} updated).`);
      }
      setTimeout(() => setBulkStatuses({}), 3000);
    } catch (err) {
      const message = (err as Error).message || 'Bulk ship action failed.';
      setError(message);
      showNotice('error', message, { durationMs: 5000 });
      setBulkStatuses({});
    } finally {
      setSaving(false);
    }
  }, [selectedManageOrders, selectedManageItems, showNotice, currentUser?.id, currentUser?.name, stateId, manageOrderById, payload?.allOrders, applyOrderPatch, applyItemPatch]);

  const codeRows = useMemo<CodeRow[]>(() => {
    if (!payload) return [];
    const rows = payload.allOrders.flatMap((order) =>
      order.items
        .filter((item) => String(item.barcode || '').trim())
        .flatMap((item) => {
          const barcodeValue = String(item.barcode || '').trim();
          const inventoryTag: 'IN-Y' | 'IN-N' | 'IN-P' = typeof item.inventoryUsed !== 'boolean'
            ? 'IN-P'
            : (item.inventoryUsed ? 'IN-Y' : 'IN-N');
          const dualBody = extractDualBody(item.sku);

          const invMatch = payload.readyInventory.find((inv) =>
            normalizeText(inv.sku) === normalizeText(item.sku) &&
            normalizeSize(inv.size) === normalizeSize(item.size)
          );
          const { top: topSize, btm: btmSize } = parseCustomSize(invMatch?.customSize);

          // For KS dual-SKU items, generate two QR cards (Kurta + Pants)
          // sharing the same barcode value so the scanner resolves to the same DB row.
          if (dualBody) {
            const baseSku = extractCatalogCode(item.sku) || String(item.sku || '').trim().toUpperCase();
            return [
              {
                id: `${item.id}::KK`,
                label: `${item.productName} (Kurta)`,
                value: buildDualQrValue(barcodeValue, 'KK'),
                orderNumber: order.orderNumber,
                sku: `${baseSku}-KK${dualBody}`,
                size: item.size,
                quantity: Number(item.quantity || 1),
                orderStatus: order.status,
                createdAt: order.createdAt,
                inventoryTag,
                productionCodes: [`${baseSku}-KK${dualBody}`],
                customerName: order.customer,
                customSize: topSize,
                itemNote: item.itemNotes || item.adminNote || undefined,
              },
              {
                id: `${item.id}::KP`,
                label: `${item.productName} (Pants)`,
                value: buildDualQrValue(barcodeValue, 'KP'),
                orderNumber: order.orderNumber,
                sku: `${baseSku}-KP${dualBody}`,
                size: item.size,
                quantity: Number(item.quantity || 1),
                orderStatus: order.status,
                createdAt: order.createdAt,
                inventoryTag,
                productionCodes: [`${baseSku}-KP${dualBody}`],
                customerName: order.customer,
                customSize: btmSize,
                itemNote: item.itemNotes || item.adminNote || undefined,
              },
            ];
          }

          return [{
            id: item.id,
            label: item.productName,
            value: barcodeValue,
            orderNumber: order.orderNumber,
            sku: displayDualSku(item.sku),
            size: item.size,
            quantity: Number(item.quantity || 1),
            orderStatus: order.status,
            createdAt: order.createdAt,
            inventoryTag,
            productionCodes: productionCodesForCatalogCode(item.sku || item.productName),
            customerName: order.customer,
            customSize: invMatch?.customSize,
            itemNote: item.itemNotes || item.adminNote || undefined,
          }];
        })
    );

    const unique = new Map<string, CodeRow>();
    rows.forEach((row) => {
      const key = `${row.value}::${row.id}`;
      if (!unique.has(key)) unique.set(key, row);
    });
    return Array.from(unique.values());
  }, [payload]);

  const filteredCodeRows = useMemo(() => {
    const token = codeSearch.trim().toLowerCase();
    const now = new Date();
    // "today"/"yesterday" must be IST days (the shop's day), not UTC — otherwise the filter is
    // off by one for the 5.5h after IST midnight. Shift +5:30 before slicing the date.
    const istKey = (d: Date) => new Date(d.getTime() + 19800000).toISOString().slice(0, 10);
    const todayKey = istKey(now);
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayKey = istKey(yesterday);
    const weekAgo = new Date(now);
    weekAgo.setDate(weekAgo.getDate() - 7);
    const recentSet = new Set(recentGeneratedCodeIds);

    return codeRows.filter((row) => {
      const createdAt = row.createdAt ? new Date(row.createdAt) : null;
      const createdAtKey = createdAt ? istKey(createdAt) : '';

      if (codeFilterPreset === 'recent' && !recentSet.has(row.id)) {
        return false;
      }

      if (codeFilterPreset === 'not-manufacturing' && row.orderStatus === 'inManufacturing') {
        return false;
      }
      if (codeFilterPreset === 'today' && createdAtKey !== todayKey) {
        return false;
      }
      if (codeFilterPreset === 'yesterday' && createdAtKey !== yesterdayKey) {
        return false;
      }
      if (codeFilterPreset === 'week') {
        if (!createdAt) return false;
        if (createdAt < weekAgo) return false;
      }

      if (!token) return true;
      const haystack = [
        row.orderNumber,
        row.label,
        row.value,
        displayCatalogCode(row),
        row.size,
        row.orderStatus,
      ].join(' ').toLowerCase();
      return haystack.includes(token);
    });
  }, [codeRows, codeSearch, codeFilterPreset, recentGeneratedCodeIds]);

  const codePageCount = useMemo(() => {
    return Math.max(1, Math.ceil(filteredCodeRows.length / CODES_PAGE_SIZE));
  }, [filteredCodeRows.length]);

  const pagedCodeRows = useMemo(() => {
    const safePage = Math.min(codePage, codePageCount);
    const offset = (safePage - 1) * CODES_PAGE_SIZE;
    return filteredCodeRows.slice(offset, offset + CODES_PAGE_SIZE);
  }, [filteredCodeRows, codePage, codePageCount]);

  useEffect(() => {
    setCodePage((prev) => Math.min(prev, codePageCount));
  }, [codePageCount]);

  useEffect(() => {
    setCodePage(1);
  }, [codeSearch, codeFilterPreset]);

  const groupedInventoryRows = useMemo<InventoryGroupedRow[]>(() => {
    if (!payload) return [];

    const imageBySku = new Map<string, string>();
    payload.allOrders.flatMap((order) => order.items).forEach((item) => {
      const sku = String(item.sku || '').trim();
      if (!sku || !item.productImage || imageBySku.has(sku)) return;
      imageBySku.set(sku, item.productImage);
    });

    const productNameBySku = new Map<string, string>();
    const grouped = new Map<string, { quantity: number; sizes: Map<string, number>; sources: Set<string> }>();

    payload.readyInventory.forEach((inv) => {
      const sku = displayCatalogCode(inv);
      if (!sku) return;
      const size = String(inv.size || 'N/A').trim() || 'N/A';
      const qty = Math.max(0, Math.floor(Number(inv.quantity || 0)));
      if (qty <= 0) return;

      const relatedItem = payload.allOrders
        .flatMap((order) => order.items)
        .find((item) => String(item.sku || '').trim() === sku);
      if (relatedItem && !productNameBySku.has(sku)) {
        productNameBySku.set(sku, relatedItem.productName);
      }

      if (!grouped.has(sku)) {
        grouped.set(sku, { quantity: 0, sizes: new Map<string, number>(), sources: new Set<string>() });
      }

      const row = grouped.get(sku)!;
      row.quantity += qty;
      row.sizes.set(size, (row.sizes.get(size) || 0) + qty);
      row.sources.add(String(inv.source || '').trim() || 'readyStock');
    });

    return Array.from(grouped.entries())
      .map(([sku, row]) => ({
        sku,
        productName: productNameBySku.get(sku),
        quantity: row.quantity,
        image: imageBySku.get(sku),
        sizes: sortSizes(Array.from(row.sizes.entries())
          .map(([size, quantity]) => ({ size, quantity }))),
        sources: Array.from(row.sources.values()).sort((a, b) => a.localeCompare(b)),
      }))
      .sort((a, b) => a.sku.localeCompare(b.sku));
  }, [payload]);

  const readyInventoryPageCount = useMemo(() => {
    return Math.max(1, Math.ceil(groupedInventoryRows.length / READY_INVENTORY_PAGE_SIZE));
  }, [groupedInventoryRows.length]);

  const pagedGroupedInventoryRows = useMemo(() => {
    const safePage = Math.min(readyInventoryPage, readyInventoryPageCount);
    const offset = (safePage - 1) * READY_INVENTORY_PAGE_SIZE;
    return groupedInventoryRows.slice(offset, offset + READY_INVENTORY_PAGE_SIZE);
  }, [groupedInventoryRows, readyInventoryPage, readyInventoryPageCount]);

  useEffect(() => {
    setReadyInventoryPage((prev) => Math.min(prev, readyInventoryPageCount));
  }, [readyInventoryPageCount]);

  useEffect(() => {
    if (viewTab === 'inventory') {
      setReadyInventoryPage(1);
    }
  }, [viewTab]);

  const selectedCodeRows = useMemo(() => filteredCodeRows.filter((row) => selectedCodes[row.id]), [filteredCodeRows, selectedCodes]);

  const toggleCode = (id: string) => {
    setSelectedCodes((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleAllCodes = () => {
    if (!filteredCodeRows.length) return;
    const areAllSelected = filteredCodeRows.every((row) => selectedCodes[row.id]);
    if (areAllSelected) {
      setSelectedCodes({});
      return;
    }
    const next: Record<string, boolean> = {};
    filteredCodeRows.forEach((row) => {
      next[row.id] = true;
    });
    setSelectedCodes(next);
  };

  const exportCodesPdf = async (override?: { rows?: CodeRow[]; mode?: CodeMode }) => {
    const exportMode = override?.mode || codeMode;
    const rows = (override?.rows?.length ? override.rows : (selectedCodeRows.length ? selectedCodeRows : filteredCodeRows))
      .filter((row) => String(row.value || '').trim());
    if (!rows.length) {
      setError('No barcodes available to export.');
      return false;
    }

    setExportingCodes(true);
    setExportProgressLabel('Preparing export...');
    try {
      const barcodeRenderer = exportMode === 'barcode' ? (await import('jsbarcode')).default : null;
      const qrRenderer = exportMode === 'qr' ? await import('qrcode') : null;
      const canvas = document.createElement('canvas');
      const totalBatches = Math.ceil(rows.length / PDF_EXPORT_BATCH_SIZE);
      let totalRendered = 0;
      let totalSkipped = 0;
      let savedFiles = 0;

      for (let batchIndex = 0; batchIndex < totalBatches; batchIndex += 1) {
        const batchStart = batchIndex * PDF_EXPORT_BATCH_SIZE;
        const batchRows = rows.slice(batchStart, batchStart + PDF_EXPORT_BATCH_SIZE);
        let skippedRows = 0;
        let renderedRows = 0;
        const isQr = exportMode === 'qr';
        // QR labels print onto physical 2"x2" die-cut stickers, two side-by-side per row on the roll.
        // Per the client spec, the QR PDF is therefore a 4"x2" (288x144pt) page holding exactly two
        // 2"x2" (144x144pt) labels — print at 100% / actual size, NO printer scaling. Barcodes keep
        // the original A4 multi-up sheet.
        const pdf = isQr
          ? new jsPDF({ orientation: 'landscape', unit: 'pt', format: [144, 288] })
          : new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });
        const pageWidth = pdf.internal.pageSize.getWidth();
        const pageHeight = pdf.internal.pageSize.getHeight();

        // Barcode (A4) layout — unchanged from the original sheet export.
        const margin = PDF_PAGE_MARGIN_MM;
        const gap = 6;
        const columns = 1;
        const cardWidth = pageWidth - margin * 2;
        const cardHeight = 62;
        const imageHeight = 20;
        if (!isQr) {
          pdf.setFont('helvetica', 'bold');
          pdf.setFontSize(16);
          pdf.text('InduBindu Barcodes', margin, margin + 4);
        }
        let cursorY = margin + 10;

        // QR (2"x2" label) geometry, in points.
        const QR_LABEL = 144; // 2 inches

        for (let index = 0; index < batchRows.length; index += 1) {
          const row = batchRows[index];
          const absoluteIndex = batchStart + index + 1;

          let x: number;
          let y: number;
          if (isQr) {
            const slot = index % 2; // 0 = left label, 1 = right label
            if (index > 0 && slot === 0) {
              pdf.addPage([QR_LABEL, QR_LABEL * 2], 'landscape');
            }
            x = slot * QR_LABEL;
            y = 0;
          } else {
            const column = index % columns;
            if (index > 0 && column === 0) {
              cursorY += cardHeight + gap;
            }
            if (cursorY + cardHeight > pageHeight - margin) {
              pdf.addPage();
              cursorY = margin + 10;
            }
            x = margin + column * (cardWidth + gap);
            y = cursorY;
          }

          let image: string;
          try {
            image = await renderCodeDataUrl(canvas, exportMode, row.value, barcodeRenderer, qrRenderer);
          } catch {
            skippedRows += 1;
            continue;
          }
          renderedRows += 1;

          if (isQr) {
            // 2"x2" label, top→bottom centered: "CUSTOM" (small, only if the item has a note) above the
            // order number (large), SKU • size, the QR, inventory flag [Y]/[N] (+ measurements) just below
            // the QR, then "Handcrafted for" (small) + customer NAME (bigger) at the very bottom. The order
            // number and QR keep their exact prior positions. No drawn border — the page edge is the die-cut edge.
            const pad = 4;
            const cx = x + QR_LABEL / 2;
            const innerWidth = QR_LABEL - pad * 2;

            // 1) CUSTOM — at the very top, only when the item has a note. Small (matches the old header font).
            if (String(row.itemNote || '').trim()) {
              pdf.setFont('helvetica', 'bold');
              pdf.setFontSize(7);
              pdf.text('CUSTOM', cx, y + 9, { align: 'center' });
            }

            // 2) Order number — large bold (kept in its exact prior position).
            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(13);
            pdf.text(String(row.orderNumber || ''), cx, y + 22, { align: 'center' });

            // 3) SKU • size — slightly bigger; shrink to keep on one line.
            const skuLine = `${row.sku} • ${row.size}`;
            let skuFont = 9;
            pdf.setFont('helvetica', 'normal');
            pdf.setFontSize(skuFont);
            while (skuFont > 4.5 && pdf.getTextWidth(skuLine) > innerWidth) {
              skuFont -= 0.5;
              pdf.setFontSize(skuFont);
            }
            pdf.text(skuLine, cx, y + 32, { align: 'center' });

            // 4) QR image, centered (kept in its exact prior position).
            const qrSize = 56;
            const imageX = cx - qrSize / 2;
            const imageY = y + 42;
            pdf.addImage(image, 'PNG', imageX, imageY, qrSize, qrSize, undefined, 'FAST');

            // 5) Inventory flag [Y]/[N] + measurement text — just below the QR; shrink to fit.
            const flag = `[${row.inventoryTag === 'IN-Y' ? 'Y' : 'N'}]`;
            const meas = String(row.customSize || '').trim();
            const flagLine = meas ? `${flag}  ${meas}` : flag;
            let flagFont = 7;
            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(flagFont);
            while (flagFont > 4.5 && pdf.getTextWidth(flagLine) > innerWidth) {
              flagFont -= 0.5;
              pdf.setFontSize(flagFont);
            }
            pdf.text(flagLine, cx, imageY + qrSize + 7, { align: 'center' });

            // 6) Handcrafted for + customer NAME — at the very bottom; label small, name bigger.
            const custName = String(row.customerName || '').toUpperCase().trim();
            if (custName) {
              pdf.setFont('helvetica', 'normal');
              pdf.setFontSize(6);
              pdf.text('Handcrafted for', cx, y + 120, { align: 'center' });

              pdf.setFont('helvetica', 'bold');
              let nameFont = 11;
              pdf.setFontSize(nameFont);
              let nameLines: string[] = pdf.splitTextToSize(custName, innerWidth);
              while (nameFont > 6 && nameLines.length > 1) {
                nameFont -= 1;
                pdf.setFontSize(nameFont);
                nameLines = pdf.splitTextToSize(custName, innerWidth);
              }
              nameLines = nameLines.slice(0, 2);
              nameLines.forEach((ln, i) => pdf.text(ln, cx, y + 130 + i * (nameFont * 0.85), { align: 'center' }));
            }
          } else {
            pdf.setDrawColor(220);
            pdf.setFillColor(255, 255, 255);
            pdf.roundedRect(x, y, cardWidth, cardHeight, 3, 3, 'FD');

            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(10);
            const maxLines = 1;
            let displayLines: string[] = pdf.splitTextToSize(row.label, cardWidth - 8);
            if (displayLines.length > maxLines) {
              displayLines = displayLines.slice(0, maxLines);
              if (displayLines.length > 0) {
                const lastIdx = displayLines.length - 1;
                displayLines[lastIdx] = displayLines[lastIdx].trim();
                if (displayLines[lastIdx].length > 3) {
                  displayLines[lastIdx] = displayLines[lastIdx].slice(0, displayLines[lastIdx].length - 3) + '...';
                } else {
                  displayLines[lastIdx] = displayLines[lastIdx] + '...';
                }
              }
            }
            pdf.text(displayLines, x + 4, y + 7);

            const lineShift = (displayLines.length - 1) * 3.5;

            pdf.setFont('helvetica', 'normal');
            pdf.setFontSize(8);
            pdf.text(`Order ${row.orderNumber} • ${row.sku} • ${row.size}`, x + 4, y + 14 + lineShift);
            pdf.text(`Qty ${row.quantity} • ${row.orderStatus} • ${row.inventoryTag}`, x + 4, y + 19 + lineShift);

            pdf.setFont('helvetica', 'bold');
            const sizeLine = row.customSize || '--';
            pdf.text(pdf.splitTextToSize(sizeLine, cardWidth - 8), x + 4, y + 24 + lineShift);

            const productionLine = row.productionCodes.length ? `Prod ${row.productionCodes.join(' / ')}` : '';
            if (productionLine) {
              pdf.setFont('helvetica', 'normal');
              pdf.text(pdf.splitTextToSize(productionLine, cardWidth - 8), x + 4, y + 31 + lineShift);
            }

            const imageWidth = cardWidth - 8;
            const imageX = x + (cardWidth - imageWidth) / 2;
            const imageY = y + (productionLine ? 36 : 31) + lineShift;
            pdf.addImage(image, 'PNG', imageX, imageY, imageWidth, imageHeight, undefined, 'FAST');

            if (row.customerName) {
              pdf.setFont('helvetica', 'bolditalic');
              pdf.setFontSize(9);
              pdf.text(`Handcrafted for ${row.customerName}`, x + cardWidth / 2, imageY + imageHeight + 6, { align: 'center' });
            }

            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(8);
            pdf.text(pdf.splitTextToSize(row.value, cardWidth - 8), x + 4, y + cardHeight - 6);
          }

          if (absoluteIndex % 20 === 0 || absoluteIndex === rows.length) {
            setExportProgressLabel(`Generating ${absoluteIndex}/${rows.length}`);
            await new Promise((resolve) => setTimeout(resolve, 0));
          }
        }

        totalRendered += renderedRows;
        totalSkipped += skippedRows;
        if (!renderedRows) {
          continue;
        }

        const baseName = `indubindu-${exportMode}-codes-${new Date().toISOString().slice(0, 10)}`;
        const fileName = totalBatches > 1
          ? `${baseName}-part-${batchIndex + 1}-of-${totalBatches}.pdf`
          : `${baseName}.pdf`;
        pdf.save(fileName);
        savedFiles += 1;
      }

      if (!totalRendered) {
        throw new Error('Could not render any selected code rows. Please verify barcode/QR values and retry.');
      }

      if (totalSkipped > 0) {
        showNotice('error', `Exported ${totalRendered} rows in ${savedFiles} file(s). Skipped ${totalSkipped} invalid row(s).`, { durationMs: 6500 });
      } else {
        showNotice('success', `Exported ${totalRendered} rows in ${savedFiles} file(s).`);
      }
      return true;
    } catch (err) {
      setError((err as Error).message || 'Could not generate the PDF file.');
      return false;
    } finally {
      setExportProgressLabel('');
      setExportingCodes(false);
    }
  };

  const formatTimelineEntry = useCallback((entry: StageTimelineEntry) => {
    const started = entry.startedAt ? new Date(entry.startedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '';
    const completed = entry.completedAt ? new Date(entry.completedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '';
    if (started && completed) return `${started} -> ${completed}`;
    return completed || started || 'Time unavailable';
  }, []);

  const renderWorkerTrend = useCallback((series: Array<{ date: string; completedItems: number; earnings: number }> | undefined) => {
    if (!series || !series.length) {
      return <p className="trend-empty">No trend data yet.</p>;
    }

    const maxValue = Math.max(1, ...series.map((entry) => Number(entry.earnings || 0)));

    return (
      <div className="worker-trend-mini">
        {series.map((entry) => {
          const height = Math.max(6, Math.round((Number(entry.earnings || 0) / maxValue) * 34));
          return (
            <div key={entry.date} className="worker-trend-col">
              <div className="worker-trend-bar" style={{ height }} />
              <span>{entry.date.slice(5)}</span>
            </div>
          );
        })}
      </div>
    );
  }, []);

  const reviewItems = useMemo(() => {
    if (!payload) return [];
    const token = reviewSearch.trim().toLowerCase();
    const all = payload.allOrders.flatMap((order) =>
      order.items.map((item) => ({
        ...item,
        reviewOrderId: order.id,
        reviewOrderNumber: order.orderNumber,
        reviewCustomer: order.customer,
        reviewPaymentType: order.paymentType,
        reviewStatus: order.status,
        reviewInventoryReviewed: typeof item.inventoryUsed === 'boolean',
      }))
    );

    return all.filter((item) => {
      const eligible =
        (item.reviewPaymentType === 'cod' && item.reviewStatus === 'confirmed') ||
        (item.reviewPaymentType === 'prepaid' && item.reviewStatus === 'confirmed');

      if (!eligible) return false;
      if (reviewFilter === 'queue') return !item.reviewInventoryReviewed;
      if (reviewFilter === 'cod') return item.reviewPaymentType === 'cod';
      if (reviewFilter === 'prepaid') return item.reviewPaymentType === 'prepaid';
      if (reviewFilter === 'inventory') return item.inventoryUsed === true;
      if (reviewFilter === 'not-inventory') {
        if (item.inventoryUsed !== false) return false;
      }

      if (!token) return true;
      const haystack = [
        item.reviewOrderNumber,
        item.reviewCustomer,
        item.productName,
        item.sku,
        item.id,
        item.barcode,
      ].join(' ').toLowerCase();
      return haystack.includes(token);
    });
  }, [payload, reviewFilter, reviewSearch]);

  const reviewCount = useMemo(() => {
    return reviewItems.filter((item) => !item.reviewInventoryReviewed).length;
  }, [reviewItems]);

  const reviewPageCount = useMemo(() => {
    return Math.max(1, Math.ceil(reviewItems.length / REVIEW_PAGE_SIZE));
  }, [reviewItems.length]);

  const reviewPageItems = useMemo(() => {
    const safePage = Math.min(reviewPage, reviewPageCount);
    const offset = (safePage - 1) * REVIEW_PAGE_SIZE;
    return reviewItems.slice(offset, offset + REVIEW_PAGE_SIZE);
  }, [reviewItems, reviewPage, reviewPageCount]);

  useEffect(() => {
    setReviewPage((prev) => Math.min(prev, reviewPageCount));
  }, [reviewPageCount]);

  const filteredTeamUsers = useMemo(() => {
    const token = teamSearch.trim().toLowerCase();
    return teamUsers.filter((member) => {
      if (teamRoleFilter !== 'all' && member.role !== teamRoleFilter) return false;
      if (!token) return true;
      const haystack = [
        member.name,
        member.role,
        member.phone,
        member.email,
        member.employeeId,
        member.bankId,
      ].join(' ').toLowerCase();
      return haystack.includes(token);
    });
  }, [teamUsers, teamSearch, teamRoleFilter]);

  const teamPageCount = useMemo(() => {
    return Math.max(1, Math.ceil(filteredTeamUsers.length / TEAM_PAGE_SIZE));
  }, [filteredTeamUsers.length]);

  const pagedTeamUsers = useMemo(() => {
    const safePage = Math.min(teamPage, teamPageCount);
    const offset = (safePage - 1) * TEAM_PAGE_SIZE;
    return filteredTeamUsers.slice(offset, offset + TEAM_PAGE_SIZE);
  }, [filteredTeamUsers, teamPage, teamPageCount]);

  useEffect(() => {
    setTeamPage((prev) => Math.min(prev, teamPageCount));
  }, [teamPageCount]);

  const resetUserForm = useCallback(() => {
    setEditingUserId(null);
    setUserForm({
      name: '',
      phone: '',
      email: '',
      role: 'tailor',
      employeeId: '',
      bankId: '',
      isActive: true,
    });
  }, []);

  const openCreateUser = () => {
    if (!manageableRoles.length) {
      const message = 'You do not have permission to add team users.';
      setError(message);
      showNotice('error', message, { durationMs: 5000 });
      return;
    }
    setError(null);
    resetUserForm();
    if (manageableRoles.length) {
      setUserForm((prev) => ({ ...prev, role: manageableRoles[0] }));
    }
    setShowUserModal(true);
  };

  const openEditUser = (user: TeamUser) => {
    if (!canManageMember(user)) {
      setError('You can only edit users mapped to your role permissions.');
      return;
    }
    setError(null);
    setEditingUserId(user.id);
    setUserForm({
      name: user.name || '',
      phone: String(user.phone || '').replace(/\D/g, '').slice(-10),
      email: user.email || '',
      role: user.role || 'tailor',
      employeeId: user.employeeId || '',
      bankId: String((user as any).bankId || ''),
      isActive: user.isActive !== false,
    });
    setShowUserModal(true);
  };

  const saveUser = async () => {
    if (!ensureWritableState()) return;

    const cleanName = String(userForm.name || '').trim();
    const cleanPhone = String(userForm.phone || '').replace(/\D/g, '').slice(-10);
    const cleanEmail = String(userForm.email || '').trim().toLowerCase();

    const hasValidPhone = cleanPhone.length === 10;
    const hasValidEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail);

    if (!cleanName || (!hasValidPhone && !hasValidEmail)) {
      const message = 'Please enter a valid name and either a 10-digit phone number or email.';
      setError(message);
      showNotice('error', message, { durationMs: 5000 });
      return;
    }

    if (!manageableRoles.includes(userForm.role)) {
      const message = 'You do not have permission to assign this role.';
      setError(message);
      showNotice('error', message, { durationMs: 5000 });
      return;
    }

    if (editingUserId) {
      const target = teamUsers.find((member) => member.id === editingUserId);
      if (!target || !canManageMember(target)) {
        const message = 'You do not have permission to edit this user.';
        setError(message);
        showNotice('error', message, { durationMs: 5000 });
        return;
      }
    }

    setSaving(true);
    setError(null);
    try {
      const payload = {
        name: cleanName,
        phone: hasValidPhone ? cleanPhone : '',
        email: hasValidEmail ? cleanEmail : '',
        role: userForm.role,
        bankId: String(userForm.bankId || '').trim(),
        isActive: userForm.isActive,
      };

      const nextUsers = editingUserId
        ? await apiPatch<TeamUser[]>(`/api/users/${editingUserId}`, payload, stateId)
        : await apiPost<TeamUser[]>('/api/users', payload, stateId);

      setTeamUsers(nextUsers);
      setShowUserModal(false);
      resetUserForm();
      showNotice('success', editingUserId ? 'Team member updated.' : 'Team member added.');
    } catch (err) {
      const message = (err as Error).message || 'Could not save user.';
      setError(message);
      showNotice('error', message, { durationMs: 5000 });
    } finally {
      setSaving(false);
    }
  };

  const removeUser = async (userId: number) => {
    if (!ensureWritableState()) return;

    const target = teamUsers.find((member) => member.id === userId);
    if (!target || !canManageMember(target)) {
      const message = 'You do not have permission to remove this user.';
      setError(message);
      showNotice('error', message, { durationMs: 5000 });
      return;
    }

    const confirmed = window.confirm('Remove this user from team?');
    if (!confirmed) return;

    setSaving(true);
    setError(null);
    try {
      const nextUsers = await apiDelete<TeamUser[]>(`/api/users/${userId}`, stateId);
      setTeamUsers(nextUsers);
      showNotice('success', 'Team member removed.');
    } catch (err) {
      const message = (err as Error).message || 'Could not remove user.';
      setError(message);
      showNotice('error', message, { durationMs: 5000 });
    } finally {
      setSaving(false);
    }
  };

  const openStatusWorkbench = (status: string) => {
    setViewTab('workbench');
    setFilterStatus(status);
  };

  const downloadWorkerTrendCsv = useCallback(() => {
    if (!payload?.workers?.length) {
      setError('No worker trend data available to download.');
      return;
    }

    const rows: string[][] = [[
      'workerId',
      'workerName',
      'role',
      'activeItems',
      'completedToday',
      'earningsToday',
      'earningsWeek',
      'productivityScore',
      'averageLeadHours',
      'date',
      'dailyCompletedItems',
      'dailyEarnings',
    ]];

    payload.workers.forEach((worker) => {
      const base = [
        String(worker.id),
        worker.name,
        worker.role,
        String(worker.activeItems || 0),
        String(worker.completedToday || 0),
        String(worker.earningsToday || 0),
        String(worker.earningsWeek || 0),
        String(worker.productivityScore || 0),
        String(worker.averageLeadHours || 0),
      ];

      const series = worker.dailySeries || [];
      if (!series.length) {
        rows.push([...base, '', '0', '0']);
        return;
      }

      series.forEach((entry) => {
        rows.push([
          ...base,
          entry.date,
          String(entry.completedItems || 0),
          String(entry.earnings || 0),
        ]);
      });
    });

    const escapeCell = (value: string) => `"${String(value || '').replace(/"/g, '""')}"`;
    const csv = rows.map((row) => row.map(escapeCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = window.URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `worker-trends-${stateId}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.URL.revokeObjectURL(url);
  }, [payload, stateId]);

  const workerProfileActivity = useMemo(() => {
    if (!payload || !workerProfile) return [];
    const rows: Array<{
      itemId: string;
      orderNumber: string;
      productName: string;
      currentStage: string;
      dueDate: string;
      lastWorkedAt: string;
    }> = [];

    payload.allOrders.forEach((order) => {
      order.items.forEach((item) => {
        const hasWorkerTouch =
          Number(item.assignedWorkerId) === workerProfile.id ||
          (item.stageTimeline || []).some((entry) => Number(entry.workerId) === workerProfile.id);
        if (!hasWorkerTouch) return;

        const lastWorkedAt = (item.stageTimeline || [])
          .filter((entry) => Number(entry.workerId) === workerProfile.id)
          .map((entry) => entry.completedAt || entry.startedAt || '')
          .filter(Boolean)
          .sort()
          .pop() || '';

        rows.push({
          itemId: item.id,
          orderNumber: order.orderNumber,
          productName: item.productName,
          currentStage: item.currentStage,
          dueDate: order.dueDate,
          lastWorkedAt,
        });
      });
    });

    return rows
      .sort((a, b) => {
        const ad = new Date(a.lastWorkedAt || a.dueDate || 0).getTime();
        const bd = new Date(b.lastWorkedAt || b.dueDate || 0).getTime();
        return bd - ad;
      })
      .slice(0, 12);
  }, [payload, workerProfile]);

  const fabricHealth = (fabric: FabricRow) => {
    if (fabric.amountLeft <= 5) return 'red';
    if (fabric.amountLeft <= 10) return 'yellow';
    return 'green';
  };

  const openOrderDetails = useCallback((orderId: string) => {
    // Do not seed the detail cache from a list row: after inventory routing, a list row can be older
    // than the just-mutated item/order and would flash `confirmed` before the live fetch arrives.
    // Existing fresh order caches are left intact; stale caches are ignored by the detail page.
    void apiGet<OrderDetailsPayload>(`/api/orders/${encodeURIComponent(orderId)}`, stateId)
      .then((details) => {
        if (typeof window === 'undefined') return;
        window.localStorage.setItem(
          `indubindu:web-admin:order-cache:${orderId}`,
          JSON.stringify({
            order: details.order,
            readyInventory: details.readyInventory || [],
            savedAt: new Date().toISOString(),
          })
        );
      })
      .catch(() => {
        // The details page will display the API error if the full prefetch fails.
      });
    void router.prefetch(`/dashboard/orders/${encodeURIComponent(orderId)}`);
    router.push(`/dashboard/orders/${encodeURIComponent(orderId)}`);
  }, [router, stateId]);

  const openWorkerDetails = useCallback((worker: any) => {
    if (typeof window !== 'undefined') {
      const cacheKey = `indubindu:web-admin:worker-cache:${worker.id}`;
      const partialWorker = {
        id: Number(worker.id),
        name: String(worker.name || '').trim(),
        role: worker.role,
        phone: worker.phone || undefined,
        email: worker.email || undefined,
        employeeId: worker.employeeId || undefined,
        bankId: worker.bankId || undefined,
        isActive: worker.isActive !== false,
        completedToday: worker.completedToday ?? 0,
        earningsToday: worker.earningsToday ?? 0,
        earningsWeek: worker.earningsWeek ?? 0,
        earningsMonth: worker.earningsMonth ?? 0,
        dailySeries: worker.dailySeries || []
      };
      
      let parsed: any = null;
      try {
        const existingCache = window.localStorage.getItem(cacheKey);
        parsed = existingCache ? JSON.parse(existingCache) : null;
      } catch {
        // Ignore read errors
      }
      
      try {
        window.localStorage.setItem(cacheKey, JSON.stringify({
          worker: {
            ...partialWorker,
            dailySeries: parsed?.worker?.dailySeries || partialWorker.dailySeries
          },
          workers: [partialWorker],
          allOrders: parsed?.allOrders || [],
          workerEvents: parsed?.workerEvents || [],
          savedAt: new Date().toISOString(),
        }));
      } catch (writeErr) {
        try {
          const keysToRemove: string[] = [];
          for (let i = 0; i < window.localStorage.length; i++) {
            const k = window.localStorage.key(i);
            if (k && (k.startsWith('indubindu:web-admin:order-cache:') || k.startsWith('indubindu:web-admin:worker-cache:'))) {
              keysToRemove.push(k);
            }
          }
          keysToRemove.forEach(k => window.localStorage.removeItem(k));
          window.localStorage.setItem(cacheKey, JSON.stringify({
            worker: partialWorker,
            workers: [partialWorker],
            allOrders: [],
            workerEvents: [],
            savedAt: new Date().toISOString(),
          }));
        } catch (retryErr) {
          console.warn('[cache] Failed to pre-populate worker cache even after clearing old records:', retryErr);
        }
      }
    }
    void router.prefetch(`/dashboard/workers/${encodeURIComponent(String(worker.id))}`);
    router.push(`/dashboard/workers/${encodeURIComponent(String(worker.id))}`);
  }, [router]);

  const pagedOrders = useMemo(() => ordersList?.orders || [], [ordersList]);
  const filteredOrderPageCount = useMemo(() => Math.max(1, Number(ordersList?.pageCount || 1)), [ordersList]);
  const orderDateRange = useMemo(() => {
    const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const endOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
    const now = new Date();
    let from: Date | null = null;
    let to: Date | null = null;

    if (orderDatePreset === 'today') {
      from = startOfDay(now);
      to = endOfDay(now);
    } else if (orderDatePreset === 'yesterday') {
      const yesterday = new Date(now);
      yesterday.setDate(now.getDate() - 1);
      from = startOfDay(yesterday);
      to = endOfDay(yesterday);
    } else if (orderDatePreset === 'week') {
      from = new Date(now);
      from.setDate(now.getDate() - 7);
      to = now;
    } else if (orderDatePreset === 'month') {
      from = new Date(now);
      from.setMonth(now.getMonth() - 1);
      to = now;
    } else if (orderDatePreset === 'year') {
      from = new Date(now);
      from.setFullYear(now.getFullYear() - 1);
      to = now;
    } else if (orderDatePreset === 'custom') {
      from = orderDateFrom ? startOfDay(new Date(orderDateFrom)) : null;
      to = orderDateTo ? endOfDay(new Date(orderDateTo)) : null;
    }

    return {
      dateFrom: from && !Number.isNaN(from.getTime()) ? from.toISOString() : '',
      dateTo: to && !Number.isNaN(to.getTime()) ? to.toISOString() : '',
    };
  }, [orderDateFrom, orderDatePreset, orderDateTo]);

  useEffect(() => {
    setOrderPage(1);
    setOrderPageDraft('1');
  }, [ordersTab, search, orderStatusFilter, orderDateRange.dateFrom, orderDateRange.dateTo]);

  useEffect(() => {
    setOrderPageDraft(String(Math.min(orderPage, filteredOrderPageCount)));
  }, [filteredOrderPageCount, orderPage]);

  const goToOrdersPage = useCallback(() => {
    const target = Math.max(1, Math.min(filteredOrderPageCount, Number(orderPageDraft) || 1));
    setOrderPage(target);
    setOrderPageDraft(String(target));
  }, [filteredOrderPageCount, orderPageDraft]);

  const loadOrdersPage = useCallback(async () => {
    const paymentType = ordersTab === 'all' ? '' : ordersTab;
    const status = orderStatusFilter === 'all'
      ? (ordersTab === 'all' ? '' : 'pendingConfirmation')
      : orderStatusFilter;
    const params = new URLSearchParams({
      search,
      paymentType,
      status,
      dateFrom: orderDateRange.dateFrom,
      dateTo: orderDateRange.dateTo,
      page: String(orderPage),
      pageSize: String(WORKBENCH_ORDER_PAGE_SIZE),
      refresh: String(ordersRefreshTick),
    });
    const requestKey = params.toString();
    activeOrdersRequestKeyRef.current = requestKey;
    const cached = ordersSearchCacheRef.current.get(requestKey);
    if (cached) {
      setOrdersList(cached);
      setError(null);
    }
    setOrdersLoading(!cached);
    setOlderOrdersLoading(!!search && ordersTab === 'all');
    try {
      if (search) {
        const buildLaneUrl = (searchLane: 'recent' | 'older') => {
          const laneParams = new URLSearchParams(params);
          laneParams.set('searchLane', searchLane);
          return `/api/orders?${laneParams.toString()}`;
        };
        if (ordersTab !== 'all') {
          const next = await apiGet<OrdersListPayload>(buildLaneUrl('recent'), stateId);
          ordersSearchCacheRef.current.set(requestKey, next);
          if (activeOrdersRequestKeyRef.current !== requestKey) return;
          setOrdersList(next);
          setError(null);
          return;
        }
        let mergedPayload: OrdersListPayload | null = null;
        let isFirstSearchLane = true;
        const applyLanePayload = (next: OrdersListPayload) => {
          mergedPayload = isFirstSearchLane ? next : mergeOrdersListPayloads(mergedPayload, next);
          isFirstSearchLane = false;
          ordersSearchCacheRef.current.set(requestKey, mergedPayload);
          if (activeOrdersRequestKeyRef.current === requestKey) {
            setOrdersList(mergedPayload);
            setError(null);
          }
        };
        const recentPromise = apiGet<OrdersListPayload>(buildLaneUrl('recent'), stateId)
          .then(applyLanePayload);
        const olderPromise = apiGet<OrdersListPayload>(buildLaneUrl('older'), stateId)
          .then(applyLanePayload);
        const results = await Promise.allSettled([recentPromise, olderPromise]);
        const failed = results.some((result) => result.status === 'rejected');
        if (!mergedPayload) {
          mergedPayload = emptyOrdersListPayload(WORKBENCH_ORDER_PAGE_SIZE);
          ordersSearchCacheRef.current.set(requestKey, mergedPayload);
          if (activeOrdersRequestKeyRef.current === requestKey) {
            setOrdersList(mergedPayload);
            setError(null);
          }
        }
        if (failed && activeOrdersRequestKeyRef.current === requestKey && mergedPayload.orders.length > 0) {
          showNotice('error', 'Some older search results could not be loaded yet.', { durationMs: 3500 });
        }
        return;
      }
      const next = await apiGet<OrdersListPayload>(`/api/orders?${params.toString()}`, stateId);
      ordersSearchCacheRef.current.set(requestKey, next);
      if (activeOrdersRequestKeyRef.current !== requestKey) return;
      setOrdersList(next);
      setError(null);
      if (Number(next.page || orderPage) !== orderPage) {
        setOrderPage(Number(next.page || 1));
        setOrderPageDraft(String(Number(next.page || 1)));
      }
      setSelectedOrderRows((prev) => {
        const rows: Record<string, boolean> = {};
        (next.orders || []).forEach((order) => {
          if (prev[order.id]) rows[order.id] = true;
        });
        return rows;
      });
    } catch (err) {
      if (activeOrdersRequestKeyRef.current !== requestKey) return;
      const message = (err as Error).message || 'Unable to load orders.';
      if (!search) {
        setError(message);
        showNotice('error', message, { durationMs: 5000 });
      } else {
        setOrdersList(emptyOrdersListPayload(WORKBENCH_ORDER_PAGE_SIZE));
        setError(null);
      }
    } finally {
      if (activeOrdersRequestKeyRef.current === requestKey) {
        setOrdersLoading(false);
        setOlderOrdersLoading(false);
      }
    }
  }, [orderDateRange.dateFrom, orderDateRange.dateTo, orderPage, orderStatusFilter, ordersRefreshTick, ordersTab, search, showNotice, stateId]);

  useEffect(() => {
    if (viewTab !== 'orders') return;
    void loadOrdersPage();
  }, [viewTab, loadOrdersPage]);

  const selectedPendingOrderIds = useMemo(() => {
    return pagedOrders
      .filter((order) => selectedOrderRows[order.id] && order.status === 'pendingConfirmation')
      .map((order) => order.id);
  }, [pagedOrders, selectedOrderRows]);

  const toggleAllOrderRows = useCallback(() => {
    const selectableRows = pagedOrders.filter((order) => order.status === 'pendingConfirmation');
    if (!selectableRows.length) {
      showNotice('info', 'No pending rows to select in this tab.');
      return;
    }
    const allSelected = selectableRows.every((order) => selectedOrderRows[order.id]);
    const next: Record<string, boolean> = {};
    if (!allSelected) {
      selectableRows.forEach((order) => {
        next[order.id] = true;
      });
    }
    setSelectedOrderRows(next);
  }, [pagedOrders, selectedOrderRows, showNotice]);

  const confirmSelectedOrders = useCallback(async () => {
    if (!selectedPendingOrderIds.length) {
      showNotice('info', 'Select at least one pending order first.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const updates = await Promise.all(selectedPendingOrderIds.map((orderId) => (
        apiPatch<OrderDetailsPayload>(`/api/orders/${orderId}`, { action: 'confirm' }, stateId)
      )));
      updates.forEach((update) => {
        applyOrderPatch(update?.order);
        (update?.order?.items || []).forEach((item) => applyItemPatch(item));
        // Register order-level optimistic protection, exactly like single-order confirm
        // (runOrderAction) does. Without this the just-confirmed order is NOT in dirtyOrderIds,
        // so a full dashboard reload — fired by the `order-update` realtime signal and slow on
        // DO (heavy 120-day getRelationalStatePayload) — can momentarily revert it to
        // pendingConfirmation, making its items disappear from Inventory Check for ~30s until a
        // later reload renders the committed state. Honoured only within OPTIMISTIC_PATCH_WINDOW_MS.
        if (update?.order?.id) {
          optimisticPatchesRef.current[update.order.id] = { timestamp: Date.now(), patch: update.order };
        }
      });
      bumpDashboardVersion();
      setSelectedOrderRows({});
      showNotice('success', `${selectedPendingOrderIds.length} order(s) confirmed.`);
    } catch (err) {
      const message = (err as Error).message || 'Bulk confirmation failed.';
      setError(message);
      showNotice('error', message, { durationMs: 5000 });
    } finally {
      setSaving(false);
    }
  }, [selectedPendingOrderIds, showNotice, stateId, applyOrderPatch, applyItemPatch]);

  const manufacturingItems = useMemo(() => {
    if (!payload) return [] as Array<ItemRow & { order: OrderRow }>;
    return payload.allOrders.flatMap((order) => order.items.map((item) => ({ ...item, order })));
  }, [payload]);

  const inventoryRowsForItem = useCallback((item: Pick<ItemRow, 'sku' | 'childSku' | 'size'>) => {
    if (!payload) return [] as InventoryRow[];
    const targetSize = normalizeInventorySizeToken(item.size);
    const targetSku = getInventorySku(item);
    return payload.readyInventory
      .filter((inv) => String(inv.sku || '').trim() === targetSku)
      .sort((a, b) => {
        const aExact = normalizeInventorySizeToken(a.size) === targetSize ? 0 : 1;
        const bExact = normalizeInventorySizeToken(b.size) === targetSize ? 0 : 1;
        if (aExact !== bExact) return aExact - bExact;
        return displaySizeLabel(a.size).localeCompare(displaySizeLabel(b.size));
      });
  }, [payload]);

  const renderInventorySummary = useCallback((item: Pick<ItemRow, 'sku' | 'size'>) => {
    const rows = inventoryRowsForItem(item).filter((entry) => Number(entry.quantity || 0) > 0);
    if (!rows.length) return 'NA';
    const targetSize = normalizeInventorySizeToken(item.size);
    return rows.map((entry) => ({
      key: entry.id,
      label: `${displaySizeLabel(entry.size)} ${Math.max(0, Math.floor(Number(entry.quantity || 0)))}`,
      active: normalizeInventorySizeToken(entry.size) === targetSize,
    }));
  }, [inventoryRowsForItem]);

  const manufacturingRows = useMemo(() => {
    const rows = manufacturingItems.filter((entry) => {
      const stage = String(entry.currentStage || entry.workflowStatus || '');
      const inventoryStatus = String(entry.inventoryStatus || '').toLowerCase();
      const orderStatus = String(entry.order?.status || '').trim();
      // An item at stage 'confirmed' with pending inventory is awaiting an inventory-check decision.
      // The order itself may already be 'inManufacturing' (a sibling item advanced, OR this item was
      // QC-rejected with no tailor and bounced back here) — those still need the decision, so accept
      // both order statuses. Pending/cancelled/shipped/delivered orders are correctly excluded.
      const needsInventoryCheck = stage === 'confirmed'
        && (orderStatus === 'confirmed' || orderStatus === 'inManufacturing')
        && (inventoryStatus === 'pending' || inventoryStatus === '');
      if (manufacturingTab === 'all') {
        if (stage === 'confirmed') return false;
        return MANUFACTURING_ALL_STAGES.has(stage) || !!entry.qrGeneratedAt;
      }
      if (manufacturingTab === 'pending') return !!entry.qrGeneratedAt && !entry.qrQueueRemovedAt && !TERMINAL_ITEM_STAGES.has(stage);
      if (manufacturingTab === 'qr') return needsInventoryCheck;
      if (manufacturingTab === 'master-cutter') return ['readyForCutting', 'inCutting'].includes(stage);
      if (manufacturingTab === 'tailor') {
        return ['readyForStitching', 'inStitching', 'readyForRework', 'inRework', 'rework'].includes(stage);
      }
      if (manufacturingTab === 'handwork') return ['readyForHandwork', 'inHandwork'].includes(stage);
      // A no-tailor QC-reject sends the item back to inventory check ('confirmed') while keeping its
      // qcDecision for history — exclude that stage here so it shows ONLY in the Inventory Check tab,
      // not lingering in the QC queue (rework/decided items at later stages still show via qcDecision).
      // Hold tab shows currently-held items AND just-resumed ones (holdResolvedPending) — the latter
      // stay listed as "Resumed" so the manager can confirm and clear them via "Remove from Hold".
      if (manufacturingTab === 'hold') return stage === 'onHold' || entry.holdResolvedPending === true;
      // No Fabric tab: anything ever flagged (still 'noFabric' OR resolved to 'removed' but carrying
      // noFabricAt) until a manager clears it from the list. Mirrors how Hold keeps resumed rows.
      if (manufacturingTab === 'noFabric') return !!(entry as any).noFabricAt && !(entry as any).noFabricListDismissedAt;
      if (manufacturingTab === 'qc') return !entry.qcQueueRemovedAt && stage !== 'confirmed' && (stage === 'readyForQc' || stage === 'inQualityCheck' || !!entry.qcDecision);
      return ['readyForShipping', 'shipped', 'delivered'].includes(stage);
    });

    return rows.sort((a, b) => {
      const getLatestTime = (entry: any) => {
        const timeline = entry.raw?.stageTimeline;
        if (Array.isArray(timeline) && timeline.length > 0) {
          const last = timeline[timeline.length - 1];
          return Date.parse(String(last.startedAt || '')) || 0;
        }
        return Date.parse(String(entry.updatedAt || entry.order?.updatedAt || entry.createdAt || entry.order?.createdAt || '')) || 0;
      };
      const aTime = getLatestTime(a);
      const bTime = getLatestTime(b);
      if (aTime !== bTime) return bTime - aTime;
      return String(b.order.orderNumber || '').localeCompare(String(a.order.orderNumber || ''));
    });
  }, [manufacturingItems, manufacturingTab]);

  // No Fabric rows — derived straight from the payload (every item ever flagged, still 'noFabric' or
  // resolved to 'removed', that isn't cleared from the list). Each carries a derived status for display.
  const noFabricRows = useMemo(() => {
    return manufacturingItems
      .filter((entry) => !!(entry as any).noFabricAt && !(entry as any).noFabricListDismissedAt)
      .map((entry) => {
        const removed = !!(entry as any).removed;
        const reason = String((entry as any).removedReason || '');
        const status = removed ? (reason === 'replaced' ? 'replaced' : 'removed') : 'pending';
        return { ...entry, noFabricStatus: status as 'pending' | 'removed' | 'replaced' };
      });
  }, [manufacturingItems]);

  // Replace a No Fabric item with a new SKU (→ a fresh normal item starting at inventory check). Patches
  // the old item (→ "Replaced") and the new item (→ Inventory Check) into the payload in place.
  const replaceNoFabricItem = useCallback(async (itemId: string) => {
    const newSku = String(noFabricReplaceDraft[itemId] || '').trim();
    if (!newSku) { showNotice('info', 'Enter the new SKU first.', { durationMs: 2500 }); return; }
    setNoFabricBusy((prev) => ({ ...prev, [itemId]: true }));
    try {
      const res = await apiPost<{ removed?: ItemRow; replacement?: ItemRow }>('/api/no-fabric/resolve', { action: 'replace', itemId, newSku }, stateId);
      if (res?.removed) applyItemPatch(res.removed);
      if (res?.replacement) applyItemPatch(res.replacement);
      showNotice('success', `Item replaced with ${newSku}. The new item is in Inventory Check.`, { durationMs: 3500 });
      setNoFabricReplaceDraft((prev) => { const next = { ...prev }; delete next[itemId]; return next; });
    } catch (err) {
      showNotice('error', (err as Error).message || 'Failed to replace item.', { durationMs: 5000 });
    } finally {
      setNoFabricBusy((prev) => { const next = { ...prev }; delete next[itemId]; return next; });
    }
  }, [noFabricReplaceDraft, stateId, showNotice, applyItemPatch]);

  // Bulk-remove selected PENDING No Fabric items (treated as if they never existed in the order).
  const removeSelectedNoFabric = useCallback(async () => {
    const ids = noFabricRows.filter((it) => selectedNoFabric[it.id] && it.noFabricStatus === 'pending').map((it) => it.id);
    if (!ids.length) { showNotice('info', 'Select at least one pending item to remove.', { durationMs: 2500 }); return; }
    if (!window.confirm(`Remove ${ids.length} item(s) from their order(s)? They will be marked Removed.`)) return;
    try {
      for (const itemId of ids) {
        // eslint-disable-next-line no-await-in-loop
        const res = await apiPost<{ removed?: ItemRow }>('/api/no-fabric/resolve', { action: 'remove', itemId }, stateId);
        if (res?.removed) applyItemPatch(res.removed);
      }
      showNotice('success', `Removed ${ids.length} item(s).`, { durationMs: 3000 });
      setSelectedNoFabric({});
    } catch (err) {
      showNotice('error', (err as Error).message || 'Failed to remove items.', { durationMs: 5000 });
    }
  }, [noFabricRows, selectedNoFabric, stateId, showNotice, applyItemPatch]);

  // Clear selected RESOLVED rows (removed/replaced) from the No Fabric list (view-level cleanup only).
  const clearSelectedNoFabric = useCallback(async () => {
    const ids = noFabricRows.filter((it) => selectedNoFabric[it.id] && it.noFabricStatus !== 'pending').map((it) => it.id);
    if (!ids.length) { showNotice('info', 'Select at least one resolved row to clear.', { durationMs: 2500 }); return; }
    try {
      const res = await apiPost<{ cleared?: ItemRow[] }>('/api/no-fabric/resolve', { action: 'clear', itemIds: ids }, stateId);
      (res?.cleared || []).forEach((it) => applyItemPatch(it));
      showNotice('success', `Cleared ${ids.length} row(s) from the list.`, { durationMs: 2500 });
      setSelectedNoFabric({});
    } catch (err) {
      showNotice('error', (err as Error).message || 'Failed to clear items.', { durationMs: 5000 });
    }
  }, [noFabricRows, selectedNoFabric, stateId, showNotice, applyItemPatch]);

  // Pre-compute per-item searchable string once when manufacturingRows changes.
  const mfgSearchIndex = useMemo(() => {
    return new Map(
      manufacturingRows.map((entry) => [
        entry.id,
        [
          entry.order.orderNumber,
          entry.order.customer,
          entry.productName,
          entry.sku,
          entry.size,
          entry.barcode,
          entry.assignedWorkerName,
          getCutterNameForItem(entry),
        ].join(' ').toLowerCase(),
      ]),
    );
  }, [manufacturingRows]);

  const visibleManufacturingRows = useMemo(() => {
    const token = manufacturingSearch.trim().toLowerCase();
    if (!token) return manufacturingRows;
    // O(n) lookup against pre-computed strings — no string join per search character
    return manufacturingRows.filter((entry) => (mfgSearchIndex.get(entry.id) || '').includes(token));
  }, [manufacturingRows, manufacturingSearch, mfgSearchIndex]);

  useEffect(() => {
    setSelectedPendingItems((prev) => {
      const next: Record<string, boolean> = {};
      visibleManufacturingRows.forEach((entry) => {
        if (prev[entry.id]) next[entry.id] = true;
      });
      return next;
    });
  }, [visibleManufacturingRows]);

  useEffect(() => {
    setSelectedManufacturingItems((prev) => {
      const next: Record<string, boolean> = {};
      visibleManufacturingRows.forEach((entry) => {
        if (prev[entry.id]) next[entry.id] = true;
      });
      return next;
    });
  }, [visibleManufacturingRows]);

  const selectedPendingItemIds = useMemo(() => {
    if (manufacturingTab !== 'pending') return [] as string[];
    return visibleManufacturingRows.filter((entry) => selectedPendingItems[entry.id]).map((entry) => entry.id);
  }, [visibleManufacturingRows, selectedPendingItems, manufacturingTab]);

  const selectedManufacturingItemIds = useMemo(() => {
    if (!['qr', 'master-cutter', 'tailor', 'handwork', 'qc', 'all', 'hold'].includes(manufacturingTab)) return [] as string[];
    return visibleManufacturingRows.filter((entry) => selectedManufacturingItems[entry.id]).map((entry) => entry.id);
  }, [visibleManufacturingRows, selectedManufacturingItems, manufacturingTab]);

  const prepareSelectedQrCodes = async () => {
    if (!selectedPendingItemIds.length) {
      showNotice('info', 'Select QR generated items first.');
      return;
    }
    const rows = codeRows.filter((row) => selectedPendingItemIds.includes(row.id) || selectedPendingItemIds.some((id) => row.id.startsWith(`${id}::`)));
    if (!rows.length) {
      showNotice('error', 'No QR rows available for the selected items.', { durationMs: 5000 });
      return;
    }
    setRecentGeneratedCodeIds(selectedPendingItemIds);
    setSelectedCodes(Object.fromEntries(selectedPendingItemIds.map((id) => [id, true] as const)));
    setCodeMode('qr');
    const exported = await exportCodesPdf({ rows, mode: 'qr' });
    if (!exported) return;
    try {
      const updatedItems = await Promise.all(selectedPendingItemIds.map((id) => apiPatch<ItemRow>(`/api/items/${id}`, {
        action: 'mark-qr-downloaded',
      }, stateId)));
      updatedItems.forEach((item) => applyItemPatch(item));
    } catch (err) {
      showNotice('error', (err as Error).message || 'QR exported, but download status was not saved.', { durationMs: 5000 });
    }
  };

  const prepareSelectedManufacturingQrCodes = async () => {
    if (!selectedManufacturingItemIds.length) {
      showNotice('info', 'Select manufacturing items first.');
      return;
    }

    const rows = codeRows.filter((row) => selectedManufacturingItemIds.includes(row.id) || selectedManufacturingItemIds.some((id) => row.id.startsWith(`${id}::`)));
    if (!rows.length) {
      showNotice('error', 'No QR rows available for the selected items.', { durationMs: 5000 });
      return;
    }

    setRecentGeneratedCodeIds(selectedManufacturingItemIds);
    setSelectedCodes(Object.fromEntries(selectedManufacturingItemIds.map((id) => [id, true] as const)));
    setCodeMode('qr');
    const exported = await exportCodesPdf({ rows, mode: 'qr' });
    if (!exported) return;

    try {
      const updatedItems = await Promise.all(selectedManufacturingItemIds.map((id) => apiPatch<ItemRow>(`/api/items/${id}`, {
        action: 'mark-qr-downloaded',
      }, stateId)));
      updatedItems.forEach((item) => applyItemPatch(item));
    } catch (err) {
      showNotice('error', (err as Error).message || 'QR exported, but download status was not saved.', { durationMs: 5000 });
    }
  };

  const removeSelectedQrRows = async () => {
    if (!selectedPendingItemIds.length) {
      showNotice('info', 'Select QR generated items first.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updatedItems = await Promise.all(selectedPendingItemIds.map((id) => apiPatch<ItemRow>(`/api/items/${id}`, {
        action: 'remove-from-qr-queue',
      }, stateId)));
      updatedItems.forEach((item) => applyItemPatch(item));
      setSelectedPendingItems({});
      showNotice('success', `${updatedItems.length} item(s) removed from QR Generated.`);
    } catch (err) {
      const message = (err as Error).message || 'Could not remove selected QR rows.';
      setError(message);
      showNotice('error', message, { durationMs: 5000 });
    } finally {
      setSaving(false);
    }
  };

  const removeSelectedQcRows = async () => {
    const selectedIds = selectedManufacturingItemIds;
    if (!selectedIds.length) {
      showNotice('info', 'Select QC rows first.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updatedItems = await Promise.all(selectedIds.map((id) => apiPatch<ItemRow>(`/api/items/${id}`, {
        action: 'remove-from-qc-queue',
      }, stateId)));
      updatedItems.forEach((item) => applyItemPatch(item));
      setSelectedManufacturingItems({});
      showNotice('success', `${updatedItems.length} item(s) removed from Quality Check.`);
    } catch (err) {
      const message = (err as Error).message || 'Could not remove selected QC rows.';
      setError(message);
      showNotice('error', message, { durationMs: 5000 });
    } finally {
      setSaving(false);
    }
  };

  const toggleAllPendingItems = useCallback(() => {
    if (manufacturingTab !== 'pending') return;
    if (!visibleManufacturingRows.length) {
      showNotice('info', 'No pending items available.');
      return;
    }
    const allSelected = visibleManufacturingRows.every((entry) => selectedPendingItems[entry.id]);
    const next: Record<string, boolean> = {};
    if (!allSelected) {
      visibleManufacturingRows.forEach((entry) => {
        next[entry.id] = true;
      });
    }
    setSelectedPendingItems(next);
  }, [visibleManufacturingRows, manufacturingTab, selectedPendingItems, showNotice]);

  const toggleAllManufacturingItems = useCallback(() => {
    if (!['qr', 'master-cutter', 'tailor', 'handwork', 'qc', 'all', 'hold'].includes(manufacturingTab)) return;
    if (!visibleManufacturingRows.length) {
      showNotice('info', 'No rows available in this manufacturing stage.');
      return;
    }
    const allSelected = visibleManufacturingRows.every((entry) => selectedManufacturingItems[entry.id]);
    const next: Record<string, boolean> = {};
    if (!allSelected) {
      visibleManufacturingRows.forEach((entry) => {
        next[entry.id] = true;
      });
    }
    setSelectedManufacturingItems(next);
  }, [manufacturingTab, visibleManufacturingRows, selectedManufacturingItems, showNotice]);

  const bulkRouteManufacturingItems = useCallback(async (nextStage: 'readyForCutting' | 'readyForQc') => {
    const selectedIds = selectedManufacturingItemIds;
    if (!selectedIds.length) {
      showNotice('info', 'Select at least one row first.');
      return;
    }

    let routingIdsForBatch: string[] = [];
    setSaving(true);
    setError(null);
    try {
      const selectedRows = visibleManufacturingRows.filter((entry) => selectedManufacturingItems[entry.id]);
      const isQc = nextStage === 'readyForQc';
      // CUTTING never touches inventory — it just queues every selected item to be cut, regardless of
      // whether ready stock happens to exist for its SKU/size. QC ("use stock") is the only path that
      // matches and consumes inventory.
      //
      // QC allocation is done ACROSS the whole selection, not per-row in isolation: each QC route
      // consumes exactly ONE unit, so when several selected rows share the same SKU+size we hand out
      // the available units one-by-one and SKIP the rows that can't be covered (they stay selected and
      // in Inventory Check, untouched). Previously every such row independently saw the same "stock > 0"
      // and all claimed it, so the server routed the first and then failed/rolled-back the rest — the
      // "send for QC, nothing happens / they come back" bug.
      // Running, per-variant remaining stock for this batch (only used for QC).
      const remainingById = new Map<string, number>();
      if (isQc) {
        (payload?.readyInventory || []).forEach((inv) => {
          remainingById.set(inv.id, Math.max(0, Math.floor(Number(inv.quantity || 0))));
        });
      }
      type RouteEntry = {
        row: typeof selectedRows[number];
        inventoryId: string | null;
        inventoryQuantityUsed: number;
        request: Record<string, any>;
      };
      const routeRequests: RouteEntry[] = [];
      for (const row of selectedRows) {
        if (!isQc) {
          routeRequests.push({
            row,
            inventoryId: null,
            inventoryQuantityUsed: 0,
            request: { itemId: row.id, nextStage, useInventory: false, inventoryId: null, inventoryQuantityUsed: 0, workerId: currentUser?.id },
          });
          continue;
        }
        // Exact-size, same-SKU variant that still has an unallocated unit left in this batch.
        const candidate = (payload?.readyInventory || [])
          .filter((inv) => String(inv.sku || '').trim() === String(row.sku || '').trim()
            && normalizeInventorySizeToken(inv.size) === normalizeInventorySizeToken(row.size)
            && (remainingById.get(inv.id) || 0) > 0)
          .sort((a, b) => displaySizeLabel(a.size).localeCompare(displaySizeLabel(b.size)))[0];
        if (!candidate) {
          continue;
        }
        remainingById.set(candidate.id, (remainingById.get(candidate.id) || 0) - 1);
        routeRequests.push({
          row,
          inventoryId: candidate.id,
          inventoryQuantityUsed: 1,
          request: { itemId: row.id, nextStage, useInventory: true, inventoryId: candidate.id, inventoryQuantityUsed: 1, workerId: currentUser?.id },
        });
      }

      if (!routeRequests.length) {
        showNotice('info', isQc
          ? 'None of the selected items have matching ready stock, so nothing was sent for QC.'
          : 'No items to route.');
        return;
      }

      routingIdsForBatch = routeRequests.map(({ row }) => row.id);
      routingInventoryItemIdsRef.current = {
        ...routingInventoryItemIdsRef.current,
        ...Object.fromEntries(routingIdsForBatch.map((id) => [id, true])),
      };
      setRoutingInventoryItemIds((prev) => ({
        ...prev,
        ...Object.fromEntries(routingIdsForBatch.map((id) => [id, true])),
      }));

      const newStatuses: Record<string, any> = {};
      routeRequests.forEach(({ row }) => newStatuses[row.id] = { status: 'processing' });
      setBulkStatuses(prev => ({ ...prev, ...newStatuses }));

      const progressToastId = 'bulk-routing-status';
      showNotice('info', `Routing ${routeRequests.length} item(s) in one safe batch...`, { persist: true, id: progressToastId });

      const result = await apiPost<{ items: ItemRow[]; count: number }>('/api/items/batch', {
        action: 'bulk-route',
        items: routeRequests.map((entry) => entry.request),
      }, stateId);

      // The server returns ONLY the rows it actually routed (a QC row whose variant was exhausted —
      // e.g. lost a race to a concurrent admin — is skipped server-side and won't appear here).
      const routedItemIds = new Set<string>();
      (result.items || []).forEach((item) => {
        routedItemIds.add(item.id);
        applyItemPatch(item);
        setBulkStatuses(prev => ({ ...prev, [item.id]: { status: 'success' } }));
      });

      // Optimistically reflect the inventory deduction — exactly ONE unit per CONFIRMED QC route,
      // aggregated per variant so several rows sharing a variant don't each reset it to original-1.
      const inventoryIdByRow = new Map<string, string>();
      routeRequests.forEach((entry) => { if (entry.inventoryId) inventoryIdByRow.set(entry.row.id, entry.inventoryId); });
      const deductedByVariant = new Map<string, number>();
      routedItemIds.forEach((itemId) => {
        const invId = inventoryIdByRow.get(itemId);
        if (invId) deductedByVariant.set(invId, (deductedByVariant.get(invId) || 0) + 1);
      });
      deductedByVariant.forEach((deducted, invId) => {
        const variant = (payload?.readyInventory || []).find((inv) => inv.id === invId);
        if (!variant) return;
        applyInventoryPatch({
          ...variant,
          quantity: Math.max(0, Math.floor(Number(variant.quantity || 0)) - deducted),
          isManualQuantity: true,
        });
      });

      // Keep selected anything we did NOT route: client-skipped (no/insufficient stock) rows AND any
      // row the server skipped — so the user can act on them again (e.g. send for cutting). Clear only
      // the rows that were actually routed.
      setSelectedManufacturingItems((prev) => {
        const next: Record<string, boolean> = {};
        Object.keys(prev).forEach((id) => {
          if (prev[id] && !routedItemIds.has(id)) next[id] = true;
        });
        return next;
      });
      const routedCount = result.count || result.items?.length || 0;
      showNotice(
        'success',
        isQc ? `${routedCount} item(s) sent for QC.` : `Bulk routing completed (${routedCount} updated).`,
        { id: progressToastId },
      );
      void loadDashboard(stateId, false, true);
      setTimeout(() => setBulkStatuses({}), 3000);
    } catch (err) {
      const message = (err as Error).message || 'Bulk routing failed.';
      setError(message);
      showNotice('error', message, { durationMs: 5000 });
      setBulkStatuses((prev) => {
        const next = { ...prev };
        selectedIds.forEach((id) => {
          next[id] = { status: 'error', error: message };
        });
        return next;
      });
    } finally {
      setRoutingInventoryItemIds((prev) => {
        const next = { ...prev };
        routingIdsForBatch.forEach((id) => {
          delete next[id];
        });
        routingInventoryItemIdsRef.current = next;
        return next;
      });
      setSaving(false);
    }
  }, [applyInventoryPatch, applyItemPatch, currentUser?.id, loadDashboard, payload?.readyInventory, selectedManufacturingItemIds, selectedManufacturingItems, showNotice, stateId, visibleManufacturingRows]);

  // Hold tab: bulk-release the selected held items. target 'resume' is a WHOLE-ORDER action —
  // selecting any held item resumes every held item in its order(s), each back to its stored pre-hold
  // ready stage (no half-held orders). 'readyForCutting'/'readyForQc' are manager overrides scoped to
  // the explicitly-selected items. RPC-free path.
  const bulkReleaseHeldItems = useCallback(async (target: 'resume' | 'readyForCutting' | 'readyForQc') => {
    const ids = selectedManufacturingItemIds;
    if (!ids.length) {
      showNotice('info', 'Select at least one held order first.');
      return;
    }
    setSaving(true);
    setError(null);
    const verb = target === 'resume' ? 'Resuming' : target === 'readyForCutting' ? 'Sending to cutting' : 'Sending to QC';
    const toastId = 'bulk-hold-release';
    showNotice('info', `${verb} ${ids.length} item(s)...`, { persist: true, id: toastId });
    try {
      const result = await apiPost<{ items: ItemRow[]; count: number }>('/api/items/batch', {
        action: 'release-held',
        itemIds: ids,
        target,
      }, stateId);
      (result.items || []).forEach((item) => applyItemPatch(item));
      setSelectedManufacturingItems({});
      const n = result.count || result.items?.length || 0;
      showNotice('success', target === 'resume' ? `${n} order item(s) resumed.` : `${n} item(s) sent for ${target === 'readyForCutting' ? 'cutting' : 'QC'}.`, { id: toastId });
      void loadDashboard(stateId, false, true);
    } catch (err) {
      const message = (err as Error).message || 'Could not release held items.';
      setError(message);
      showNotice('error', message, { durationMs: 5000, id: toastId });
    } finally {
      setSaving(false);
    }
  }, [applyItemPatch, loadDashboard, selectedManufacturingItemIds, showNotice, stateId]);

  // Hold tab: clear resumed orders from the list ("Remove from Hold"). Whole-order — clearing any item
  // clears every item of its order. Does not change stage/wages; just drops the "Resumed" pending flag.
  const bulkClearResolvedHolds = useCallback(async () => {
    const ids = selectedManufacturingItemIds;
    if (!ids.length) {
      showNotice('info', 'Select at least one resumed order first.');
      return;
    }
    setSaving(true);
    setError(null);
    const toastId = 'bulk-hold-clear';
    showNotice('info', `Removing ${ids.length} item(s) from Hold...`, { persist: true, id: toastId });
    try {
      const result = await apiPost<{ items: ItemRow[]; count: number }>('/api/items/batch', {
        action: 'clear-hold-resolved',
        itemIds: ids,
      }, stateId);
      (result.items || []).forEach((item) => applyItemPatch(item));
      setSelectedManufacturingItems({});
      const n = result.count || result.items?.length || 0;
      showNotice('success', n ? `${n} item(s) removed from Hold.` : 'Nothing to remove (only resumed orders can be removed).', { id: toastId });
      void loadDashboard(stateId, false, true);
    } catch (err) {
      const message = (err as Error).message || 'Could not remove items from Hold.';
      setError(message);
      showNotice('error', message, { durationMs: 5000, id: toastId });
    } finally {
      setSaving(false);
    }
  }, [applyItemPatch, loadDashboard, selectedManufacturingItemIds, showNotice, stateId]);

  const bulkQcDecision = useCallback(async (approved: boolean) => {
    const selectedIds = selectedManufacturingItemIds;
    if (!selectedIds.length) {
      showNotice('info', 'Select at least one row first.');
      return;
    }

    const rejectionReason = approved
      ? undefined
      : window.prompt('Enter QC rejection reason for selected rows', 'Quality issue') || 'QC rejection';

    setSaving(true);
    setError(null);
    try {
      const selectedRows = visibleManufacturingRows.filter((entry) => selectedManufacturingItems[entry.id]);
      let completed = 0;
      const failures: string[] = [];

      const newStatuses: Record<string, any> = {};
      selectedRows.forEach(r => newStatuses[r.id] = { status: 'processing' });
      setBulkStatuses(prev => ({ ...prev, ...newStatuses }));

      await pMap(selectedRows, async (row) => {
        try {
          await submitQcDecision(row, approved, rejectionReason);
          completed += 1;
          setBulkStatuses(prev => ({ ...prev, [row.id]: { status: 'success' } }));
        } catch (error) {
          const msg = (error as Error).message || 'failed';
          failures.push(`${row.order.orderNumber}/${row.sku}: ${msg}`);
          setBulkStatuses(prev => ({ ...prev, [row.id]: { status: 'error', error: msg } }));
        }
      }, 6);

      setSelectedManufacturingItems({});
      if (failures.length) {
        showNotice('error', `Bulk QC partially completed (${completed} updated). First issue: ${failures[0]}`, { durationMs: 8000 });
      } else {
        showNotice('success', `Bulk QC ${approved ? 'approval' : 'rejection'} completed (${completed} updated).`);
      }
      setTimeout(() => setBulkStatuses({}), 3000);
    } catch (err) {
      const message = (err as Error).message || 'Bulk QC action failed.';
      setError(message);
      showNotice('error', message, { durationMs: 5000 });
      setBulkStatuses({});
    } finally {
      setSaving(false);
    }
  }, [selectedManufacturingItemIds, selectedManufacturingItems, showNotice, submitQcDecision, visibleManufacturingRows]);

  const transitionManufacturingItem = useCallback(async (itemId: string, nextStage: string) => {
    setSaving(true);
    setError(null);
    try {
      const updatedItem = await apiPatch<ItemRow>(`/api/items/${itemId}`, {
        action: 'transition',
        nextStage,
      }, stateId);
      applyItemPatch(updatedItem);
      showNotice('success', 'Item stage updated.');
    } catch (err) {
      const message = (err as Error).message || 'Could not update stage.';
      setError(message);
      showNotice('error', message, { durationMs: 5000 });
    } finally {
      setSaving(false);
    }
  }, [stateId, applyItemPatch, showNotice]);

  const setInventoryQuantity = useCallback(async (row: InventoryRow, quantity: number) => {
    if (!Number.isFinite(quantity) || quantity < 0) {
      showNotice('error', 'Quantity must be a non-negative number.', { durationMs: 3500 });
      return;
    }
    setSavingInventoryRowIds((prev) => ({ ...prev, [row.id]: true }));
    setError(null);
    try {
      const updatedRow = await apiPatch<InventoryRow>('/api/inventory', {
        action: 'set-quantity',
        inventoryId: row.id,
        sku: displayCatalogCode(row),
        size: row.size,
        productId: row.productId,
        productTitle: row.productTitle,
        productHandle: row.productHandle,
        productType: row.productType,
        productVendor: row.productVendor,
        imageUrl: row.imageUrl,
        onlineStoreUrl: row.onlineStoreUrl,
        quantity: Math.floor(quantity),
      }, stateId);
      applyInventoryPatch(updatedRow);
      setInventoryQtyDraft((prev) => ({ ...prev, [row.id]: '' }));
      showNotice('success', 'Inventory quantity saved.');
    } catch (err) {
      const message = (err as Error).message || 'Could not save quantity.';
      setError(message);
      showNotice('error', message, { durationMs: 5000 });
    } finally {
      setSavingInventoryRowIds((prev) => {
        const next = { ...prev };
        delete next[row.id];
        return next;
      });
    }
  }, [stateId, applyInventoryPatch, showNotice]);

  const saveAllInventoryQuantities = useCallback(async () => {
    if (!payload) return;
    const rowsById = new Map(payload.readyInventory.map((row) => [row.id, row] as const));
    
    const allIds = new Set([
      ...Object.keys(inventoryQtyDraft),
      ...Object.keys(inventorySizeDraft),
    ]);

    const targets = Array.from(allIds).map((id) => {
      const row = rowsById.get(id);
      if (!row) return null;
      
      const qtyDraft = inventoryQtyDraft[id];
      const sizeDraft = inventorySizeDraft[id];
      
      const hasQty = qtyDraft !== undefined && qtyDraft !== '' && Number.isFinite(Number(qtyDraft));
      const hasSize = sizeDraft !== undefined && sizeDraft !== '';

      if (!hasQty && !hasSize) return null;

      return {
        row,
        quantity: hasQty ? Math.floor(Number(qtyDraft)) : row.quantity,
        customSize: hasSize ? finalizeCustomSize(sizeDraft) : row.customSize,
      };
    }).filter((entry): entry is { row: InventoryRow; quantity: number; customSize: string | undefined } => !!entry);

    if (!targets.length) {
      showNotice('info', 'No inventory changes to save.');
      return;
    }

    setSavingInventoryBulk(true);
    setError(null);
    try {
      const updatedRows = await Promise.all(targets.map(({ row, quantity, customSize }) => apiPatch<InventoryRow>('/api/inventory', {
        action: 'set-quantity',
        inventoryId: row.id,
        sku: displayCatalogCode(row),
        size: row.size,
        productId: row.productId,
        productTitle: row.productTitle,
        productHandle: row.productHandle,
        productType: row.productType,
        productVendor: row.productVendor,
        imageUrl: row.imageUrl,
        onlineStoreUrl: row.onlineStoreUrl,
        quantity,
        customSize,
      }, stateId)));

      updatedRows.forEach((row) => {
        applyInventoryPatch(row);
      });
      
      setInventoryQtyDraft({});
      setInventorySizeDraft({});
      
      showNotice('success', `${updatedRows.length} inventory rows updated.`);
    } catch (err) {
      const message = (err as Error).message || 'Could not save all inventory changes.';
      setError(message);
      showNotice('error', message, { durationMs: 5000 });
    } finally {
      setSavingInventoryBulk(false);
    }
  }, [applyInventoryPatch, inventoryQtyDraft, inventorySizeDraft, payload, showNotice, stateId]);

  // Pre-compute per-row searchable string once when inventory data changes.
  const inventorySearchIndex = useMemo(() => {
    if (!payload) return new Map<string, string>();
    return new Map(
      payload.readyInventory.map((row) => [
        row.id,
        [
          row.sku,
          row.size,
          row.productTitle,
          row.productVendor,
          row.productType,
          row.productHandle,
          row.variantTitle,
          row.variantBarcode,
          ...(row.productTags || []),
        ].join(' ').toLowerCase(),
      ]),
    );
  }, [payload]);

  const filteredInventoryRows = useMemo(() => {
    if (!payload) return [] as InventoryRow[];
    const token = inventorySearch.trim().toLowerCase();
    return [...payload.readyInventory]
      .filter((row) => {
        if (!token) return true;
        // Use pre-computed index — no string join per keystroke
        return (inventorySearchIndex.get(row.id) || '').includes(token);
      })
      .sort((a, b) => {
        const aName = String(a.productTitle || a.sku || '');
        const bName = String(b.productTitle || b.sku || '');
        const byName = aName.localeCompare(bName);
        if (byName !== 0) return byName;
        return `${a.sku}-${a.size}`.localeCompare(`${b.sku}-${b.size}`);
      });
  }, [payload, inventorySearch, inventorySearchIndex]);

  const inventoryPageCount = useMemo(() => {
    return Math.max(1, Math.ceil(filteredInventoryRows.length / READY_INVENTORY_PAGE_SIZE));
  }, [filteredInventoryRows.length]);

  const pagedInventoryRows = useMemo(() => {
    const safePage = Math.min(readyInventoryPage, inventoryPageCount);
    const offset = (safePage - 1) * READY_INVENTORY_PAGE_SIZE;
    return filteredInventoryRows.slice(offset, offset + READY_INVENTORY_PAGE_SIZE);
  }, [filteredInventoryRows, inventoryPageCount, readyInventoryPage]);

  useEffect(() => {
    setReadyInventoryPage(1);
  }, [inventorySearch]);

  useEffect(() => {
    setReadyInventoryPage((prev) => Math.min(prev, inventoryPageCount));
  }, [inventoryPageCount]);

  useEffect(() => {
    if (!payload) return;
    const nextIds = new Set(payload.readyInventory.map((row) => row.id));
    setInventoryQtyDraft((prev) => {
      const next = { ...prev };
      payload.readyInventory.forEach((row) => {
        if (!(row.id in next)) {
          next[row.id] = '';
        }
      });
      Object.keys(next).forEach((id) => {
        if (!nextIds.has(id)) {
          delete next[id];
        }
      });
      return next;
    });
  }, [payload]);

  if (!isMounted) {
    return dashboardLoadingShell;
  }

  if (loading && !payload) {
    return dashboardLoadingShell;
  }

  if (!payload) {
    return (
      <main className="page-shell">
        <header className="page-header">
          <BrandMotion />
          <div className="header-actions">
            <div className="user-chip">
              <strong>{currentUser?.name || 'User'}</strong>
              <span>{isAdminView ? 'Admin Interface' : 'Manager Interface'} • {stateId}</span>
            </div>
            {backgroundRefreshing ? <span className="user-chip"><span className="notice-spinner" aria-hidden="true" /> Refreshing data</span> : null}
            <button className="ghost-btn" onClick={() => void logout()} disabled={saving}>Logout</button>
          </div>
        </header>

        <section className="shopify-shell">
          {renderNavSidebar()}

          <div className="shopify-main">
            <section className="panel shopify-orders-panel">
              <p className="error-banner">{error || 'Could not load dashboard state.'}</p>
              <button
                className="solid-btn"
                onClick={() => void loadDashboard(stateId, false, false)}
                disabled={loading || saving || syncingOrders}
                style={{ marginTop: 12 }}
              >
                Retry
              </button>
            </section>
          </div>
        </section>

      </main>
    );
  }

  const useFinalLayout = true;
  if (useFinalLayout) {
    return (
      <main className="page-shell">
        <header className="page-header">
          <BrandMotion />
          <div className="header-actions">
            <div className="user-chip">
              <strong>{currentUser?.name || 'User'}</strong>
              <span>{isAdminView ? 'Admin Interface' : 'Manager Interface'} • {stateId}</span>
            </div>
            {backgroundRefreshing ? <span className="user-chip"><span className="notice-spinner" aria-hidden="true" /> Refreshing data</span> : null}
            <button className="ghost-btn" onClick={() => void logout()} disabled={saving}>Logout</button>
          </div>
        </header>

        {error ? <p className="error-banner">{error}</p> : null}

        {toasts.length > 0 ? (
          <div className="toast-container">
            {toasts.map(toast => (
              <div key={toast.id} className={`floating-notice notice-${toast.type}`}>
                {(syncingOrders || backgroundRefreshing) && toast.type === 'info' ? <span className="notice-spinner" aria-hidden="true" /> : null}
                <span>{toast.message}</span>
                <button className="toast-close" onClick={() => dismissToast(toast.id)}>✕</button>
              </div>
            ))}
          </div>
        ) : null}

        <section className="shopify-shell">
          {renderNavSidebar()}

          <div className="shopify-main">
            {viewTab === 'home' ? (
              <section className="shopify-section-stack">
                <section className="stats-grid">
                  <StatCard label="Total Orders" value={payload.stats.totalOrders} tone="accent" />
                  <StatCard label="COD Pending" value={payload.stats.codPending} />
                  <StatCard label="Prepaid Pending" value={payload.stats.prepaidPending} />
                  <StatCard label="In Manufacturing" value={payload.stats.inManufacturing} />
                  <StatCard label="Ready to Ship" value={payload.stats.readyToShip} />
                  <StatCard label="Low Fabric Alerts" value={payload.stats.lowFabricAlerts} />
                </section>
                <section className="reports-layout">
                  <article className="panel reports-panel">
                    <h3>Overview</h3>
                    <div className="stack-list">
                      <div className="mini-row"><strong>Orders This Week</strong><span>{analytics?.weekOrders ?? 0}</span></div>
                      <div className="mini-row"><strong>Avg Orders / Day</strong><span>{analytics?.avgPerDay ?? 0}</span></div>
                      <div className="mini-row"><strong>QC Rejection Rate</strong><span>{analytics?.qcRejectionRate ?? 0}%</span></div>
                      <div className="mini-row"><strong>Delayed Orders</strong><span>{payload.stats.delayedOrders}</span></div>
                    </div>
                  </article>
                  <article className="panel reports-panel">
                    <h3>Reports & Demand</h3>
                    <div className="stack-list">
                      <div className="mini-row"><strong>Fast Moving</strong><span>{analytics?.fastMoving.map((entry) => `${entry.name} (${entry.count})`).join(', ') || 'No data'}</span></div>
                      <div className="mini-row"><strong>Slow Moving</strong><span>{analytics?.slowMoving.map((entry) => `${entry.name} (${entry.count})`).join(', ') || 'No data'}</span></div>
                      <div className="mini-row"><strong>Delivered</strong><span>{payload.stats.delivered}</span></div>
                      <div className="mini-row"><strong>Cancelled</strong><span>{payload.stats.cancelled}</span></div>
                    </div>
                  </article>
                </section>
              </section>
            ) : null}

            {viewTab === 'orders' ? (
              <section className="panel shopify-orders-panel">
                <div className="shopify-section-head">
                  <h3>Orders</h3>
                  <div className="action-row">
                    <button className={ordersTab === 'cod' ? 'tab-btn active' : 'tab-btn'} onClick={() => setOrdersTab('cod')}>COD</button>
                    <button className={ordersTab === 'prepaid' ? 'tab-btn active' : 'tab-btn'} onClick={() => setOrdersTab('prepaid')}>Prepaid</button>
                    <button className={ordersTab === 'all' ? 'tab-btn active' : 'tab-btn'} onClick={() => setOrdersTab('all')}>All</button>
                    {ordersTab !== 'all' ? (
                      <button className="solid-btn" onClick={() => void confirmSelectedOrders()} disabled={saving || !selectedPendingOrderIds.length}>Confirm Selected ({selectedPendingOrderIds.length})</button>
                    ) : null}
                  </div>
                </div>

                <div className="control-row">
                  <input
                    className="search-input"
                    placeholder="Search order, customer, SKU"
                    value={searchDraft}
                    onChange={(event) => setSearchDraft(event.target.value)}
                    onKeyDown={handleSearchKeyDown}
                  />
                  <button className="solid-btn" type="button" onClick={commitSearch} disabled={ordersLoading || olderOrdersLoading}>
                    Search
                  </button>
                  <select value={orderStatusFilter} onChange={(event) => setOrderStatusFilter(event.target.value as OrderStatusFilter)}>
                    <option value="all">All statuses</option>
                    <option value="pendingConfirmation">Pending confirmation</option>
                    <option value="confirmed">Confirmed</option>
                    <option value="inManufacturing">In manufacturing</option>
                    <option value="onHold">Hold</option>
                    <option value="readyForShipping">Ready to ship</option>
                    <option value="shipped">Shipped</option>
                    <option value="delivered">Delivered</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                  <select value={orderDatePreset} onChange={(event) => setOrderDatePreset(event.target.value as OrderDatePreset)}>
                    <option value="all">All dates</option>
                    <option value="today">Today</option>
                    <option value="yesterday">Yesterday</option>
                    <option value="week">Last week</option>
                    <option value="month">Last month</option>
                    <option value="year">Last year</option>
                    <option value="custom">Custom range</option>
                  </select>
                  {orderDatePreset === 'custom' ? (
                    <>
                      <label className="date-field">
                        <span>From</span>
                        <input type="date" value={orderDateFrom} onChange={(event) => setOrderDateFrom(event.target.value)} />
                      </label>
                      <label className="date-field">
                        <span>To</span>
                        <input type="date" value={orderDateTo} onChange={(event) => setOrderDateTo(event.target.value)} />
                      </label>
                    </>
                  ) : null}
                  {olderOrdersLoading ? <span className="field-hint">Searching orders older than 2 months...</span> : null}
                </div>

                <div className="shopify-table-wrap">
                  <table className="shopify-table">
                    <thead>
                      <tr>
                        {ordersTab !== 'all' ? (
                          <th>
                            {pagedOrders.some((order) => order.status === 'pendingConfirmation') ? (
                              <input
                                type="checkbox"
                                aria-label="Select all pending orders"
                                title="Select all pending"
                                checked={pagedOrders.filter((order) => order.status === 'pendingConfirmation').every((order) => !!selectedOrderRows[order.id])}
                                ref={(el) => {
                                  if (!el) return;
                                  const selectable = pagedOrders.filter((order) => order.status === 'pendingConfirmation');
                                  const selected = selectable.filter((order) => !!selectedOrderRows[order.id]).length;
                                  el.indeterminate = selected > 0 && selected < selectable.length;
                                }}
                                onChange={toggleAllOrderRows}
                              />
                            ) : null}
                          </th>
                        ) : null}
                        <th>Order</th>
                        <th>Customer</th>
                        <th>Items</th>
                        <th>Total</th>
                        <th>Payment</th>
                        <th>Fulfillment</th>
                        <th>Date</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedOrders.map((order) => {
                        const canConfirm = ordersTab !== 'all' && order.status === 'pendingConfirmation';
                        return (
                          <tr
                            key={order.id}
                            className="clickable-row"
                            onClick={() => openOrderDetails(order.id)}
                          >
                            {ordersTab !== 'all' ? (
                              <td>
                                <input
                                  type="checkbox"
                                  checked={!!selectedOrderRows[order.id]}
                                  onClick={(event) => event.stopPropagation()}
                                  onChange={(event) => setSelectedOrderRows((prev) => ({ ...prev, [order.id]: event.target.checked }))}
                                  disabled={!canConfirm}
                                />
                              </td>
                            ) : null}
                            <td>
                              <Link
                                className="link-btn"
                                href={`/dashboard/orders/${encodeURIComponent(order.id)}`}
                                onClick={(event) => {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  openOrderDetails(order.id);
                                }}
                              >
                                {order.orderNumber}
                              </Link>
                            </td>
                            <td>{order.customer}</td>
                            <td>{Number(order.totalItems || order.items.length || 0)}</td>
                            <td><strong>Rs {order.orderValue.toLocaleString('en-IN')}</strong></td>
                            <td><span className={`status-pill ${order.paymentType === 'cod' ? 'status-cod' : 'status-prepaid'}`}>{order.paymentType.toUpperCase()}</span></td>
                            <td><span className="status-pill status-confirmed">{formatFulfillmentLabel(order.fulfillmentStatus)}</span></td>
                            <td>{formatShopifyDateTime(order.createdAt)}</td>
                            <td><span className={`status-pill status-${order.status}`}>{order.status}</span></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {ordersLoading ? <p className="empty-text">Loading orders...</p> : null}
                  {!pagedOrders.length && !ordersLoading && !olderOrdersLoading ? (
                    <p className="empty-text">{search ? 'No orders found.' : 'No orders found in this tab.'}</p>
                  ) : null}
                </div>

                {Number(ordersList?.total || 0) > WORKBENCH_ORDER_PAGE_SIZE ? (
                  <div className="pager-row">
                    <button className="ghost-btn" onClick={() => setOrderPage((prev) => Math.max(1, prev - 1))} disabled={orderPage <= 1}>Previous</button>
                    <span>Page {Math.min(orderPage, filteredOrderPageCount)} / {filteredOrderPageCount} • {Number(ordersList?.total || 0).toLocaleString('en-IN')} orders</span>
                    <div className="page-jump">
                      <input
                        aria-label="Go to orders page"
                        type="number"
                        min={1}
                        max={filteredOrderPageCount}
                        value={orderPageDraft}
                        onChange={(event) => setOrderPageDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') goToOrdersPage();
                        }}
                      />
                      <button className="ghost-btn" onClick={goToOrdersPage}>Go</button>
                    </div>
                    <button className="ghost-btn" onClick={() => setOrderPage((prev) => Math.min(filteredOrderPageCount, prev + 1))} disabled={orderPage >= filteredOrderPageCount}>Next</button>
                  </div>
                ) : null}
              </section>
            ) : null}

            {viewTab === 'manufacturing' ? (
              <section className="panel shopify-orders-panel">
                <div className="shopify-section-head">
                  <h3>Manufacturing</h3>
                  <div className="action-row">
                    <button className={manufacturingTab === 'qr' ? 'tab-btn active' : 'tab-btn'} onClick={() => setManufacturingTab('qr')}>Inventory Check</button>
                    <button className={manufacturingTab === 'pending' ? 'tab-btn active' : 'tab-btn'} onClick={() => setManufacturingTab('pending')}>QR Generated</button>
                    <button className={manufacturingTab === 'all' ? 'tab-btn active' : 'tab-btn'} onClick={() => setManufacturingTab('all')}>All</button>
                    <button className={manufacturingTab === 'master-cutter' ? 'tab-btn active' : 'tab-btn'} onClick={() => setManufacturingTab('master-cutter')}>Master Cutter</button>
                    <button className={manufacturingTab === 'tailor' ? 'tab-btn active' : 'tab-btn'} onClick={() => setManufacturingTab('tailor')}>Tailor</button>
                    <button className={manufacturingTab === 'qc' ? 'tab-btn active' : 'tab-btn'} onClick={() => setManufacturingTab('qc')}>Quality Check</button>
                    <button className={manufacturingTab === 'hold' ? 'tab-btn active' : 'tab-btn'} onClick={() => setManufacturingTab('hold')}>Hold</button>
                    <button className={manufacturingTab === 'noFabric' ? 'tab-btn active' : 'tab-btn'} onClick={() => setManufacturingTab('noFabric')}>No Fabric</button>
                  </div>
                </div>

                {manufacturingTab !== 'noFabric' ? (
                  <div className="control-row" style={{ marginBottom: 12 }}>
                    <input
                      className="search-input"
                      placeholder="Search order, customer, SKU, barcode, cutter"
                      value={manufacturingSearchDraft}
                      onChange={(event) => setManufacturingSearchDraft(event.target.value)}
                    />
                  </div>
                ) : null}

                {manufacturingTab === 'pending' ? (
                  <div className="action-row" style={{ marginBottom: 12 }}>
                    <button className="solid-btn" onClick={() => void prepareSelectedQrCodes()} disabled={saving || exportingCodes || !selectedPendingItemIds.length}>Download QR Codes ({selectedPendingItemIds.length})</button>
                    <button className="ghost-btn" onClick={() => void removeSelectedQrRows()} disabled={saving || !selectedPendingItemIds.length}>Remove Selected</button>
                  </div>
                ) : null}

                {manufacturingTab === 'all' ? (
                  <div className="action-row" style={{ marginBottom: 12 }}>
                    <button className="solid-btn" onClick={() => void prepareSelectedManufacturingQrCodes()} disabled={saving || exportingCodes || !selectedManufacturingItemIds.length}>Generate QR Codes ({selectedManufacturingItemIds.length})</button>
                  </div>
                ) : null}

                {manufacturingTab === 'qr' ? (
                  <div className="action-row" style={{ marginBottom: 12 }}>
                    <button className="solid-btn" onClick={() => void bulkRouteManufacturingItems('readyForCutting')} disabled={saving || !selectedManufacturingItemIds.length}>Cutting ({selectedManufacturingItemIds.length})</button>
                    <button className="ghost-btn" onClick={() => void bulkRouteManufacturingItems('readyForQc')} disabled={saving || !selectedManufacturingItemIds.length}>Send Selected to QC ({selectedManufacturingItemIds.length})</button>
                  </div>
                ) : null}

                {manufacturingTab === 'qc' ? (
                  <div className="action-row" style={{ marginBottom: 12 }}>
                    <button className="ghost-btn" onClick={() => void removeSelectedQcRows()} disabled={saving || !selectedManufacturingItemIds.length}>Remove Selected ({selectedManufacturingItemIds.length})</button>
                  </div>
                ) : null}

                {manufacturingTab === 'hold' ? (
                  <div className="action-row" style={{ marginBottom: 12 }}>
                    <button className="solid-btn" onClick={() => void bulkReleaseHeldItems('resume')} disabled={saving || !selectedManufacturingItemIds.length}>Resume Selected ({selectedManufacturingItemIds.length})</button>
                    <button className="ghost-btn" onClick={() => void bulkClearResolvedHolds()} disabled={saving || !selectedManufacturingItemIds.length}>Remove from Hold ({selectedManufacturingItemIds.length})</button>
                  </div>
                ) : null}

                {manufacturingTab === 'noFabric' ? (
                  <div className="shopify-table-wrap">
                    <div className="action-row" style={{ marginBottom: 12 }}>
                      <button className="solid-btn" onClick={() => void removeSelectedNoFabric()} disabled={!Object.values(selectedNoFabric).some(Boolean)}>Remove Selected</button>
                      <button className="ghost-btn" onClick={() => void clearSelectedNoFabric()} disabled={!Object.values(selectedNoFabric).some(Boolean)}>Clear Selected from List</button>
                    </div>
                    <table className="shopify-table">
                      <thead>
                        <tr>
                          <th></th>
                          <th>Product</th>
                          <th>SKU</th>
                          <th>Size</th>
                          <th>Qty</th>
                          <th>Order</th>
                          <th>Status</th>
                          <th>Replace (new SKU)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {noFabricRows.map((it) => {
                          const status = it.noFabricStatus || 'pending';
                          const tone = status === 'replaced' ? 'replaced' : status === 'removed' ? 'removed' : 'noFabric';
                          const label = status === 'replaced' ? 'Replaced' : status === 'removed' ? 'Removed' : 'No Fabric';
                          return (
                            <tr key={it.id}>
                              <td>
                                <input
                                  type="checkbox"
                                  checked={!!selectedNoFabric[it.id]}
                                  onChange={() => setSelectedNoFabric((prev) => ({ ...prev, [it.id]: !prev[it.id] }))}
                                />
                              </td>
                              <td>
                                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                                  {it.productImage ? (
                                    <Image src={cdnThumb(it.productImage, 96)} alt={it.productName} width={40} height={40} unoptimized style={{ borderRadius: 6, objectFit: 'cover' }} />
                                  ) : null}
                                  <span>{it.productName}</span>
                                </div>
                              </td>
                              <td>{it.displaySku || it.sku}</td>
                              <td>{it.size}</td>
                              <td>{it.quantity}</td>
                              <td>
                                <a href={`/dashboard/orders/${encodeURIComponent(it.orderId)}`}>{it.order?.orderNumber || it.orderId}</a>
                              </td>
                              <td><span className={`status-pill status-${tone}`}>{label}</span></td>
                              <td>
                                {status === 'pending' ? (
                                  <div style={{ display: 'flex', gap: 6 }}>
                                    <input
                                      value={noFabricReplaceDraft[it.id] || ''}
                                      placeholder="New SKU"
                                      onChange={(e) => setNoFabricReplaceDraft((prev) => ({ ...prev, [it.id]: e.target.value }))}
                                    />
                                    <button className="solid-btn" onClick={() => void replaceNoFabricItem(it.id)} disabled={!!noFabricBusy[it.id]}>Replace</button>
                                  </div>
                                ) : (
                                  <span className="field-hint">—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {!noFabricRows.length ? <p className="empty-text">No items flagged No Fabric.</p> : null}
                  </div>
                ) : (
                <div className="shopify-table-wrap">
                  <table className="shopify-table">
                    <thead>
                      <tr>
                        {['pending', 'qr', 'qc', 'all', 'hold'].includes(manufacturingTab) ? (
                          <th>
                            {visibleManufacturingRows.length ? (
                              <input
                                type="checkbox"
                                aria-label="Select all rows"
                                title="Select all"
                                checked={visibleManufacturingRows.every((entry) => (manufacturingTab === 'pending' ? selectedPendingItems[entry.id] : selectedManufacturingItems[entry.id]))}
                                ref={(el) => {
                                  if (!el) return;
                                  const total = visibleManufacturingRows.length;
                                  const selected = visibleManufacturingRows.filter((entry) => (manufacturingTab === 'pending' ? selectedPendingItems[entry.id] : selectedManufacturingItems[entry.id])).length;
                                  el.indeterminate = selected > 0 && selected < total;
                                }}
                                onChange={() => (manufacturingTab === 'pending' ? toggleAllPendingItems() : toggleAllManufacturingItems())}
                              />
                            ) : null}
                          </th>
                        ) : null}
                        <th>Order</th>
                        <th>Product</th>
                        <th>SKU / Size</th>
                        {manufacturingTab === 'qr' ? <th>Inventory</th> : null}
                        {manufacturingTab !== 'qr' ? <th>Stage</th> : null}
                        {manufacturingTab === 'tailor' ? <th>Cutter</th> : null}
                        {manufacturingTab === 'all' || manufacturingTab === 'master-cutter' || manufacturingTab === 'tailor' ? <th>Assigned To</th> : null}
                        {manufacturingTab === 'qc' ? <th>Status</th> : null}
                        {['qr', 'pending'].includes(manufacturingTab) ? <th>Action</th> : null}
                      </tr>
                    </thead>
                    <tbody>
                      {visibleManufacturingRows.map((entry) => {
                        const stage = String(entry.currentStage || entry.workflowStatus || '');
                        const exactInventoryMatch = (payload?.readyInventory || []).some((inv) =>
                          String(inv.sku || '').trim() === getInventorySku(entry)
                          && normalizeInventorySizeToken(inv.size) === normalizeInventorySizeToken(entry.size)
                          && Number(inv.quantity || 0) > 0
                        );
                        const isRoutingInventoryItem = !!routingInventoryItemIds[entry.id];
                        return (
                          <tr key={entry.id} className={manufacturingTab === 'pending' && entry.qrDownloadedAt ? 'qr-downloaded-row' : undefined}>
                            {['pending', 'qr', 'qc', 'all', 'hold'].includes(manufacturingTab) ? (
                              <td>
                                <input
                                  type="checkbox"
                                  checked={manufacturingTab === 'pending' ? !!selectedPendingItems[entry.id] : !!selectedManufacturingItems[entry.id]}
                                  onChange={(event) => {
                                    const checked = event.target.checked;
                                    if (manufacturingTab === 'pending') {
                                      setSelectedPendingItems((prev) => ({ ...prev, [entry.id]: checked }));
                                    } else if (manufacturingTab === 'hold') {
                                      // Hold/Resume/Remove are WHOLE-ORDER — toggling any item toggles every
                                      // item of that order, so it's clear the action applies to the whole order.
                                      const orderItemIds = visibleManufacturingRows
                                        .filter((r) => r.order.id === entry.order.id)
                                        .map((r) => r.id);
                                      setSelectedManufacturingItems((prev) => {
                                        const next = { ...prev };
                                        orderItemIds.forEach((id) => { next[id] = checked; });
                                        return next;
                                      });
                                    } else {
                                      setSelectedManufacturingItems((prev) => ({ ...prev, [entry.id]: checked }));
                                    }
                                  }}
                                />
                              </td>
                            ) : null}
                            <td>
                              <Link
                                className="link-btn"
                                href={`/dashboard/orders/${encodeURIComponent(entry.order.id)}`}
                                onClick={(event) => {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  openOrderDetails(entry.order.id);
                                }}
                              >
                                {entry.order.orderNumber}
                              </Link>
                              <BulkStatusIndicator status={bulkStatuses[entry.id]?.status} error={bulkStatuses[entry.id]?.error} />
                            </td>
                            <td>
                              {entry.productName}
                              {manufacturingTab === 'pending' && entry.qrDownloadedAt ? (
                                <span className="status-pill status-confirmed" style={{ marginLeft: 8 }}>Downloaded</span>
                              ) : null}
                              {manufacturingTab === 'qr' && entry.previouslyRejected ? (
                                <span
                                  className="status-pill status-cancelled"
                                  style={{ marginLeft: 8 }}
                                  title="This item was rejected by Quality Check earlier. See its status history."
                                >
                                  Rejected earlier
                                </span>
                              ) : null}
                              {manufacturingTab === 'hold' ? (
                                String(entry.currentStage || entry.workflowStatus || '') === 'onHold' ? (
                                  <span className="status-pill status-onHold" style={{ marginLeft: 8 }}>On Hold</span>
                                ) : (
                                  <span
                                    className="status-pill status-confirmed"
                                    style={{ marginLeft: 8 }}
                                    title="This order was resumed. Select it and click 'Remove from Hold' to clear it from this list."
                                  >
                                    Resumed → {formatStageLabel(String(entry.currentStage || entry.workflowStatus || ''))}
                                  </span>
                                )
                              ) : null}
                            </td>
                            <td>{entry.displaySku || entry.sku} • {entry.size}</td>
                            {manufacturingTab === 'qr' ? (
                              <td>
                                {Array.isArray(renderInventorySummary(entry)) ? (
                                  <div className="action-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                                    {(renderInventorySummary(entry) as Array<{ key: string; label: string; active: boolean }>).map((row) => (
                                      <span
                                        key={row.key}
                                        className={`status-pill ${row.active ? 'status-confirmed' : 'status-pending'}`}
                                        style={row.active ? undefined : { opacity: 0.8 }}
                                      >
                                        {row.label}
                                      </span>
                                    ))}
                                  </div>
                                ) : (
                                  <span>NA</span>
                                )}
                              </td>
                            ) : null}
                            {manufacturingTab !== 'qr' ? <td><span className={`status-pill status-${stage}`}>{stage}</span></td> : null}
                            {manufacturingTab === 'tailor' ? (
                              <td>{getCutterNameForItem(entry)}</td>
                            ) : null}
                            {manufacturingTab === 'all' || manufacturingTab === 'master-cutter' || manufacturingTab === 'tailor' ? (
                              <td>{getAssignedNameForStage(entry)}</td>
                            ) : null}
                            {manufacturingTab === 'qc' ? (
                              <td><span className={`status-pill ${getQcStatusClassName(entry)}`}>{getQcStatusLabel(entry)}</span></td>
                            ) : null}
                            {['qr', 'pending'].includes(manufacturingTab) ? (
                              <td>
                              {manufacturingTab === 'qr' ? (
                                <div className="action-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                                  <button className="solid-btn" onClick={() => void routeFromInventoryCheck(entry, 'readyForCutting')} disabled={isRoutingInventoryItem}>
                                    {isRoutingInventoryItem ? 'Sending...' : 'Cutting'}
                                  </button>
                                  {exactInventoryMatch ? (
                                    <button className="ghost-btn" onClick={() => void routeFromInventoryCheck(entry, 'readyForQc')} disabled={isRoutingInventoryItem}>
                                      {isRoutingInventoryItem ? 'Sending...' : 'Send for QC'}
                                    </button>
                                  ) : null}
                                </div>
                              ) : null}
                              {manufacturingTab === 'pending' ? (
                                <span className="field-hint">Select rows to export QR.</span>
                              ) : null}
                            </td>
                            ) : null}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {!visibleManufacturingRows.length ? <p className="empty-text">No rows in this manufacturing stage.</p> : null}
                </div>
                )}
              </section>
            ) : null}

            {viewTab === 'inventory' ? (
              <section className="panel shopify-orders-panel">
                <div className="shopify-section-head">
                  <h3>Inventory</h3>
                </div>
                <div className="control-row" style={{ marginBottom: 10 }}>
                  <input
                    className="search-input"
                    placeholder="Search product, SKU, size, vendor, tag"
                    value={inventorySearchDraft}
                    onChange={(event) => setInventorySearchDraft(event.target.value)}
                  />
                  <button
                    className="solid-btn"
                    onClick={() => void saveAllInventoryQuantities()}
                    disabled={
                      savingInventoryBulk ||
                      !(
                        Object.values(inventoryQtyDraft).some((v) => String(v || '').trim()) ||
                        Object.values(inventorySizeDraft).some((v) => String(v || '').trim())
                      )
                    }
                  >
                    Save All
                  </button>
                </div>
                <div className="shopify-table-wrap">
                  <table className="shopify-table">
                    <thead>
                      <tr>
                        <th>Product</th>
                        <th>SKU</th>
                        <th>Size</th>
                        <th>Quantity</th>
                        <th>Set Quantity</th>
                        <th>Size (Custom)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedInventoryRows.map((row) => (
                          <tr key={row.id}>
                            <td>
                              {getPublicProductUrl(row.productTitle || row.variantTitle) ? (
                                <a
                                  className="link-btn"
                                  href={getPublicProductUrl(row.productTitle || row.variantTitle) || '#'}
                                  target="_blank"
                                  rel="noreferrer"
                                  title="Open this product on indubindu.com"
                                >
                                  {row.productTitle || row.variantTitle || displayCatalogCode(row)}
                                </a>
                              ) : (
                                <span>{row.productTitle || row.variantTitle || displayCatalogCode(row)}</span>
                              )}
                            </td>
                            <td>{displayCatalogCode(row)}</td>
                            <td>{row.size}</td>
                            <td>{row.quantity}</td>
                            <td>
                              <div className="action-row">
                                <input
                                  value={inventoryQtyDraft[row.id] ?? ''}
                                  onChange={(event) => setInventoryQtyDraft((prev) => ({ ...prev, [row.id]: event.target.value.replace(/[^0-9]/g, '') }))}
                                  style={{ maxWidth: 80 }}
                                />
                              </div>
                            </td>
                            <td>
                              {displayCatalogCode(row).includes('KS') ? (
                                <div className="action-row" style={{ gap: 4 }}>
                                  <input
                                    value={parseCustomSize(inventorySizeDraft[row.id] ?? row.customSize).top}
                                    onChange={(e) => {
                                      const { btm } = parseCustomSize(inventorySizeDraft[row.id] ?? row.customSize);
                                      setInventorySizeDraft((prev) => ({ ...prev, [row.id]: combineCustomSize(e.target.value, btm) }));
                                    }}
                                    style={{ maxWidth: 150 }}
                                    placeholder="Top"
                                  />
                                  <input
                                    value={parseCustomSize(inventorySizeDraft[row.id] ?? row.customSize).btm}
                                    onChange={(e) => {
                                      const { top } = parseCustomSize(inventorySizeDraft[row.id] ?? row.customSize);
                                      setInventorySizeDraft((prev) => ({ ...prev, [row.id]: combineCustomSize(top, e.target.value) }));
                                    }}
                                    style={{ maxWidth: 150 }}
                                    placeholder="Bottom"
                                  />
                                </div>
                              ) : (
                                <input
                                  value={inventorySizeDraft[row.id] ?? (row.customSize ?? '')}
                                  onChange={(event) => setInventorySizeDraft((prev) => ({ ...prev, [row.id]: event.target.value }))}
                                  style={{ maxWidth: 300 }}
                                  placeholder="Custom Size"
                                />
                              )}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
                {!filteredInventoryRows.length ? <p className="empty-text">No inventory rows matched your search.</p> : null}
                {filteredInventoryRows.length > READY_INVENTORY_PAGE_SIZE ? (
                  <div className="pager-row">
                    <button className="ghost-btn" onClick={() => setReadyInventoryPage((prev) => Math.max(1, prev - 1))} disabled={readyInventoryPage <= 1}>Previous</button>
                    <span>Page {Math.min(readyInventoryPage, inventoryPageCount)} / {inventoryPageCount} • {filteredInventoryRows.length.toLocaleString('en-IN')} rows</span>
                    <div className="page-jump">
                      <input
                        aria-label="Go to inventory page"
                        type="number"
                        min={1}
                        max={inventoryPageCount}
                        value={Math.min(readyInventoryPage, inventoryPageCount)}
                        onChange={(event) => setReadyInventoryPage(Math.max(1, Math.min(inventoryPageCount, Number(event.target.value) || 1)))}
                      />
                    </div>
                    <button className="ghost-btn" onClick={() => setReadyInventoryPage((prev) => Math.min(inventoryPageCount, prev + 1))} disabled={readyInventoryPage >= inventoryPageCount}>Next</button>
                  </div>
                ) : null}
              </section>
            ) : null}

            {viewTab === 'manage' ? (
              <section className="panel manage-panel">
                <div className="shopify-section-head">
                  <h3>Shipment</h3>
                  <div className="action-row">
                    <button className={manageStatusFilter === 'partiallyReady' ? 'tab-btn active' : 'tab-btn'} onClick={() => setManageStatusFilter('partiallyReady')}>Partially Ready</button>
                    <button className={manageStatusFilter === 'readyForShipping' ? 'tab-btn active' : 'tab-btn'} onClick={() => setManageStatusFilter('readyForShipping')}>Ready for Shipment</button>
                    <button className={manageStatusFilter === 'all' ? 'tab-btn active' : 'tab-btn'} onClick={() => setManageStatusFilter('all')}>All</button>
                    <button
                      className="solid-btn secondary-btn"
                      onClick={() => exportToXlsx()}
                      disabled={!selectedManageOrderCount}
                      style={{ marginRight: 8 }}
                    >
                      Export XLSX
                    </button>
                    <button
                      className="solid-btn"
                      onClick={() => void bulkMarkShipped()}
                      disabled={saving || isBulkShipDisabled}
                    >
                      Bulk Mark Shipped ({selectedManageOrderCount})
                    </button>
                  </div>
                </div>
                <div className="control-row">
                  <input
                    className="search-input"
                    placeholder="Search order/customer/SKU/barcode"
                    value={manageSearchDraft}
                    onChange={(event) => {
                      setManageSearchDraft(event.target.value);
                      setManagePages((prev) => ({ ...prev, [manageStatusFilter]: 1 }));
                      setManagePageDrafts((prev) => ({ ...prev, [manageStatusFilter]: '1' }));
                    }}
                  />
                  <select value={manageDatePreset} onChange={(event) => setManageDatePreset(event.target.value as ShipmentDatePreset)}>
                    <option value="all">All dates</option>
                    <option value="today">Today</option>
                    <option value="yesterday">Yesterday</option>
                    <option value="week">Last week</option>
                    <option value="month">Last month</option>
                    <option value="year">Last year</option>
                    <option value="custom">Custom range</option>
                  </select>
                  {manageDatePreset === 'custom' ? (
                    <>
                      <label className="date-field">
                        <span>From</span>
                        <input
                          type="date"
                          value={manageFrom}
                          onChange={(event) => {
                            setManageFrom(event.target.value);
                            setManagePages((prev) => ({ ...prev, [manageStatusFilter]: 1 }));
                            setManagePageDrafts((prev) => ({ ...prev, [manageStatusFilter]: '1' }));
                          }}
                        />
                      </label>
                      <label className="date-field">
                        <span>To</span>
                        <input
                          type="date"
                          value={manageTo}
                          onChange={(event) => {
                            setManageTo(event.target.value);
                            setManagePages((prev) => ({ ...prev, [manageStatusFilter]: 1 }));
                            setManagePageDrafts((prev) => ({ ...prev, [manageStatusFilter]: '1' }));
                          }}
                        />
                      </label>
                    </>
                  ) : null}
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
                  <span style={{ fontSize: 13, opacity: 0.8 }}>
                    {pagedManageOrders.filter(o => selectedManageOrders[o.id]).length} of {pagedManageOrders.length} orders selected on this page
                  </span>
                </div>
                <div className="shopify-table-wrap">
                  <table className="shopify-table">
                    <thead>
                      <tr>
                        <th>
                          {pagedManageOrders.length ? (
                            <input
                              type="checkbox"
                              aria-label="Select all orders"
                              title="Select all"
                              checked={pagedManageOrders.every((order) => !!selectedManageOrders[order.id])}
                              ref={(el) => {
                                if (!el) return;
                                const total = pagedManageOrders.length;
                                const selected = pagedManageOrders.filter((order) => !!selectedManageOrders[order.id]).length;
                                el.indeterminate = selected > 0 && selected < total;
                              }}
                              onChange={toggleAllManageOrders}
                            />
                          ) : null}
                        </th>
                        <th>Order</th>
                        <th>Customer</th>
                        <th>Items Ready</th>
                        <th>Total</th>
                        <th>Payment</th>
                        <th>Fulfillment</th>
                        <th>Date</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedManageOrders.length ? pagedManageOrders.map((order) => {
                        const summary = getShipmentSummary(order);
                        const selectable = summary.hasSelectableRows;
                        const statusLabel = manageStatusFilter === 'partiallyReady'
                          ? summary.readyItemSummary
                          : summary.shipmentStatus === 'partiallyReady'
                            ? 'Partially Ready'
                            : summary.shipmentStatus === 'readyForShipping'
                              ? 'readyForShipping'
                              : summary.shipmentStatus;
                        return (
                          <tr key={order.id}>
                            <td>
                              <input
                                type="checkbox"
                                checked={!!selectedManageOrders[order.id]}
                                onChange={(event) => handleToggleManageOrder(order, event.target.checked)}
                              />
                            </td>
                            <td>
                              <Link
                                className="link-btn"
                                href={`/dashboard/orders/${encodeURIComponent(order.id)}`}
                                onClick={(event) => {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  openOrderDetails(order.id);
                                }}
                              >
                                {order.orderNumber}
                              </Link>
                            </td>
                            <td>{order.customer}</td>
                            <td>{summary.itemsReadyLabel}</td>
                            <td><strong>Rs {Number(order.orderValue || 0).toLocaleString('en-IN')}</strong></td>
                            <td><span className={`status-pill ${order.paymentType === 'cod' ? 'status-cod' : 'status-prepaid'}`}>{order.paymentType.toUpperCase()}</span></td>
                            <td><span className="status-pill status-confirmed">{order.fulfillmentStatus || 'unfulfilled'}</span></td>
                            <td>{formatShopifyDateTime(order.createdAt)}</td>
                            <td><span className={`status-pill ${summary.shipmentStatus === 'shipped' ? 'status-shipped' : summary.shipmentStatus === 'readyForShipping' ? 'status-readyForShipping' : 'status-confirmed'}`}>{statusLabel}</span></td>
                          </tr>
                        );
                      }) : <tr><td colSpan={9}><p className="empty-text">No orders match these filters.</p></td></tr>}
                    </tbody>
                  </table>
                </div>
                {manageOrders.length > SHIPMENT_PAGE_SIZE ? (
                  <div className="pager-row">
                    <button
                      className="ghost-btn"
                      onClick={() => setManagePages((prev) => ({ ...prev, [manageStatusFilter]: Math.max(1, activeManagePage - 1) }))}
                      disabled={activeManagePage <= 1}
                    >
                      Previous
                    </button>
                    <span>Page {activeManagePage} / {managePageCount} • {manageOrders.length.toLocaleString('en-IN')} orders</span>
                    <div className="page-jump">
                      <input
                        aria-label="Go to shipment page"
                        type="number"
                        min={1}
                        max={managePageCount}
                        value={managePageDrafts[manageStatusFilter] || '1'}
                        onChange={(event) => setManagePageDrafts((prev) => ({ ...prev, [manageStatusFilter]: event.target.value }))}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') goToManagePage();
                        }}
                      />
                      <button className="ghost-btn" onClick={goToManagePage}>Go</button>
                    </div>
                    <button
                      className="ghost-btn"
                      onClick={() => setManagePages((prev) => ({ ...prev, [manageStatusFilter]: Math.min(managePageCount, activeManagePage + 1) }))}
                      disabled={activeManagePage >= managePageCount}
                    >
                      Next
                    </button>
                  </div>
                ) : null}
              </section>
            ) : null}

            {viewTab === 'team' && canManageTeamUsers ? (
              <section className="panel team-panel">
                <div className="team-header">
                  <h3>Team Management</h3>
                  <div className="action-row">
                    <button type="button" className="ghost-btn" onClick={downloadWorkerTrendCsv} disabled={saving}>Download Worker Trends</button>
                    <button type="button" className="solid-btn" onClick={openCreateUser} disabled={!manageableRoles.length || isShopifyReadOnly}>Add User</button>
                  </div>
                </div>
                <div className="control-row two-col">
                  <input
                    className="search-input"
                    placeholder="Search name, phone, email, employee id"
                    value={teamSearch}
                    onChange={(event) => {
                      setTeamSearch(event.target.value);
                      setTeamPage(1);
                    }}
                  />
                  <select
                    value={teamRoleFilter}
                    onChange={(event) => {
                      setTeamRoleFilter(event.target.value);
                      setTeamPage(1);
                    }}
                  >
                    <option value="all">All Roles</option>
                    <option value="manager">manager</option>
                    <option value="cutting">cutting</option>
                    <option value="tailor">tailor</option>
                    <option value="qc">qc</option>
                    <option value="packing">packing</option>
                  </select>
                </div>
                {teamLoading ? <p className="empty-text">Loading team...</p> : null}
                <div className="team-grid">
                  {pagedTeamUsers.length ? pagedTeamUsers.map((member) => (
                    <article key={member.id} className="team-card">
                      <div className="team-top">
                        <strong>{member.name}</strong>
                        <span className="status-pill status-confirmed team-role-pill">{member.role}</span>
                      </div>
                      <p>{member.phone || 'No phone'} • {member.email || 'No email'}</p>
                      <p>Employee ID: {member.employeeId || 'N/A'} • Bank ID: {member.bankId || 'N/A'}</p>
                      <p>Active {member.activeItems} • Completed today {member.completedToday}</p>
                      <p>
                        Productivity {member.productivityScore || 0}% • Avg lead {member.averageLeadHours || 0}h
                      </p>
                      <div className="action-row">
                        <button type="button" className="ghost-btn" onClick={() => openWorkerProfile(member)} disabled={saving}>Profile</button>
                        <button type="button" className="ghost-btn" onClick={() => openEditUser(member)} disabled={saving || isShopifyReadOnly}>Edit</button>
                        <button type="button" className="danger-btn" onClick={() => void removeUser(member.id)} disabled={saving || isShopifyReadOnly}>Remove</button>
                      </div>
                    </article>
                  )) : <p className="empty-text">No team users found.</p>}
                </div>
                <div className="pager-row">
                  <button className="ghost-btn" onClick={() => setTeamPage((prev) => Math.max(1, prev - 1))} disabled={teamPage <= 1}>Previous</button>
                  <span>Page {Math.min(teamPage, teamPageCount)} / {teamPageCount}</span>
                  <div className="page-jump">
                    <input
                      aria-label="Go to team page"
                      type="number"
                      min={1}
                      max={teamPageCount}
                      value={teamPage}
                      onChange={(event) => setTeamPage(Math.max(1, Math.min(teamPageCount, Number(event.target.value) || 1)))}
                    />
                  </div>
                  <button className="ghost-btn" onClick={() => setTeamPage((prev) => Math.min(teamPageCount, prev + 1))} disabled={teamPage >= teamPageCount}>Next</button>
                </div>
              </section>
            ) : null}

            {viewTab === 'wages' ? (
              <section className="panel wages-panel">
                {/* Title row */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '20px', fontWeight: 800, color: 'var(--fg-deep)' }}>Wages</h3>
                    <p style={{ margin: '3px 0 0', fontSize: '13px', color: 'var(--fg-soft)' }}>Track completed items and earnings by worker</p>
                  </div>
                  <button
                    type="button"
                    className="ghost-btn"
                    style={{ fontSize: '13px', padding: '8px 16px', display: 'flex', alignItems: 'center', gap: '6px' }}
                    onClick={() => setShowWagesRatesConfig((v) => !v)}
                  >
                    <span>⚙</span>
                    {showWagesRatesConfig ? 'Hide Rate Config' : 'Configure Rates'}
                  </button>
                </div>

                {/* Filter row */}
                <div style={{ display: 'flex', gap: '10px', marginBottom: '16px', flexWrap: 'wrap', alignItems: 'center' }}>
                  <div style={{ flex: '1 1 260px', minWidth: 0 }}>
                    <input
                      className="search-input"
                      style={{ margin: 0 }}
                      placeholder="Search by name, phone, email, employee ID, bank ID…"
                      value={wagesSearch}
                      onChange={(event) => setWagesSearch(event.target.value)}
                    />
                  </div>
                  <div style={{ flex: '0 0 auto', minWidth: '160px' }}>
                    <select
                      style={{ margin: 0 }}
                      value={wagesDatePreset}
                      onChange={(event) => setWagesDatePreset(event.target.value as OrderDatePreset)}
                    >
                      <option value="today">Today</option>
                      <option value="yesterday">Yesterday</option>
                      <option value="week">This week (Mon–Sun)</option>
                      <option value="month">This month</option>
                      <option value="rollingTwoMonths">Previous + current month</option>
                      <option value="custom">Custom range</option>
                    </select>
                  </div>
                  {wagesDatePreset === 'custom' ? (
                    <>
                      <label className="date-field" style={{ flex: '0 0 auto' }}>
                        <span>From</span>
                        <input type="date" value={wagesFrom} onChange={(event) => setWagesFrom(event.target.value)} />
                      </label>
                      <label className="date-field" style={{ flex: '0 0 auto' }}>
                        <span>To</span>
                        <input type="date" value={wagesTo} onChange={(event) => setWagesTo(event.target.value)} />
                      </label>
                    </>
                  ) : null}
                </div>

                {showWagesRatesConfig ? (
                  <div style={{
                    border: '1px solid var(--line)',
                    borderRadius: '14px',
                    background: 'rgba(255,249,249,0.98)',
                    boxShadow: 'var(--shadow)',
                    marginBottom: '20px',
                    overflow: 'hidden',
                  }}>
                    {/* Config card header */}
                    <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
                      <div>
                        <strong style={{ fontSize: '15px', color: 'var(--fg-deep)', fontWeight: 800 }}>Configure Piece Rates</strong>
                        <p style={{ margin: '2px 0 0', fontSize: '12px', color: 'var(--fg-soft)' }}>Set the per-piece rate for each product type. Same product types apply to all worker roles. Handwork wages are not tracked.</p>
                      </div>
                    </div>

                    {/* Tab strip */}
                    <div style={{ padding: '12px 20px 0', display: 'flex', gap: '8px', borderBottom: '1px solid var(--line)' }}>
                      <button
                        type="button"
                        className={`tab-btn${wagesConfigTab === 'stitching' ? ' active' : ''}`}
                        onClick={() => setWagesConfigTab('stitching')}
                      >
                        Stitching — Tailors
                      </button>
                      <button
                        type="button"
                        className={`tab-btn${wagesConfigTab === 'cutting' ? ' active' : ''}`}
                        onClick={() => setWagesConfigTab('cutting')}
                      >
                        Cutting — Cutters
                      </button>
                      <button
                        type="button"
                        className={`tab-btn${wagesConfigTab === 'qc' ? ' active' : ''}`}
                        onClick={() => setWagesConfigTab('qc')}
                      >
                        Quality Check — QC
                      </button>
                      <button
                        type="button"
                        className={`tab-btn${wagesConfigTab === 'rejection' ? ' active' : ''}`}
                        onClick={() => setWagesConfigTab('rejection')}
                      >
                        Rejection Wage
                      </button>
                    </div>

                    {/* Rate grid — one box per product type, same list for all roles */}
                    <div style={{ padding: '18px 20px' }}>
                      {wagesConfigTab === 'rejection' ? (
                        // Single global rejection wage (not per product type). Paid EXTRA to the QC
                        // worker every time he rejects an item, and DEDUCTED from the tailor every
                        // time he reworks it (every occurrence — unlike the pay-once stage wages).
                        <div style={{ marginBottom: '18px' }}>
                          <div className="note-card" style={{ maxWidth: '320px' }}>
                            <span className="note-card-title">Rejection Wage</span>
                            <div style={{ display: 'flex', alignItems: 'center', border: '1px solid var(--line)', borderRadius: '8px', overflow: 'hidden', background: '#fff' }}>
                              <span style={{ padding: '8px 11px', color: 'var(--fg-soft)', background: 'var(--card)', borderRight: '1px solid var(--line)', fontWeight: 800, fontSize: '14px', flexShrink: 0 }}>₹</span>
                              <input
                                type="text"
                                inputMode="numeric"
                                placeholder="0"
                                style={{ padding: '8px 10px', border: 'none', outline: 'none', fontSize: '14px', width: '100%', color: 'var(--text)', fontWeight: 700, background: 'transparent' }}
                                value={rejectionRate ? String(rejectionRate) : ''}
                                onChange={(e) => {
                                  const digits = e.target.value.replace(/[^0-9]/g, '');
                                  setRejectionRate(digits === '' ? 0 : Math.max(0, parseInt(digits, 10)));
                                }}
                              />
                            </div>
                            <span style={{ fontSize: '11px', color: 'var(--fg-soft)' }}>Per rejection / rework</span>
                          </div>
                          <p style={{ margin: '12px 0 0', fontSize: '12px', color: 'var(--fg-soft)', maxWidth: '560px', lineHeight: 1.5 }}>
                            Added to the QC worker&apos;s pay on <strong>every</strong> rejection (it shows as a separate
                            incentive in their profile), and subtracted from the tailor&apos;s pay on <strong>every</strong> rework
                            (a separate negative entry in their profile). Set to 0 to turn the feature off. Stock items
                            rejected with no tailor earn no incentive.
                          </p>
                        </div>
                      ) : wagesProductTypes.length === 0 ? (
                        <p style={{ color: 'var(--fg-soft)', fontSize: '13px' }}>Loading product types…</p>
                      ) : (
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: '12px', marginBottom: '18px' }}>
                          {wagesProductTypes.map((pt) => {
                            // Prefer the original Shopify product-type text (verbatim) for clarity;
                            // fall back to a prettified canonical key when no raw label is known yet.
                            const label = (pt === '__misc__' || pt.toLowerCase() === 'misc')
                              ? 'Miscellaneous'
                              : (wagesProductTypeLabels[pt]
                                  || pt.replace(/_+/g, ' ').replace(/\s+/g, ' ').trim()
                                      .split(' ').map((w) => w ? w.charAt(0).toUpperCase() + w.slice(1) : w).join(' '));
                            const currentRoleRates = wagesRates[wagesConfigTab] || {};
                            return (
                              <div key={pt} className="note-card">
                                <span className="note-card-title">{label}</span>
                                <div style={{ display: 'flex', alignItems: 'center', border: '1px solid var(--line)', borderRadius: '8px', overflow: 'hidden', background: '#fff' }}>
                                  <span style={{ padding: '8px 11px', color: 'var(--fg-soft)', background: 'var(--card)', borderRight: '1px solid var(--line)', fontWeight: 800, fontSize: '14px', flexShrink: 0 }}>₹</span>
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    placeholder="0"
                                    style={{ padding: '8px 10px', border: 'none', outline: 'none', fontSize: '14px', width: '100%', color: 'var(--text)', fontWeight: 700, background: 'transparent' }}
                                    // Show empty (with a "0" placeholder) when the rate is 0 so the
                                    // field clears cleanly on backspace and is easy to retype. Using
                                    // type="text" also removes the spinner arrows and the scroll/arrow-
                                    // key decrement that was silently saving 1 less than entered.
                                    value={currentRoleRates[pt] ? String(currentRoleRates[pt]) : ''}
                                    onChange={(e) => {
                                      const digits = e.target.value.replace(/[^0-9]/g, '');
                                      const val = digits === '' ? 0 : Math.max(0, parseInt(digits, 10));
                                      setWagesRates((prev) => ({
                                        ...prev,
                                        [wagesConfigTab]: { ...prev[wagesConfigTab], [pt]: val },
                                      }));
                                    }}
                                  />
                                </div>
                                <span style={{ fontSize: '11px', color: 'var(--fg-soft)' }}>Rate per piece ({wagesConfigTab})</span>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', borderTop: '1px solid var(--line)', paddingTop: '16px' }}>
                        <button type="button" className="ghost-btn" style={{ fontSize: '14px' }} onClick={() => setShowWagesRatesConfig(false)}>Cancel</button>
                        <button
                          type="button"
                          className="solid-btn"
                          style={{ fontSize: '14px' }}
                          disabled={savingWagesRates}
                          onClick={async () => {
                            setSavingWagesRates(true);
                            try {
                              const response = await fetch('/api/wages', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ rates: wagesRates, rejectionRate }),
                              });
                              if (response.ok) {
                                const result = await response.json().catch(() => ({} as any));
                                if (result?.rebuildOk === false) {
                                  // Rates were saved but the recalculation did not complete, so the
                                  // displayed earnings would still reflect the old rates. Keep the
                                  // dialog open and tell the admin to retry rather than show success.
                                  showNotice('error', result.message || 'Rates saved, but recalculating wages failed. Please click Save Rates again to apply them.', { durationMs: 9000 });
                                } else {
                                  setShowWagesRatesConfig(false);
                                  showNotice('success', 'Wage rates saved and recalculated.', { durationMs: 4000 });
                                }
                                void loadDashboard(stateId, false, false);
                                void loadTeamUsers(stateId);
                              } else {
                                const err = await response.json().catch(() => ({} as any));
                                alert(`Failed to save rates: ${err.message || 'Unknown error'}`);
                              }
                            } catch (err) {
                              console.error(err);
                              alert('An error occurred while saving rates.');
                            } finally {
                              setSavingWagesRates(false);
                            }
                          }}
                        >
                          {savingWagesRates ? 'Saving…' : 'Save Rates'}
                        </button>
                      </div>
                    </div>
                  </div>
                ) : null}

                {teamLoading ? <p className="empty-text">Loading workers...</p> : null}

                <div className="action-row" style={{ marginBottom: 12, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                  <button className="ghost-btn" onClick={toggleAllWagesWorkers} disabled={!selectableWagesRows.length}>
                    {selectableWagesRows.length && selectableWagesRows.every((w) => selectedWagesWorkers[Number(w.id)]) ? 'Clear Selection' : 'Select All'}
                  </button>
                  <button
                    className="solid-btn"
                    onClick={() => void exportSelectedWages()}
                    disabled={exportingWages || !selectedWagesWorkerIds.length}
                  >
                    {exportingWages ? 'Exporting…' : `Download Excel (${selectedWagesWorkerIds.length})`}
                  </button>
                </div>

                <div className="shopify-table-wrap">
                  <table className="shopify-table">
                    <thead>
                      <tr>
                        <th style={{ width: 36 }}>
                          <input
                            type="checkbox"
                            aria-label="Select all workers"
                            checked={!!selectableWagesRows.length && selectableWagesRows.every((w) => selectedWagesWorkers[Number(w.id)])}
                            onChange={toggleAllWagesWorkers}
                          />
                        </th>
                        <th>Worker</th>
                        <th>Role</th>
                        <th>Employee / Bank</th>
                        <th>Completed</th>
                        <th>Earnings</th>
                        <th>Current Assignment</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedWagesRows.filter((worker) => worker.role !== 'handwork').length
                        ? pagedWagesRows.filter((worker) => worker.role !== 'handwork').map((worker) => (
                        <tr key={worker.id}>
                          <td>
                            <input
                              type="checkbox"
                              aria-label={`Select ${worker.name || 'worker'}`}
                              checked={!!selectedWagesWorkers[Number(worker.id)]}
                              onChange={(event) => {
                                const checked = event.target.checked;
                                setSelectedWagesWorkers((prev) => ({ ...prev, [Number(worker.id)]: checked }));
                              }}
                            />
                          </td>
                          <td>
                            <Link className="link-btn" href={`/dashboard/workers/${encodeURIComponent(String(worker.id))}`} onClick={(e) => { e.preventDefault(); openWorkerDetails(worker); }}>
                              {worker.name || 'Unnamed worker'}
                            </Link>
                          </td>
                          <td><span className="status-pill status-confirmed">{worker.role || 'worker'}</span></td>
                          <td>{worker.employeeId || 'N/A'} / {worker.bankId || 'N/A'}</td>
                          <td>{worker.completedInRange}</td>
                          <td>Rs {worker.earningsInRange.toLocaleString('en-IN')}</td>
                          <td>{worker.activeAssignment}</td>
                        </tr>
                      )) : <tr><td colSpan={7}><p className="empty-text">No workers match these filters.</p></td></tr>}
                    </tbody>
                  </table>
                </div>
                {wagesRows.length > WAGES_PAGE_SIZE ? (
                  <div className="pager-row">
                    <button className="ghost-btn" onClick={() => setWagesPage((prev) => Math.max(1, prev - 1))} disabled={wagesPage <= 1}>Previous</button>
                    <span>Page {Math.min(wagesPage, wagesPageCount)} / {wagesPageCount} • {wagesRows.length.toLocaleString('en-IN')} workers</span>
                    <div className="page-jump">
                      <input
                        aria-label="Go to wages page"
                        type="number"
                        min={1}
                        max={wagesPageCount}
                        value={wagesPageDraft}
                        onChange={(event) => setWagesPageDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            const target = Math.max(1, Math.min(wagesPageCount, Number(wagesPageDraft) || 1));
                            setWagesPage(target);
                            setWagesPageDraft(String(target));
                          }
                        }}
                      />
                      <button className="ghost-btn" onClick={() => {
                        const target = Math.max(1, Math.min(wagesPageCount, Number(wagesPageDraft) || 1));
                        setWagesPage(target);
                        setWagesPageDraft(String(target));
                      }}>Go</button>
                    </div>
                    <button className="ghost-btn" onClick={() => setWagesPage((prev) => Math.min(wagesPageCount, prev + 1))} disabled={wagesPage >= wagesPageCount}>Next</button>
                  </div>
                ) : null}
              </section>
            ) : null}

            {viewTab === 'fabric' ? (
              <section className="panel shopify-orders-panel">
                <div className="shopify-section-head">
                  <h3>Fabric Inventory</h3>
                </div>
                <div style={{ padding: '12px 20px 0', display: 'flex', gap: '8px', borderBottom: '1px solid var(--line)', alignItems: 'center' }}>
                  <button type="button" className={`tab-btn${fabricTab === 'fabrics' ? ' active' : ''}`} onClick={() => setFabricTab('fabrics')}>Fabrics</button>
                  <button type="button" className={`tab-btn${fabricTab === 'warnings' ? ' active' : ''}`} onClick={() => setFabricTab('warnings')}>
                    Warnings{fabricWarnings.length ? ` (${fabricWarnings.length})` : ''}
                  </button>
                  <input
                    className="search-input"
                    style={{ marginLeft: 'auto', maxWidth: 200 }}
                    placeholder="Search fabric code"
                    value={fabricSearch}
                    onChange={(event) => setFabricSearch(event.target.value)}
                  />
                  <button type="button" className="ghost-btn" onClick={() => void syncFabricsFromShopify()} disabled={fabricSyncingCatalog}>
                    {fabricSyncingCatalog ? 'Syncing fabrics…' : 'Sync fabrics'}
                  </button>
                  <button type="button" className="ghost-btn" onClick={() => void refreshFabricRules()} disabled={fabricSyncingRules}>
                    {fabricSyncingRules ? 'Syncing rules…' : 'Sync fabric rules'}
                  </button>
                  <button type="button" className="ghost-btn" onClick={() => void loadFabrics()} disabled={fabricLoading}>
                    {fabricLoading ? 'Refreshing…' : 'Refresh'}
                  </button>
                </div>

                {fabricLoading && !fabricList.length ? (
                  <p className="empty-text">Loading fabric inventory…</p>
                ) : fabricTab === 'fabrics' ? (
                  <div className="shopify-table-wrap" style={{ marginTop: 12 }}>
                    <table className="shopify-table">
                      <thead>
                        <tr>
                          <th>Photo</th>
                          <th>Fabric Code</th>
                          <th>Total</th>
                          <th>Current</th>
                          <th>Total Orders</th>
                          <th>Used By</th>
                          <th>Threshold</th>
                          <th>Restock</th>
                        </tr>
                      </thead>
                      <tbody>
                        {fabricPageRows.map((f) => {
                          const low = f.current < f.threshold;
                          return (
                            <tr key={f.code} className={low ? 'fabric-low-row' : ''}>
                              <td>
                                {f.imageUrl ? (
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3, alignItems: 'flex-start' }}>
                                    <img
                                      src={cdnThumb(f.imageUrl, 96)}
                                      alt={f.code}
                                      className="fabric-thumb"
                                      width={46}
                                      height={46}
                                      loading="lazy"
                                      decoding="async"
                                      onClick={() => setFabricImageZoom({ url: f.imageUrl, label: f.code })}
                                    />
                                    <button type="button" className="fabric-link-btn" onClick={() => setFabricImageEdit({ code: f.code, url: f.imageUrl })}>Edit</button>
                                  </div>
                                ) : (
                                  <button type="button" className="ghost-btn" onClick={() => setFabricImageEdit({ code: f.code, url: '' })}>Add image</button>
                                )}
                              </td>
                              <td style={{ fontWeight: 700 }}>{f.code}</td>
                              <td>{f.total.toLocaleString('en-IN')}</td>
                              <td className={low ? 'fabric-low' : ''} style={{ fontWeight: 700 }}>{f.current.toLocaleString('en-IN')}</td>
                              <td>{f.totalOrders.toLocaleString('en-IN')}</td>
                              <td>
                                {f.usedByCount > 0 ? (
                                  <button type="button" className="fabric-link-btn" onClick={() => void openFabricUsedBy(f.code)}>{f.usedByCount}</button>
                                ) : '0'}
                              </td>
                              <td>
                                <div className="action-row" style={{ gap: 6 }}>
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    style={{ maxWidth: 70 }}
                                    value={fabricThresholdDraft[f.code] ?? String(f.threshold)}
                                    onChange={(event) => setFabricThresholdDraft((prev) => ({ ...prev, [f.code]: event.target.value.replace(/[^0-9]/g, '') }))}
                                  />
                                  {fabricThresholdDraft[f.code] !== undefined && Number(fabricThresholdDraft[f.code] || 0) !== f.threshold ? (
                                    <button type="button" className="ghost-btn" disabled={!!fabricBusy[f.code]} onClick={() => void saveFabricThreshold(f.code)}>Save</button>
                                  ) : null}
                                </div>
                              </td>
                              <td>
                                <div className="action-row" style={{ gap: 6 }}>
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    placeholder="+ / - meters"
                                    style={{ maxWidth: 80 }}
                                    value={fabricRestockDraft[f.code] ?? ''}
                                    onChange={(event) => setFabricRestockDraft((prev) => ({ ...prev, [f.code]: event.target.value.replace(/[^0-9-]/g, '').replace(/(?!^)-/g, '') }))}
                                  />
                                  <button type="button" className="solid-btn" disabled={!!fabricBusy[f.code]} onClick={() => void restockFabric(f.code)}>Add</button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                        {!fabricActiveList.length ? (
                          <tr><td colSpan={8} className="empty-text">{fabricSearch.trim() ? 'No fabrics match your search.' : 'No fabrics found.'}</td></tr>
                        ) : null}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="shopify-table-wrap" style={{ marginTop: 12 }}>
                    <table className="shopify-table">
                      <thead>
                        <tr>
                          <th>Photo</th>
                          <th>Fabric Code</th>
                          <th>Current</th>
                          <th>Threshold</th>
                          <th>Short By</th>
                        </tr>
                      </thead>
                      <tbody>
                        {fabricPageRows.map((f) => (
                          <tr key={f.code} className="fabric-low-row">
                            <td>
                              {f.imageUrl ? (
                                <img src={cdnThumb(f.imageUrl, 96)} alt={f.code} className="fabric-thumb" width={46} height={46} loading="lazy" decoding="async" onClick={() => setFabricImageZoom({ url: f.imageUrl, label: f.code })} />
                              ) : '—'}
                            </td>
                            <td style={{ fontWeight: 700 }}>{f.code}</td>
                            <td className="fabric-low" style={{ fontWeight: 700 }}>{f.current.toLocaleString('en-IN')}</td>
                            <td>{f.threshold.toLocaleString('en-IN')}</td>
                            <td className="fabric-low" style={{ fontWeight: 700 }}>{(f.threshold - f.current).toLocaleString('en-IN')}</td>
                          </tr>
                        ))}
                        {!fabricActiveList.length ? (
                          <tr><td colSpan={5} className="empty-text">{fabricSearch.trim() ? 'No matching fabrics below threshold.' : 'No fabrics below threshold. 🎉'}</td></tr>
                        ) : null}
                      </tbody>
                    </table>
                  </div>
                )}

                {!fabricLoading && fabricActiveList.length > FABRIC_PAGE_SIZE ? (
                  <div className="pager-row">
                    <button className="ghost-btn" onClick={() => setFabricPage((prev) => Math.max(1, prev - 1))} disabled={fabricPage <= 1}>Previous</button>
                    <span>Page {Math.min(fabricPage, fabricPageCount)} / {fabricPageCount} • {fabricActiveList.length.toLocaleString('en-IN')} fabrics</span>
                    <button className="ghost-btn" onClick={() => setFabricPage((prev) => Math.min(fabricPageCount, prev + 1))} disabled={fabricPage >= fabricPageCount}>Next</button>
                  </div>
                ) : null}
              </section>
            ) : null}
          </div>
        </section>

        {fabricUsedByModal ? (
          <div className="modal-overlay" onClick={() => setFabricUsedByModal(null)}>
            <div className="modal-card" onClick={(event) => event.stopPropagation()} style={{ maxWidth: '640px', width: '92%' }}>
              <h3>Products using {fabricUsedByModal.code}</h3>
              {fabricUsedByModal.loading ? (
                <p className="empty-text">Loading…</p>
              ) : (
                <div className="shopify-table-wrap">
                  <table className="shopify-table" style={{ minWidth: 0 }}>
                    <thead>
                      <tr><th>Photo</th><th>Product</th><th>SKU</th></tr>
                    </thead>
                    <tbody>
                      {fabricUsedByModal.products.map((p) => {
                        // Open the product in the Shopify admin so a manager can review what was
                        // configured. Direct product page when we have the Shopify product id (stored
                        // on sync); otherwise fall back to an admin product search by the catalog code.
                        const shopifyProductUrl = p.productId
                          ? `https://admin.shopify.com/store/indubindu/products/${encodeURIComponent(p.productId)}`
                          : (p.productCode ? `https://admin.shopify.com/store/indubindu/products?query=${encodeURIComponent(p.productCode)}` : null);
                        return (
                        <tr key={p.productCode}>
                          <td>
                            {p.imageUrl ? (
                              <img src={cdnThumb(p.imageUrl, 96)} alt={p.productCode} className="fabric-thumb" width={46} height={46} loading="lazy" decoding="async" onClick={() => setFabricImageZoom({ url: p.imageUrl, label: p.productTitle || p.productCode })} />
                            ) : '—'}
                          </td>
                          <td>
                            {shopifyProductUrl ? (
                              <a className="fabric-link-btn" href={shopifyProductUrl} target="_blank" rel="noreferrer" title="Open this product in Shopify">{p.productTitle}</a>
                            ) : p.productTitle}
                          </td>
                          <td>{p.productCode}</td>
                        </tr>
                        );
                      })}
                      {!fabricUsedByModal.products.length ? (
                        <tr><td colSpan={3} className="empty-text">No products are mapped to this fabric yet.</td></tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="action-row">
                <button className="ghost-btn" onClick={() => setFabricUsedByModal(null)}>Close</button>
              </div>
            </div>
          </div>
        ) : null}

        {fabricImageZoom ? (
          <div className="modal-overlay" onClick={() => setFabricImageZoom(null)}>
            <div className="fabric-zoom-card" onClick={(event) => event.stopPropagation()}>
              <img src={fabricImageZoom.url} alt={fabricImageZoom.label} className="fabric-zoom-img" />
              <div className="fabric-zoom-caption">{fabricImageZoom.label}</div>
              <button className="ghost-btn" onClick={() => setFabricImageZoom(null)}>Close</button>
            </div>
          </div>
        ) : null}

        {fabricImageEdit ? (
          <div className="modal-overlay" onClick={() => setFabricImageEdit(null)}>
            <div className="modal-card" onClick={(event) => event.stopPropagation()} style={{ maxWidth: '480px', width: '92%' }}>
              <h3>Fabric image — {fabricImageEdit.code}</h3>
              <input
                type="text"
                placeholder="https://… (paste image link)"
                value={fabricImageEdit.url}
                onChange={(event) => setFabricImageEdit((prev) => (prev ? { ...prev, url: event.target.value } : prev))}
                style={{ padding: '9px 10px', borderRadius: 8, border: '1px solid var(--line)', fontSize: 14, width: '100%' }}
              />
              {fabricImageEdit.url.trim() ? (
                <img src={fabricImageEdit.url.trim()} alt={fabricImageEdit.code} className="fabric-zoom-img" style={{ maxHeight: '38vh' }} />
              ) : <p className="empty-text" style={{ margin: 0 }}>Paste a link to preview.</p>}
              <div className="action-row">
                <button className="ghost-btn" onClick={() => setFabricImageEdit(null)}>Cancel</button>
                <button className="solid-btn" onClick={() => void saveFabricImage()}>Save</button>
              </div>
            </div>
          </div>
        ) : null}

        {workerProfile ? (
          <div className="modal-overlay" onClick={() => setWorkerProfile(null)}>
            <div className="modal-card worker-profile-modal" onClick={(event) => event.stopPropagation()} style={{ maxWidth: '640px', width: '90%' }}>
              <h3>Worker Profile & Settings</h3>
              
              <div className="worker-profile-edit-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '16px' }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontWeight: 'bold', fontSize: '13px' }}>
                  Name
                  <input 
                    value={editingProfileName} 
                    onChange={(e) => setEditingProfileName(e.target.value)} 
                    style={{ padding: '8px', borderRadius: '4px', border: '1px solid #ccc', fontSize: '14px' }}
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontWeight: 'bold', fontSize: '13px' }}>
                  Role
                  <select 
                    value={editingProfileRole} 
                    onChange={(e) => setEditingProfileRole(e.target.value as UserRole)}
                    style={{ padding: '8px', borderRadius: '4px', border: '1px solid #ccc', fontSize: '14px', height: '37px' }}
                  >
                    {manageableRoles.map((role) => (
                      <option key={role} value={role}>{role}</option>
                    ))}
                  </select>
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontWeight: 'bold', fontSize: '13px' }}>
                  Phone (optional)
                  <input 
                    value={editingProfilePhone} 
                    onChange={(e) => setEditingProfilePhone(e.target.value.replace(/\D/g, '').slice(0, 10))} 
                    placeholder="10-digit number"
                    style={{ padding: '8px', borderRadius: '4px', border: '1px solid #ccc', fontSize: '14px' }}
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontWeight: 'bold', fontSize: '13px' }}>
                  Email (optional if phone entered)
                  <input 
                    value={editingProfileEmail} 
                    onChange={(e) => setEditingProfileEmail(e.target.value)} 
                    style={{ padding: '8px', borderRadius: '4px', border: '1px solid #ccc', fontSize: '14px' }}
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontWeight: 'bold', fontSize: '13px', gridColumn: 'span 2' }}>
                  Employee ID
                  <input 
                    value={editingProfileEmpId} 
                    onChange={(e) => setEditingProfileEmpId(e.target.value)} 
                    style={{ padding: '8px', borderRadius: '4px', border: '1px solid #ccc', fontSize: '14px' }}
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontWeight: 'bold', fontSize: '13px', gridColumn: 'span 2' }}>
                  Bank ID
                  <input
                    value={workerProfile.bankId || ''}
                    onChange={(e) => setWorkerProfile((prev) => prev ? { ...prev, bankId: e.target.value } : prev)}
                    style={{ padding: '8px', borderRadius: '4px', border: '1px solid #ccc', fontSize: '14px' }}
                  />
                </label>
              </div>

              <div className="worker-profile-stats" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px', marginBottom: '16px', backgroundColor: '#f3f4f6', padding: '12px', borderRadius: '6px' }}>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}><strong style={{ fontSize: '12px', color: '#6b7280' }}>Active</strong><span style={{ fontSize: '18px', fontWeight: 'bold' }}>{workerProfile.activeItems}</span></div>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}><strong style={{ fontSize: '12px', color: '#6b7280' }}>Done Today</strong><span style={{ fontSize: '18px', fontWeight: 'bold' }}>{workerProfile.completedToday}</span></div>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}><strong style={{ fontSize: '12px', color: '#6b7280' }}>Productivity</strong><span style={{ fontSize: '18px', fontWeight: 'bold' }}>{workerProfile.productivityScore || 0}%</span></div>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}><strong style={{ fontSize: '12px', color: '#6b7280' }}>Avg Lead</strong><span style={{ fontSize: '18px', fontWeight: 'bold' }}>{workerProfile.averageLeadHours || 0}h</span></div>
              </div>

              <div className="worker-profile-activity">
                <strong>Recent Item Activity</strong>
                <div className="worker-profile-activity-list">
                  {workerProfileActivity.length ? workerProfileActivity.map((entry) => (
                    <div key={entry.itemId} className="worker-profile-activity-row">
                      <strong>{entry.productName}</strong>
                      <span>{entry.orderNumber} • {entry.currentStage}</span>
                      <span>Due {entry.dueDate || 'n/a'} • Last touch {entry.lastWorkedAt ? new Date(entry.lastWorkedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'n/a'}</span>
                    </div>
                  )) : <p className="trend-empty">No recent activity found for this worker.</p>}
                </div>
              </div>

              <div className="action-row" style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '16px' }}>
                <button className="ghost-btn" onClick={() => setWorkerProfile(null)}>Close</button>
                <button className="solid-btn" onClick={() => void saveProfileDetails()} disabled={saving || isShopifyReadOnly}>Save Details</button>
              </div>
            </div>
          </div>
        ) : null}

        {showUserModal ? (
          <div className="modal-overlay" onClick={() => { setShowUserModal(false); resetUserForm(); }}>
            <div className="modal-card" onClick={(event) => event.stopPropagation()}>
              <h3>{editingUserId ? 'Edit Team User' : 'Add Team User'}</h3>
              <label>Name<input value={userForm.name} onChange={(e) => setUserForm((prev) => ({ ...prev, name: e.target.value }))} /></label>
              <label>Phone (optional, 10 digits)<input value={userForm.phone} onChange={(e) => setUserForm((prev) => ({ ...prev, phone: e.target.value.replace(/\D/g, '').slice(0, 10) }))} /></label>
              <label>Email (required if no phone)<input value={userForm.email} onChange={(e) => setUserForm((prev) => ({ ...prev, email: e.target.value }))} /></label>
              <label>Role
                <select value={userForm.role} onChange={(e) => setUserForm((prev) => ({ ...prev, role: e.target.value }))}>
                  {manageableRoles.map((role) => (
                    <option key={role} value={role}>{role}</option>
                  ))}
                </select>
              </label>
              <label>Bank ID<input value={userForm.bankId} onChange={(e) => setUserForm((prev) => ({ ...prev, bankId: e.target.value }))} /></label>
              <label className="checkbox-row"><input type="checkbox" checked={userForm.isActive} onChange={(e) => setUserForm((prev) => ({ ...prev, isActive: e.target.checked }))} />Active</label>
              <div className="action-row">
                <button type="button" className="ghost-btn" onClick={() => { setShowUserModal(false); resetUserForm(); }}>Cancel</button>
                <button type="button" className="solid-btn" onClick={() => void saveUser()} disabled={saving || isShopifyReadOnly}>{editingUserId ? 'Save Changes' : 'Add User'}</button>
              </div>
            </div>
          </div>
        ) : null}
      </main>
    );
  }

  return (
    <main className="page-shell">
      <header className="page-header">
        <BrandMotion />
        <div className="header-actions">
          <div className="user-chip">
            <strong>{currentUser?.name || 'User'}</strong>
            <span>{isAdminView ? 'Admin Interface' : 'Manager Interface'} • {stateId}</span>
          </div>
          {backgroundRefreshing ? <span className="user-chip"><span className="notice-spinner" aria-hidden="true" /> Refreshing data</span> : null}
          <button className="ghost-btn" onClick={() => void logout()} disabled={saving}>Logout</button>
        </div>
      </header>

      <section className="stats-grid">
        <StatCard label="Total Orders" value={payload.stats.totalOrders} tone="accent" />
        <StatCard label="COD Pending" value={payload.stats.codPending} />
        <StatCard label="Prepaid Pending" value={payload.stats.prepaidPending} />
        <StatCard label="In Manufacturing" value={payload.stats.inManufacturing} />
        <StatCard label="Ready to Ship" value={payload.stats.readyToShip} />
        <StatCard label="Low Fabric Alerts" value={payload.stats.lowFabricAlerts} />
      </section>

      {error ? <p className="error-banner">{error}</p> : null}

      {toasts.length > 0 ? (
        <div className="toast-container">
          {toasts.map(toast => (
            <div key={toast.id} className={`floating-notice notice-${toast.type}`}>
              {(syncingOrders || backgroundRefreshing) && toast.type === 'info' ? <span className="notice-spinner" aria-hidden="true" /> : null}
              <span>{toast.message}</span>
              <button className="toast-close" onClick={() => dismissToast(toast.id)}>✕</button>
            </div>
          ))}
        </div>
      ) : null}

      <section className="view-tabs">
        <button className={viewTab === 'workbench' ? 'view-tab-btn active' : 'view-tab-btn'} onClick={() => setViewTab('workbench')}>Workbench</button>
        <button className={viewTab === 'review' ? 'view-tab-btn active' : 'view-tab-btn'} onClick={() => setViewTab('review')}>Inventory Queue {reviewCount > 0 ? `(${reviewCount})` : ''}</button>
        <button className={viewTab === 'inventory' ? 'view-tab-btn active' : 'view-tab-btn'} onClick={() => setViewTab('inventory')}>Inventory</button>
        <button className={viewTab === 'manage' ? 'view-tab-btn active' : 'view-tab-btn'} onClick={() => setViewTab('manage')}>Manage Orders</button>
        {canManageTeamUsers ? (
          <button className={viewTab === 'team' ? 'view-tab-btn active' : 'view-tab-btn'} onClick={() => setViewTab('team')}>Team</button>
        ) : null}
        <button className={viewTab === 'wages' ? 'view-tab-btn active' : 'view-tab-btn'} onClick={() => setViewTab('wages')}>Wages</button>
        <button className={viewTab === 'codes' ? 'view-tab-btn active' : 'view-tab-btn'} onClick={() => setViewTab('codes')}>Codes</button>
        <button className={viewTab === 'reports' ? 'view-tab-btn active' : 'view-tab-btn'} onClick={() => setViewTab('reports')}>Reports</button>
      </section>

      {viewTab === 'workbench' ? (
      <section className={isAdminView ? 'dashboard-grid' : 'dashboard-grid manager-layout'}>
        <aside className="panel list-panel">
          <div className="list-topbar">
            <p className="field-hint">Use payment/status filters below instead of separate COD/Prepaid tabs.</p>
            <input
              className="search-input"
              placeholder="Search order/customer/phone/SKU"
              value={searchDraft}
              onChange={(event) => setSearchDraft(event.target.value)}
              onKeyDown={handleSearchKeyDown}
            />
            <button className="solid-btn" type="button" onClick={commitSearch} disabled={ordersLoading || olderOrdersLoading}>
              Search
            </button>
            <div className="filter-grid">
              <select value={filterPayment} onChange={(e) => setFilterPayment(e.target.value as 'all' | 'cod' | 'prepaid')}>
                <option value="all">All Payments</option>
                <option value="cod">COD</option>
                <option value="prepaid">Prepaid</option>
              </select>
              <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
                <option value="all">All Status</option>
                <option value="pendingConfirmation">pendingConfirmation</option>
                <option value="confirmed">confirmed</option>
                <option value="inManufacturing">inManufacturing</option>
                <option value="readyForShipping">readyForShipping</option>
                <option value="shipped">shipped</option>
                <option value="delivered">delivered</option>
                <option value="cancelled">cancelled</option>
              </select>
              <input
                placeholder="Filter SKU"
                value={filterSku}
                onChange={(e) => setFilterSku(e.target.value)}
              />
              <input type="date" value={filterFrom} onChange={(e) => setFilterFrom(e.target.value)} />
              <input type="date" value={filterTo} onChange={(e) => setFilterTo(e.target.value)} />
            </div>
          </div>

          <div className="order-list">
            {pagedCurrentOrders.map((order) => (
              <button
                key={order.id}
                className={activeOrder?.id === order.id ? 'order-row selected' : 'order-row'}
                onClick={() => setActiveOrderId(order.id)}
              >
                <div className="order-row-title">
                  <span>{order.orderNumber}</span>
                  <span className={`status-pill status-${order.status}`}>{order.status}</span>
                </div>
                <div className="order-row-sub">{order.customer} • {order.paymentType.toUpperCase()} • Rs {order.orderValue}</div>
                <div className="order-row-sub">Due {order.dueDate} • Items {order.items.length}</div>
              </button>
            ))}
            {currentOrders.length > WORKBENCH_ORDER_PAGE_SIZE ? (
              <div className="pagination-row">
                <button className="ghost-btn" onClick={() => setOrderPage((prev) => Math.max(1, prev - 1))} disabled={orderPage <= 1}>Prev</button>
                <span className="page-indicator">Page {Math.min(orderPage, orderPageCount)} / {orderPageCount}</span>
                <button className="ghost-btn" onClick={() => setOrderPage((prev) => Math.min(orderPageCount, prev + 1))} disabled={orderPage >= orderPageCount}>Next</button>
              </div>
            ) : null}
            {!currentOrders.length ? <p className="empty-text">No orders match this view.</p> : null}
          </div>
        </aside>

        <section className="panel detail-panel">
          {!activeOrder ? (
            <div className="empty-text">Select an order to view details.</div>
          ) : (
            <>
              <div className="order-header">
                <div>
                  <h2>
                    {activeOrder.orderNumber} • {' '}
                    {(activeCustomerSummary?.shopifyCustomerUrl || activeOrder.shopifyCustomerUrl) ? (
                      <a
                        className="customer-name-large"
                        href={activeCustomerSummary?.shopifyCustomerUrl || activeOrder.shopifyCustomerUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {activeOrder.customer}
                      </a>
                    ) : activeOrder.customer}
                  </h2>
                  <p>
                    Due {activeOrder.dueDate} • {activeOrder.customerEmail || 'No email'} • {activeOrder.phone || 'No phone'} • {activeOrder.paymentType.toUpperCase()}
                  </p>
                  {activeOrder.status === 'cancelled' && activeOrder.cancelReason ? (
                    <p>Cancel reason: {activeOrder.cancelReason}</p>
                  ) : null}
                </div>
                <div className="action-row">
                  {activeOrder.status === 'pendingConfirmation' || actionStates[`${activeOrder.id}-confirm`] ? (
                    <button className="solid-btn" onClick={() => void runOrderAction(activeOrder.id, 'confirm')} disabled={saving || !!actionStates[`${activeOrder.id}-confirm`] || isShopifyReadOnly}>
                      {actionStates[`${activeOrder.id}-confirm`] === 'processing' ? 'Confirming...' : actionStates[`${activeOrder.id}-confirm`] === 'success' ? '✓ Success' : 'Confirm'}
                    </button>
                  ) : null}
                  {(['inManufacturing', 'readyForShipping'].includes(activeOrder.status) || actionStates[`${activeOrder.id}-ship`]) && !hasPendingInventoryDecision ? (
                    <button className="ghost-btn" onClick={() => void runOrderAction(activeOrder.id, 'ship')} disabled={saving || !!actionStates[`${activeOrder.id}-ship`] || isShopifyReadOnly}>
                      {actionStates[`${activeOrder.id}-ship`] === 'processing' ? 'Processing...' : actionStates[`${activeOrder.id}-ship`] === 'success' ? '✓ Success' : 'Mark Shipped'}
                    </button>
                  ) : null}
                  {activeOrder.status === 'shipped' || actionStates[`${activeOrder.id}-deliver`] ? (
                    <button className="ghost-btn" onClick={() => void runOrderAction(activeOrder.id, 'deliver')} disabled={saving || !!actionStates[`${activeOrder.id}-deliver`] || isShopifyReadOnly}>
                      {actionStates[`${activeOrder.id}-deliver`] === 'processing' ? 'Processing...' : actionStates[`${activeOrder.id}-deliver`] === 'success' ? '✓ Success' : 'Mark Delivered'}
                    </button>
                  ) : null}
                  {isAdminView && (!['cancelled', 'delivered'].includes(activeOrder.status) || actionStates[`${activeOrder.id}-cancel`]) ? (
                    <button className="danger-btn" onClick={() => void runOrderAction(activeOrder.id, 'cancel')} disabled={saving || !!actionStates[`${activeOrder.id}-cancel`] || isShopifyReadOnly}>
                      {actionStates[`${activeOrder.id}-cancel`] === 'processing' ? 'Cancelling...' : actionStates[`${activeOrder.id}-cancel`] === 'success' ? '✓ Cancelled' : 'Cancel'}
                    </button>
                  ) : null}
                  {activeOrder.status === 'cancelled' || actionStates[`${activeOrder.id}-restore`] ? (
                    <button className="ghost-btn" onClick={() => void runOrderAction(activeOrder.id, 'restore')} disabled={saving || !!actionStates[`${activeOrder.id}-restore`] || isShopifyReadOnly}>
                      {actionStates[`${activeOrder.id}-restore`] === 'processing' ? 'Restoring...' : actionStates[`${activeOrder.id}-restore`] === 'success' ? '✓ Restored' : 'Restore (within 2 days)'}
                    </button>
                  ) : null}
                </div>
                {hasPendingInventoryDecision ? (
                  <p className="field-hint">Some items are pending inventory decision, so stage-dependent order actions are locked.</p>
                ) : null}
              </div>

                <div className="notes-grid">
                  <article className="note-card note-card-customer">
                    <div className="note-card-title">Customer Note</div>
                    <p className="note-card-text">{activeOrder.customerNote || activeOrder.orderNotes || 'No customer note provided.'}</p>
                  </article>
                </div>

              <div className="form-grid">
                <label>
                  Address
                  <textarea value={address} onChange={(e) => setAddress(e.target.value)} rows={2} />
                </label>
                <label>
                  Phone
                  <input value={phone} onChange={(e) => setPhone(e.target.value)} />
                </label>
                <label>
                  Pincode
                  <input value={pincode} onChange={(e) => setPincode(e.target.value)} />
                </label>
                <label>
                  Shipping Method
                  <input value={shippingMethod} onChange={(e) => setShippingMethod(e.target.value)} placeholder="Shiprocket / Delhivery / BlueDart" />
                </label>
                <label>
                  AWB Number
                  <input value={awbNumber} onChange={(e) => setAwbNumber(e.target.value)} placeholder="Enter AWB" />
                </label>
              </div>

              <div className="action-row">
                <button className="solid-btn" onClick={() => void saveOrderDetails()} disabled={saving || isShopifyReadOnly}>Save Order Details</button>
                {(activeCustomerSummary?.shopifyCustomerUrl || activeOrder.shopifyCustomerUrl) ? (
                  <a
                    className="ghost-btn"
                    href={activeCustomerSummary?.shopifyCustomerUrl || activeOrder.shopifyCustomerUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    View Customer History
                  </a>
                ) : null}
              </div>

              <section className="history-grid customer-history-metrics compact-history-metrics">
                <div className="mini-row"><strong>Customer Orders</strong><span>{historyLoading && !activeCustomerSummary ? 'Loading...' : activeCustomerSummary?.totalOrders ?? activeOrder.customerOrderCount ?? 'N/A'}</span></div>
              </section>

              <div className="barcode-row">
                <input
                  placeholder="Scan/Paste barcode or item id"
                  value={barcodeSearch}
                  onChange={(e) => setBarcodeSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      onBarcodeJump();
                    }
                  }}
                />
                <button className="ghost-btn" onClick={onBarcodeJump} disabled={saving}>Jump to Item</button>
              </div>

              <section className="history-grid">
                <div className="mini-row"><strong>Total Products</strong><span>{activeOrder.items.length}</span></div>
                <div className="mini-row"><strong>Completed Products</strong><span>{activeOrder.items.filter((entry) => ['shipped', 'delivered'].includes(entry.currentStage)).length}</span></div>
                <div className="mini-row"><strong>Rework Products</strong><span>{activeOrder.items.filter((entry) => ['readyForRework', 'inRework', 'rework'].includes(entry.currentStage)).length}</span></div>
                <div className="mini-row"><strong>Ready to Ship</strong><span>{activeOrder.items.filter((entry) => entry.currentStage === 'readyForShipping').length}</span></div>
              </section>

              <h3 className="section-title">Order Items</h3>
              <div className="items-grid">
                {activeOrder.items.map((item) => {
                  const stageForAssignment = itemStageDraft[item.id] || item.currentStage;
                  const inventoryDecisionPending = typeof item.inventoryUsed !== 'boolean';
                  const orderStatusLockedForAssignment = ['pendingConfirmation', 'cancelled', 'delivered'].includes(activeOrder.status);
                  const workerSelectionDisabled = inventoryDecisionPending || orderStatusLockedForAssignment || !ACTIVE_ASSIGNMENT_STAGES.has(stageForAssignment);

                  return (
                  <article key={item.id} className={focusedItemId === item.id ? 'item-card highlighted' : 'item-card'}>
                    {item.productImage ? (
                      <a className="item-image-wrap" href={item.productImage} target="_blank" rel="noreferrer" aria-label={`Open ${item.productName} image in a new tab`}>
                        <Image src={shopifyThumb(item.productImage, 400)} alt={item.productName} className="item-image" width={760} height={760} sizes="(max-width: 860px) 100vw, 180px" unoptimized />
                        <span className="item-image-hint">Open full image</span>
                      </a>
                    ) : null}
                    <div className="item-topline">
                      <strong>{item.productName}</strong>
                      <span className={`status-pill status-${item.currentStage}`}>{item.currentStage}</span>
                    </div>
                    <p className="item-meta">SKU {item.sku} • Size {item.size} • Qty {item.quantity} • Barcode {item.barcode}</p>
                    <p className="item-meta">Worker {item.assignedWorkerName || 'Unassigned'} • Inventory {item.inventoryUsed ? `Used${item.inventoryQuantityUsed ? ` (${item.inventoryQuantityUsed})` : ''} (${item.inventorySource || 'n/a'})` : 'Not used'}</p>
                    {(item.customerNote || item.adminNote) ? (
                      <div className="item-notes-grid">
                        <div className="item-note-chip">
                          <span>Customer Note</span>
                          <p>{item.customerNote || 'No customer note.'}</p>
                        </div>
                        <div className="item-note-chip">
                          <span>Manager / Admin Note</span>
                          <p>{item.adminNote || 'No manager note.'}</p>
                        </div>
                      </div>
                    ) : null}

                    <div className="item-history">
                      <strong>Product Status History</strong>
                      {(item.stageTimeline || [])
                        .slice().sort((a, b) => {
                        const as = new Date(a.completedAt || a.startedAt || 0).getTime();
                        const bs = new Date(b.completedAt || b.startedAt || 0).getTime();
                        return as - bs;
                      }).map((entry, index) => (
                        <div key={`${item.id}-${entry.stage}-${index}`} className="item-history-row">
                          <span className="item-history-stage">{entry.stage}</span>
                          <span className="item-history-time">{formatTimelineEntry(entry)}</span>
                          <span className="item-history-separator" style={{ margin: '0 6px', color: '#9ca3af' }}> - </span>
                          <span className="item-history-actor">{formatTimelineActorLabel(entry, { assignedWorkerId: item.assignedWorkerId, assignedWorkerName: item.assignedWorkerName })}</span>
                        </div>
                      ))}
                    </div>

                    <div className={canAssignWorkers ? 'item-form-grid' : 'item-form-grid manager-grid'}>
                      <label>
                        Size
                        <input
                          value={itemSizeDraft[item.id] ?? item.size}
                          onChange={(e) => setItemSizeDraft((prev) => ({ ...prev, [item.id]: e.target.value }))}
                        />
                      </label>
                      <label>
                        Stage
                        <select
                          value={itemStageDraft[item.id] || item.currentStage}
                          onChange={(e) => {
                            const next = e.target.value;
                            setItemStageDraft((prev) => ({ ...prev, [item.id]: next }));
                            if (!ACTIVE_ASSIGNMENT_STAGES.has(next)) {
                              setItemWorkerDraft((prev) => ({ ...prev, [item.id]: '' }));
                            }
                          }}
                          disabled={inventoryDecisionPending}
                        >
                          {stageOptions.map((stage) => (
                            <option key={stage} value={stage}>{stage}</option>
                          ))}
                        </select>
                        {inventoryDecisionPending ? (
                          <span className="field-hint">Decide inventory first before changing stage.</span>
                        ) : null}
                      </label>
                      {canAssignWorkers ? (
                        <label>
                          Worker
                          <select
                            value={itemWorkerDraft[item.id] || ''}
                            onChange={(e) => setItemWorkerDraft((prev) => ({ ...prev, [item.id]: e.target.value }))}
                            disabled={workerSelectionDisabled}
                          >
                            <option value="">Unassigned</option>
                            {payload.workers.filter((worker) => {
                              const allowedRoles = ASSIGNABLE_ROLE_BY_STAGE[stageForAssignment] || [];
                              return !allowedRoles.length || allowedRoles.includes(worker.role);
                            }).map((worker) => (
                              <option key={worker.id} value={worker.id}>{worker.name} ({worker.role})</option>
                            ))}
                          </select>
                          {inventoryDecisionPending ? (
                            <span className="field-hint">Decide inventory first before assigning worker.</span>
                          ) : null}
                          {!inventoryDecisionPending && !ACTIVE_ASSIGNMENT_STAGES.has(stageForAssignment) ? (
                            <span className="field-hint">Worker assignment is allowed only in active in-stages.</span>
                          ) : null}
                          {orderStatusLockedForAssignment ? (
                            <span className="field-hint">Assignment is locked for {activeOrder.status} orders.</span>
                          ) : null}
                        </label>
                      ) : null}
                      <label>
                        Item Notes
                        <textarea
                          value={itemNoteDraft[item.id] || ''}
                          onChange={(e) => setItemNoteDraft((prev) => ({ ...prev, [item.id]: e.target.value }))}
                          rows={2}
                        />
                      </label>
                    </div>

                    <div className="action-row">
                      <button
                        className="ghost-btn"
                        onClick={() => void saveItemNote(item)}
                        disabled={!!savingItemNoteIds[item.id] || isShopifyReadOnly}
                      >
                        {savingItemNoteIds[item.id] ? 'Saving Note...' : 'Save Note'}
                      </button>
                      <button className="solid-btn" onClick={() => void saveItem(item)} disabled={saving || !!actionStates[`save-item-${item.id}`] || isShopifyReadOnly}>
                        {actionStates[`save-item-${item.id}`] === 'processing' ? 'Saving...' : actionStates[`save-item-${item.id}`] === 'success' ? '✓ Saved' : 'Save Item'}
                      </button>
                    </div>
                  </article>
                );})}
              </div>

            </>
          )}
        </section>

        {isAdminView ? (
          <aside className="panel insights-panel">
            <h3>Manufacturing Workflow Load</h3>
            <div className="stack-list">
              <div className="mini-row"><strong>Cutting</strong><span>{payload.allOrders.flatMap((o) => o.items).filter((i) => workflowBuckets.cutting.includes(i.currentStage)).length}</span></div>
              <div className="mini-row"><strong>Stitching</strong><span>{payload.allOrders.flatMap((o) => o.items).filter((i) => workflowBuckets.stitching.includes(i.currentStage)).length}</span></div>
              <div className="mini-row"><strong>QC</strong><span>{payload.allOrders.flatMap((o) => o.items).filter((i) => workflowBuckets.qc.includes(i.currentStage)).length}</span></div>
              <div className="mini-row"><strong>Packing</strong><span>{payload.allOrders.flatMap((o) => o.items).filter((i) => workflowBuckets.packing.includes(i.currentStage)).length}</span></div>
            </div>

            <h3>Fabric Alerts</h3>
            <div className="stack-list">
              {payload.fabricInventory.map((fabric) => (
                <div key={fabric.id} className="mini-row">
                  <strong>{fabric.fabricName}</strong>
                  <span>Code {fabric.code} • Left {fabric.amountLeft} m</span>
                </div>
              ))}
            </div>

            <h3>Ready Inventory</h3>
            <div className="stack-list">
              {payload.readyInventory.slice(0, 8).map((inv) => (
                <div key={inv.id} className="mini-row">
                  <strong>{inv.sku}</strong>
                  <span>{inv.size} • qty {inv.quantity} • {inv.source}</span>
                </div>
              ))}
            </div>

            <h3>Worker Productivity</h3>
            <div className="stack-list">
              {payload.workers.map((worker) => (
                <div key={worker.id} className="mini-row">
                  <strong>{worker.name}</strong>
                  <span>{worker.role} • active {worker.activeItems} • done {worker.completedToday}</span>
                </div>
              ))}
            </div>

            <h3>Analytics</h3>
            <div className="stack-list">
              <div className="mini-row">
                <strong>Fast Moving Products</strong>
                <span>{analytics?.fastMoving.map((entry) => `${entry.name} (${entry.count})`).join(', ') || 'No data'}</span>
              </div>
              <div className="mini-row">
                <strong>Slow Moving Products</strong>
                <span>{analytics?.slowMoving.map((entry) => `${entry.name} (${entry.count})`).join(', ') || 'No data'}</span>
              </div>
              <div className="mini-row">
                <strong>QC Rejection Rate</strong>
                <span>{analytics?.qcRejectionRate ?? 0}%</span>
              </div>
            </div>

            <h3>Reports Snapshot</h3>
            <div className="stack-list">
              <div className="mini-row"><strong>Daily Orders</strong><span>{payload.allOrders.filter((order) => order.createdAt && new Date(new Date(order.createdAt).getTime() + 19800000).toISOString().slice(0, 10) === new Date(Date.now() + 19800000).toISOString().slice(0, 10)).length}</span></div>
              <div className="mini-row"><strong>Production Active</strong><span>{payload.allOrders.flatMap((order) => order.items).filter((item) => !['delivered', 'cancelled'].includes(item.currentStage)).length}</span></div>
              <div className="mini-row"><strong>Inventory Low Count</strong><span>{payload.fabricInventory.filter((f) => f.amountLeft <= 5).length}</span></div>
            </div>
          </aside>
        ) : null}
      </section>
      ) : null}

      {viewTab === 'manage' ? (
        <section className="panel manage-panel">
          <div className="shopify-section-head">
            <h3>Shipment</h3>
            <div className="action-row">
              <button className={manageStatusFilter === 'partiallyReady' ? 'tab-btn active' : 'tab-btn'} onClick={() => setManageStatusFilter('partiallyReady')}>Partially Ready</button>
              <button className={manageStatusFilter === 'readyForShipping' ? 'tab-btn active' : 'tab-btn'} onClick={() => setManageStatusFilter('readyForShipping')}>Ready for Shipment</button>
              <button className={manageStatusFilter === 'all' ? 'tab-btn active' : 'tab-btn'} onClick={() => setManageStatusFilter('all')}>All</button>
              <button
                className="solid-btn secondary-btn"
                onClick={() => exportToXlsx()}
                disabled={!selectedManageOrderCount}
                style={{ marginRight: 8 }}
              >
                Export XLSX
              </button>
              <button className="solid-btn" onClick={() => void bulkMarkShipped()} disabled={saving || isBulkShipDisabled}>Bulk Mark Shipped ({selectedManageOrderCount})</button>
            </div>
          </div>
          <div className="control-row">
            <input
              className="search-input"
              placeholder="Search order/customer/SKU/barcode"
              value={manageSearchDraft}
              onChange={(event) => {
                setManageSearchDraft(event.target.value);
                setManagePages((prev) => ({ ...prev, [manageStatusFilter]: 1 }));
                setManagePageDrafts((prev) => ({ ...prev, [manageStatusFilter]: '1' }));
              }}
            />
            <input
              type="date"
              value={manageFrom}
              onChange={(event) => {
                setManageFrom(event.target.value);
                setManagePages((prev) => ({ ...prev, [manageStatusFilter]: 1 }));
                setManagePageDrafts((prev) => ({ ...prev, [manageStatusFilter]: '1' }));
              }}
            />
            <input
              type="date"
              value={manageTo}
              onChange={(event) => {
                setManageTo(event.target.value);
                setManagePages((prev) => ({ ...prev, [manageStatusFilter]: 1 }));
                setManagePageDrafts((prev) => ({ ...prev, [manageStatusFilter]: '1' }));
              }}
            />
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
            <span style={{ fontSize: 13, opacity: 0.8 }}>
              {pagedManageOrders.filter(o => selectedManageOrders[o.id]).length} of {pagedManageOrders.length} orders selected on this page
            </span>
          </div>
          <div className="shopify-table-wrap">
            <table className="shopify-table">
              <thead>
                <tr>
                  <th>
                    {pagedManageOrders.length ? (
                      <input
                        type="checkbox"
                        aria-label="Select all orders"
                        title="Select all"
                        checked={pagedManageOrders.every((order) => !!selectedManageOrders[order.id])}
                        ref={(el) => {
                          if (!el) return;
                          const total = pagedManageOrders.length;
                          const selected = pagedManageOrders.filter((order) => !!selectedManageOrders[order.id]).length;
                          el.indeterminate = selected > 0 && selected < total;
                        }}
                        onChange={toggleAllManageOrders}
                      />
                    ) : null}
                  </th>
                  <th>Order</th>
                  <th>Customer</th>
                  <th>Items Ready</th>
                  <th>Total</th>
                  <th>Payment</th>
                  <th>Fulfillment</th>
                  <th>Date</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
            {pagedManageOrders.length ? pagedManageOrders.map((order) => {
              const summary = getShipmentSummary(order);
              const selectable = summary.hasSelectableRows;
              const statusLabel = manageStatusFilter === 'partiallyReady'
                ? summary.readyItemSummary
                : summary.shipmentStatus === 'partiallyReady'
                ? 'Partially Ready'
                : summary.shipmentStatus === 'readyForShipping'
                  ? 'readyForShipping'
                  : summary.shipmentStatus;
              return (
                <tr key={order.id}>
                  <td>
                    <input
                      type="checkbox"
                      checked={!!selectedManageOrders[order.id]}
                      onChange={(event) => handleToggleManageOrder(order, event.target.checked)}
                    />
                  </td>
                  <td>
                    <Link
                      className="link-btn"
                      href={`/dashboard/orders/${encodeURIComponent(order.id)}`}
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        openOrderDetails(order.id);
                      }}
                    >
                      {order.orderNumber}
                    </Link>
                    <BulkStatusIndicator status={bulkStatuses[order.id]?.status} error={bulkStatuses[order.id]?.error} />
                  </td>
                  <td>{order.customer}</td>
                  <td>{summary.itemsReadyLabel}</td>
                  <td><strong>Rs {Number(order.orderValue || 0).toLocaleString('en-IN')}</strong></td>
                  <td><span className={`status-pill ${order.paymentType === 'cod' ? 'status-cod' : 'status-prepaid'}`}>{order.paymentType.toUpperCase()}</span></td>
                  <td><span className="status-pill status-confirmed">{order.fulfillmentStatus || 'unfulfilled'}</span></td>
                  <td>{formatShopifyDateTime(order.createdAt)}</td>
                  <td><span className={`status-pill ${summary.shipmentStatus === 'shipped' ? 'status-shipped' : summary.shipmentStatus === 'readyForShipping' ? 'status-readyForShipping' : 'status-confirmed'}`}>{statusLabel}</span></td>
                </tr>
              );
            }) : <tr><td colSpan={9}><p className="empty-text">No orders match these filters.</p></td></tr>}
              </tbody>
            </table>
          </div>
          {manageOrders.length > SHIPMENT_PAGE_SIZE ? (
            <div className="pager-row">
              <button
                className="ghost-btn"
                onClick={() => setManagePages((prev) => ({ ...prev, [manageStatusFilter]: Math.max(1, activeManagePage - 1) }))}
                disabled={activeManagePage <= 1}
              >
                Previous
              </button>
              <span>Page {activeManagePage} / {managePageCount} • {manageOrders.length.toLocaleString('en-IN')} orders</span>
              <div className="page-jump">
                <input
                  aria-label="Go to shipment page"
                  type="number"
                  min={1}
                  max={managePageCount}
                  value={managePageDrafts[manageStatusFilter] || '1'}
                  onChange={(event) => setManagePageDrafts((prev) => ({ ...prev, [manageStatusFilter]: event.target.value }))}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') goToManagePage();
                  }}
                />
                <button className="ghost-btn" onClick={goToManagePage}>Go</button>
              </div>
              <button
                className="ghost-btn"
                onClick={() => setManagePages((prev) => ({ ...prev, [manageStatusFilter]: Math.min(managePageCount, activeManagePage + 1) }))}
                disabled={activeManagePage >= managePageCount}
              >
                Next
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {viewTab === 'review' ? (
        <section className="panel review-panel">
          <div className="review-filter-row">
            <button className={reviewFilter === 'queue' ? 'tab-btn active' : 'tab-btn'} onClick={() => setReviewFilter('queue')}>To Review</button>
            <button className={reviewFilter === 'all' ? 'tab-btn active' : 'tab-btn'} onClick={() => setReviewFilter('all')}>All</button>
            <button className={reviewFilter === 'cod' ? 'tab-btn active' : 'tab-btn'} onClick={() => setReviewFilter('cod')}>COD</button>
            <button className={reviewFilter === 'prepaid' ? 'tab-btn active' : 'tab-btn'} onClick={() => setReviewFilter('prepaid')}>Prepaid</button>
            <button className={reviewFilter === 'inventory' ? 'tab-btn active' : 'tab-btn'} onClick={() => setReviewFilter('inventory')}>In Inventory</button>
            <button className={reviewFilter === 'not-inventory' ? 'tab-btn active' : 'tab-btn'} onClick={() => setReviewFilter('not-inventory')}>Not In Inventory</button>
          </div>
            <div className="control-row">
              <input
                className="search-input"
                placeholder="Search order/customer/SKU/barcode"
                value={reviewSearch}
                onChange={(event) => {
                  setReviewSearch(event.target.value);
                  setReviewPage(1);
                }}
              />
            </div>
          <div className="review-grid">
              {reviewPageItems.length ? reviewPageItems.map((item) => (
              <article key={item.id} className="review-card" onClick={() => { setViewTab('workbench'); setActiveOrderId(item.reviewOrderId); setFocusedItemId(item.id); }}>
                <div className="review-card-top">
                  <strong>{item.reviewOrderNumber}</strong>
                  <span className={`status-pill status-${item.reviewStatus}`}>{item.reviewPaymentType.toUpperCase()}</span>
                </div>
                {item.productImage ? <Image src={shopifyThumb(item.productImage, 720)} alt={item.productName} className="review-thumb" width={720} height={420} sizes="(max-width: 860px) 100vw, 50vw" unoptimized /> : null}
                <p>{item.reviewCustomer}</p>
                <p>{item.productName} • {displayDualSku(item.sku)} • Qty {item.quantity} • {item.currentStage}</p>
                <p>Decision: {item.reviewInventoryReviewed ? (item.inventoryUsed ? `In Inventory${item.inventoryQuantityUsed ? ` (${item.inventoryQuantityUsed})` : ''}` : 'Not In Inventory') : 'Pending'}</p>
                <div className="action-row">
                  <button className="ghost-btn" onClick={(e) => { e.stopPropagation(); void decideInventory(item, true); }} disabled={saving || isShopifyReadOnly}>In Inventory</button>
                  <button className="ghost-btn" onClick={(e) => { e.stopPropagation(); void decideInventory(item, false); }} disabled={saving || isShopifyReadOnly}>Not In Inventory</button>
                </div>
              </article>
            )) : <p className="empty-text">No review items found.</p>}
          </div>
            <div className="pager-row">
              <button className="ghost-btn" onClick={() => setReviewPage((prev) => Math.max(1, prev - 1))} disabled={reviewPage <= 1}>Previous</button>
              <span>Page {Math.min(reviewPage, reviewPageCount)} / {reviewPageCount}</span>
              <button className="ghost-btn" onClick={() => setReviewPage((prev) => Math.min(reviewPageCount, prev + 1))} disabled={reviewPage >= reviewPageCount}>Next</button>
            </div>
        </section>
      ) : null}

      {viewTab === 'inventory' ? (
        <section className="inventory-layout">
          <article className="panel inventory-panel">
            <h3>Fabric Inventory</h3>
            <div className="stack-list">
              {payload.fabricInventory.map((fabric) => (
                <div key={fabric.id} className={`mini-row clickable fabric-${fabricHealth(fabric)}`} onClick={() => setViewTab('reports')}>
                  <strong>{fabric.fabricName}</strong>
                  <span>Code {fabric.code} • Left {fabric.amountLeft} m</span>
                </div>
              ))}
            </div>
          </article>
        </section>
      ) : null}

      {viewTab === 'team' && canManageTeamUsers ? (
        <section className="panel team-panel">
          <div className="team-header">
            <h3>Team Management</h3>
            <div className="action-row">
              <button type="button" className="ghost-btn" onClick={downloadWorkerTrendCsv} disabled={saving}>Download Worker Trends</button>
              <button type="button" className="solid-btn" onClick={openCreateUser} disabled={!manageableRoles.length || isShopifyReadOnly}>Add User</button>
            </div>
          </div>
            <div className="control-row two-col">
              <input
                className="search-input"
                placeholder="Search name, phone, email, employee id"
                value={teamSearch}
                onChange={(event) => {
                  setTeamSearch(event.target.value);
                  setTeamPage(1);
                }}
              />
              <select
                value={teamRoleFilter}
                onChange={(event) => {
                  setTeamRoleFilter(event.target.value);
                  setTeamPage(1);
                }}
              >
                <option value="all">All Roles</option>
                <option value="manager">manager</option>
                <option value="cutting">cutting</option>
                <option value="tailor">tailor</option>
                <option value="qc">qc</option>
                <option value="packing">packing</option>
              </select>
            </div>
          {teamLoading ? <p className="empty-text">Loading team...</p> : null}
          <div className="team-grid">
              {pagedTeamUsers.length ? pagedTeamUsers.map((member) => (
              <article key={member.id} className="team-card">
                <div className="team-top">
                  <strong>{member.name}</strong>
                  <span className="status-pill status-confirmed team-role-pill">{member.role}</span>
                </div>
                <p>{member.phone || 'No phone'} • {member.email || 'No email'}</p>
                <p>Employee ID: {member.employeeId || 'N/A'} • Bank ID: {member.bankId || 'N/A'}</p>
                <p>Active {member.activeItems} • Completed today {member.completedToday}</p>
                <p>
                  Productivity {member.productivityScore || 0}% • Avg lead {member.averageLeadHours || 0}h
                </p>
                <div className="action-row">
                  <button type="button" className="ghost-btn" onClick={() => openWorkerProfile(member)} disabled={saving}>Profile</button>
                    <button type="button" className="ghost-btn" onClick={() => openEditUser(member)} disabled={saving || isShopifyReadOnly}>Edit</button>
                    <button type="button" className="danger-btn" onClick={() => void removeUser(member.id)} disabled={saving || isShopifyReadOnly}>Remove</button>
                </div>
              </article>
              )) : <p className="empty-text">No team users found.</p>}
          </div>
            <div className="pager-row">
              <button className="ghost-btn" onClick={() => setTeamPage((prev) => Math.max(1, prev - 1))} disabled={teamPage <= 1}>Previous</button>
              <span>Page {Math.min(teamPage, teamPageCount)} / {teamPageCount}</span>
              <button className="ghost-btn" onClick={() => setTeamPage((prev) => Math.min(teamPageCount, prev + 1))} disabled={teamPage >= teamPageCount}>Next</button>
            </div>
        </section>
      ) : null}

      {viewTab === 'reports' ? (
        <section className="reports-layout">
          <article className="panel reports-panel">
            <h3>Order Status Overview</h3>
            <div className="report-cards">
              <button className="report-chip" onClick={() => openStatusWorkbench('pendingConfirmation')}>Pending Confirmation: {payload.stats.codPending + payload.stats.prepaidPending}</button>
              <button className="report-chip" onClick={() => openStatusWorkbench('confirmed')}>Confirmed: {payload.allOrders.filter((o) => o.status === 'confirmed').length}</button>
              <button className="report-chip" onClick={() => openStatusWorkbench('inManufacturing')}>In Manufacturing: {payload.stats.inManufacturing}</button>
              <button className="report-chip" onClick={() => openStatusWorkbench('readyForShipping')}>Ready to Ship: {payload.stats.readyToShip}</button>
              <button className="report-chip" onClick={() => openStatusWorkbench('shipped')}>Shipped: {payload.stats.shipped}</button>
              <button className="report-chip" onClick={() => openStatusWorkbench('delivered')}>Delivered: {payload.stats.delivered}</button>
            </div>
          </article>
          <article className="panel reports-panel">
            <h3>Demand & Quality Insights</h3>
            <div className="stack-list">
              <div className="mini-row"><strong>Fast Moving</strong><span>{analytics?.fastMoving.map((entry) => `${entry.name} (${entry.count})`).join(', ') || 'No data'}</span></div>
              <div className="mini-row"><strong>Slow Moving</strong><span>{analytics?.slowMoving.map((entry) => `${entry.name} (${entry.count})`).join(', ') || 'No data'}</span></div>
              <div className="mini-row"><strong>QC Rejection Rate</strong><span>{analytics?.qcRejectionRate ?? 0}%</span></div>
              <div className="mini-row"><strong>Avg Orders / Day (30d)</strong><span>{analytics?.avgPerDay ?? 0}</span></div>
              <div className="mini-row"><strong>Avg Orders / Week (30d basis)</strong><span>{analytics?.avgPerWeek ?? 0}</span></div>
              <div className="mini-row"><strong>Orders This Week</strong><span>{analytics?.weekOrders ?? 0}</span></div>
              <div className="mini-row"><strong>Orders This Month</strong><span>{analytics?.avgPerMonth ?? 0}</span></div>
              <div className="mini-row"><strong>Delayed Orders</strong><span>{payload.stats.delayedOrders}</span></div>
              <div className="mini-row"><strong>Low Fabric Alerts</strong><span>{payload.stats.lowFabricAlerts}</span></div>
            </div>
          </article>
          <article className="panel reports-panel">
            <h3>Worker Productivity</h3>
            <div className="worker-productivity-grid">
              {payload.workers.map((worker) => (
                <div key={worker.id} className="mini-row worker-productivity-card clickable" onClick={() => { setViewTab('team'); setTeamSearch(worker.name); }}>
                  <strong>{worker.name}</strong>
                  <span>{worker.role} • active {worker.activeItems} • done {worker.completedToday} • productivity {worker.productivityScore || 0}%</span>
                  <span>Earnings today Rs {worker.earningsToday || 0} • week Rs {worker.earningsWeek || 0} • month Rs {worker.earningsMonth || 0}</span>
                  {renderWorkerTrend(worker.dailySeries)}
                  <button className="ghost-btn" onClick={(event) => { event.stopPropagation(); openWorkerProfile(worker); }}>Open Profile</button>
                </div>
              ))}
            </div>
          </article>
        </section>
      ) : null}

      {viewTab === 'wages' ? (
        <section className="panel wages-panel">
          <div className="shopify-section-head">
            <h3>Wages</h3>
            <div className="action-row">
              <input
                className="search-input"
                placeholder="Search worker name, phone, email, employee id, bank id, role"
                value={wagesSearch}
                onChange={(event) => setWagesSearch(event.target.value)}
              />
              <select value={wagesDatePreset} onChange={(event) => setWagesDatePreset(event.target.value as OrderDatePreset)}>
                <option value="today">Today</option>
                <option value="yesterday">Yesterday</option>
                <option value="week">Last week</option>
                <option value="month">This month</option>
                <option value="rollingTwoMonths">Previous + current month</option>
                <option value="custom">Custom range</option>
              </select>
              {wagesDatePreset === 'custom' ? (
                <>
                  <label className="date-field">
                    <span>From</span>
                    <input type="date" value={wagesFrom} onChange={(event) => setWagesFrom(event.target.value)} />
                  </label>
                  <label className="date-field">
                    <span>To</span>
                    <input type="date" value={wagesTo} onChange={(event) => setWagesTo(event.target.value)} />
                  </label>
                </>
              ) : null}
            </div>
          </div>
                <div className="wages-grid">
                  {pagedWagesRows.length ? pagedWagesRows.map((worker) => (
                    <article key={worker.id} className="wages-card">
                      <div className="wages-card-head">
                        <div>
                          <Link className="link-btn wages-worker-link" href={`/dashboard/workers/${encodeURIComponent(String(worker.id))}`} onClick={(e) => { e.preventDefault(); openWorkerDetails(worker); }}>
                            {worker.name || 'Unnamed worker'}
                          </Link>
                          <p>{worker.role || 'worker'} • {worker.phone || 'No phone'} • {worker.email || 'No email'}</p>
                        </div>
                        <span className="status-pill status-confirmed">{worker.role || 'worker'}</span>
                      </div>
                      <div className="wages-metric-grid">
                        <div className="wages-metric"><span>Employee / Bank</span><strong>{worker.employeeId || 'N/A'} / {worker.bankId || 'N/A'}</strong></div>
                        <div className="wages-metric"><span>Completed</span><strong>{worker.completedInRange}</strong></div>
                        <div className="wages-metric"><span>Earnings</span><strong>Rs {worker.earningsInRange.toLocaleString('en-IN')}</strong></div>
                        <div className="wages-metric wages-assignment"><span>Current Assignment</span><strong>{worker.activeAssignment}</strong></div>
                      </div>
                    </article>
                  )) : <div className="empty-text">No workers match these filters.</div>}
                </div>
                {wagesRows.length > 10 ? (
            <div className="pager-row">
              <button className="ghost-btn" onClick={() => setWagesPage((prev) => Math.max(1, prev - 1))} disabled={wagesPage <= 1}>Previous</button>
              <span>Page {Math.min(wagesPage, wagesPageCount)} / {wagesPageCount} • {wagesRows.length.toLocaleString('en-IN')} workers</span>
              <div className="page-jump">
                <input
                  aria-label="Go to wages page"
                  type="number"
                  min={1}
                  max={wagesPageCount}
                  value={wagesPageDraft}
                  onChange={(event) => setWagesPageDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      const target = Math.max(1, Math.min(wagesPageCount, Number(wagesPageDraft) || 1));
                      setWagesPage(target);
                      setWagesPageDraft(String(target));
                    }
                  }}
                />
                <button className="ghost-btn" onClick={() => {
                  const target = Math.max(1, Math.min(wagesPageCount, Number(wagesPageDraft) || 1));
                  setWagesPage(target);
                  setWagesPageDraft(String(target));
                }}>Go</button>
              </div>
              <button className="ghost-btn" onClick={() => setWagesPage((prev) => Math.min(wagesPageCount, prev + 1))} disabled={wagesPage >= wagesPageCount}>Next</button>
            </div>
          ) : null}
        </section>
      ) : null}

      {viewTab === 'codes' ? (
        <section className="panel codes-panel">
          <div className="codes-topbar">
            <h3>Code Export</h3>
            <div className="action-row">
              <select value={codeMode} onChange={(event) => setCodeMode(event.target.value as 'barcode' | 'qr')}>
                <option value="barcode">Barcode (CODE128)</option>
                <option value="qr">QR</option>
              </select>
              <select value={codeFilterPreset} onChange={(event) => setCodeFilterPreset(event.target.value as CodeFilterPreset)}>
                <option value="all">All Orders</option>
                <option value="recent">Recently Generated</option>
                <option value="not-manufacturing">Not In Manufacturing</option>
                <option value="today">Today</option>
                <option value="yesterday">Yesterday</option>
                <option value="week">Last 7 Days</option>
              </select>
              <input
                className="search-input codes-search"
                placeholder="Search order, SKU, product, barcode"
                value={codeSearch}
                onChange={(event) => setCodeSearch(event.target.value)}
              />
              <button className="ghost-btn" onClick={toggleAllCodes}>
                {filteredCodeRows.length && filteredCodeRows.every((row) => selectedCodes[row.id]) ? 'Clear Filtered' : 'Select Filtered'}
              </button>
              <button className="solid-btn" onClick={() => void exportCodesPdf()} disabled={exportingCodes}>
                {exportingCodes ? (exportProgressLabel || 'Exporting...') : `Export PDF (${selectedCodeRows.length || filteredCodeRows.length})`}
              </button>
            </div>
          </div>

          <p className="codes-meta">
            Showing {pagedCodeRows.length} of {filteredCodeRows.length} rows. Selected {selectedCodeRows.length}.
          </p>

          {codeFilterPreset === 'recent' && !recentGeneratedCodeIds.length ? (
            <p className="field-hint">No recent generated items yet. Generate them from Manufacturing first.</p>
          ) : null}

          <div className="codes-grid">
            {pagedCodeRows.length ? pagedCodeRows.map((row) => (
              <button type="button" key={row.id} className={selectedCodes[row.id] ? 'code-row selected' : 'code-row'} onClick={() => toggleCode(row.id)}>
                <div className="code-row-body">
                  <div className="code-row-copy">
                    <strong>{row.label}</strong>
                    <p>Order {row.orderNumber} • {row.orderStatus}</p>
                    <p>SKU {displayDualSku(row.sku)} • Size {row.size} • Qty {row.quantity} • {row.inventoryTag}</p>
                    <p>Barcode {row.value}</p>
                  </div>
                </div>
              </button>
            )) : <p className="empty-text">No rows match this filter.</p>}
          </div>

          <div className="pager-row">
            <button className="ghost-btn" onClick={() => setCodePage((prev) => Math.max(1, prev - 1))} disabled={codePage <= 1}>Previous</button>
            <span>Page {Math.min(codePage, codePageCount)} / {codePageCount}</span>
            <button className="ghost-btn" onClick={() => setCodePage((prev) => Math.min(codePageCount, prev + 1))} disabled={codePage >= codePageCount}>Next</button>
          </div>
        </section>
      ) : null}

      {workerProfile ? (
        <div className="modal-overlay" onClick={() => setWorkerProfile(null)}>
          <div className="modal-card worker-profile-modal" onClick={(event) => event.stopPropagation()} style={{ maxWidth: '640px', width: '90%' }}>
            <h3>Worker Profile & Settings</h3>
            
            <div className="worker-profile-edit-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '16px' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontWeight: 'bold', fontSize: '13px' }}>
                Name
                <input 
                  value={editingProfileName} 
                  onChange={(e) => setEditingProfileName(e.target.value)} 
                  style={{ padding: '8px', borderRadius: '4px', border: '1px solid #ccc', fontSize: '14px' }}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontWeight: 'bold', fontSize: '13px' }}>
                Role
                <select 
                  value={editingProfileRole} 
                  onChange={(e) => setEditingProfileRole(e.target.value as UserRole)}
                  style={{ padding: '8px', borderRadius: '4px', border: '1px solid #ccc', fontSize: '14px', height: '37px' }}
                >
                  {manageableRoles.map((role) => (
                    <option key={role} value={role}>{role}</option>
                  ))}
                </select>
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontWeight: 'bold', fontSize: '13px' }}>
                Phone (optional)
                <input 
                  value={editingProfilePhone} 
                  onChange={(e) => setEditingProfilePhone(e.target.value.replace(/\D/g, '').slice(0, 10))} 
                  placeholder="10-digit number"
                  style={{ padding: '8px', borderRadius: '4px', border: '1px solid #ccc', fontSize: '14px' }}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontWeight: 'bold', fontSize: '13px' }}>
                Email (optional if phone entered)
                <input 
                  value={editingProfileEmail} 
                  onChange={(e) => setEditingProfileEmail(e.target.value)} 
                  style={{ padding: '8px', borderRadius: '4px', border: '1px solid #ccc', fontSize: '14px' }}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontWeight: 'bold', fontSize: '13px', gridColumn: 'span 2' }}>
                Employee ID
                <input 
                  value={editingProfileEmpId} 
                  onChange={(e) => setEditingProfileEmpId(e.target.value)} 
                  style={{ padding: '8px', borderRadius: '4px', border: '1px solid #ccc', fontSize: '14px' }}
                />
              </label>
            </div>

            <div className="worker-profile-stats" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px', marginBottom: '16px', backgroundColor: '#f3f4f6', padding: '12px', borderRadius: '6px' }}>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}><strong style={{ fontSize: '12px', color: '#6b7280' }}>Active</strong><span style={{ fontSize: '18px', fontWeight: 'bold' }}>{workerProfile.activeItems}</span></div>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}><strong style={{ fontSize: '12px', color: '#6b7280' }}>Done Today</strong><span style={{ fontSize: '18px', fontWeight: 'bold' }}>{workerProfile.completedToday}</span></div>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}><strong style={{ fontSize: '12px', color: '#6b7280' }}>Productivity</strong><span style={{ fontSize: '18px', fontWeight: 'bold' }}>{workerProfile.productivityScore || 0}%</span></div>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}><strong style={{ fontSize: '12px', color: '#6b7280' }}>Avg Lead</strong><span style={{ fontSize: '18px', fontWeight: 'bold' }}>{workerProfile.averageLeadHours || 0}h</span></div>
            </div>

            <div className="worker-profile-activity">
              <strong>Recent Item Activity</strong>
              <div className="worker-profile-activity-list">
                {workerProfileActivity.length ? workerProfileActivity.map((entry) => (
                  <div key={entry.itemId} className="worker-profile-activity-row">
                    <strong>{entry.productName}</strong>
                    <span>{entry.orderNumber} • {entry.currentStage}</span>
                    <span>Due {entry.dueDate || 'n/a'} • Last touch {entry.lastWorkedAt ? new Date(entry.lastWorkedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'n/a'}</span>
                  </div>
                )) : <p className="trend-empty">No recent activity found for this worker.</p>}
              </div>
            </div>

            <div className="action-row" style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '16px' }}>
              <button className="ghost-btn" onClick={() => setWorkerProfile(null)}>Close</button>
              <button className="solid-btn" onClick={() => void saveProfileDetails()} disabled={saving || isShopifyReadOnly}>Save Details</button>
            </div>
          </div>
        </div>
      ) : null}

      {showUserModal ? (
        <div className="modal-overlay" onClick={() => { setShowUserModal(false); resetUserForm(); }}>
          <div className="modal-card" onClick={(event) => event.stopPropagation()}>
            <h3>{editingUserId ? 'Edit Team User' : 'Add Team User'}</h3>
            <label>Name<input value={userForm.name} onChange={(e) => setUserForm((prev) => ({ ...prev, name: e.target.value }))} /></label>
            <label>Phone (optional, 10 digits)<input value={userForm.phone} onChange={(e) => setUserForm((prev) => ({ ...prev, phone: e.target.value.replace(/\D/g, '').slice(0, 10) }))} /></label>
            <label>Email (required if no phone)<input value={userForm.email} onChange={(e) => setUserForm((prev) => ({ ...prev, email: e.target.value }))} /></label>
            <label>Role
              <select value={userForm.role} onChange={(e) => setUserForm((prev) => ({ ...prev, role: e.target.value }))}>
                {manageableRoles.map((role) => (
                  <option key={role} value={role}>{role}</option>
                ))}
              </select>
            </label>
            <label>Bank ID<input value={userForm.bankId} onChange={(e) => setUserForm((prev) => ({ ...prev, bankId: e.target.value }))} /></label>
            <label className="checkbox-row"><input type="checkbox" checked={userForm.isActive} onChange={(e) => setUserForm((prev) => ({ ...prev, isActive: e.target.checked }))} />Active</label>
            <div className="action-row">
              <button type="button" className="ghost-btn" onClick={() => { setShowUserModal(false); resetUserForm(); }}>Cancel</button>
              <button type="button" className="solid-btn" onClick={() => void saveUser()} disabled={saving || isShopifyReadOnly}>{editingUserId ? 'Save Changes' : 'Add User'}</button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}

export default function DashboardPage() {
  return (
    <Suspense fallback={
      <div className="page-shell" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', backgroundColor: '#f9fafb' }}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '16px' }}>
          <div className="notice-spinner" style={{ width: '40px', height: '40px', border: '3px solid #f3f4f6', borderTopColor: '#b91c1c', borderRadius: '50%', animation: 'spin 1s linear infinite' }} />
          <strong style={{ fontSize: '16px', color: '#374151', fontFamily: 'system-ui, sans-serif' }}>Loading Dashboard...</strong>
        </div>
      </div>
    }>
      <DashboardPageContent />
    </Suspense>
  );
}
