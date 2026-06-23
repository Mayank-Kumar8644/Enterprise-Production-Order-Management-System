'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Image from 'next/image';
import { BrandMotion } from '@/components/BrandMotion';
import { apiGet, apiPatch, getWebStateId } from '@/lib/client/api';
import { shopifyThumb, fullImageUrl } from '@/lib/client/imageUrl';
import { formatTimelineActorLabel } from '@/lib/shared/timelineDisplay';

type StageTimelineEntry = {
  stage: string;
  startedAt?: string;
  completedAt?: string;
  workerId?: number;
  workerName?: string;
  qcApproved?: boolean;
  qcRejectionReason?: string;
};

type ItemRow = {
  id: string;
  orderId: string;
  productName: string;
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
  inventoryUsed?: boolean;
  inventoryQuantityUsed?: number;
  inventoryStatus?: 'pending' | 'in_stock' | 'out_of_stock';
  qrGeneratedAt?: string;
  qrGeneratedBy?: number;
  assignedWorkerId?: number;
  assignedWorkerName?: string;
  itemNotes?: string;
  adminNote?: string;
  customerNote?: string;
  unitPrice?: number;
  linePrice?: number;
  currencyCode?: string;
  stageTimeline?: StageTimelineEntry[];
  createdAt?: string;
  productImage?: string;
  qcDecision?: {
    approved: boolean;
    rejectionReason?: string;
    inspectedAt?: string;
  };
  productionCodes?: string[];
  removed?: boolean;
  removedReason?: 'noFabric' | 'replaced';
  replacedByItemId?: string;
  replacedFromItemId?: string;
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
  timelineComments?: Array<{
    id: string;
    authorId?: string;
    authorName: string;
    authorRole?: string;
    message: string;
    createdAt: string;
  }>;
  dueDate: string;
  createdAt?: string;
  shippingMethod?: string;
  awbNumber?: string;
  cancelReason?: string;
  cancelledAt?: string;
  items: ItemRow[];
};

const displayDualSku = (value: unknown) => {
  const raw = String(value || '').trim().toUpperCase();
  const match = raw.match(/(KS\d{1,3}[A-Z]\d{2,5}D)/);
  if (match) return match[1];
  if (raw.includes('-')) return raw.replace(/\s*-\s*/g, '-');
  return raw;
};

type ReadyInventoryRow = {
  id: string;
  sku: string;
  size: string;
  quantity: number;
  source: string;
};

type WorkerLookupRow = {
  id: number;
  name: string;
  role?: string;
};

type OrderDetailsPayload = {
  order: OrderRow;
  readyInventory: ReadyInventoryRow[];
  workers?: WorkerLookupRow[];
};

