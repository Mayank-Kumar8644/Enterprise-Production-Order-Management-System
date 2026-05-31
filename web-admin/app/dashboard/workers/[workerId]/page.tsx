'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { BrandMotion } from '@/components/BrandMotion';
import { apiGet, getWebStateId } from '@/lib/client/api';
import * as XLSX from 'xlsx';

type DatePreset = 'today' | 'week' | 'month' | 'rollingTwoMonths' | 'year' | 'custom';

type WorkerRow = {
  id: number;
  name: string;
  role: string;
  phone?: string;
  email?: string;
  employeeId?: string;
  bankId?: string;
  activeItems?: number;
  completedToday?: number;
  earningsToday?: number;
  earningsWeek?: number;
  earningsMonth?: number;
  dailySeries?: Array<{ date: string; completedItems: number; earnings: number }>;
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
  orderNumber?: string;
  productName: string;
  sku: string;
  size: string;
  currentStage: string;
  assignedWorkerId?: number;
  assignedWorkerName?: string;
  stageTimeline?: StageTimelineEntry[];
};

type OrderRow = {
  id: string;
  orderNumber: string;
  customer: string;
  createdAt?: string;
  items: ItemRow[];
};

type DashboardPayload = {
  allOrders: OrderRow[];
  workers: WorkerRow[];
};

type TeamUser = WorkerRow & {
  isActive?: boolean;
};

const formatMoney = (value: number) => `Rs ${Math.round(value || 0).toLocaleString('en-IN')}`;
const TERMINAL_STAGES = new Set(['shipped', 'delivered', 'cancelled']);

const formatDate = (value?: string) => {
  if (!value) return 'N/A';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
};

const formatDateTime = (value?: string) => {
  if (!value) return 'N/A';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date);
};

const formatStage = (value?: string) => {
  const token = String(value || '').trim();
  if (!token) return 'Unknown';
  return token
    .replace(/([A-Z])/g, ' $1')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^./, (match) => match.toUpperCase());
};

const getDateRange = (preset: DatePreset, fromDraft: string, toDraft: string) => {
  const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const endOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
  const now = new Date();
  let from: Date | null = null;
  let to: Date | null = null;

  if (preset === 'today') {
    from = startOfDay(now);
    to = endOfDay(now);
  } else if (preset === 'week') {
    from = startOfDay(new Date(now));
    from.setDate(from.getDate() - 7);
    to = endOfDay(now);
  } else if (preset === 'month') {
    from = startOfDay(new Date(now.getFullYear(), now.getMonth(), 1));
    to = endOfDay(now);
  } else if (preset === 'rollingTwoMonths') {
    from = startOfDay(new Date(now.getFullYear(), now.getMonth() - 1, 1));
    to = endOfDay(now);
  } else if (preset === 'year') {
    from = startOfDay(new Date(now));
    from.setFullYear(from.getFullYear() - 1);
    to = endOfDay(now);
  } else if (preset === 'custom') {
    from = fromDraft ? startOfDay(new Date(fromDraft)) : null;
    to = toDraft ? endOfDay(new Date(toDraft)) : null;
  }

  return {
    fromMs: from && !Number.isNaN(from.getTime()) ? from.getTime() : Number.NEGATIVE_INFINITY,
    toMs: to && !Number.isNaN(to.getTime()) ? to.getTime() : Number.POSITIVE_INFINITY,
  };
};

