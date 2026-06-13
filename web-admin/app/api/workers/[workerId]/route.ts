import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { getSupabase } from '@/lib/server/normalizedDb';
import { getWorkerItemEarningRate } from '@/lib/server/state';

export async function GET(request: Request, { params }: { params: { workerId: string } }) {
  const auth = await requireRoles(request, ['admin', 'manager', 'cutting', 'tailor', 'handwork', 'qc', 'packing']);
  if (!auth.ok) return auth.response;

  const workerId = Number(params?.workerId || 0);
  if (!workerId) return fail('workerId is required.', 400);

  const isManagerOrAdmin = auth.actor.role === 'admin' || auth.actor.role === 'manager';
  if (!isManagerOrAdmin && String(auth.actor.userId) !== String(workerId)) {
    return fail('Forbidden: You can only access your own profile details.', 403);
  }

  const supabase = getSupabase();
  if (!supabase) return fail('Supabase not initialized.', 500);

  try {
    // Fetch independent profile slices in parallel.
    
    // Get current date in IST (Kolkata)
    const getIstDate = (d: Date) => new Date(d.getTime() + 19800000);
    const realNow = new Date();
    const istNow = getIstDate(realNow);
    
    // String formatter YYYY-MM-DD
    const dateKey = (d: Date) => d.toISOString().slice(0, 10);
    
    // Optional explicit window (used by the bulk wages export so an arbitrary
    // selected period — incl. ranges older than the default rolling window — is
    // honoured). Accepts ISO timestamps or YYYY-MM-DD; falls back to the rolling
    // (previous + current month) window when absent. Both are IST work-date keys.
    const url = new URL(request.url);
    const toIstDateKey = (raw: string | null): string | null => {
      if (!raw) return null;
      const trimmed = raw.trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
      const parsed = new Date(trimmed);
      if (Number.isNaN(parsed.getTime())) return null;
      return dateKey(getIstDate(parsed));
    };
    const fromOverride = toIstDateKey(url.searchParams.get('from'));
    const toOverride = toIstDateKey(url.searchParams.get('to'));

    const endOfRollingStr = toOverride || dateKey(istNow);

    // Calculate start of previous month in IST
    const istStartOfRolling = new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth() - 1, 1));
    const startOfRollingStr = fromOverride || dateKey(istStartOfRolling);

    const [teamUserResult, ratesResult, assignedItemsResult, wageEventsResult, cancellationResult] = await Promise.all([
      supabase
        .from('indubindu_team_users')
        .select('id, name, role, phone, email, employee_id, bank_id, is_active')
        .eq('id', workerId)
        .maybeSingle(),
      supabase
        .from('indubindu_wages_rates')
        .select('item_category, rate'),
      supabase
        .from('indubindu_order_items')
        .select('id, order_id, order_number, product_name, sku, size, workflow_status, product_type, raw')
        .eq('raw->>assignedWorkerId', String(workerId))
        .not('workflow_status', 'in', '(shipped,delivered,cancelled)'),
      supabase
        .from('indubindu_worker_wage_events')
        .select('item_id, order_id, order_number, stage, wage_role, event_kind, earnings, completed_at, work_date')
        .eq('worker_id', workerId)
        .gte('work_date', startOfRollingStr)
        .lte('work_date', endOfRollingStr)
        .order('completed_at', { ascending: false })
        .limit(1000),
      // Cancellation compensation lives ONLY in this table (never in the wage-events
      // ledger), so the worker history must merge it in or cancelled orders never show
      // — the mobile app reads the same table. Optional slice: a missing table or any
      // error degrades to "no cancellations" rather than failing the whole profile.
      supabase
        .from('indubindu_worker_cancellation_notices')
        .select('id, item_id, order_id, order_number, product_name, compensation_earnings, stage_at_cancel, cancelled_at')
        .eq('worker_id', workerId)
        .gte('cancelled_at', startOfRollingStr)
        .lte('cancelled_at', `${endOfRollingStr}T23:59:59.999`)
        .order('cancelled_at', { ascending: false })
        .limit(500),
    ]);

    if (teamUserResult.error) throw new Error(teamUserResult.error.message);
    if (!teamUserResult.data) return fail('Worker not found.', 404);
    if (ratesResult.error) throw new Error(ratesResult.error.message);
    if (assignedItemsResult.error) throw new Error(assignedItemsResult.error.message);
    if (wageEventsResult.error) throw new Error(wageEventsResult.error.message);

    const teamUser = teamUserResult.data;
    const assignedItems = assignedItemsResult.data || [];
    const wageEvents = wageEventsResult.data || [];
    const cancellationNotices = cancellationResult.error ? [] : (cancellationResult.data || []);

    const ratesMap: Record<string, number> = {};
    if (ratesResult.data) {
      ratesResult.data.forEach((row: any) => {
        ratesMap[row.item_category] = Number(row.rate || 0);
      });
    }
    // Single global rejection wage (see migration 20260613120000). Recomputed on read from the
    // CURRENT rate (like the normal/cancellation earnings) rather than the stored ledger value.
    const rejectionRate = Number(ratesMap['rejection'] || 0);

    const noticeItemIds = cancellationNotices.map((n: any) => n.item_id).filter(Boolean);
    const noticeOrderIds = cancellationNotices.map((n: any) => n.order_id).filter(Boolean);
    const completedItemIds = [...new Set([...wageEvents.map((e: any) => e.item_id), ...noticeItemIds])].filter(Boolean);
    const activeOrderIds = assignedItems.map((item: any) => item.order_id).filter(Boolean);
    const eventOrderIds = wageEvents.map((event: any) => event.order_id).filter(Boolean);
    const orderIds = [...new Set([...activeOrderIds, ...eventOrderIds, ...noticeOrderIds])].filter(Boolean);

    const chunk = <T,>(arr: T[], size: number): T[][] => {
      const chunks: T[][] = [];
      for (let i = 0; i < arr.length; i += size) chunks.push(arr.slice(i, i + size));
      return chunks;
    };

    const [completedItemsResult, ordersResult] = await Promise.all([
      completedItemIds.length > 0
        ? supabase
            .from('indubindu_order_items')
            .select('id, order_id, order_number, product_name, sku, size, workflow_status, product_type, raw')
            .in('id', completedItemIds)
        : Promise.resolve({ data: [], error: null }),
      (async () => {
        const rows: any[] = [];
        for (const idChunk of chunk(orderIds, 500)) {
          const { data: ordersData, error: ordersErr } = await supabase
            .from('indubindu_orders')
            .select('id, order_number, customer_name, created_at')
            .in('id', idChunk);
          if (ordersErr) return { data: rows, error: ordersErr };
          if (ordersData) rows.push(...ordersData);
        }
        return { data: rows, error: null };
      })(),
    ]);

    const { data: completedItems, error: completedItemsErr } = completedItemsResult;
    const { data: orders, error: ordersErr } = ordersResult;

    if (completedItemsErr) throw new Error(completedItemsErr.message);
    if (ordersErr) throw new Error(ordersErr.message);

    // Combine active and completed items and filter duplicates
    const itemById = new Map<string, any>();
    [...assignedItems, ...(completedItems || [])].forEach((item) => {
      itemById.set(item.id, item);
    });
    const uniqueItems = Array.from(itemById.values());

    // 6. Structure client-side mapping for orders and items
    const itemsByOrder = new Map<string, any[]>();
    const mappedItemById = new Map<string, any>();
    uniqueItems.forEach((item: any) => {
      const bucket = itemsByOrder.get(item.order_id) || [];
      const mappedItem = {
        id: String(item.id),
        orderId: String(item.order_id),
        orderNumber: String(item.order_number || ''),
        productName: String(item.product_name || ''),
        sku: String(item.sku || 'UNKNOWN-SKU'),
        size: String(item.size || 'NA'),
        currentStage: String(item.workflow_status || 'pendingConfirmation'),
        assignedWorkerId: item.raw?.assignedWorkerId ? Number(item.raw.assignedWorkerId) : undefined,
        assignedWorkerName: String(item.raw?.assignedWorkerName || '') || undefined,
        stageTimeline: Array.isArray(item.raw?.stageTimeline) ? item.raw.stageTimeline : [],
        productType: item.product_type || item.raw?.productType || undefined,
      };
      bucket.push(mappedItem);
      mappedItemById.set(mappedItem.id, mappedItem);
      itemsByOrder.set(item.order_id, bucket);
    });

    const orderById = new Map(orders.map((order: any) => [String(order.id), order]));
    const workerEvents = wageEvents.map((event: any) => {
      const item = mappedItemById.get(String(event.item_id)) || {
        id: String(event.item_id || ''),
        orderId: String(event.order_id || ''),
        orderNumber: String(event.order_number || ''),
        productName: 'Item',
        sku: 'UNKNOWN-SKU',
        size: 'NA',
        currentStage: String(event.stage || ''),
        stageTimeline: [],
      };
      const order = orderById.get(String(event.order_id));
      const completedAt = String(event.completed_at || '');
      const eventKind = String(event.event_kind || 'stage');

      // Rejection adjustments break the normal per-item recompute: a QC rejection is a flat
      // +rejectionRate incentive (shown separately), a rework is a flat -rejectionRate penalty
      // (a negative entry, NOT clamped to 0). Normal stage rows keep recomputing from the item's
      // product-type rate as before.
      let earnings: number;
      let kind: 'normal' | 'rejectionBonus' | 'reworkPenalty' = 'normal';
      if (eventKind === 'qc_rejection') {
        earnings = rejectionRate;
        kind = 'rejectionBonus';
      } else if (eventKind === 'rework_penalty') {
        earnings = -rejectionRate;
        kind = 'reworkPenalty';
      } else {
        const computedEarnings = getWorkerItemEarningRate(teamUser.role, item, ratesMap);
        earnings = computedEarnings < 0 ? 0 : computedEarnings;
      }

      return {
        order: {
          id: String(event.order_id || item.orderId || ''),
          orderNumber: String(event.order_number || item.orderNumber || order?.order_number || ''),
          customer: String(order?.customer_name || 'Customer'),
          createdAt: order?.created_at,
        },
        item,
        entry: {
          stage: String(event.stage || ''),
          completedAt,
          workerId,
          workerName: teamUser.name,
          workDate: String(event.work_date || '').slice(0, 10),
        },
        stamp: Date.parse(completedAt) || 0,
        earnings,
        kind,
        adjustment: kind !== 'normal',
      };
    });

    // Cancellation history → wage rows. A cancelled-mid-work item still owes the
    // worker compensation (stored in the notices table), so we surface it in the
    // history list and in the earnings totals, exactly like the mobile app. It is
    // flagged `cancelled` so the UI labels it and so we don't count it as a
    // completed item.
    const istDateKey = (iso: string) => {
      const d = new Date(iso);
      return Number.isNaN(d.getTime()) ? '' : dateKey(getIstDate(d));
    };
    const cancellationEvents = cancellationNotices.map((n: any) => {
      const item = mappedItemById.get(String(n.item_id)) || {
        id: String(n.item_id || ''),
        orderId: String(n.order_id || ''),
        orderNumber: String(n.order_number || ''),
        productName: String(n.product_name || 'Item'),
        sku: 'UNKNOWN-SKU',
        size: 'NA',
        currentStage: 'cancelled',
        stageTimeline: [],
      };
      const order = orderById.get(String(n.order_id));
      const cancelledAt = String(n.cancelled_at || '');
      // Recompute from CURRENT rates (like the mobile app) so a rate change is
      // reflected immediately, instead of trusting the stored compensation_earnings
      // which can lag until the next rebuild. Fall back to the stored value only when
      // we couldn't resolve the item (and thus its product type).
      const recomputed = mappedItemById.has(String(n.item_id))
        ? getWorkerItemEarningRate(teamUser.role, item, ratesMap)
        : -1;
      const earnings = recomputed >= 0 ? recomputed : Math.max(0, Number(n.compensation_earnings || 0));
      return {
        order: {
          id: String(n.order_id || item.orderId || ''),
          orderNumber: String(n.order_number || item.orderNumber || order?.order_number || ''),
          customer: String(order?.customer_name || 'Customer'),
          createdAt: order?.created_at,
        },
        item: { ...item, productName: item.productName || String(n.product_name || 'Item') },
        entry: {
          stage: 'cancelled',
          completedAt: cancelledAt,
          workerId,
          workerName: teamUser.name,
          workDate: istDateKey(cancelledAt),
        },
        stamp: Date.parse(cancelledAt) || 0,
        earnings,
        cancelled: true,
      };
    });

    // De-duplicate cancelled items. A cancelled-mid-work item closes its active
    // stage entry with a `completedAt`, so the wage-rebuild trigger ALSO emits a
    // normal wage-ledger event for it (same worker, same stage, same amount) on
    // top of its cancellation notice. Merging both double-counted the item and its
    // pay. Keep ONLY the cancellation entry (labelled "Order cancelled") and drop
    // the duplicate normal wage event for the same item, so it is counted exactly
    // once with its compensation. (This route is scoped to one worker, so matching
    // on item_id is sufficient.)
    const cancelledItemIds = new Set(
      cancellationNotices.map((n: any) => String(n.item_id || '').trim()).filter(Boolean),
    );
    const dedupedWorkerEvents = workerEvents.filter(
      (ev: any) => !cancelledItemIds.has(String(ev.item?.id || '').trim()),
    );
    const allEvents = [...dedupedWorkerEvents, ...cancellationEvents].sort((a: any, b: any) => b.stamp - a.stamp);

    // Aggregation of events by work_date
    const wageRowsByDate = new Map<string, { completedItems: number; earnings: number }>();
    allEvents.forEach((ev: any) => {
      const dateStr = ev.entry.workDate || (ev.entry.completedAt || '').slice(0, 10) || '';
      if (!dateStr) return;
      const existing = wageRowsByDate.get(dateStr) || { completedItems: 0, earnings: 0 };
      // Count cancelled items in the in-range item count too, matching the app
      // (its period count = completed items + cancellation notices). Rejection/rework
      // adjustments move earnings only — they are not completed items, so they don't count.
      if (!ev.adjustment) existing.completedItems += 1;
      existing.earnings += ev.earnings;
      wageRowsByDate.set(dateStr, existing);
    });

    const wageKeys: string[] = [];
    for (const cursor = new Date(istStartOfRolling); cursor <= istNow; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
      wageKeys.push(dateKey(cursor));
    }

    const dailySeries = wageKeys.map((key) => ({
      date: key,
      completedItems: wageRowsByDate.get(key)?.completedItems || 0,
      earnings: wageRowsByDate.get(key)?.earnings || 0,
    }));

    const todayKey = wageKeys[wageKeys.length - 1] || dateKey(istNow); // IST, not raw UTC (dateKey(new Date()))
    // "This week" = Monday→Sunday of the current IST week (matches the mobile app),
    // not a rolling last-7-days window.
    const istWeekStart = new Date(istNow);
    const istDow = istWeekStart.getUTCDate() - istWeekStart.getUTCDay() + (istWeekStart.getUTCDay() === 0 ? -6 : 1);
    istWeekStart.setUTCDate(istDow);
    const weekStartKey = dateKey(istWeekStart);
    const weekKeys = new Set(wageKeys.filter((key) => key >= weekStartKey));
    const currentMonthPrefix = todayKey.slice(0, 7);
    const prevMonthDate = new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth() - 1, 1));
    const previousMonthPrefix = dateKey(prevMonthDate).slice(0, 7);

    const earningsToday = wageRowsByDate.get(todayKey)?.earnings || 0;
    const completedToday = wageRowsByDate.get(todayKey)?.completedItems || 0;
    const earningsWeek = dailySeries.reduce((sum, row) => weekKeys.has(row.date) ? sum + row.earnings : sum, 0);
    const earningsMonth = dailySeries.reduce((sum, row) => row.date.startsWith(currentMonthPrefix) ? sum + row.earnings : sum, 0);
    const earningsPrevMonth = dailySeries.reduce((sum, row) => row.date.startsWith(previousMonthPrefix) ? sum + row.earnings : sum, 0);
    const completedMonth = dailySeries.reduce((sum, row) => row.date.startsWith(currentMonthPrefix) ? sum + row.completedItems : sum, 0);
    const completedPrevMonth = dailySeries.reduce((sum, row) => row.date.startsWith(previousMonthPrefix) ? sum + row.completedItems : sum, 0);
    const productivityBase = completedMonth + Math.max(0, assignedItems.length);
    const productivityScore = productivityBase ? Math.round((completedMonth / productivityBase) * 100) : 0;

    const worker = {
      id: Number(teamUser.id),
      name: String(teamUser.name || '').trim(),
      role: teamUser.role,
      phone: teamUser.phone || undefined,
      email: teamUser.email || undefined,
      employeeId: teamUser.employee_id || undefined,
      bankId: teamUser.bank_id || undefined,
      isActive: teamUser.is_active !== false,
      completedToday,
      earningsToday,
      earningsWeek,
      earningsMonth,
      earningsPrevMonth,
      completedMonth,
      completedPrevMonth,
      productivityScore,
      dailySeries,
    };

    const mappedOrders = orders.map((order: any) => ({
      id: String(order.id),
      orderNumber: String(order.order_number || ''),
      customer: String(order.customer_name || 'Customer'),
      createdAt: order.created_at,
      items: itemsByOrder.get(order.id) || [],
    }));

    return ok({
      worker,
      workers: [worker],
      allOrders: mappedOrders,
      workerEvents: allEvents,
    });
  } catch (error) {
    console.error('[workers-details-api] query failed:', error);
    return fail('Unable to load worker details.', 500, (error as Error).message);
  }
}
