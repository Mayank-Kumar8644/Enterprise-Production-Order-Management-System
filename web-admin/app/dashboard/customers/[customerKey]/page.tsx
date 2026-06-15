'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { apiGet, getWebStateId } from '@/lib/client/api';

type CustomerHistoryOrder = {
  id: string;
  orderNumber: string;
  createdAt?: string;
  status: string;
  fulfillmentStatus?: string;
  orderValue: number;
  totalItems: number;
  productNames: string[];
  paymentType?: string;
};

type CustomerHistoryPayload = {
  customer?: {
    id?: string;
    name?: string;
    email?: string;
    phone?: string;
  };
  totalOrders: number;
  deliveredOrders: number;
  rtoOrders: number;
  cancelledOrders: number;
  totalSpent?: number;
  previousProducts: string[];
  page: number;
  pageSize: number;
  pageCount: number;
  orders: CustomerHistoryOrder[];
};

const formatShopifyDateTime = (value?: string) => {
  if (!value) return 'N/A';
  const stamp = new Date(value);
  if (Number.isNaN(stamp.getTime())) return 'N/A';
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  }).format(stamp);
};

const formatFulfillmentLabel = (status?: string) => {
  const token = String(status || '').trim();
  if (!token) return 'N/A';
  return token
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase());
};

