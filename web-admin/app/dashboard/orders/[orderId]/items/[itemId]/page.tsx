'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Image from 'next/image';
import JsBarcode from 'jsbarcode';
import { BrandMotion } from '@/components/BrandMotion';
import { apiGet, getWebStateId } from '@/lib/client/api';

type MetaFieldEntry = {
  namespace?: string;
  key: string;
  value: string;
  type?: string;
};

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
  metafields?: MetaFieldEntry[];
  stageTimeline?: StageTimelineEntry[];
  createdAt?: string;
  productImage?: string;
};

type OrderRow = {
  id: string;
  orderNumber: string;
  customer: string;
  createdAt?: string;
  orderValue: number;
  metafields?: MetaFieldEntry[];
  items: ItemRow[];
};

type SessionUser = {
  id: number;
  name: string;
  role: string;
};

type DashboardPayload = {
  allOrders: OrderRow[];
};

const stageLabel = (stage: string) => String(stage || '')
  .replace(/([a-z])([A-Z])/g, '$1 $2')
  .replace(/^./, (ch) => ch.toUpperCase());

export default function OrderItemDetailsPage() {
  const params = useParams<{ orderId: string; itemId: string }>();
  const router = useRouter();
  const stateId = getWebStateId();

  const orderId = String(params?.orderId || '').trim();
  const itemId = String(params?.itemId || '').trim();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [order, setOrder] = useState<OrderRow | null>(null);
  const [item, setItem] = useState<ItemRow | null>(null);
  const barcodeSvgRef = useRef<SVGSVGElement | null>(null);
  const panelInnerStyle = useMemo(() => ({ width: '94%', margin: '0 auto' as const }), []);

  const goBack = useCallback(() => {
    if (typeof window !== 'undefined' && window.history.length > 1) {
      router.back();
      return;
    }
    router.push(`/dashboard/orders/${encodeURIComponent(orderId)}`);
  }, [orderId, router]);

  const load = useCallback(async () => {
    if (!orderId || !itemId) {
      setError('Invalid item path.');
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const auth = await apiGet<{ user: SessionUser }>('/api/auth/me', stateId);
      setUser(auth.user);

      const payload = await apiGet<DashboardPayload>('/api/dashboard', stateId);
      const foundOrder = payload.allOrders.find((candidate) => candidate.id === orderId);
      if (!foundOrder) {
        throw new Error('Order not found.');
      }

      const foundItem = foundOrder.items.find((candidate) => candidate.id === itemId);
      if (!foundItem) {
        throw new Error('Item not found for this order.');
      }

      setOrder(foundOrder);
      setItem(foundItem);
    } catch (err) {
      setError((err as Error).message || 'Unable to load item details.');
      setOrder(null);
      setItem(null);
    } finally {
      setLoading(false);
    }
  }, [itemId, orderId, stateId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!barcodeSvgRef.current || !item?.barcode) return;
    try {
      JsBarcode(barcodeSvgRef.current, item.barcode, {
        format: 'CODE128',
        displayValue: true,
        margin: 0,
        height: 72,
        fontSize: 12,
        lineColor: '#5f1f2a',
        background: 'transparent',
      });
    } catch {
      // Ignore barcode render failures and fall back to text.
    }
  }, [item?.barcode]);

  const pricing = useMemo(() => {
    if (!item) return { unitPrice: 0, linePrice: 0, fallback: false };

    const unit = Number(item.unitPrice || 0);
    const line = Number(item.linePrice || 0);
    if (unit > 0 || line > 0) {
      const normalizedUnit = unit > 0 ? unit : line / Math.max(1, Number(item.quantity || 1));
      const normalizedLine = line > 0 ? line : normalizedUnit * Math.max(1, Number(item.quantity || 1));
      return {
        unitPrice: normalizedUnit,
        linePrice: normalizedLine,
        fallback: false,
      };
    }

    const orderItemQty = Math.max(1, (order?.items || []).reduce((sum, row) => sum + Math.max(1, Number(row.quantity || 1)), 0));
    const fallbackUnit = Number(order?.orderValue || 0) > 0 ? Number(order?.orderValue || 0) / orderItemQty : 0;
    return {
      unitPrice: fallbackUnit,
      linePrice: fallbackUnit * Math.max(1, Number(item.quantity || 1)),
      fallback: fallbackUnit > 0,
    };
  }, [item, order?.items, order?.orderValue]);
  const hasPricing = Number(pricing.unitPrice || 0) > 0 || Number(pricing.linePrice || 0) > 0;

  const timelineRows = useMemo(() => {
    if (!item) return [] as Array<{ label: string; at?: string; worker?: string }>;

    const rows: Array<{ label: string; at?: string; worker?: string }> = [
      { label: 'Created At', at: order?.createdAt || item.createdAt },
    ];

    const stageTimeline = Array.isArray(item.stageTimeline) ? item.stageTimeline : [];
    const confirmedEntry = stageTimeline.find((entry) => String(entry.stage || '') === 'confirmed');
    const hasConfirmed = String(item.currentStage || '') !== 'pendingConfirmation' || !!confirmedEntry;

    if (hasConfirmed) {
      rows.push({
        label: 'Confirmed At',
        at: String(confirmedEntry?.completedAt || confirmedEntry?.startedAt || item.createdAt || order?.createdAt || ''),
      });
    }

    stageTimeline
      .filter((entry) => !['pendingConfirmation', 'confirmed'].includes(String(entry.stage || '')))
      .forEach((entry) => {
      rows.push({
        label: stageLabel(String(entry.stage || '')),
        at: String(entry.completedAt || entry.startedAt || ''),
        worker: String(entry.workerName || ''),
      });
      });

    return rows;
  }, [item, order?.createdAt]);

  if (loading) {
    return (
      <main className="page-shell loading-shell">
        <BrandMotion />
        <p className="loading-text">Loading item details...</p>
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
            <span>{user?.role || 'role'}</span>
          </div>
          <button className="ghost-btn" onClick={() => goBack()}>Back</button>
        </div>
      </header>

      {error ? <p className="error-banner">{error}</p> : null}

      {!order || !item ? null : (
        <section className="panel shopify-orders-panel">
          <div className="shopify-section-head">
            <div>
              <h2>{item.productName}</h2>
              <p className="field-hint">{order.orderNumber} • {order.customer}</p>
            </div>
            <div className="action-row">
              <span className={`status-pill status-${item.currentStage}`}>{item.currentStage}</span>
              <span className={`status-pill status-${item.inventoryStatus || 'pending'}`}>{item.inventoryStatus || 'pending'}</span>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(280px, 400px) minmax(0, 1fr)', gap: 16, alignItems: 'start' }}>
            <section className="panel" style={{ margin: 0, padding: 12, overflow: 'hidden', minHeight: 0 }}>
              <div style={panelInnerStyle}>
                {item.productImage ? (
                  <Image
                    src={item.productImage}
                    alt={item.productName}
                    width={400}
                    height={520}
                    unoptimized
                    style={{ width: '100%', height: 'auto', borderRadius: 14, border: '1px solid #e8c8d0', objectFit: 'cover' }}
                  />
                ) : (
                  <div className="field-hint">No image available.</div>
                )}
              </div>
            </section>

            <div style={{ display: 'grid', gap: 12 }}>
              <section className="panel" style={{ margin: 0, minHeight: 0 }}>
                <div className="history-grid" style={panelInnerStyle}>
                  <div className="mini-row"><strong>SKU</strong><span>{item.sku}</span></div>
                  <div className="mini-row"><strong>Size</strong><span>{item.size}</span></div>
                  <div className="mini-row"><strong>Quantity</strong><span>{item.quantity}</span></div>
                  <div className="mini-row"><strong>QR Generated</strong><span>{item.qrGeneratedAt ? new Date(item.qrGeneratedAt).toLocaleString() : 'No'}</span></div>
                  <div className="mini-row"><strong>Unit Price</strong><span>{hasPricing ? `Rs ${Number(pricing.unitPrice || 0).toLocaleString('en-IN')}` : 'N/A'}</span></div>
                  <div className="mini-row"><strong>Line Price</strong><span>{hasPricing ? `Rs ${Number(pricing.linePrice || 0).toLocaleString('en-IN')}` : 'N/A'}</span></div>
                </div>
              </section>

              <section className="panel" style={{ margin: 0, minHeight: 0 }}>
                <div style={panelInnerStyle}>
                  <h3 style={{ marginTop: 0 }}>Barcode</h3>
                  <div className="barcode-row" style={{ alignItems: 'center', gridTemplateColumns: '1fr' }}>
                    <svg ref={barcodeSvgRef} aria-label={`Barcode for ${item.barcode}`} style={{ width: '100%', maxWidth: '920px' }} />
                    <div className="field-hint" style={{ wordBreak: 'break-all', textAlign: 'center' }}>{item.barcode}</div>
                  </div>
                </div>
              </section>

              {!hasPricing ? <p className="field-hint">Pricing will appear after the next successful Shopify refresh.</p> : pricing.fallback ? <p className="field-hint">Price is estimated from order total because Shopify line-level amount was unavailable for this item.</p> : null}

              <section className="panel" style={{ margin: 0, minHeight: 0 }}>
                <div style={panelInnerStyle}>
                  <h3 style={{ marginTop: 0 }}>Timeline</h3>
                  <ol style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 8 }}>
                    {timelineRows.map((row, index) => (
                      <li key={`${item.id}-timeline-${index}`}>
                        <div style={{ display: 'grid', gap: 2 }}>
                          <strong>{row.label}</strong>
                          {row.at ? <span className="field-hint">{new Date(row.at).toLocaleString()}</span> : null}
                          {row.worker ? <span className="field-hint">{row.worker}</span> : null}
                        </div>
                      </li>
                    ))}
                  </ol>
                </div>
              </section>

              <section className="panel" style={{ margin: 0, minHeight: 0 }}>
                <div style={panelInnerStyle}>
                <h3 style={{ marginTop: 0 }}>Item Metafields</h3>
                {item.metafields?.length ? (
                  <div className="history-grid">
                    {item.metafields.map((field, index) => (
                      <div key={`${field.namespace || 'global'}-${field.key}-${index}`} className="mini-row" style={{ alignItems: 'flex-start' }}>
                        <strong>{field.namespace ? `${field.namespace}.` : ''}{field.key}</strong>
                        <span>{field.value}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="field-hint">No item metafields available.</p>
                )}
                </div>
              </section>

              <section className="panel" style={{ margin: 0, minHeight: 0 }}>
                <div style={panelInnerStyle}>
                <h3 style={{ marginTop: 0 }}>Order Metafields</h3>
                {order.metafields?.length ? (
                  <div className="history-grid">
                    {order.metafields.map((field, index) => (
                      <div key={`${field.namespace || 'global'}-${field.key}-${index}`} className="mini-row" style={{ alignItems: 'flex-start' }}>
                        <strong>{field.namespace ? `${field.namespace}.` : ''}{field.key}</strong>
                        <span>{field.value}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="field-hint">No order metafields available.</p>
                )}
                </div>
              </section>
            </div>
          </div>
        </section>
      )}
    </main>
  );
}
