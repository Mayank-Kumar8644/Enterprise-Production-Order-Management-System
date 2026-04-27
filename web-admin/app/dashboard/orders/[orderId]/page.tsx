'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Image from 'next/image';
import { BrandMotion } from '@/components/BrandMotion';
import { apiGet, apiPatch, getWebStateId } from '@/lib/client/api';

type StageTimelineEntry = {
  stage: string;
  startedAt?: string;
  completedAt?: string;
  workerId?: number;
  workerName?: string;
};

type ItemRow = {
  id: string;
  orderId: string;
  productName: string;
  sku: string;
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
  itemNotes?: string;
  adminNote?: string;
  customerNote?: string;
  unitPrice?: number;
  linePrice?: number;
  currencyCode?: string;
  stageTimeline?: StageTimelineEntry[];
  createdAt?: string;
  productImage?: string;
};

type OrderRow = {
  id: string;
  shopifyOrderId?: string;
  orderNumber: string;
  customer: string;
  customerNote?: string;
  phone?: string;
  customerEmail?: string;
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
  items: ItemRow[];
};

type ReadyInventoryRow = {
  id: string;
  sku: string;
  size: string;
  quantity: number;
  source: string;
};

type OrderDetailsPayload = {
  order: OrderRow;
  readyInventory: ReadyInventoryRow[];
};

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

type CustomerHistoryPayload = {
  totalOrders: number;
  deliveredOrders: number;
  rtoOrders: number;
  cancelledOrders: number;
  previousProducts: string[];
  orders: CustomerHistoryOrder[];
};

const normalizeSizeToken = (value: unknown) => String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '');

const formatShopifyDateTime = (value?: string) => {
  if (!value) return 'N/A';
  const stamp = new Date(value);
  if (Number.isNaN(stamp.getTime())) return 'N/A';
  const today = new Date();
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const startOfInput = new Date(stamp.getFullYear(), stamp.getMonth(), stamp.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfInput) / (24 * 60 * 60 * 1000));
  const time = new Intl.DateTimeFormat('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(stamp);
  if (diffDays === 0) return `Today at ${time}`;
  if (diffDays === 1) return `Yesterday at ${time}`;

  return new Intl.DateTimeFormat('en-US', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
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

const ORDER_CACHE_PREFIX = 'indubindu:web-admin:order-cache:';
const CUSTOMER_HISTORY_CACHE_PREFIX = 'indubindu:web-admin:customer-history:';

const readCachedJson = <T,>(key: string): T | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
};

const writeCachedJson = (key: string, value: unknown) => {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage errors.
  }
};