export default function CustomerHistoryPage() {
  const router = useRouter();
  const params = useParams<{ customerKey: string }>();
  const stateId = getWebStateId();
  const customerKey = useMemo(() => decodeURIComponent(String(params?.customerKey || '')).trim(), [params?.customerKey]);
  const [history, setHistory] = useState<CustomerHistoryPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageDraft, setPageDraft] = useState('1');

  const loadHistory = useCallback(async (targetPage = 1) => {
    if (!customerKey) return;
    const safePage = Math.max(1, Math.floor(Number(targetPage) || 1));
    setLoading(true);
    setError(null);
    try {
      const response = await apiGet<CustomerHistoryPayload>(
        `/api/customers/history?q=${encodeURIComponent(customerKey)}&page=${safePage}&pageSize=20`,
        stateId
      );
      const nextPage = Number(response.page || safePage);
      setHistory(response);
      setPage(nextPage);
      setPageDraft(String(nextPage));
    } catch (err) {
      setError((err as Error).message || 'Unable to load customer history.');
    } finally {
      setLoading(false);
    }
  }, [customerKey, stateId]);

  useEffect(() => {
    void loadHistory(1);
  }, [loadHistory]);

  const goToPage = () => {
    const maxPage = Math.max(1, Number(history?.pageCount || 1));
    void loadHistory(Math.max(1, Math.min(maxPage, Number(pageDraft) || 1)));
  };

  const navigateTab = (tab: string) => {
    router.push(`/dashboard?tab=${encodeURIComponent(tab)}`);
  };

  const maxPage = Math.max(1, Number(history?.pageCount || 1));

  return (
    <main className="page-shell">
      <header className="page-header">
        <div>
          <p className="eyebrow">Customer History</p>
          <h1>{history?.customer?.name || customerKey || 'Customer'}</h1>
        </div>
        <div className="header-actions">
          <button className="ghost-btn" onClick={() => router.back()}>Back</button>
          <Link className="solid-btn" href="/dashboard?tab=orders">Orders</Link>
        </div>
      </header>

      <section className="shopify-shell">
        <aside className="shopify-sidebar">
          <button className="shopify-nav-btn" onClick={() => navigateTab('home')}>Home</button>
          <button className="shopify-nav-btn active" onClick={() => navigateTab('orders')}>Orders</button>
          <button className="shopify-nav-btn" onClick={() => navigateTab('manufacturing')}>Manufacturing</button>
          <button className="shopify-nav-btn" onClick={() => navigateTab('inventory')}>Inventory</button>
          <button className="shopify-nav-btn" onClick={() => navigateTab('team')}>Team</button>
          <button className="shopify-nav-btn" onClick={() => navigateTab('fabric')}>Fabric</button>
        </aside>

        <div className="shopify-main">
          <section className="panel shopify-orders-panel">
            {error ? <p className="error-banner">{error}</p> : null}
            {loading && !history ? <p className="field-hint">Loading customer history...</p> : null}

            {history ? (
              <>
                <section className="history-grid">
                  <div className="mini-row history-products">
                    <strong>Customer</strong>
                    <span>{history.customer?.name || 'N/A'} • {history.customer?.email || 'No email'} • {history.customer?.phone || 'No phone'}</span>
                  </div>
                  <div className="mini-row"><strong>Total Orders</strong><span>{history.totalOrders}</span></div>
                  <div className="mini-row"><strong>Delivered</strong><span>{history.deliveredOrders}</span></div>
                  <div className="mini-row"><strong>RTO</strong><span>{history.rtoOrders}</span></div>
                  <div className="mini-row"><strong>Cancelled</strong><span>{history.cancelledOrders}</span></div>
                  <div className="mini-row"><strong>Total Spent</strong><span>Rs {Number(history.totalSpent || 0).toLocaleString('en-IN')}</span></div>
                  <div className="mini-row history-products">
                    <strong>Previous Products</strong>
                    <span>{history.previousProducts.join(', ') || 'None'}</span>
                  </div>
                </section>

                <div className="shopify-section-head" style={{ marginTop: 20 }}>
                  <div>
                    <h2>Orders</h2>
                    <span className="field-hint">Page {page} / {maxPage} • {history.orders.length} shown</span>
                  </div>
                </div>

                <div className="shopify-table-wrap" style={{ marginTop: 10 }}>
                  <table className="shopify-table">
                    <thead>
                      <tr>
                        <th>Order</th>
                        <th>Items</th>
                        <th>Total</th>
                        <th>Payment</th>
                        <th>Fulfillment</th>
                        <th>Date</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.orders.length ? history.orders.map((entry) => (
                        <tr key={entry.id} className="clickable-row" onClick={() => router.push(`/dashboard/orders/${encodeURIComponent(entry.id)}`)}>
                          <td>
                            <Link href={`/dashboard/orders/${encodeURIComponent(entry.id)}`} className="link-btn" onClick={(e) => e.stopPropagation()}>
                              {entry.orderNumber}
                            </Link>
                          </td>
                          <td>{entry.totalItems}</td>
                          <td><strong>Rs {Number(entry.orderValue || 0).toLocaleString('en-IN')}</strong></td>
                          <td><span className={`status-pill ${entry.paymentType === 'cod' ? 'status-cod' : 'status-prepaid'}`}>{String(entry.paymentType || 'ONLINE').toUpperCase()}</span></td>
                          <td><span className="status-pill status-confirmed">{formatFulfillmentLabel(entry.fulfillmentStatus || entry.status)}</span></td>
                          <td>{formatShopifyDateTime(entry.createdAt)}</td>
                          <td><span className={`status-pill status-${entry.status}`}>{entry.status}</span></td>
                        </tr>
                      )) : null}
                    </tbody>
                  </table>
                  {!history.orders.length ? <p className="empty-text">No orders found for this customer.</p> : null}
                </div>

                <div className="pager-row">
                  <button className="ghost-btn" onClick={() => void loadHistory(Math.max(1, page - 1))} disabled={loading || page <= 1}>Previous</button>
                  <span>Page {page} / {maxPage}</span>
                  <div className="page-jump">
                    <input
                      aria-label="Go to customer history page"
                      type="number"
                      min={1}
                      max={maxPage}
                      value={pageDraft}
                      onChange={(event) => setPageDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') goToPage();
                      }}
                    />
                    <button className="ghost-btn" onClick={goToPage} disabled={loading}>Go</button>
                  </div>
                  <button className="ghost-btn" onClick={() => void loadHistory(Math.min(maxPage, page + 1))} disabled={loading || page >= maxPage}>Next</button>
                </div>
              </>
            ) : null}
          </section>
        </div>
      </section>
    </main>
  );
}
