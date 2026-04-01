'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { BrandMotion } from '@/components/BrandMotion';
import { StatCard } from '@/components/StatCard';
import { apiGet, apiPatch, apiPost } from '@/lib/client/api';

type DashboardStats = {
  totalOrders: number;
  codPending: number;
  prepaidPending: number;
  inManufacturing: number;
  readyToShip: number;
  shipped: number;
  delivered: number;
  cancelled: number;
  delayedOrders: number;
  lowFabricAlerts: number;
};

type Worker = {
  id: number;
  name: string;
  role: string;
  activeItems: number;
  completedToday: number;
};

type FabricRow = {
  id: string;
  fabricName: string;
  stockMeters: number;
  lowStockThreshold: number;
};

type InventoryRow = {
  id: string;
  sku: string;
  size: string;
  quantity: number;
  source: string;
};

type ItemRow = {
  id: string;
  orderId: string;
  productName: string;
  sku: string;
  size: string;
  barcode: string;
  currentStage: string;
  assignedWorkerId?: number;
  assignedWorkerName?: string;
  itemNotes?: string;
  priority?: string;
};

type OrderRow = {
  id: string;
  orderNumber: string;
  customer: string;
  phone?: string;
  customerEmail?: string;
  address?: string;
  pincode?: string;
  paymentType: string;
  orderValue: number;
  status: string;
  orderNotes?: string;
  dueDate: string;
  sizeVerified?: boolean;
  items: ItemRow[];
};

type DashboardPayload = {
  stats: DashboardStats;
  codPendingOrders: OrderRow[];
  prepaidPendingOrders: OrderRow[];
  allOrders: OrderRow[];
  workers: Worker[];
  fabricInventory: FabricRow[];
  readyInventory: InventoryRow[];
};

type SessionUser = {
  id: number;
  name: string;
  role: string;
  phone?: string;
  email?: string;
  interface: 'admin' | 'manager';
};

const stageOptions = [
  'confirmed',
  'readyForCutting',
  'inCutting',
  'readyForStitching',
  'inStitching',
  'readyForHandwork',
  'inHandwork',
  'readyForQc',
  'rework',
  'readyForPackaging',
  'inPackaging',
  'readyForShipping',
  'shipped',
  'delivered',
];

