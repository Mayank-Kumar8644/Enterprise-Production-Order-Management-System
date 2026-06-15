'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { BrandMotion } from '@/components/BrandMotion';
import { apiGet, getWebStateId } from '@/lib/client/api';

type DatePreset = 'today' | 'yesterday' | 'week' | 'month' | 'rollingTwoMonths' | 'custom';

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

type WorkerEventRow = {
  order: Omit<OrderRow, 'items'>;
  item: ItemRow & { productType?: string };
  entry: StageTimelineEntry;
  stamp: number;
  earnings?: number;
  cancelled?: boolean;
  // Rejection-wage adjustments (migration 20260613120000): a flat QC incentive (+) or tailor
  // rework penalty (−). 'normal' (or undefined) = a regular completed-stage wage event.
  kind?: 'normal' | 'rejectionBonus' | 'reworkPenalty';
  adjustment?: boolean;
};

type DashboardPayload = {
  allOrders: OrderRow[];
  workers: WorkerRow[];
  workerEvents?: WorkerEventRow[];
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
    timeZone: 'Asia/Kolkata',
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
    timeZone: 'Asia/Kolkata',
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

const formatDateShort = (value?: string) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Kolkata',
  }).format(date);
};

const formatExcelTime = (value?: string) => {
  if (!value) return 'N/A';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  // Render in IST regardless of the exporter's browser TZ: shift +5:30 then read with UTC getters.
  const date = new Date(parsed.getTime() + 19800000);
  const day = date.getUTCDate();
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const month = months[date.getUTCMonth()];
  let hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const ampm = hours >= 12 ? 'pm' : 'am';
  hours = hours % 12;
  hours = hours ? hours : 12;
  const minStr = minutes < 10 ? `0${minutes}` : minutes;
  return `${day} ${month}, ${hours}:${minStr} ${ampm}`;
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
  } else if (preset === 'yesterday') {
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    from = startOfDay(yesterday);
    to = endOfDay(yesterday);
  } else if (preset === 'week') {
    // Monday→Sunday of the current week (matches the mobile app), not last 7 days.
    from = startOfDay(new Date(now));
    const dow = from.getDay();
    from.setDate(from.getDate() - (dow === 0 ? 6 : dow - 1));
    to = endOfDay(now);
  } else if (preset === 'month') {
    from = startOfDay(new Date(now.getFullYear(), now.getMonth(), 1));
    to = endOfDay(now);
  } else if (preset === 'rollingTwoMonths') {
    from = startOfDay(new Date(now.getFullYear(), now.getMonth() - 1, 1));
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

const WORKER_CACHE_PREFIX = 'indubindu:web-admin:worker-cache:';

const readCachedJson = <T,>(key: string): T | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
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

export default function WorkerDetailsPage() {
  const params = useParams<{ workerId: string }>();
  const router = useRouter();
  const workerId = Number(params?.workerId || 0);
  const stateId = getWebStateId();
  const [cachedData] = useState(() => readCachedJson<DashboardPayload & { savedAt?: string }>(`${WORKER_CACHE_PREFIX}${workerId}`));
  const [payload, setPayload] = useState<DashboardPayload | null>(cachedData || null);
  const [teamUsers, setTeamUsers] = useState<TeamUser[]>(cachedData?.workers || []);
  const [loading, setLoading] = useState(!cachedData?.workers?.length);
  const [error, setError] = useState<string | null>(null);
  const [preset, setPreset] = useState<DatePreset>('today');
  const [fromDraft, setFromDraft] = useState('');
  const [toDraft, setToDraft] = useState('');

  useEffect(() => {
    let alive = true;
    if (!cachedData?.workers?.length) {
      setLoading(true);
    }
    setError(null);
    apiGet<DashboardPayload>(`/api/workers/${workerId}`, stateId)
      .then((dashboard) => {
        if (!alive) return;
        setPayload(dashboard);
        setTeamUsers(dashboard.workers || []);
        writeCachedJson(`${WORKER_CACHE_PREFIX}${workerId}`, {
          ...dashboard,
          savedAt: new Date().toISOString(),
        });
        setLoading(false);
      })
      .catch((err) => {
        if (!alive) return;
        if (!cachedData?.workers?.length) {
          setError((err as Error).message || 'Unable to load worker details.');
        }
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [stateId, workerId, cachedData]);

  const getItemEarning = useCallback((role: string, item: any, rates?: any) => {
    if (role === 'handwork') return 0;
    if (!rates) return 0;
    const roleKey = role === 'tailor' ? 'stitching' : (role === 'cutting' ? 'cutting' : (role === 'qc' ? 'qc' : role));
    const roleRates = rates[roleKey];
    if (!roleRates) return 0;
    const productType = String(item.productType || '').trim() || '__misc__';

    if (roleRates[productType] !== undefined) {
      return roleRates[productType];
    }

    const normPT = productType.toLowerCase().replace(/_/g, '');
    const matchedKey = Object.keys(roleRates).find(
      (key) => key.toLowerCase().replace(/_/g, '') === normPT
    );
    if (matchedKey) {
      return roleRates[matchedKey];
    }

    return roleRates['__misc__'] ?? 0;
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
    if (Array.isArray(payload.workerEvents)) {
      return payload.workerEvents
        .filter((row) => Number(row.stamp || 0) >= range.fromMs && Number(row.stamp || 0) <= range.toMs)
        .sort((a, b) => Number(b.stamp || 0) - Number(a.stamp || 0));
    }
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

  const maxEarnings = useMemo(() => {
    if (!dailyRows.length) return 0;
    return Math.max(...dailyRows.map((row) => Number(row.earnings || 0)), 1);
  }, [dailyRows]);

  const chartRows = useMemo(() => {
    return [...dailyRows].reverse();
  }, [dailyRows]);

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

  const exportWorkerReport = useCallback(async () => {
    if (!worker) return;
    const XLSX = await import('xlsx');
    const safeName = String(worker.name || `Worker-${worker.id}`).replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '') || `Worker-${worker.id}`;

    const name = String(worker.name || `Worker-${worker.id}`);

    // Pull the worker's wage events for the EXACT selected interval (today / yesterday / week /
    // month / custom / year) via from/to, so the sheet always matches the chosen range — even a
    // custom range older than the profile's default rolling fetch window. Mirrors the multi-worker
    // export; on a network error we fall back to the already-loaded, range-filtered screen events.
    const fromMs = Number.isFinite(range.fromMs) ? range.fromMs : Number.NEGATIVE_INFINITY;
    const toMs = Number.isFinite(range.toMs) ? range.toMs : Number.POSITIVE_INFINITY;
    const fromQuery = Number.isFinite(range.fromMs)
      ? `?from=${encodeURIComponent(new Date(range.fromMs).toISOString())}&to=${encodeURIComponent(Number.isFinite(range.toMs) ? new Date(range.toMs).toISOString() : '')}`
      : '';
    let events: any[] = workerEvents;
    try {
      const data = await apiGet<{ workerEvents?: any[] }>(`/api/workers/${encodeURIComponent(String(worker.id))}${fromQuery}`, stateId);
      if (Array.isArray(data?.workerEvents)) {
        events = data.workerEvents.filter((row: any) => Number(row.stamp || 0) >= fromMs && Number(row.stamp || 0) <= toMs);
      }
    } catch {
      // keep the on-screen, range-filtered events as a fallback
    }

    // Same format and authoritative source as the multi-worker export on the wages tab: one row,
    // the worker's period total from the server wage ledger, beneficiary = their Team bank ID.
    const total = events.reduce(
      (sum, row) => sum + (Number(row.earnings ?? getItemEarning(worker.role || 'worker', row.item, null)) || 0),
      0,
    );
    const earnings = Math.round(total);
    const tds = Math.round(earnings * 0.01); // 1% TDS
    const payable = earnings - tds; // ~99% of earnings
    const rows = [{
      'S.No.': 1,
      WORKER: name,
      EARNINGS: earnings,
      TDS: tds,
      PAYABLE: payable,
      BENEFICIARYID: String(worker.bankId || '').trim(),
      REMARKS: `PAYMENT ${name}`,
    }];

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(rows, { header: ['S.No.', 'WORKER', 'EARNINGS', 'TDS', 'PAYABLE', 'BENEFICIARYID', 'REMARKS'] }),
      'Wages',
    );
    XLSX.writeFile(workbook, `${safeName}_Wages_${new Date().toISOString().slice(0, 10)}.xlsx`);
  }, [worker, workerEvents, getItemEarning, range, stateId]);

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
          <button className="shopify-nav-btn" onClick={() => router.push('/dashboard?tab=fabric')}>Fabric</button>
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
                      <option value="yesterday">Yesterday</option>
                      <option value="week">This week (Mon–Sun)</option>
                      <option value="month">This month</option>
                      <option value="rollingTwoMonths">Previous + current month</option>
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
                    {chartRows.length ? (
                      <div className="bar-chart-container">
                        <div className="bar-chart-y-axis">
                          <span>{formatMoney(maxEarnings)}</span>
                          <span>{formatMoney(maxEarnings * 0.75)}</span>
                          <span>{formatMoney(maxEarnings * 0.5)}</span>
                          <span>{formatMoney(maxEarnings * 0.25)}</span>
                          <span>Rs 0</span>
                        </div>
                        <div className="bar-chart-area-wrap">
                          <div className="bar-chart-grid-lines">
                            <div className="grid-line" />
                            <div className="grid-line" />
                            <div className="grid-line" />
                            <div className="grid-line" />
                            <div className="grid-line" />
                          </div>
                          <div className="bar-chart-bars">
                            {chartRows.map((row, i) => {
                              const heightPct = maxEarnings > 0 ? (row.earnings / maxEarnings) * 100 : 0;
                              const isZero = !(row.earnings > 0);
                              // With long ranges (~36 days) show ~12 labels max so they don't overlap.
                              const labelStep = Math.max(1, Math.ceil(chartRows.length / 12));
                              const showLabel = chartRows.length <= 14 || i % labelStep === 0 || i === chartRows.length - 1;
                              return (
                                <div key={row.date} className="bar-wrapper">
                                  <div className="bar-track">
                                    <div className="bar-tooltip">
                                      <span className="tooltip-date">{formatDate(row.date)}</span>
                                      <span className="tooltip-value">{formatMoney(row.earnings)}</span>
                                      <span className="tooltip-sub">{row.completedItems} items completed</span>
                                    </div>
                                    <div
                                      className={`bar-fill${isZero ? ' is-zero' : ''}`}
                                      style={{ height: isZero ? '3px' : `${Math.max(heightPct, 2)}%` }}
                                    />
                                  </div>
                                  <span className="bar-label">{showLabel ? formatDateShort(row.date) : ''}</span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="bar-chart-empty">
                        <p className="empty-text">No earnings recorded in this range.</p>
                      </div>
                    )}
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
                          {workerEvents.length ? workerEvents.slice(0, 80).map((row) => {
                            const amount = Number(row.earnings ?? getItemEarning(worker.role || 'worker', row.item, null));
                            const isPenalty = row.kind === 'reworkPenalty';
                            const isBonus = row.kind === 'rejectionBonus';
                            return (
                            <tr key={`${row.item.id}-${row.entry.stage}-${row.stamp}`}>
                              <td><Link className="link-btn" href={`/dashboard/orders/${encodeURIComponent(row.order.id)}`}>{row.order.orderNumber}</Link></td>
                              <td>
                                {row.item.productName} • {row.item.sku} • {row.item.size}
                                {row.cancelled ? (
                                  <span style={{ marginLeft: '8px', padding: '1px 8px', borderRadius: '999px', background: 'rgba(215,119,87,0.14)', color: '#c0492b', fontSize: '11px', fontWeight: 800, whiteSpace: 'nowrap' }}>
                                    Order cancelled
                                  </span>
                                ) : null}
                                {isPenalty ? (
                                  <span style={{ marginLeft: '8px', padding: '1px 8px', borderRadius: '999px', background: 'rgba(220,38,38,0.12)', color: '#dc2626', fontSize: '11px', fontWeight: 800, whiteSpace: 'nowrap' }}>
                                    Rework penalty
                                  </span>
                                ) : null}
                                {isBonus ? (
                                  <span style={{ marginLeft: '8px', padding: '1px 8px', borderRadius: '999px', background: 'rgba(19,115,51,0.12)', color: '#137333', fontSize: '11px', fontWeight: 800, whiteSpace: 'nowrap' }}>
                                    Rejection incentive
                                  </span>
                                ) : null}
                              </td>
                              <td style={isPenalty ? { color: '#dc2626', fontWeight: 800 } : (isBonus ? { color: '#137333', fontWeight: 800 } : undefined)}>
                                {isPenalty ? `– ${formatMoney(Math.abs(amount))}` : (isBonus ? `+ ${formatMoney(amount)}` : formatMoney(amount))}
                              </td>
                              <td>{formatDateTime(row.entry.completedAt || row.entry.startedAt)}</td>
                            </tr>
                            );
                          }) : <tr><td colSpan={4}><p className="empty-text">No completed item activity in this range.</p></td></tr>}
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
