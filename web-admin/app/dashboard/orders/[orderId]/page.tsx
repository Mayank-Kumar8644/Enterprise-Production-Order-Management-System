'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { BrandMotion } from '@/components/BrandMotion';
import { apiGet, apiPatch, getWebStateId } from '@/lib/client/api';

type ItemRow = {
  id: string;
  productName: string;
  sku: string;
  size: string;
  quantity: number;
  barcode: string;
  currentStage: string;
  inventoryStatus?: 'pending' | 'in_stock' | 'out_of_stock';
  qrGeneratedAt?: string;
  itemNotes?: string;
  adminNote?: string;
  customerNote?: string;
  productImage?: string;
};

type OrderRow = {
  id: string;
  orderNumber: string;
  customer: string;
  customerNote?: string;
  phone?: string;
  customerEmail?: string;
  address?: string;
  pincode?: string;
  paymentType: string;
  orderValue: number;
  status: string;
  orderNotes?: string;
  adminNote?: string;
  dueDate: string;
  createdAt?: string;
  items: ItemRow[];
};

type SessionUser = {
  id: number;
  name: string;
  role: string;
  interface: 'admin' | 'manager';
};

type DashboardPayload = {
  allOrders: OrderRow[];
};

export default function OrderDetailsPage() {
  const router = useRouter();
  const params = useParams<{ orderId: string }>();
  const orderId = String(params?.orderId || '').trim();
  const stateId = getWebStateId();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [order, setOrder] = useState<OrderRow | null>(null);

  const loadOrder = useCallback(async () => {
    if (!orderId) return;
    setLoading(true);
    setError(null);
    try {
      const auth = await apiGet<{ user: SessionUser }>('/api/auth/me', stateId);
      setUser(auth.user);
      const payload = await apiGet<DashboardPayload>('/api/dashboard', stateId);
      const found = payload.allOrders.find((entry) => entry.id === orderId);
      if (!found) {
        setError('Order not found.');
        setOrder(null);
      } else {
        setOrder(found);
      }
    } catch (err) {
      setError((err as Error).message || 'Unable to load order details.');
      setOrder(null);
    } finally {
      setLoading(false);
    }
  }, [orderId, stateId]);

  useEffect(() => {
    void loadOrder();
  }, [loadOrder]);

  const canConfirm = useMemo(() => order?.status === 'pendingConfirmation', [order?.status]);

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

  if (loading) {
    return (
      <main className="page-shell loading-shell">
        <BrandMotion />
        <p className="loading-text">Loading order details...</p>
      </main>
    );
  }

  return (
    <main className="page-shell">
      <header className="page-header">
        <BrandMotion />
        <div className="header-actions">
          <div className="user-chip">
            <strong>{user?.name || 'User'}</strong>
            <span>{user?.role || 'unknown role'}</span>
          </div>
          <button className="ghost-btn" onClick={() => router.push('/dashboard')}>Back to Dashboard</button>
        </div>
      </header>

      {error ? <p className="error-banner">{error}</p> : null}

      {!order ? null : (
        <section className="panel shopify-orders-panel">
          <div className="shopify-section-head">
            <div>
              <h2>{order.orderNumber}</h2>
              <p className="field-hint">Created: {order.createdAt || 'N/A'} • Due: {order.dueDate || 'N/A'}</p>
            </div>
            <div className="action-row">
              <span className={`status-pill status-${order.status}`}>{order.status}</span>
              <span className={`status-pill ${order.paymentType === 'cod' ? 'status-cod' : 'status-prepaid'}`}>{order.paymentType.toUpperCase()}</span>
              {canConfirm ? (
                <button className="solid-btn" onClick={() => void confirmOrder()} disabled={saving}>Confirm Order</button>
              ) : null}
            </div>
          </div>

          <div className="history-grid">
            <div className="mini-row"><strong>Customer</strong><span>{order.customer}</span></div>
            <div className="mini-row"><strong>Phone</strong><span>{order.phone || 'N/A'}</span></div>
            <div className="mini-row"><strong>Email</strong><span>{order.customerEmail || 'N/A'}</span></div>
            <div className="mini-row"><strong>Order Value</strong><span>Rs {order.orderValue.toLocaleString('en-IN')}</span></div>
            <div className="mini-row history-products"><strong>Address</strong><span>{order.address || 'N/A'}</span></div>
            <div className="mini-row"><strong>Pincode</strong><span>{order.pincode || 'N/A'}</span></div>
            <div className="mini-row history-products"><strong>Customer Note</strong><span>{order.customerNote || order.orderNotes || 'No note'}</span></div>
          </div>

          <div className="shopify-table-wrap">
            <table className="shopify-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>SKU / Size</th>
                  <th>Qty</th>
                  <th>Barcode</th>
                  <th>QR</th>
                  <th>Inventory</th>
                  <th>Stage</th>
                </tr>
              </thead>
              <tbody>
                {order.items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <div><strong>{item.productName}</strong></div>
                      {item.customerNote || item.adminNote || item.itemNotes ? (
                        <div className="field-hint">{item.customerNote || item.adminNote || item.itemNotes}</div>
                      ) : null}
                    </td>
                    <td>{item.sku} • {item.size}</td>
                    <td>{item.quantity}</td>
                    <td>{item.barcode}</td>
                    <td>{item.qrGeneratedAt ? new Date(item.qrGeneratedAt).toLocaleString() : 'Not generated'}</td>
                    <td><span className={`status-pill status-${item.inventoryStatus || 'pending'}`}>{item.inventoryStatus || 'pending'}</span></td>
                    <td><span className={`status-pill status-${item.currentStage}`}>{item.currentStage}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </main>
  );
}