const formatShopifyDateTime = (value?: string) => {
  if (!value) return 'N/A';
  const stamp = new Date(value);
  if (Number.isNaN(stamp.getTime())) return 'N/A';
  const today = new Date();
  // Today/Yesterday + day boundaries in IST (shop's day), not the viewer's browser TZ.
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

const getShopifyOrderUrl = (shopifyOrderId?: string) => {
  const token = String(shopifyOrderId || '').trim();
  if (!token) return null;
  const numeric = token.replace(/^gid:\/\/shopify\/Order\//, '').trim();
  return numeric ? `https://admin.shopify.com/store/indubindu/orders/${numeric}` : null;
};

const getPublicProductUrl = (productName?: string) => {
  const token = String(productName || '').trim().toLowerCase();
  if (!token) return null;
  const slug = token
    .replace(/['"]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug ? `https://www.indubindu.com/products/${slug}` : null;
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

// onHold is stamped by when it was put on hold (startedAt), and rendered as a single
// duration row when completedAt exists.
const timelineStamp = (entry: StageTimelineEntry) =>
  (entry.stage === 'onHold' ? (entry.startedAt || entry.completedAt) : (entry.completedAt || entry.startedAt)) || '';

const formatTimelineStamp = (entry: StageTimelineEntry) => {
  const stamp = timelineStamp(entry);
  if (!stamp) return 'Time not recorded';
  if (entry.startedAt && entry.completedAt) {
    return `${formatShopifyDateTime(entry.startedAt)} to ${formatShopifyDateTime(entry.completedAt)}`;
  }
  return formatShopifyDateTime(stamp);
};

// A removed/replaced/no-fabric badge for an item on the order page. Removed items (incl. the old item
// of a replacement) show "Removed"; the new replacement item shows "Replaced"; an unresolved item
// still flagged no-fabric shows "No Fabric".
const itemLifecycleBadge = (item: ItemRow): { label: string; tone: 'removed' | 'replaced' | 'noFabric' } | null => {
  if (item.removed) return { label: 'Removed', tone: 'removed' };
  if (item.replacedFromItemId) return { label: 'Replaced', tone: 'replaced' };
  if ((item.currentStage || item.workflowStatus) === 'noFabric') return { label: 'No Fabric', tone: 'noFabric' };
  return null;
};

const mapTimelineRows = (item: ItemRow, workerNames?: Map<number, string>) => {
  const normalized = [...(item.stageTimeline || [])]
    .filter((entry) => String(entry.stage || '').trim())
    .map((entry) => {
      const rawStage = String(entry.stage || '').trim();
      const stage = (rawStage === 'readyForPackaging' || rawStage === 'inPackaging') ? 'readyForShipping' : rawStage;
      return { ...entry, stage };
    });

  // Index of the last inQualityCheck entry — only it may fall back to the item-level qcDecision when
  // the entry itself wasn't stamped with an outcome (older rows). Earlier unstamped QC entries stay
  // neutral rather than borrow the latest decision.
  const sorted = normalized.sort((a, b) => {
    const aTime = Date.parse(timelineStamp(a));
    const bTime = Date.parse(timelineStamp(b));
    return (Number.isNaN(aTime) ? 0 : aTime) - (Number.isNaN(bTime) ? 0 : bTime);
  });
  let lastQcIdx = -1;
  sorted.forEach((entry, idx) => { if (entry.stage === 'inQualityCheck') lastQcIdx = idx; });

  return sorted.flatMap((entry, idx) => {
    let stageLabel = formatStageLabel(entry.stage);
    if (entry.stage === 'inQualityCheck') {
      let approved: boolean | undefined = typeof entry.qcApproved === 'boolean' ? entry.qcApproved : undefined;
      if (approved === undefined && idx === lastQcIdx && item.qcDecision) approved = item.qcDecision.approved;
      if (approved === true) stageLabel += ' (Accepted)';
      else if (approved === false) stageLabel += ' (Rejected)';
    }
    const baseRow = {
      ...entry,
      stageLabel,
      timeLabel: formatTimelineStamp(entry),
      actorLabel: formatTimelineActorLabel(entry, {
        workerNames,
        assignedWorkerId: item.assignedWorkerId,
        assignedWorkerName: item.assignedWorkerName,
      }),
    };
    return [baseRow];
  });
};

const ORDER_STAGE_PRIORITY = [
  'pendingConfirmation',
  'confirmed',
  'readyForCutting',
  'inCutting',
  'readyForStitching',
  'inStitching',
  'readyForHandwork',
  'inHandwork',
  'readyForQc',
  'readyForRework',
  'inRework',
  'rework',
  'readyForPackaging',
  'inPackaging',
  'readyForShipping',
  'shipped',
  'delivered',
  'cancelled',
  'unknown',
];

const getStagePriority = (stage: string) => {
  const index = ORDER_STAGE_PRIORITY.indexOf(stage);
  return index === -1 ? ORDER_STAGE_PRIORITY.length : index;
};

const ORDER_CACHE_PREFIX = 'indubindu:web-admin:order-cache:';
const ITEM_CACHE_PREFIX = 'indubindu:web-admin:item-cache:';
const DASHBOARD_VERSION_KEY = 'indubindu:web-admin:dashboard-version';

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

const readCachedJson = <T,>(key: string): T | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key) || window.sessionStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
};

const isCacheFreshForDashboardVersion = (savedAt?: string) => {
  if (typeof window === 'undefined') return true;
  const version = Number(window.localStorage.getItem(DASHBOARD_VERSION_KEY) || 0);
  if (!version) return true;
  const savedAtMs = Date.parse(String(savedAt || ''));
  return Number.isFinite(savedAtMs) && savedAtMs >= version;
};

const readCachedOrderPayload = (key: string): OrderDetailsPayload | null => {
  const cached = readCachedJson<OrderDetailsPayload & { savedAt?: string }>(key);
  if (!cached) return null;
  if (isCacheFreshForDashboardVersion(cached.savedAt)) return cached;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage cleanup failures.
  }
  return null;
};

const writeCachedJson = (key: string, value: unknown) => {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && (k.startsWith('indubindu:web-admin:order-cache:') || k.startsWith('indubindu:web-admin:worker-cache:'))) {
          keysToRemove.push(k);
        }
      }
      keysToRemove.forEach(k => window.localStorage.removeItem(k));
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Ignore final storage failures
    }
  }
};

const bumpDashboardVersion = (stamp = Date.now()) => {
  if (typeof window === 'undefined') return new Date(stamp).toISOString();
  const iso = new Date(stamp).toISOString();
  try {
    window.localStorage.setItem(DASHBOARD_VERSION_KEY, String(stamp));
  } catch {
    // Ignore storage errors.
  }
  return iso;
};

const DASHBOARD_CACHE_KEY = 'indubindu:web-admin:dashboard-cache';

const updateDashboardCache = (updatedOrder: OrderRow) => {
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(DASHBOARD_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.payload && typeof parsed.payload === 'object') {
      const payload = parsed.payload;
      
      // Update order in allOrders list
      if (Array.isArray(payload.allOrders)) {
        payload.allOrders = payload.allOrders.map((o: any) => o.id === updatedOrder.id ? { ...o, ...updatedOrder } : o);
      }
      
      // Update stats and pending lists if state is moving from pendingConfirmation
      if (updatedOrder.status === 'confirmed') {
        if (Array.isArray(payload.codPendingOrders)) {
          payload.codPendingOrders = payload.codPendingOrders.filter((o: any) => o.id !== updatedOrder.id);
        }
        if (Array.isArray(payload.prepaidPendingOrders)) {
          payload.prepaidPendingOrders = payload.prepaidPendingOrders.filter((o: any) => o.id !== updatedOrder.id);
        }
        if (payload.stats) {
          if (updatedOrder.paymentType === 'cod') {
            payload.stats.codPending = Math.max(0, (payload.stats.codPending || 0) - 1);
          } else if (updatedOrder.paymentType === 'prepaid') {
            payload.stats.prepaidPending = Math.max(0, (payload.stats.prepaidPending || 0) - 1);
          }
          payload.stats.inManufacturing = (payload.stats.inManufacturing || 0) + 1;
        }
      } else if (updatedOrder.status === 'cancelled') {
        if (Array.isArray(payload.codPendingOrders)) {
          payload.codPendingOrders = payload.codPendingOrders.filter((o: any) => o.id !== updatedOrder.id);
        }
        if (Array.isArray(payload.prepaidPendingOrders)) {
          payload.prepaidPendingOrders = payload.prepaidPendingOrders.filter((o: any) => o.id !== updatedOrder.id);
        }
        if (payload.stats) {
          if (updatedOrder.paymentType === 'cod') {
            payload.stats.codPending = Math.max(0, (payload.stats.codPending || 0) - 1);
          } else if (updatedOrder.paymentType === 'prepaid') {
            payload.stats.prepaidPending = Math.max(0, (payload.stats.prepaidPending || 0) - 1);
          }
          payload.stats.cancelled = (payload.stats.cancelled || 0) + 1;
        }
      }
      
      window.localStorage.setItem(DASHBOARD_CACHE_KEY, JSON.stringify(parsed));
    }
  } catch (err) {
    console.warn('[cache] Failed to update dashboard cache:', err);
  }
};