export default function DashboardPage() {
  const router = useRouter();
  const [payload, setPayload] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<SessionUser | null>(null);
  const [tab, setTab] = useState<'cod' | 'prepaid' | 'all'>('cod');
  const [search, setSearch] = useState('');
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [orderNotes, setOrderNotes] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [pincode, setPincode] = useState('');
  const [itemStageDraft, setItemStageDraft] = useState<Record<string, string>>({});
  const [itemNoteDraft, setItemNoteDraft] = useState<Record<string, string>>({});
  const [itemWorkerDraft, setItemWorkerDraft] = useState<Record<string, string>>({});

  const isAdminView = currentUser?.interface === 'admin';

  const redirectToLogin = useCallback(() => {
    router.replace('/login');
  }, [router]);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiGet<DashboardPayload>('/api/dashboard');
      setPayload(data);

      const firstOrder = data.codPendingOrders[0] || data.prepaidPendingOrders[0] || data.allOrders[0] || null;
      setActiveOrderId((prev) => prev || firstOrder?.id || null);
    } catch (err) {
      const message = (err as Error).message || 'Failed to load dashboard';
      if (/unauthorized/i.test(message)) {
        redirectToLogin();
        return;
      }
      setError(message);
    } finally {
      setLoading(false);
    }
  }, [redirectToLogin]);

  useEffect(() => {
    const bootstrap = async () => {
      try {
        const auth = await apiGet<{ user: SessionUser }>('/api/auth/me');
        setCurrentUser(auth.user);
        await loadDashboard();
      } catch {
        redirectToLogin();
      }
    };

    void bootstrap();
  }, [loadDashboard, redirectToLogin]);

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
    const base = tab === 'cod' ? payload.codPendingOrders : tab === 'prepaid' ? payload.prepaidPendingOrders : payload.allOrders;
    const token = search.trim().toLowerCase();
    if (!token) return base;

    return base.filter((order) => {
      const row = [order.id, order.orderNumber, order.customer, order.phone, order.customerEmail, order.address, order.status].join(' ').toLowerCase();
      return row.includes(token);
    });
  }, [payload, tab, search]);

  const activeOrder = useMemo(() => {
    if (!payload) return null;
    const all = payload.allOrders;
    return all.find((entry) => entry.id === activeOrderId) || all[0] || null;
  }, [payload, activeOrderId]);

  useEffect(() => {
    if (!activeOrder) return;
    setOrderNotes(activeOrder.orderNotes || '');
    setAddress(activeOrder.address || '');
    setPhone(activeOrder.phone || '');
    setPincode(activeOrder.pincode || '');

    const stageMap: Record<string, string> = {};
    const noteMap: Record<string, string> = {};
    const workerMap: Record<string, string> = {};

    activeOrder.items.forEach((item) => {
      stageMap[item.id] = item.currentStage;
      noteMap[item.id] = item.itemNotes || '';
      workerMap[item.id] = item.assignedWorkerId ? String(item.assignedWorkerId) : '';
    });

    setItemStageDraft(stageMap);
    setItemNoteDraft(noteMap);
    setItemWorkerDraft(workerMap);
  }, [activeOrder]);

  const runOrderAction = async (orderId: string, action: 'confirm' | 'cancel' | 'verify-size') => {
    if (!isAdminView && action === 'cancel') {
      setError('Only admin can cancel orders from web dashboard.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await apiPatch(`/api/orders/${orderId}`, { action });
      await loadDashboard();
      setActiveOrderId(orderId);
    } catch (err) {
      setError((err as Error).message || 'Order action failed');
    } finally {
      setSaving(false);
    }
  };

  const saveOrderDetails = async () => {
    if (!activeOrder) return;
    setSaving(true);
    setError(null);
    try {
      await apiPatch(`/api/orders/${activeOrder.id}`, {
        orderNotes,
        address,
        phone,
        pincode,
      });
      await loadDashboard();
      setActiveOrderId(activeOrder.id);
    } catch (err) {
      setError((err as Error).message || 'Could not save order details');
    } finally {
      setSaving(false);
    }
  };

  const saveItem = async (itemId: string) => {
    setSaving(true);
    setError(null);
    try {
      const nextStage = itemStageDraft[itemId];
      const workerId = itemWorkerDraft[itemId] ? Number(itemWorkerDraft[itemId]) : undefined;
      const itemNotes = itemNoteDraft[itemId];

      await apiPatch(`/api/items/${itemId}`, {
        action: 'transition',
        nextStage,
      });

      if (isAdminView && workerId) {
        await apiPatch(`/api/items/${itemId}`, {
          action: 'assign',
          workerId,
        });
      }

      await apiPatch(`/api/items/${itemId}`, {
        itemNotes,
      });

      await loadDashboard();
      if (activeOrder) setActiveOrderId(activeOrder.id);
    } catch (err) {
      setError((err as Error).message || 'Could not save item update');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <main className="page-shell loading-shell">
        <BrandMotion />
        <p className="loading-text">Loading production control center...</p>
      </main>
    );
  }

  if (!payload) {
    return (
      <main className="page-shell loading-shell">
        <BrandMotion />
        <p className="error-banner">Could not load dashboard state.</p>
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
            <span>{isAdminView ? 'Admin Interface' : 'Manager Interface'}</span>
          </div>
          <button className="ghost-btn" onClick={() => void logout()} disabled={saving}>Logout</button>
          <button className="solid-btn" onClick={() => void loadDashboard()} disabled={saving}>Refresh Sync</button>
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

      <section className={isAdminView ? 'dashboard-grid' : 'dashboard-grid manager-layout'}>
        <aside className="panel list-panel">
          <div className="list-topbar">
            <div className="tab-strip">
              <button className={tab === 'cod' ? 'tab-btn active' : 'tab-btn'} onClick={() => setTab('cod')}>COD Confirmation</button>
              <button className={tab === 'prepaid' ? 'tab-btn active' : 'tab-btn'} onClick={() => setTab('prepaid')}>Prepaid Review</button>
              <button className={tab === 'all' ? 'tab-btn active' : 'tab-btn'} onClick={() => setTab('all')}>All Orders</button>
            </div>
            <input
              className="search-input"
              placeholder="Search order/customer/phone"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>

          <div className="order-list">
            {currentOrders.map((order) => (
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
                <div className="order-row-sub">Due {order.dueDate}</div>
              </button>
            ))}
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
                  <h2>{activeOrder.orderNumber} • {activeOrder.customer}</h2>
                  <p>{activeOrder.customerEmail || 'No email'} • {activeOrder.phone || 'No phone'}</p>
                </div>
                <div className="action-row">
                  <button className="solid-btn" onClick={() => void runOrderAction(activeOrder.id, 'confirm')} disabled={saving}>Confirm</button>
                  <button className="ghost-btn" onClick={() => void runOrderAction(activeOrder.id, 'verify-size')} disabled={saving}>Verify Size</button>
                  {isAdminView ? (
                    <button className="danger-btn" onClick={() => void runOrderAction(activeOrder.id, 'cancel')} disabled={saving}>Cancel</button>
                  ) : null}
                </div>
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
                  Order Notes
                  <textarea value={orderNotes} onChange={(e) => setOrderNotes(e.target.value)} rows={2} />
                </label>
              </div>

              <div className="action-row">
                <button className="solid-btn" onClick={() => void saveOrderDetails()} disabled={saving}>Save Address and Notes</button>
              </div>

              <h3 className="section-title">Order Items</h3>
              <div className="items-grid">
                {activeOrder.items.map((item) => (
                  <article key={item.id} className="item-card">
                    <div className="item-topline">
                      <strong>{item.productName}</strong>
                      <span className={`status-pill status-${item.currentStage}`}>{item.currentStage}</span>
                    </div>
                    <p className="item-meta">SKU {item.sku} • Size {item.size} • Barcode {item.barcode}</p>
                    <div className={isAdminView ? 'item-form-grid' : 'item-form-grid manager-grid'}>
                      <label>
                        Stage
                        <select
                          value={itemStageDraft[item.id] || item.currentStage}
                          onChange={(e) => setItemStageDraft((prev) => ({ ...prev, [item.id]: e.target.value }))}
                        >
                          {stageOptions.map((stage) => (
                            <option key={stage} value={stage}>{stage}</option>
                          ))}
                        </select>
                      </label>
                      {isAdminView ? (
                        <label>
                          Worker
                          <select
                            value={itemWorkerDraft[item.id] || ''}
                            onChange={(e) => setItemWorkerDraft((prev) => ({ ...prev, [item.id]: e.target.value }))}
                          >
                            <option value="">Unassigned</option>
                            {payload.workers.map((worker) => (
                              <option key={worker.id} value={worker.id}>{worker.name} ({worker.role})</option>
                            ))}
                          </select>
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
                      <button className="solid-btn" onClick={() => void saveItem(item.id)} disabled={saving}>Save Item</button>
                    </div>
                  </article>
                ))}
              </div>
            </>
          )}
        </section>

        {isAdminView ? (
          <aside className="panel insights-panel">
            <h3>Fabric Alerts</h3>
            <div className="stack-list">
              {payload.fabricInventory.map((fabric) => (
                <div key={fabric.id} className="mini-row">
                  <strong>{fabric.fabricName}</strong>
                  <span>{fabric.stockMeters}m / threshold {fabric.lowStockThreshold}m</span>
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

            <h3>Worker Load</h3>
            <div className="stack-list">
              {payload.workers.map((worker) => (
                <div key={worker.id} className="mini-row">
                  <strong>{worker.name}</strong>
                  <span>{worker.role} • active {worker.activeItems} • done {worker.completedToday}</span>
                </div>
              ))}
            </div>
          </aside>
        ) : null}
      </section>
    </main>
  );
}