export default function WorkerDetailsPage() {
  const params = useParams<{ workerId: string }>();
  const router = useRouter();
  const workerId = Number(params?.workerId || 0);
  const stateId = getWebStateId();
  const [payload, setPayload] = useState<DashboardPayload | null>(null);
  const [teamUsers, setTeamUsers] = useState<TeamUser[]>([]);
  const [wagesRates, setWagesRates] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [preset, setPreset] = useState<DatePreset>('rollingTwoMonths');
  const [fromDraft, setFromDraft] = useState('');
  const [toDraft, setToDraft] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    apiGet<DashboardPayload>(`/api/workers/${workerId}`, stateId)
      .then((dashboard) => {
        if (!alive) return;
        setPayload(dashboard);
        setLoading(false);
        void apiGet<TeamUser[]>('/api/users', stateId)
          .then((users) => {
            if (!alive) return;
            setTeamUsers(users);
          })
          .catch(() => {
            // Team metadata is optional for the worker page.
          });
      })
      .catch((err) => {
        if (!alive) return;
        setError((err as Error).message || 'Unable to load worker details.');
        setLoading(false);
      });

    fetch('/api/wages')
      .then((res) => res.json())
      .then((res) => {
        if (alive && res?.ok && res?.data?.rates) {
          setWagesRates(res.data.rates);
        }
      })
      .catch((err) => {
        console.error('Failed to load wages rates in worker details page:', err);
      });

    return () => {
      alive = false;
    };
  }, [stateId]);

  const getItemEarning = useCallback((role: string, item: any, rates?: any) => {
    if (role === 'handwork') return 0;
    if (!rates) return 0;
    const roleKey = role === 'tailor' ? 'stitching' : (role === 'cutting' ? 'cutting' : (role === 'qc' ? 'qc' : role));
    const roleRates = rates[roleKey];
    if (!roleRates) return 0;
    const productType = String(item.productType || '').trim() || '__misc__';
    return roleRates[productType] ?? roleRates['__misc__'] ?? 0;
  }, []);

  const worker = useMemo(() => {
    const fromDashboard = payload?.workers.find((entry) => Number(entry.id) === workerId);
    const fromTeam = teamUsers.find((entry) => Number(entry.id) === workerId);
    return fromDashboard || fromTeam
      ? {
        ...(fromDashboard || {}),
        ...(fromTeam || {}),
        dailySeries: fromDashboard?.dailySeries || fromTeam?.dailySeries || [],
      } as WorkerRow
      : null;
  }, [payload?.workers, teamUsers, workerId]);

  const range = useMemo(() => getDateRange(preset, fromDraft, toDraft), [preset, fromDraft, toDraft]);

  const workerEvents = useMemo(() => {
    if (!payload) return [];
    const events = payload.allOrders.flatMap((order) => order.items.flatMap((item) => {
      const timeline = Array.isArray(item.stageTimeline) ? item.stageTimeline : [];
      return timeline
        .filter((entry) => Number(entry.workerId || 0) === workerId && !!entry.completedAt)
        .map((entry) => {
          const rawStage = String(entry.stage || '').trim();
          const stage = (rawStage === 'readyForPackaging' || rawStage === 'inPackaging') ? 'readyForShipping' : rawStage;
          const stamp = Date.parse(String(entry.completedAt || '')) || 0;
          return {
            order,
            item,
            entry: { ...entry, stage },
            stamp,
          };
        });
    }));

    // Deduplicate by item.id and stage name, keeping the latest completed timestamp
    const bestEvents = new Map<string, any>();
    events.forEach((evt) => {
      const key = `${evt.item.id}::${evt.entry.stage}`;
      const existing = bestEvents.get(key);
      if (!existing || evt.stamp > existing.stamp) {
        bestEvents.set(key, evt);
      }
    });

    return Array.from(bestEvents.values())
      .filter((row) => row.stamp >= range.fromMs && row.stamp <= range.toMs)
      .sort((a, b) => b.stamp - a.stamp);
  }, [payload, range.fromMs, range.toMs, workerId]);

  const dailyRows = useMemo(() => {
    const series = Array.isArray(worker?.dailySeries) ? worker.dailySeries : [];
    return series
      .filter((row) => {
        const stamp = Date.parse(`${row.date}T00:00:00`);
        return !Number.isNaN(stamp) && stamp >= range.fromMs && stamp <= range.toMs;
      })
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }, [range.fromMs, range.toMs, worker?.dailySeries]);

  const totals = useMemo(() => {
    const completedFromSeries = dailyRows.reduce((sum, row) => sum + Number(row.completedItems || 0), 0);
    const earnings = dailyRows.reduce((sum, row) => sum + Number(row.earnings || 0), 0);
    return {
      completed: completedFromSeries || workerEvents.length,
      earnings,
      active: payload?.allOrders
        .flatMap((order) => order.items)
        .filter((item) => Number(item.assignedWorkerId || 0) === workerId)
        .filter((item) => !TERMINAL_STAGES.has(String(item.currentStage || '').trim()))
        .length || 0,
    };
  }, [dailyRows, payload?.allOrders, workerEvents.length, workerId]);

  const exportWorkerReport = useCallback(() => {
    if (!worker) return;
    const safeName = String(worker.name || `Worker-${worker.id}`).replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '') || `Worker-${worker.id}`;
    const summaryRows = [
      { Metric: 'Worker', Value: worker.name || 'Unnamed worker' },
      { Metric: 'Role', Value: worker.role || 'worker' },
      { Metric: 'Employee ID', Value: worker.employeeId || 'N/A' },
      { Metric: 'Bank ID', Value: worker.bankId || 'N/A' },
      { Metric: 'Completed In Range', Value: totals.completed },
      { Metric: 'Earnings In Range', Value: totals.earnings },
      { Metric: 'Currently Assigned', Value: totals.active },
    ];
    const detailRows = workerEvents.map((row) => ({
      'Order Number': row.order.orderNumber,
      'Item Details': `${row.item.productName} • ${row.item.sku} • ${row.item.size}`,
      'Earnings': formatMoney(getItemEarning(worker.role || 'worker', row.item, wagesRates)),
      'Completed At': formatDateTime(row.entry.completedAt || row.entry.startedAt),
    }));
    const dailySheet = dailyRows.map((row) => ({
      Date: formatDate(row.date),
      Completed: row.completedItems,
      Earnings: row.earnings,
    }));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(summaryRows), 'Summary');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(dailySheet), 'Daily');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(detailRows), 'Details');
    XLSX.writeFile(workbook, `${safeName}_Wages_${new Date().toISOString().slice(0, 10)}.xlsx`);
  }, [dailyRows, totals.active, totals.completed, totals.earnings, worker, workerEvents, wagesRates, getItemEarning]);

  return (
    <main className="page-shell">
      <header className="page-header">
        <BrandMotion />
        <div className="header-actions">
          <button className="ghost-btn" onClick={() => {
            if (typeof window !== 'undefined' && window.history.length > 1) {
              window.history.back();
              return;
            }
            router.push('/dashboard?tab=wages');
          }}>Back to Wages</button>
        </div>
      </header>

      {error ? <p className="error-banner">{error}</p> : null}

      <section className="shopify-shell">
        <aside className="shopify-sidebar">
          <button className="shopify-nav-btn" onClick={() => router.push('/dashboard')}>Home</button>
          <button className="shopify-nav-btn" onClick={() => router.push('/dashboard?tab=orders')}>Orders</button>
          <button className="shopify-nav-btn" onClick={() => router.push('/dashboard?tab=manufacturing')}>Manufacturing</button>
          <button className="shopify-nav-btn" onClick={() => router.push('/dashboard?tab=manage')}>Shipment</button>
          <button className="shopify-nav-btn" onClick={() => router.push('/dashboard?tab=inventory')}>Inventory</button>
          <button className="shopify-nav-btn" onClick={() => router.push('/dashboard?tab=team')}>Team</button>
          <button className="shopify-nav-btn active" onClick={() => router.push('/dashboard?tab=wages')}>Wages</button>
          <button className="shopify-nav-btn disabled">Fabric (Later)</button>
        </aside>

        <div className="shopify-main">
          <section className="panel shopify-orders-panel">
            {loading ? <p className="loading-text">Loading worker profile...</p> : null}
            {!loading && !worker ? <p className="empty-text">Worker not found.</p> : null}
            {worker ? (
              <>
                <div className="shopify-section-head">
                  <div>
                    <h2>{worker.name}</h2>
                    <p className="field-hint">{worker.role} • {worker.phone || 'No phone'} • {worker.email || 'No email'}</p>
                    <p className="field-hint">Employee ID: {worker.employeeId || 'N/A'} • Bank ID: {worker.bankId || 'N/A'}</p>
                  </div>
                  <div className="action-row">
                    <select value={preset} onChange={(event) => setPreset(event.target.value as DatePreset)}>
                      <option value="today">Today</option>
                      <option value="week">Last week</option>
                      <option value="month">This month</option>
                      <option value="rollingTwoMonths">Previous + current month</option>
                      <option value="year">Last year</option>
                      <option value="custom">Custom range</option>
                    </select>
                    <button className="solid-btn" type="button" onClick={exportWorkerReport}>
                      Export Wages
                    </button>
                    {preset === 'custom' ? (
                      <>
                        <label className="date-field">
                          <span>From</span>
                          <input type="date" value={fromDraft} onChange={(event) => setFromDraft(event.target.value)} />
                        </label>
                        <label className="date-field">
                          <span>To</span>
                          <input type="date" value={toDraft} onChange={(event) => setToDraft(event.target.value)} />
                        </label>
                      </>
                    ) : null}
                  </div>
                </div>

                <section className="stats-grid worker-stats-grid">
                  <article className="stat-card">
                    <span className="stat-label">Completed In Range</span>
                    <strong className="stat-value">{totals.completed}</strong>
                  </article>
                  <article className="stat-card">
                    <span className="stat-label">Earnings In Range</span>
                    <strong className="stat-value">{formatMoney(totals.earnings)}</strong>
                  </article>
                  <article className="stat-card">
                    <span className="stat-label">Currently Assigned</span>
                    <strong className="stat-value">{totals.active}</strong>
                  </article>
                  <article className="stat-card">
                    <span className="stat-label">This Month</span>
                    <strong className="stat-value">{formatMoney(Number(worker.earningsMonth || 0))}</strong>
                  </article>
                </section>

                <div className="reports-layout worker-reports-layout">
                  <article className="panel reports-panel">
                    <h3>Daily Earnings</h3>
                    <div className="shopify-table-wrap">
                      <table className="shopify-table">
                        <thead>
                          <tr>
                            <th>Date</th>
                            <th>Completed</th>
                            <th>Earnings</th>
                          </tr>
                        </thead>
                        <tbody>
                          {dailyRows.length ? dailyRows.map((row) => (
                            <tr key={row.date}>
                              <td>{formatDate(row.date)}</td>
                              <td>{row.completedItems}</td>
                              <td>{formatMoney(row.earnings)}</td>
                            </tr>
                          )) : <tr><td colSpan={3}><p className="empty-text">No earnings recorded in this range.</p></td></tr>}
                        </tbody>
                      </table>
                    </div>
                  </article>

                  <article className="panel reports-panel">
                    <h3>Completed Item History</h3>
                    <div className="shopify-table-wrap">
                      <table className="shopify-table">
                        <thead>
                          <tr>
                            <th>Order</th>
                            <th>Item</th>
                            <th>Earnings</th>
                            <th>Time</th>
                          </tr>
                        </thead>
                        <tbody>
                          {workerEvents.length ? workerEvents.slice(0, 80).map((row) => (
                            <tr key={`${row.item.id}-${row.entry.stage}-${row.stamp}`}>
                              <td><Link className="link-btn" href={`/dashboard/orders/${encodeURIComponent(row.order.id)}`}>{row.order.orderNumber}</Link></td>
                              <td>{row.item.productName} • {row.item.sku} • {row.item.size}</td>
                              <td>{formatMoney(getItemEarning(worker.role || 'worker', row.item, wagesRates))}</td>
                              <td>{formatDateTime(row.entry.completedAt || row.entry.startedAt)}</td>
                            </tr>
                          )) : <tr><td colSpan={4}><p className="empty-text">No completed item activity in this range.</p></td></tr>}
                        </tbody>
                      </table>
                    </div>
                  </article>
                </div>
              </>
            ) : null}
          </section>
        </div>
      </section>
    </main>
  );
}