const updateDashboardCacheWithItem = (updatedItem: ItemRow, savedAt = new Date().toISOString()) => {
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(DASHBOARD_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.payload && typeof parsed.payload === 'object') {
      const payload = parsed.payload;
      
      // Update item in allOrders list
      if (Array.isArray(payload.allOrders)) {
        payload.allOrders = payload.allOrders.map((o: any) => {
          if (o.id === updatedItem.orderId) {
            const stage = String(updatedItem.currentStage || updatedItem.workflowStatus || '');
            return {
              ...o,
              status: o.status === 'confirmed' && ITEM_STAGES_AFTER_INVENTORY_CHECK.has(stage)
                ? 'inManufacturing'
                : o.status,
              items: o.items ? o.items.map((item: any) => item.id === updatedItem.id
                ? { ...item, ...updatedItem, assignedWorkerId: updatedItem.assignedWorkerId, assignedWorkerName: updatedItem.assignedWorkerName }
                : item) : [updatedItem]
            };
          }
          return o;
        });
      }
      parsed.savedAt = savedAt;
      
      window.localStorage.setItem(DASHBOARD_CACHE_KEY, JSON.stringify(parsed));
    }
  } catch (err) {
    console.warn('[cache] Failed to update dashboard cache with item:', err);
  }
};


