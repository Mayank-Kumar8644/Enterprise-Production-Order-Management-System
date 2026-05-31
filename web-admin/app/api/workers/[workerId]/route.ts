import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { getSupabase } from '@/lib/server/normalizedDb';

export async function GET(request: Request, { params }: { params: { workerId: string } }) {
  const auth = await requireRoles(request, ['admin', 'manager']);
  if (!auth.ok) return auth.response;

  const workerId = Number(params?.workerId || 0);
  if (!workerId) return fail('workerId is required.', 400);

  const supabase = getSupabase();
  if (!supabase) return fail('Supabase not initialized.', 500);

  try {
    // 1. Fetch team user details
    const { data: teamUser, error: teamUserErr } = await supabase
      .from('indubindu_team_users')
      .select('*')
      .eq('id', workerId)
      .maybeSingle();

    if (teamUserErr) throw new Error(teamUserErr.message);
    if (!teamUser) return fail('Worker not found.', 404);

    // 2. Fetch rolling two-month daily series
    const today = new Date();
    const startOfRolling = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const startOfRollingStr = startOfRolling.toISOString().slice(0, 10);
    const endOfRollingStr = today.toISOString().slice(0, 10);

    const { data: dailyWages, error: dailyWagesErr } = await supabase
      .from('indubindu_worker_daily_wages')
      .select('work_date, completed_items, earnings')
      .eq('worker_id', workerId)
      .gte('work_date', startOfRollingStr)
      .lte('work_date', endOfRollingStr)
      .order('work_date', { ascending: true });

    if (dailyWagesErr) throw new Error(dailyWagesErr.message);

    // Construct daily series for the rolling window
    const dateKey = (d: Date) => {
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    };

    const wageKeys: string[] = [];
    for (const cursor = new Date(startOfRolling); cursor <= today; cursor.setDate(cursor.getDate() + 1)) {
      wageKeys.push(dateKey(cursor));
    }

    const wageRowsByDate = new Map<string, { completedItems: number; earnings: number }>();
    (dailyWages || []).forEach((row: any) => {
      const dateStr = String(row.work_date).slice(0, 10);
      wageRowsByDate.set(dateStr, {
        completedItems: Math.max(0, Number(row.completed_items || 0)),
        earnings: Math.max(0, Number(row.earnings || 0)),
      });
    });

    const dailySeries = wageKeys.map((key) => ({
      date: key,
      completedItems: wageRowsByDate.get(key)?.completedItems || 0,
      earnings: wageRowsByDate.get(key)?.earnings || 0,
    }));

    const todayKey = wageKeys[wageKeys.length - 1] || dateKey(new Date());
    const weekKeys = new Set(wageKeys.slice(-7));
    const currentMonthPrefix = todayKey.slice(0, 7);

    const earningsToday = wageRowsByDate.get(todayKey)?.earnings || 0;
    const completedToday = wageRowsByDate.get(todayKey)?.completedItems || 0;
    const earningsWeek = dailySeries.reduce((sum, row) => weekKeys.has(row.date) ? sum + row.earnings : sum, 0);
    const earningsMonth = dailySeries.reduce((sum, row) => row.date.startsWith(currentMonthPrefix) ? sum + row.earnings : sum, 0);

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
      dailySeries,
    };

    // 3. Query active items assigned to this worker
    const { data: assignedItems, error: assignedItemsErr } = await supabase
      .from('indubindu_order_items')
      .select('*')
      .eq('raw->>assignedWorkerId', String(workerId))
      .not('workflow_status', 'in', '(shipped,delivered,cancelled)');

    if (assignedItemsErr) throw new Error(assignedItemsErr.message);

    // 4. Query recent completed items via the indubindu_worker_wage_events ledger
    // This is the absolute most efficient way: it retrieves only the item IDs completed
    // by this worker within the 2-month window via indexes, then fetches item details
    // using primary key lookups, bypassing any expensive table scans or JSONB filters.
    const { data: wageEvents, error: wageEventsErr } = await supabase
      .from('indubindu_worker_wage_events')
      .select('item_id')
      .eq('worker_id', workerId)
      .gte('work_date', startOfRollingStr);

    if (wageEventsErr) throw new Error(wageEventsErr.message);

    const completedItemIds = [...new Set((wageEvents || []).map((e: any) => e.item_id))].filter(Boolean);

    const { data: completedItems, error: completedItemsErr } = completedItemIds.length > 0
      ? await supabase
          .from('indubindu_order_items')
          .select('*')
          .in('id', completedItemIds)
      : { data: [], error: null };

    if (completedItemsErr) throw new Error(completedItemsErr.message);

    // Combine active and completed items and filter duplicates
    const itemById = new Map<string, any>();
    [...(assignedItems || []), ...(completedItems || [])].forEach((item) => {
      itemById.set(item.id, item);
    });
    const uniqueItems = Array.from(itemById.values());

    // 5. Fetch associated parent orders
    const orderIds = [...new Set(uniqueItems.map((item) => item.order_id))].filter(Boolean);
    const orders: any[] = [];
    if (orderIds.length > 0) {
      const chunk = <T,>(arr: T[], size: number): T[][] => {
        const chunks: T[][] = [];
        for (let i = 0; i < arr.length; i += size) chunks.push(arr.slice(i, i + size));
        return chunks;
      };
      for (const idChunk of chunk(orderIds, 500)) {
        const { data: ordersData, error: ordersErr } = await supabase
          .from('indubindu_orders')
          .select('*')
          .in('id', idChunk);
        if (ordersErr) throw new Error(ordersErr.message);
        if (ordersData) orders.push(...ordersData);
      }
    }

    // 6. Structure client-side mapping for orders and items
    const itemsByOrder = new Map<string, any[]>();
    uniqueItems.forEach((item: any) => {
      const bucket = itemsByOrder.get(item.order_id) || [];
      bucket.push({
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
      });
      itemsByOrder.set(item.order_id, bucket);
    });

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
    });
  } catch (error) {
    console.error('[workers-details-api] query failed:', error);
    return fail('Unable to load worker details.', 500, (error as Error).message);
  }
}