export default function OrderDetailsPage() {
  const router = useRouter();
  const params = useParams<{ orderId: string }>();
  const orderId = String(params?.orderId || '').trim();
  const stateId = getWebStateId();
  const cachedOrder = readCachedJson<{ order: OrderRow; readyInventory: ReadyInventoryRow[] }>(`${ORDER_CACHE_PREFIX}${orderId}`);

  const [loading, setLoading] = useState(!cachedOrder?.order);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [order, setOrder] = useState<OrderRow | null>(cachedOrder?.order || null);
  const [readyInventory, setReadyInventory] = useState<ReadyInventoryRow[]>(cachedOrder?.readyInventory || []);
  const [itemSizeDraft, setItemSizeDraft] = useState<Record<string, string>>({});
  const [itemNoteDraft, setItemNoteDraft] = useState<Record<string, string>>({});
  const [timelineDraft, setTimelineDraft] = useState('');
  const [customerHistory, setCustomerHistory] = useState<CustomerHistoryPayload | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(Boolean(cachedOrder?.order));
  const shopifyOrderUrl = useMemo(() => getShopifyOrderUrl(order?.shopifyOrderId), [order?.shopifyOrderId]);

  const setInfo = useCallback((message: string) => {
    setNotice(message);
    setTimeout(() => setNotice(null), 2400);
  }, []);

  const loadOrder = useCallback(async (options?: { background?: boolean }) => {
    if (!orderId) return;
    if (!options?.background) {
      setLoading(true);
    }
    setError(null);
    if (!options?.background) {
      setNotice(null);
    }
    try {
      const payload = await apiGet<OrderDetailsPayload>(`/api/orders/${encodeURIComponent(orderId)}`, stateId);
      const found = payload.order;

      setOrder(found);
      setReadyInventory(payload.readyInventory || []);
      writeCachedJson(`${ORDER_CACHE_PREFIX}${orderId}`, {
        order: found,
        readyInventory: payload.readyInventory || [],
        savedAt: new Date().toISOString(),
      });
      setItemSizeDraft(Object.fromEntries(found.items.map((item) => [item.id, item.size || ''])));
      setItemNoteDraft(Object.fromEntries(found.items.map((item) => [item.id, item.itemNotes || item.adminNote || ''])));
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
  }, [orderId, stateId]);

  useEffect(() => {
    void loadOrder({ background: Boolean(cachedOrder?.order) });
  }, [loadOrder, cachedOrder?.order]);

  const customerHistoryKey = useMemo(() => {
    if (!order) return '';
    return [order.phone || '', order.customerEmail || '', order.customer || '']
      .map((entry) => String(entry || '').trim().toLowerCase())
      .filter(Boolean)
      .join(' | ');
  }, [order]);

  const loadCustomerHistory = useCallback(async (options?: { background?: boolean }) => {
    if (!customerHistoryKey) return;
    if (!options?.background) {
      setHistoryLoading(true);
    }
    setHistoryError(null);
    try {
      const encoded = encodeURIComponent(customerHistoryKey);
      const response = await apiGet<CustomerHistoryPayload>(`/api/customers/history?q=${encoded}`, stateId);
      setCustomerHistory(response);
      writeCachedJson(`${CUSTOMER_HISTORY_CACHE_PREFIX}${customerHistoryKey}`, response);
    } catch (err) {
      setHistoryError((err as Error).message || 'Unable to load customer history.');
    } finally {
      if (!options?.background) {
        setHistoryLoading(false);
      }
    }
  }, [customerHistoryKey, stateId]);

  useEffect(() => {
    if (!customerHistoryKey) return;
    const cachedHistory = readCachedJson<CustomerHistoryPayload>(`${CUSTOMER_HISTORY_CACHE_PREFIX}${customerHistoryKey}`);
    if (cachedHistory) {
      setCustomerHistory(cachedHistory);
      setHistoryOpen(true);
    }
    void loadCustomerHistory({ background: Boolean(cachedHistory) });
  }, [customerHistoryKey, loadCustomerHistory]);

  const openHistoryOrder = useCallback((historyOrder: CustomerHistoryOrder) => {
    const cached: { order: OrderRow; readyInventory: ReadyInventoryRow[]; savedAt: string } = {
      order: {
        id: historyOrder.id,
        shopifyOrderId: historyOrder.shopifyOrderId,
        orderNumber: historyOrder.orderNumber,
        customer: historyOrder.customer,
        phone: historyOrder.phone,
        customerEmail: historyOrder.customerEmail,
        paymentType: historyOrder.paymentType,
        financialStatus: historyOrder.paymentType,
        fulfillmentStatus: historyOrder.fulfillmentStatus,
        orderValue: historyOrder.orderValue,
        status: historyOrder.status,
        dueDate: historyOrder.dueDate || historyOrder.createdAt || new Date().toISOString(),
        createdAt: historyOrder.createdAt,
        shippingMethod: historyOrder.shippingMethod,
        items: historyOrder.items.map((item) => ({
          id: item.id,
          orderId: historyOrder.id,
          productName: item.productName,
          sku: item.sku,
          size: item.size,
          quantity: item.quantity,
          barcode: item.barcode,
          currentStage: item.currentStage,
          unitPrice: item.unitPrice,
          linePrice: item.linePrice,
        })),
      },
      readyInventory: [],
      savedAt: new Date().toISOString(),
    };
    writeCachedJson(`${ORDER_CACHE_PREFIX}${historyOrder.id}`, cached);
    void router.prefetch(`/dashboard/orders/${encodeURIComponent(historyOrder.id)}`);
    router.push(`/dashboard/orders/${encodeURIComponent(historyOrder.id)}`);
  }, [router]);

  const canConfirm = useMemo(() => order?.status === 'pendingConfirmation', [order?.status]);
  const subtotal = useMemo(
    () => (order?.items || []).reduce((sum, item) => {
      const line = Number(item.linePrice || 0);
      if (line > 0) return sum + line;
      const unit = Number(item.unitPrice || 0);
      return sum + (unit * Math.max(1, Number(item.quantity || 1)));
    }, 0),
    [order?.items]
  );
  const timelineComments = useMemo(() => {
    const rows = [...(order?.timelineComments || [])];
    return rows.sort((a, b) => Date.parse(String(b.createdAt || '')) - Date.parse(String(a.createdAt || '')));
  }, [order?.timelineComments]);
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
    }>();

    source.forEach((item) => {
      const key = [item.productName, item.sku, item.size].join('::');
      const entry = groups.get(key) || {
        key,
        title: item.productName,
        sku: item.sku,
        size: item.size,
        quantity: 0,
        unitPrice: Number(item.unitPrice || 0),
        linePrice: 0,
        image: item.productImage,
      };
      entry.quantity += Math.max(1, Number(item.quantity || 1));
      entry.linePrice += Number(item.linePrice || item.unitPrice || 0);
      if (!entry.image && item.productImage) entry.image = item.productImage;
      if (!entry.unitPrice && Number(item.unitPrice || 0) > 0) entry.unitPrice = Number(item.unitPrice || 0);
      groups.set(key, entry);
    });

    return [...groups.values()];
  }, [order?.items]);

  const goBack = useCallback(() => {
    router.replace('/dashboard?tab=orders');
  }, [router]);

  const navigateTab = useCallback((tab: 'home' | 'orders' | 'manufacturing' | 'inventory' | 'team') => {
    const path = tab === 'home' ? '/dashboard' : `/dashboard?tab=${encodeURIComponent(tab)}`;
    router.replace(path);
  }, [router]);

  useEffect(() => {
    router.prefetch('/dashboard');
    router.prefetch('/dashboard?tab=orders');
    router.prefetch('/dashboard?tab=manufacturing');
    router.prefetch('/dashboard?tab=inventory');
    router.prefetch('/dashboard?tab=team');
  }, [router]);

  const openItemDetails = useCallback((item: ItemRow) => {
    const target = `/dashboard/orders/${encodeURIComponent(orderId)}/items/${encodeURIComponent(item.id)}`;
    window.open(target, '_blank', 'noopener,noreferrer');
  }, [orderId]);

  const confirmOrder = useCallback(async () => {
    if (!order) return;
    setSaving(true);
    setError(null);
    try {
      await apiPatch(`/api/orders/${order.id}`, { action: 'confirm' }, stateId);
      await loadOrder();
    } catch (err) {
      setError((err as Error).message || 'Unable to confirm order.');
    } finally {
      setSaving(false);
    }
  }, [order, stateId, loadOrder]);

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
      await apiPatch(`/api/orders/${order.id}`, {
        action: 'comment',
        comment: message,
      }, stateId);
      setTimelineDraft('');
      await loadOrder();
      setInfo('Comment added to timeline.');
    } catch (err) {
      setError((err as Error).message || 'Unable to add comment.');
    } finally {
      setSaving(false);
    }
  }, [order, timelineDraft, stateId, loadOrder, setInfo]);

  const saveItemChanges = useCallback(async (item: ItemRow) => {
    setSaving(true);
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

      await apiPatch(`/api/items/${item.id}`, { batch }, stateId);
      await loadOrder();
      setInfo('Item updated.');
    } catch (err) {
      setError((err as Error).message || 'Unable to update item.');
    } finally {
      setSaving(false);
    }
  }, [itemSizeDraft, itemNoteDraft, stateId, loadOrder, setInfo]);

  const decideInventory = useCallback(async (item: ItemRow, useInventory: boolean) => {
    setSaving(true);
    setError(null);
    try {
      let inventoryId: string | undefined;
      let inventoryQuantityUsed: number | undefined;

      if (useInventory) {
        const candidate = readyInventory.find((entry) => {
          return entry.sku === item.sku
            && normalizeSizeToken(entry.size) === normalizeSizeToken(item.size)
            && Number(entry.quantity || 0) > 0;
        });

        if (!candidate) {
          throw new Error('No matching ready inventory found for this SKU/size.');
        }

        const maxQty = Math.min(Math.max(1, Number(item.quantity || 1)), Math.max(0, Number(candidate.quantity || 0)));
        if (maxQty <= 0) {
          throw new Error('Selected inventory row has no available quantity.');
        }

        const raw = window.prompt(`Enter inventory quantity (max ${maxQty})`, String(maxQty));
        if (raw === null) return;
        const parsed = Math.floor(Number(raw));
        if (!Number.isFinite(parsed) || parsed <= 0) {
          throw new Error('Please enter a valid quantity.');
        }

        inventoryId = candidate.id;
        inventoryQuantityUsed = Math.min(parsed, maxQty);
      }

      await apiPatch(`/api/items/${item.id}`, {
        action: 'inventory-decision',
        useInventory,
        inventoryId,
        inventoryQuantityUsed,
      }, stateId);
      await loadOrder();
      setInfo('Inventory decision saved.');
    } catch (err) {
      setError((err as Error).message || 'Unable to apply inventory decision.');
    } finally {
      setSaving(false);
    }
  }, [readyInventory, stateId, loadOrder, setInfo]);

  const runQc = useCallback(async (item: ItemRow, approved: boolean) => {
    setSaving(true);
    setError(null);
    try {
      const rejectionReason = approved
        ? undefined
        : window.prompt('Enter QC rejection reason', 'Quality issue') || 'QC rejection';

      await apiPatch(`/api/items/${item.id}`, {
        action: 'qc',
        approved,
        rejectionReason,
      }, stateId);
      await loadOrder();
      setInfo(approved ? 'QC approved.' : 'QC rejected.');
    } catch (err) {
      setError((err as Error).message || 'QC update failed.');
    } finally {
      setSaving(false);
    }
  }, [stateId, loadOrder, setInfo]);

  const advanceItem = useCallback(async (item: ItemRow) => {
    const current = String(item.currentStage || item.workflowStatus || '');
    let nextStage = 'readyForPackaging';
    if (current === 'readyForPackaging') nextStage = 'inPackaging';
    else if (current === 'inPackaging') nextStage = 'readyForShipping';
    else if (current === 'readyForShipping') nextStage = 'shipped';
    else if (current === 'shipped') nextStage = 'delivered';

    setSaving(true);
    setError(null);
    try {
      await apiPatch(`/api/items/${item.id}`, {
        action: 'transition',
        nextStage,
      }, stateId);
      await loadOrder();
      setInfo('Item advanced successfully.');
    } catch (err) {
      setError((err as Error).message || 'Unable to advance item stage.');
    } finally {
      setSaving(false);
    }
  }, [stateId, loadOrder, setInfo]);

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
      {notice ? <p className="field-hint">{notice}</p> : null}

      <section className="shopify-shell">
        <aside className="shopify-sidebar">
          <button className="shopify-nav-btn" onClick={() => navigateTab('home')}>Home</button>
          <button className="shopify-nav-btn active" onClick={() => navigateTab('orders')}>Orders</button>
          <button className="shopify-nav-btn" onClick={() => navigateTab('manufacturing')}>Manufacturing</button>
          <button className="shopify-nav-btn" onClick={() => navigateTab('inventory')}>Inventory</button>
          <button className="shopify-nav-btn" onClick={() => navigateTab('team')}>Team</button>
          <button className="shopify-nav-btn disabled">Fabric (Later)</button>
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
                    <p className="field-hint">{formatShopifyDateTime(order.createdAt)} • {order.customerEmail || 'No email'} • {order.phone || 'No phone'}</p>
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
                      <button className="solid-btn" onClick={() => void confirmOrder()} disabled={saving}>Confirm Order</button>
                    ) : null}
                  </div>
                </div>

                <div className="order-detail-grid">
                  <div className="order-detail-main">
                    <section className="order-detail-card">
                      <div className="shopify-section-head">
                        <h3>Unfulfilled ({groupedItems.length})</h3>
                      </div>
                      <div className="order-line-list">
                        {groupedItems.map((item) => (
                          <article key={item.key} className="order-line-row">
                            <div className="order-line-copy">
                              {item.image ? (
                                <Image
                                  src={item.image}
                                  alt={item.title}
                                  width={56}
                                  height={56}
                                  unoptimized
                                  className="order-line-image"
                                />
                              ) : null}
                              <div>
                                <strong>{item.title}</strong>
                                <p>{item.sku} • {item.size}</p>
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
                        <div className="mini-row"><strong>Subtotal</strong><span>Rs {subtotal.toLocaleString('en-IN')}</span></div>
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
                          <strong className="customer-name-large">{order.customer || 'N/A'}</strong>
                          <p className="customer-meta-large">{order.phone || 'N/A'} • {order.customerEmail || 'N/A'}</p>
                        </div>
                        <div className="action-row">
                          <button className="ghost-btn" onClick={() => setHistoryOpen((prev) => !prev)} disabled={historyLoading && !customerHistory}>
                            {historyOpen ? 'Hide History' : 'Show History'}
                          </button>
                          <button className="ghost-btn" onClick={() => void loadCustomerHistory()} disabled={historyLoading}>
                            {historyLoading ? 'Loading...' : 'Refresh History'}
                          </button>
                        </div>
                      </div>
                      <div className="customer-detail-grid">
                        <div className="mini-row"><strong>Phone</strong><span>{order.phone || 'N/A'}</span></div>
                        <div className="mini-row"><strong>Email</strong><span>{order.customerEmail || 'N/A'}</span></div>
                        <div className="mini-row"><strong>Date</strong><span>{formatShopifyDateTime(order.createdAt)}</span></div>
                        <div className="mini-row"><strong>Orders</strong><span>{customerHistory?.totalOrders ?? 'Loading...'}</span></div>
                      </div>
                    </section>

                    <section className="order-detail-card">
                      <div className="shopify-section-head">
                        <h3>Customer History</h3>
                        <span className="field-hint">{customerHistory ? `${customerHistory.totalOrders} past orders` : 'Fetched live from Shopify'}</span>
                      </div>
                      {historyLoading && !customerHistory ? (
                        <p className="field-hint">Loading customer history from Shopify...</p>
                      ) : historyError ? (
                        <p className="field-hint">{historyError}</p>
                      ) : customerHistory ? (
                        <>
                          <div className="history-grid customer-history-metrics">
                            <div className="mini-row"><strong>Total Orders</strong><span>{customerHistory.totalOrders}</span></div>
                            <div className="mini-row"><strong>Delivered</strong><span>{customerHistory.deliveredOrders}</span></div>
                            <div className="mini-row"><strong>RTO</strong><span>{customerHistory.rtoOrders}</span></div>
                            <div className="mini-row"><strong>Cancelled</strong><span>{customerHistory.cancelledOrders}</span></div>
                          </div>
                          {historyOpen ? (
                            <div className="customer-history-list">
                              {customerHistory.orders.length ? customerHistory.orders.map((historyOrder) => (
                                <button
                                  key={historyOrder.id}
                                  type="button"
                                  className="customer-history-row"
                                  onClick={() => openHistoryOrder(historyOrder)}
                                >
                                  <div className="customer-history-row-top">
                                    <strong>{historyOrder.orderNumber}</strong>
                                    <span className="status-pill status-confirmed">{formatFulfillmentLabel(historyOrder.fulfillmentStatus || historyOrder.status)}</span>
                                  </div>
                                  <div className="customer-history-row-sub">
                                    <span>{formatShopifyDateTime(historyOrder.createdAt)}</span>
                                    <span>{historyOrder.totalItems} items</span>
                                    <span>Rs {historyOrder.orderValue.toLocaleString('en-IN')}</span>
                                  </div>
                                  <p>{historyOrder.items.map((item) => item.productName).join(', ')}</p>
                                </button>
                              )) : (
                                <p className="field-hint">No matching Shopify orders found for this customer.</p>
                              )}
                            </div>
                          ) : (
                            <p className="field-hint">Click Show History to browse past Shopify orders.</p>
                          )}
                        </>
                      ) : (
                        <p className="field-hint">Customer history has not been loaded yet.</p>
                      )}
                    </section>

                    <section className="order-detail-card">
                      <h3>Shipping</h3>
                      <div className="stack-list">
                        <div className="mini-row"><strong>Address</strong><span>{order.address || 'N/A'}</span></div>
                        <div className="mini-row"><strong>Pincode</strong><span>{order.pincode || 'N/A'}</span></div>
                        <div className="mini-row"><strong>Method</strong><span>{order.shippingMethod || 'N/A'}</span></div>
                        <div className="mini-row"><strong>AWB</strong><span>{order.awbNumber || 'N/A'}</span></div>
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
                  <h3>Manufacturing Controls</h3>
                </div>
                <div className="shopify-table-wrap">
            <table className="shopify-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>SKU / Size</th>
                  <th>Qty</th>
                  <th>Notes</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {order.items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      {item.productImage ? (
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                          <Image
                            src={item.productImage}
                            alt={item.productName}
                            width={56}
                            height={56}
                            unoptimized
                            style={{ borderRadius: 8, border: '1px solid #eed2d8', objectFit: 'cover' }}
                          />
                          <div>
                            <button className="link-btn" onClick={() => openItemDetails(item)}>
                              <strong>{item.productName}</strong>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div>
                          <button className="link-btn" onClick={() => openItemDetails(item)}>
                            <strong>{item.productName}</strong>
                          </button>
                        </div>
                      )}
                      {item.customerNote || item.adminNote || item.itemNotes ? (
                        <div className="field-hint">{item.customerNote || item.adminNote || item.itemNotes}</div>
                      ) : null}
                    </td>
                    <td>
                      <div>{item.sku}</div>
                      <input
                        value={itemSizeDraft[item.id] || item.size}
                        onChange={(event) => setItemSizeDraft((prev) => ({ ...prev, [item.id]: event.target.value }))}
                        style={{ marginTop: 6 }}
                      />
                    </td>
                    <td>{item.quantity}</td>
                    <td>
                      <textarea
                        value={itemNoteDraft[item.id] || ''}
                        rows={4}
                        className="expanded-note-input"
                        onChange={(event) => setItemNoteDraft((prev) => ({ ...prev, [item.id]: event.target.value }))}
                      />
                    </td>
                    <td>
                      <div className="action-row" style={{ display: 'grid', gap: 6 }}>
                        <button className="solid-btn" onClick={() => void saveItemChanges(item)} disabled={saving}>Save Item</button>
                        {(item.inventoryStatus || 'pending') === 'pending' ? (
                          <>
                            <button className="ghost-btn" onClick={() => void decideInventory(item, true)} disabled={saving}>In Inventory</button>
                            <button className="ghost-btn" onClick={() => void decideInventory(item, false)} disabled={saving}>Not In Inventory</button>
                          </>
                        ) : null}
                        {item.currentStage === 'readyForQc' ? (
                          <>
                            <button className="ghost-btn" onClick={() => void runQc(item, true)} disabled={saving}>QC Approve</button>
                            <button className="ghost-btn" onClick={() => void runQc(item, false)} disabled={saving}>QC Reject</button>
                          </>
                        ) : null}
                        {['readyForPackaging', 'inPackaging', 'readyForShipping', 'shipped'].includes(item.currentStage) ? (
                          <button className="ghost-btn" onClick={() => void advanceItem(item)} disabled={saving}>Advance</button>
                        ) : null}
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