export default function OrderDetailsPage() {
  const router = useRouter();
  const params = useParams<{ orderId: string }>();
  const orderId = String(params?.orderId || '').trim();
  const stateId = getWebStateId();
  const [cachedOrder] = useState(() => readCachedOrderPayload(`${ORDER_CACHE_PREFIX}${orderId}`));

  const [loading, setLoading] = useState(!cachedOrder?.order);
  const [saving, setSaving] = useState(false);
  const [savingItemIds, setSavingItemIds] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Array<{ id: string, type: 'info'|'success'|'error', message: string, persist?: boolean }>>([]);
  const [actionStates, setActionStates] = useState<Record<string, 'processing' | 'success'>>({});
  const [order, setOrder] = useState<OrderRow | null>(cachedOrder?.order || null);
  const [readyInventory, setReadyInventory] = useState<ReadyInventoryRow[]>(cachedOrder?.readyInventory || []);
  const [workers, setWorkers] = useState<WorkerLookupRow[]>(cachedOrder?.workers || []);
  const [itemSizeDraft, setItemSizeDraft] = useState<Record<string, string>>({});
  const [itemNoteDraft, setItemNoteDraft] = useState<Record<string, string>>({});
  const [timelineDraft, setTimelineDraft] = useState('');
  const shopifyOrderUrl = useMemo(() => getShopifyOrderUrl(order?.shopifyOrderId), [order?.shopifyOrderId]);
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

  const setInfo = useCallback((message: string) => {
    showNotice('info', message);
  }, [showNotice]);

  const applyOrderPayload = useCallback((payload: OrderDetailsPayload) => {
    const found = payload.order;
    setOrder(found);
    setReadyInventory(payload.readyInventory || []);
    setWorkers(payload.workers || []);
    writeCachedJson(`${ORDER_CACHE_PREFIX}${orderId}`, {
      order: found,
      readyInventory: payload.readyInventory || [],
      workers: payload.workers || [],
      savedAt: new Date().toISOString(),
    });
    if (found) {
      setItemSizeDraft(Object.fromEntries(found.items.map((item) => [item.id, item.size || ''])));
      setItemNoteDraft(Object.fromEntries(found.items.map((item) => [item.id, item.itemNotes || item.adminNote || ''])));
    }
  }, [orderId]);

  const applyItemPatch = useCallback((updatedItem: ItemRow | null | undefined) => {
    if (!updatedItem?.id) return;
    const cacheSavedAt = bumpDashboardVersion();
    const mergeOrder = (prev: OrderRow) => {
      const stage = String(updatedItem.currentStage || updatedItem.workflowStatus || '');
      return {
        ...prev,
        status: prev.status === 'confirmed' && ITEM_STAGES_AFTER_INVENTORY_CHECK.has(stage)
          ? 'inManufacturing'
          : prev.status,
        items: prev.items.map((item) => item.id === updatedItem.id
          ? { ...item, ...updatedItem, assignedWorkerId: updatedItem.assignedWorkerId, assignedWorkerName: updatedItem.assignedWorkerName }
          : item),
      };
    };
    const nextOrder = order ? mergeOrder(order) : null;
    setOrder((prev) => prev ? mergeOrder(prev) : prev);
    if (nextOrder) {
      writeCachedJson(`${ORDER_CACHE_PREFIX}${orderId}`, {
        order: nextOrder,
        readyInventory,
        workers,
        savedAt: cacheSavedAt,
      });
    }
    updateDashboardCacheWithItem(updatedItem, cacheSavedAt);
  }, [order, orderId, readyInventory, workers]);

  const loadOrder = useCallback(async (options?: { background?: boolean }) => {
    if (!orderId) return;
    if (!options?.background) {
      setLoading(true);
    }
    setError(null);
    if (!options?.background) {
      // removed
    }
    try {
      const payload = await apiGet<OrderDetailsPayload>(`/api/orders/${encodeURIComponent(orderId)}`, stateId);
      applyOrderPayload(payload);
    } catch (err) {
      if (!options?.background) {
        setError((err as Error).message || 'Unable to load order details.');
        setOrder(null);
      }
    } finally {
      if (!options?.background) {
        setLoading(false);
      }
    }
  }, [orderId, stateId, applyOrderPayload]);

  useEffect(() => {
    void loadOrder({ background: !!cachedOrder?.order });
  }, [loadOrder, cachedOrder?.order]);

  const canConfirm = useMemo(() => order?.status === 'pendingConfirmation' || !!actionStates['confirm'], [actionStates, order?.status]);
  const timelineComments = useMemo(() => {
    const rows = [...(order?.timelineComments || [])];
    return rows.sort((a, b) => Date.parse(String(b.createdAt || '')) - Date.parse(String(a.createdAt || '')));
  }, [order?.timelineComments]);
  const qcRejections = useMemo(() => {
    return (order?.items || [])
      .filter((item) => item.qcDecision && !item.qcDecision.approved)
      .map((item) => ({
        id: item.id,
        productName: item.productName,
        label: item.displaySku || item.sku,
        reason: item.qcDecision?.rejectionReason || 'No reason provided.',
        inspectedAt: item.qcDecision?.inspectedAt || '',
      }));
  }, [order?.items]);
  const productStatusHistory = useMemo(() => {
    const workerNames = new Map(workers.map((worker) => [Number(worker.id), worker.name]));
    return (order?.items || []).map((item) => ({
      item,
      rows: mapTimelineRows(item, workerNames),
    }));
  }, [order?.items, workers]);
  const groupedItems = useMemo(() => {
    const source = order?.items || [];
    const groups = new Map<string, {
      key: string;
      title: string;
      sku: string;
      size: string;
      quantity: number;
      unitPrice: number;
      linePrice: number;
      image?: string;
      representativeId: string;
      representativeItem: ItemRow;
    }>();

    source.forEach((item) => {
      const stage = item.currentStage || item.workflowStatus || 'unknown';
      const key = [item.productName, item.parentSku || item.sku, item.size, stage].join('::');
      const entry = groups.get(key) || {
        key,
        title: item.productName,
        sku: item.parentSku || item.displaySku || item.sku,
        size: item.size,
        quantity: 0,
        unitPrice: Number(item.unitPrice || 0),
        linePrice: 0,
        image: item.productImage,
        representativeId: item.id,
        representativeItem: item,
      };
      entry.quantity += Math.max(1, Number(item.quantity || 1));
      entry.linePrice += Number(item.linePrice || item.unitPrice || 0);
      if (!entry.image && item.productImage) entry.image = item.productImage;
      if (!entry.unitPrice && Number(item.unitPrice || 0) > 0) entry.unitPrice = Number(item.unitPrice || 0);
      if (!entry.representativeId) {
        entry.representativeId = item.id;
        entry.representativeItem = item;
      }
      groups.set(key, entry);
    });

    return [...groups.values()];
  }, [order?.items]);
  const subtotal = useMemo(
    () => groupedItems.reduce((sum, item) => {
      // Removed/replaced(old) items are out of the order — don't let them inflate the total.
      if (item.representativeItem.removed) return sum;
      const line = Number(item.linePrice || 0);
      if (line > 0) return sum + line;
      const unit = Number(item.unitPrice || 0);
      return sum + (unit * Math.max(1, Number(item.quantity || 1)));
    }, 0),
    [groupedItems]
  );

  const goBack = useCallback(() => {
    if (typeof window !== 'undefined' && window.history.length > 1) {
      window.history.back();
      return;
    }
    router.push('/dashboard?tab=orders');
  }, [router]);

  const navigateTab = useCallback((tab: 'home' | 'orders' | 'manufacturing' | 'manage' | 'inventory' | 'team' | 'wages' | 'fabric') => {
    const path = tab === 'home' ? '/dashboard' : `/dashboard?tab=${encodeURIComponent(tab)}`;
    router.push(path);
  }, [router]);

  useEffect(() => {
    router.prefetch('/dashboard');
    router.prefetch('/dashboard?tab=orders');
    router.prefetch('/dashboard?tab=manufacturing');
    router.prefetch('/dashboard?tab=manage');
    router.prefetch('/dashboard?tab=inventory');
    router.prefetch('/dashboard?tab=team');
    router.prefetch('/dashboard?tab=wages');
  }, [router]);

  const openItemDetails = useCallback((item: ItemRow) => {
    writeCachedJson(`${ITEM_CACHE_PREFIX}${item.id}`, {
      item,
      readyInventory,
      savedAt: new Date().toISOString(),
    });
    void router.prefetch(`/dashboard/items/${encodeURIComponent(item.id)}`);
    router.push(`/dashboard/items/${encodeURIComponent(item.id)}`);
  }, [readyInventory, router]);

  const confirmOrder = useCallback(async () => {
    if (!order) return;
    const actionKey = 'confirm';
    setActionStates((prev) => ({ ...prev, [actionKey]: 'processing' }));
    setError(null);

    // Optimistic
    const previousOrder = order;
    setOrder((prev) => prev ? {
      ...prev,
      status: 'confirmed',
      items: prev.items.map((item) => (
        ['cancelled', 'shipped', 'delivered'].includes(String(item.currentStage || item.workflowStatus || ''))
          ? item
          : { ...item, currentStage: 'confirmed', workflowStatus: 'confirmed', inventoryStatus: 'pending' }
      )),
    } : prev);
    const toastId = showNotice('info', 'Confirming order...', { persist: true });

    try {
      const updated = await apiPatch<OrderDetailsPayload>(`/api/orders/${order.id}`, { action: 'confirm' }, stateId);
      
      setActionStates((prev) => ({ ...prev, [actionKey]: 'success' }));
      setTimeout(() => {
         setActionStates((prev) => { const next = { ...prev }; delete next[actionKey]; return next; });
      }, 1000);

      applyOrderPayload({ ...updated, readyInventory: updated.readyInventory || readyInventory });
      if (updated?.order) {
        updateDashboardCache(updated.order);
      }
      bumpDashboardVersion();
      showNotice('success', 'Order confirmed.', { id: toastId });
    } catch (err) {
      setOrder(previousOrder);
      setActionStates((prev) => { const next = { ...prev }; delete next[actionKey]; return next; });
      const msg = (err as Error).message || 'Unable to confirm order.';
      setError(msg);
      showNotice('error', msg, { persist: true, id: toastId });
    }
  }, [order, stateId, applyOrderPayload, readyInventory, showNotice]);

  const cancelOrder = useCallback(async () => {
    if (!order || order.status === 'cancelled') return;
    if (typeof window !== 'undefined' && !window.confirm('Cancel this order? Any worker actively working on it will be notified.')) {
      return;
    }

    const actionKey = 'cancel';
    const previousOrder = order;
    const now = new Date().toISOString();
    setActionStates((prev) => ({ ...prev, [actionKey]: 'processing' }));
    setError(null);
    setOrder((prev) => prev ? {
      ...prev,
      status: 'cancelled',
      fulfillmentStatus: 'cancelled',
      cancelledAt: now,
      items: prev.items.map((item) => ({ ...item, currentStage: 'cancelled', workflowStatus: 'cancelled' })),
    } : prev);
    const toastId = showNotice('info', 'Cancelling order...', { persist: true });

    try {
      const updated = await apiPatch<OrderDetailsPayload>(`/api/orders/${order.id}`, {
        action: 'cancel',
      }, stateId);
      setActionStates((prev) => ({ ...prev, [actionKey]: 'success' }));
      setTimeout(() => {
        setActionStates((prev) => { const next = { ...prev }; delete next[actionKey]; return next; });
      }, 1000);
      applyOrderPayload({ ...updated, readyInventory: updated.readyInventory || readyInventory });
      if (updated?.order) {
        updateDashboardCache(updated.order);
      }
      bumpDashboardVersion();
      showNotice('success', 'Order cancelled.', { id: toastId });
    } catch (err) {
      setOrder(previousOrder);
      setActionStates((prev) => { const next = { ...prev }; delete next[actionKey]; return next; });
      const msg = (err as Error).message || 'Unable to cancel order.';
      setError(msg);
      showNotice('error', msg, { persist: true, id: toastId });
    }
  }, [order, stateId, applyOrderPayload, readyInventory, showNotice]);

  const holdOrder = useCallback(async () => {
    if (!order || order.status === 'cancelled' || order.status === 'onHold') return;
    if (typeof window !== 'undefined' && !window.confirm('Put this order on hold? Any worker actively working on it will be paid for the work done and notified. You can resume it later.')) {
      return;
    }
    const actionKey = 'hold';
    const previousOrder = order;
    setActionStates((prev) => ({ ...prev, [actionKey]: 'processing' }));
    setError(null);
    const toastId = showNotice('info', 'Putting order on hold...', { persist: true });
    try {
      const updated = await apiPatch<OrderDetailsPayload>(`/api/orders/${order.id}`, { action: 'hold' }, stateId);
      setActionStates((prev) => ({ ...prev, [actionKey]: 'success' }));
      setTimeout(() => {
        setActionStates((prev) => { const next = { ...prev }; delete next[actionKey]; return next; });
      }, 1000);
      applyOrderPayload({ ...updated, readyInventory: updated.readyInventory || readyInventory });
      if (updated?.order) updateDashboardCache(updated.order);
      bumpDashboardVersion();
      showNotice('success', 'Order put on hold.', { id: toastId });
    } catch (err) {
      setOrder(previousOrder);
      setActionStates((prev) => { const next = { ...prev }; delete next[actionKey]; return next; });
      const msg = (err as Error).message || 'Unable to hold order.';
      setError(msg);
      showNotice('error', msg, { persist: true, id: toastId });
    }
  }, [order, stateId, applyOrderPayload, readyInventory, showNotice]);

  const resumeOrder = useCallback(async () => {
    if (!order || order.status !== 'onHold') return;
    const actionKey = 'resume';
    const previousOrder = order;
    setActionStates((prev) => ({ ...prev, [actionKey]: 'processing' }));
    setError(null);
    const toastId = showNotice('info', 'Resuming order...', { persist: true });
    try {
      const updated = await apiPatch<OrderDetailsPayload>(`/api/orders/${order.id}`, { action: 'resume' }, stateId);
      setActionStates((prev) => ({ ...prev, [actionKey]: 'success' }));
      setTimeout(() => {
        setActionStates((prev) => { const next = { ...prev }; delete next[actionKey]; return next; });
      }, 1000);
      applyOrderPayload({ ...updated, readyInventory: updated.readyInventory || readyInventory });
      if (updated?.order) updateDashboardCache(updated.order);
      bumpDashboardVersion();
      showNotice('success', 'Order resumed.', { id: toastId });
    } catch (err) {
      setOrder(previousOrder);
      setActionStates((prev) => { const next = { ...prev }; delete next[actionKey]; return next; });
      const msg = (err as Error).message || 'Unable to resume order.';
      setError(msg);
      showNotice('error', msg, { persist: true, id: toastId });
    }
  }, [order, stateId, applyOrderPayload, readyInventory, showNotice]);

  const saveTimelineComment = useCallback(async () => {
    if (!order) return;
    const message = String(timelineDraft || '').trim();
    if (!message) {
      setError('Comment text is required.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const updated = await apiPatch<OrderDetailsPayload>(`/api/orders/${order.id}`, {
        action: 'comment',
        comment: message,
      }, stateId);
      setTimelineDraft('');
      applyOrderPayload({ ...updated, readyInventory: updated.readyInventory || readyInventory });
      setInfo('Comment added to timeline.');
    } catch (err) {
      setError((err as Error).message || 'Unable to add comment.');
    } finally {
      setSaving(false);
    }
  }, [order, timelineDraft, stateId, applyOrderPayload, readyInventory, setInfo]);

  const saveItemChanges = useCallback(async (item: ItemRow) => {
    setSavingItemIds((prev) => ({ ...prev, [item.id]: true }));
    setError(null);
    try {
      const batch: Record<string, unknown> = {};
      const nextSize = String(itemSizeDraft[item.id] || '').trim();
      const nextNotes = String(itemNoteDraft[item.id] || '').trim();

      if (nextSize && nextSize !== String(item.size || '')) {
        batch.size = nextSize;
      }
      if (nextNotes !== String(item.itemNotes || item.adminNote || '')) {
        batch.itemNotes = nextNotes;
      }

      if (!Object.keys(batch).length) {
        setInfo('No item changes to save.');
        return;
      }

      const updatedItem = await apiPatch<ItemRow>(`/api/items/${item.id}`, { batch }, stateId);
      applyItemPatch(updatedItem);
      setInfo('Item updated.');
    } catch (err) {
      setError((err as Error).message || 'Unable to update item.');
    } finally {
      setSavingItemIds((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    }
  }, [itemSizeDraft, itemNoteDraft, stateId, applyItemPatch, setInfo]);

  return (
    <main className="page-shell">
      <header className="page-header">
        <BrandMotion />
        <div className="header-actions">
          <div className="user-chip">
            <strong>Order Details</strong>
            <span>{stateId}</span>
          </div>
          <button className="ghost-btn" onClick={() => goBack()}>Back</button>
        </div>
      </header>

      {error ? <p className="error-banner">{error}</p> : null}
      {toasts.length > 0 ? (
        <div className="toast-container">
          {toasts.map(toast => (
            <div key={toast.id} className={`floating-notice notice-${toast.type}`}>
              <span>{toast.message}</span>
              <button className="toast-close" onClick={() => dismissToast(toast.id)}>✕</button>
            </div>
          ))}
        </div>
      ) : null}

      <section className="shopify-shell">
        <aside className="shopify-sidebar">
          <button className="shopify-nav-btn active" onClick={() => navigateTab('orders')}>Orders</button>
          <button className="shopify-nav-btn" onClick={() => navigateTab('manufacturing')}>Manufacturing</button>
          <button className="shopify-nav-btn" onClick={() => navigateTab('manage')}>Shipment</button>
          <button className="shopify-nav-btn" onClick={() => navigateTab('inventory')}>Inventory</button>
          <button className="shopify-nav-btn" onClick={() => navigateTab('team')}>Team</button>
          <button className="shopify-nav-btn" onClick={() => navigateTab('wages')}>Wages</button>
          <button className="shopify-nav-btn" onClick={() => navigateTab('fabric')}>Fabric</button>
          <button className="shopify-nav-btn" onClick={() => navigateTab('home')}>Home</button>
        </aside>

        <div className="shopify-main">
          {loading ? (
            <section className="panel shopify-orders-panel">
              <p className="loading-text">Loading order details...</p>
            </section>
          ) : !order ? null : (
            <>
              <section className="panel shopify-orders-panel">
                <div className="shopify-section-head">
                  <div>
                    <h2>{order.orderNumber}</h2>
                    <p className="field-hint">{formatShopifyDateTime(order.createdAt)}</p>
                  </div>
                  <div className="action-row">
                    <span className={`status-pill status-${order.status}`}>{order.status}</span>
                    <span className={`status-pill ${order.paymentType === 'cod' ? 'status-cod' : 'status-prepaid'}`}>{order.paymentType.toUpperCase()}</span>
                    <span className="status-pill status-confirmed">{formatFulfillmentLabel(order.fulfillmentStatus)}</span>
                    {shopifyOrderUrl ? (
                      <a className="ghost-btn" href={shopifyOrderUrl} target="_blank" rel="noreferrer">
                        View in Shopify
                      </a>
                    ) : null}
                    {canConfirm ? (
                      <button className="solid-btn" onClick={() => void confirmOrder()} disabled={saving || !!actionStates['confirm']}>
                        {actionStates['confirm'] === 'processing' ? 'Confirming...' : actionStates['confirm'] === 'success' ? '✓ Success' : 'Confirm Order'}
                      </button>
                    ) : null}
                    {order.status === 'onHold' ? (
                      <button className="solid-btn" onClick={() => void resumeOrder()} disabled={saving || !!actionStates['resume']}>
                        {actionStates['resume'] === 'processing' ? 'Resuming...' : actionStates['resume'] === 'success' ? '✓ Resumed' : 'Resume Order'}
                      </button>
                    ) : (!!actionStates['hold'] || (order.status !== 'cancelled' && order.status !== 'delivered' && order.status !== 'shipped')) ? (
                      <button className="ghost-btn" onClick={() => void holdOrder()} disabled={saving || !!actionStates['hold']}>
                        {actionStates['hold'] === 'processing' ? 'Holding...' : actionStates['hold'] === 'success' ? 'On Hold' : 'Hold Order'}
                      </button>
                    ) : null}
                    {(!!actionStates['cancel'] || (order.status !== 'cancelled' && order.status !== 'delivered')) ? (
                      <button className="ghost-btn danger-btn" onClick={() => void cancelOrder()} disabled={saving || !!actionStates['cancel']}>
                        {actionStates['cancel'] === 'processing' ? 'Cancelling...' : actionStates['cancel'] === 'success' ? 'Cancelled' : 'Cancel Order'}
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="order-detail-grid">
                  <div className="order-detail-main">
                    <section className="order-detail-card">
                      <div className="shopify-section-head">
                        <h3>{formatFulfillmentLabel(order.fulfillmentStatus)} ({groupedItems.filter((group) => !group.representativeItem.removed).length})</h3>
                      </div>
                      <div className="order-line-list">
                        {groupedItems.map((item) => (
                          <article key={item.key} className="order-line-row">
                            <div className="order-line-copy">
                              {item.image ? (
                                <a
                                  href={fullImageUrl(item.image)}
                                  target="_blank"
                                  rel="noreferrer"
                                  title="Open full-resolution image in a new tab"
                                >
                                  <Image
                                    src={shopifyThumb(item.image, 160)}
                                    alt={item.title}
                                    width={56}
                                    height={56}
                                    unoptimized
                                    className="order-line-image"
                                  />
                                </a>
                              ) : null}
                              <div>
                                {getPublicProductUrl(item.title) ? (
                                  <a href={getPublicProductUrl(item.title) || '#'} target="_blank" rel="noreferrer">
                                    <strong style={item.representativeItem.removed ? { textDecoration: 'line-through', color: '#9ca3af' } : undefined}>{item.title}</strong>
                                  </a>
                                ) : (
                                  <strong style={item.representativeItem.removed ? { textDecoration: 'line-through', color: '#9ca3af' } : undefined}>{item.title}</strong>
                                )}
                                <p>
                                  {displayDualSku(item.sku)} • {item.size}
                                  {(() => {
                                    const badge = itemLifecycleBadge(item.representativeItem);
                                    return badge ? <span className={`status-pill status-${badge.tone}`} style={{ marginLeft: 8 }}>{badge.label}</span> : null;
                                  })()}
                                </p>
                              </div>
                            </div>
                            <div className="order-line-price">
                              <span>Rs {Number(item.unitPrice || (item.linePrice / Math.max(1, item.quantity)) || 0).toLocaleString('en-IN')} x {item.quantity}</span>
                              <strong>Rs {Number(item.linePrice || 0).toLocaleString('en-IN')}</strong>
                            </div>
                          </article>
                        ))}
                      </div>
                    </section>

                    <section className="order-detail-card">
                      <h3>Payment Summary</h3>
                      <div className="history-grid">
                        <div className="mini-row"><strong>Pre-Discount Total</strong><span>Rs {subtotal.toLocaleString('en-IN')}</span></div>
                        <div className="mini-row"><strong>Total</strong><span>Rs {order.orderValue.toLocaleString('en-IN')}</span></div>
                        <div className="mini-row"><strong>Payment</strong><span>{order.financialStatus || order.paymentType.toUpperCase()}</span></div>
                        <div className="mini-row"><strong>Fulfillment</strong><span>{formatFulfillmentLabel(order.fulfillmentStatus)}</span></div>
                      </div>
                    </section>
                  </div>

                  <div className="order-detail-side">
                    <section className="order-detail-card">
                      <h3>Notes</h3>
                      <p className="note-card-text">{order.customerNote || order.orderNotes || 'No notes from customer.'}</p>
                    </section>

                    <section className="order-detail-card customer-detail-card">
                      <div className="customer-detail-head">
                        <div>
                          <h3>Customer</h3>
                          {order.shopifyCustomerUrl ? (
                            <a className="customer-name-large" href={order.shopifyCustomerUrl} target="_blank" rel="noreferrer">
                              {order.customer || 'N/A'}
                            </a>
                          ) : (
                            <strong className="customer-name-large">{order.customer || 'N/A'}</strong>
                          )}
                        </div>
                      </div>
                      <div className="customer-detail-grid">
                        <div className="mini-row"><strong>Phone</strong><span>{order.phone || 'N/A'}</span></div>
                        <div className="mini-row"><strong>Email</strong><span>{order.customerEmail || 'N/A'}</span></div>
                        <div className="mini-row"><strong>Date</strong><span>{formatShopifyDateTime(order.createdAt)}</span></div>
                        <div className="mini-row"><strong>Orders</strong><span>{order.customerOrderCount ?? 'N/A'}</span></div>
                      </div>
                      {order.shopifyCustomerUrl ? (
                        <a className="ghost-btn" href={order.shopifyCustomerUrl} target="_blank" rel="noreferrer">
                          View Customer History
                        </a>
                      ) : null}
                    </section>

                    <section className="order-detail-card">
                      <h3>Shipping</h3>
                      <div className="stack-list">
                        <div className="mini-row"><strong>Address</strong><span>{order.address || 'N/A'}</span></div>
                        <div className="mini-row"><strong>Pincode</strong><span>{order.pincode || 'N/A'}</span></div>
                        <div className="mini-row"><strong>Method</strong><span>{order.shippingMethod || 'N/A'}</span></div>
                        <div className="mini-row"><strong>Tracking ID</strong><span>{order.awbNumber || 'N/A'}</span></div>
                      </div>
                    </section>
                  </div>
                </div>
              </section>

              <section className="panel shopify-orders-panel">
                <div className="shopify-section-head">
                  <h3>Timeline</h3>
                  <span className="field-hint">Comments are saved with the logged-in user&apos;s name and timestamp.</span>
                </div>
                <div className="timeline-composer">
                  <textarea
                    value={timelineDraft}
                    onChange={(event) => setTimelineDraft(event.target.value)}
                    placeholder="Write a comment for this order"
                    rows={4}
                  />
                  <div className="action-row">
                    <button className="solid-btn" onClick={() => void saveTimelineComment()} disabled={saving || !timelineDraft.trim()}>
                      Add Comment
                    </button>
                  </div>
                </div>
                <div className="timeline-feed">
                  {timelineComments.length ? timelineComments.map((comment) => (
                    <article key={comment.id} className="timeline-entry">
                      <div className="timeline-entry-head">
                        <strong>{comment.authorName}</strong>
                        <span className="field-hint">{formatShopifyDateTime(comment.createdAt)}</span>
                      </div>
                      <p>{comment.message}</p>
                    </article>
                  )) : (
                    <p className="field-hint">No timeline comments yet.</p>
                  )}
                </div>
              </section>

              <section className="panel shopify-orders-panel">
                <div className="shopify-section-head">
                  <h3>Product Status History</h3>
                  <span className="field-hint">Every stage transition with date/time and actor.</span>
                </div>
                <div className="timeline-feed">
                  {productStatusHistory.length ? productStatusHistory.map(({ item, rows }) => (
                    <article key={item.id} className="timeline-entry">
                      <div className="timeline-entry-head">
                        <strong>{item.productName}</strong>
                        <span className={`status-pill status-${item.currentStage || item.workflowStatus || 'unknown'}`}>
                          {formatStageLabel(item.currentStage || item.workflowStatus)}
                        </span>
                      </div>
                      <p className="field-hint">{displayDualSku(item.displaySku || item.sku)}{item.size ? ` • ${item.size}` : ''}</p>
                      {rows.length ? (
                        <ol className="item-timeline-list">
                          {rows.map((entry, index) => (
                            <li key={`${item.id}-history-${entry.stage}-${index}`}>
                              <strong>{entry.stageLabel}</strong>
                              <span>{entry.timeLabel}</span>
                              <span style={{ margin: '0 6px', color: '#9ca3af' }}> - </span>
                              <span>{entry.actorLabel}</span>
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <p className="field-hint">No product status history yet.</p>
                      )}
                    </article>
                  )) : (
                    <p className="field-hint">No product status history yet.</p>
                  )}
                </div>
              </section>

              {qcRejections.length ? (
                <section className="panel shopify-orders-panel">
                  <div className="shopify-section-head">
                    <h3>QC Rejection Notes</h3>
                  </div>
                  <div className="stack-list">
                    {qcRejections.map((entry) => (
                      <div key={entry.id} className="mini-row">
                        <strong>{entry.productName} ({entry.label})</strong>
                        <span>{entry.reason}</span>
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}

              <section className="panel shopify-orders-panel">
                <div className="shopify-section-head">
                  <h3>Manufacturing Controls</h3>
                </div>
                <div className="shopify-table-wrap">
            <table className="shopify-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>SKU / Size</th>
                  <th>Status</th>
                  <th>Qty</th>
                  <th>Notes</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {groupedItems.map((item) => (
                  <tr key={item.key}>
                    <td>
                      {item.image || item.representativeItem.productImage ? (
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                          <a
                            href={fullImageUrl(item.image || item.representativeItem.productImage || '')}
                            target="_blank"
                            rel="noreferrer"
                            title="Open full-resolution image in a new tab"
                            onClick={(event) => event.stopPropagation()}
                          >
                            <Image
                              src={shopifyThumb(item.image || item.representativeItem.productImage || '', 160)}
                              alt={item.title}
                              width={56}
                              height={56}
                              unoptimized
                              style={{ borderRadius: 8, border: '1px solid #eed2d8', objectFit: 'cover' }}
                            />
                          </a>
                          <div>
                            {getPublicProductUrl(item.title) ? (
                              <a href={getPublicProductUrl(item.title) || '#'} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()}>
                                <strong>{item.title}</strong>
                              </a>
                            ) : (
                              <button className="link-btn" onClick={() => openItemDetails(item.representativeItem)}>
                                <strong>{item.title}</strong>
                              </button>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div>
                          {getPublicProductUrl(item.title) ? (
                            <a href={getPublicProductUrl(item.title) || '#'} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()}>
                              <strong>{item.title}</strong>
                            </a>
                          ) : (
                            <button className="link-btn" onClick={() => openItemDetails(item.representativeItem)}>
                              <strong>{item.title}</strong>
                            </button>
                          )}
                        </div>
                      )}
                      {item.representativeItem.customerNote || item.representativeItem.adminNote || item.representativeItem.itemNotes ? (
                        <div className="field-hint">{item.representativeItem.customerNote || item.representativeItem.adminNote || item.representativeItem.itemNotes}</div>
                      ) : null}
                    </td>
                    <td>
                      <div>{displayDualSku(item.sku)}</div>
                      <input
                        value={itemSizeDraft[item.representativeId] || item.size}
                        onChange={(event) => setItemSizeDraft((prev) => ({ ...prev, [item.representativeId]: event.target.value }))}
                        style={{ marginTop: 6 }}
                      />
                    </td>
                    <td>
                      {(() => {
                        const it = item.representativeItem;
                        // Removed (incl. the old item of a replacement) → just "Removed". The replacement
                        // (new) item keeps its real stage pill plus a "Replaced" tag so its normal
                        // progression is still visible.
                        if (it.removed) return <span className="status-pill status-removed">Removed</span>;
                        const badge = itemLifecycleBadge(it);
                        return (
                          <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                            <span className={`status-pill status-${it.currentStage || 'unknown'}`}>{formatStageLabel(it.currentStage || it.workflowStatus)}</span>
                            {badge ? <span className={`status-pill status-${badge.tone}`}>{badge.label}</span> : null}
                          </span>
                        );
                      })()}
                    </td>
                    <td>{item.quantity}</td>
                    <td>
                      <textarea
                        value={itemNoteDraft[item.representativeId] || ''}
                        rows={4}
                        className="expanded-note-input"
                        onChange={(event) => setItemNoteDraft((prev) => ({ ...prev, [item.representativeId]: event.target.value }))}
                      />
                    </td>
                    <td>
                      <div className="action-row" style={{ display: 'grid', gap: 6 }}>
                        <button className="solid-btn" onClick={() => void saveItemChanges(item.representativeItem)} disabled={!!savingItemIds[item.representativeId]}>Save Item</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
                </div>
              </section>

            </>
          )}
        </div>
      </section>
    </main>
  );
}
