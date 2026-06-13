// Lightweight data-layer helpers for the InduBindu worker app.
//
// The app ships ONLY as a production APK that talks to the live web-admin API for every read and
// write (queue, lookups, item/order detail, transitions). The handful of helpers below talk to
// Supabase directly because they are not exposed as web-admin API endpoints: worker wage rates
// (used to show per-item earnings in the queue) and worker cancellation notices.
//
// The former in-memory "mock backend" — an offline DB, seed data, and an axios adapter that served
// requests locally — has been removed. It only ever ran in dev/local-adapter builds; a release APK
// is always remote (see src/api/client.ts), so none of that machinery executed in production.

import type { ManufacturingItem, User } from '../types';
import { supabaseClient, supabaseWriteClient } from '../lib/supabase';

// ── Supabase row helpers ──────────────────────────────────────────────────────

const isMissingTableError = (error: any) => {
  const message = String(error?.message || '');
  const code = String(error?.code || '');
  return code === 'PGRST205' || /Could not find the table/i.test(message);
};

const chunkArray = <T,>(items: T[], size: number) => {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
};

const fetchSupabaseRowsByIds = async (
  table: string,
  column: string,
  ids: string[],
  options?: { orderBy?: string; ascending?: boolean },
) => {
  const client = supabaseWriteClient || supabaseClient;
  if (!client || !ids.length) return [];

  const rows: any[] = [];
  for (const chunk of chunkArray(Array.from(new Set(ids)).filter(Boolean), 100)) {
    let query = client.from(table).select('*').in(column, chunk);
    if (options?.orderBy) {
      query = query.order(options.orderBy, { ascending: options.ascending ?? true });
    }
    const { data, error } = await query;
    if (error) {
      if (isMissingTableError(error)) return [];
      throw error;
    }
    rows.push(...(data || []));
  }

  return rows;
};

// ── Wage rates ────────────────────────────────────────────────────────────────

export const mockWagesRates: Record<string, Record<string, number>> = {
  stitching: {},
  cutting: {},
  qc: {},
};

// Single global rejection wage: paid EXTRA to QC on every rejection, DEDUCTED from the tailor
// on every rework (every occurrence). Stored under the sentinel rate key 'rejection'.
let mockRejectionRate = 0;
export const getRejectionRate = () => mockRejectionRate;

const canonicalWageProductType = (value: unknown) => {
  const token = String(value || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (token === 'misc' || token === '__misc__') {
    return '__misc__';
  }
  return String(value || '')
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[\s-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase() || '__misc__';
};

export const syncMockWagesRates = async () => {
  const client = supabaseWriteClient || supabaseClient;
  if (!client) return;
  try {
    const { data } = await client
      .from('indubindu_wages_rates')
      .select('item_category, rate');
    if (data && data.length > 0) {
      // Reset before repopulating
      mockWagesRates.stitching = {};
      mockWagesRates.cutting = {};
      mockWagesRates.qc = {};
      mockRejectionRate = 0;
      data.forEach((row: any) => {
        const key = String(row.item_category || '');
        // The single global rejection wage (no role/product split).
        if (key === 'rejection') {
          mockRejectionRate = Number(row.rate ?? 0) || 0;
          return;
        }
        const sep = key.indexOf('__');
        if (sep < 0) return;
        const role = key.slice(0, sep);           // 'stitching' | 'cutting' | 'qc'
        const productType = canonicalWageProductType(key.slice(sep + 2));   // e.g. 'kurta_set', '__misc__'
        if (!mockWagesRates[role]) return;
        mockWagesRates[role][productType] = Number(row.rate ?? 0);
      });
    }
  } catch (err) {
    console.warn('Failed to load custom wages rates in mockBackend:', err);
  }
};

/**
 * Returns the wage for one completed item for the given worker role.
 * Uses the item's productType directly after canonicalizing case/camel/underscore variants.
 *   - Blank/missing productType maps to the '__misc__' bucket
 *   - Returns 0 if the product type is not configured yet
 */
export const getWorkerItemEarningRate = (role: User['role'], item: ManufacturingItem): number => {
  const roleKey = role === 'tailor' ? 'stitching' : role; // tailor → stitching bucket
  const roleRates = mockWagesRates[roleKey];
  if (!roleRates) return 0;
  const productType = canonicalWageProductType(item.productType);

  if (roleRates[productType] !== undefined) {
    return roleRates[productType];
  }

  const normPT = productType.replace(/_/g, '');
  const matchedKey = Object.keys(roleRates).find(
    (key) => canonicalWageProductType(key).replace(/_/g, '') === normPT
  );
  if (matchedKey) {
    return roleRates[matchedKey];
  }

  return roleRates['__misc__'] ?? 0;
};

// ── Cancellation Notice helpers ────────────────────────────────────────────────

export type WorkerCancellationNotice = {
  id: string;
  itemId: string;
  orderId: string;
  orderNumber: string;
  productName: string;
  productImage?: string;
  sku?: string;
  size?: string;
  compensationEarnings: number;
  stageAtCancel: string;
  cancelledAt: string;
};

/**
 * Fetches undismissed cancellation notices for the given worker from Supabase.
 * Returns an empty array if the table doesn't exist or the worker has no notices.
 * Lightweight: hits only the small notices table filtered by worker_id + dismissed_at IS NULL.
 * compensationEarnings is computed dynamically from current wage rates (not the stored DB value)
 * so changes to wage prices are immediately reflected.
 */
export const fetchWorkerCancellationNotices = async (workerId: number, includeDismissed = false, workerRole?: User['role']): Promise<WorkerCancellationNotice[]> => {
  const client = supabaseWriteClient || supabaseClient;
  if (!client || !workerId) return [];
  try {
    let query = client
      .from('indubindu_worker_cancellation_notices')
      .select('id, item_id, order_id, order_number, product_name, compensation_earnings, stage_at_cancel, cancelled_at')
      .eq('worker_id', workerId);
    if (!includeDismissed) {
      query = query.is('dismissed_at', null);
    }
    const { data, error } = await query
      .order('cancelled_at', { ascending: false })
      .limit(includeDismissed ? 100 : 20);
    if (error) {
      if (error.code === '42P01' || /does not exist|schema cache/i.test(String(error.message || ''))) return [];
      throw error;
    }
    const notices = (data || []).map((row: any): WorkerCancellationNotice => ({
      id: String(row.id || ''),
      itemId: String(row.item_id || ''),
      orderId: String(row.order_id || ''),
      orderNumber: String(row.order_number || ''),
      productName: String(row.product_name || ''),
      compensationEarnings: Math.max(0, Number(row.compensation_earnings || 0)),
      stageAtCancel: String(row.stage_at_cancel || ''),
      cancelledAt: String(row.cancelled_at || ''),
    }));
    const itemIds = notices.map((notice) => notice.itemId).filter(Boolean);
    if (!itemIds.length) return notices;

    const itemRows = await fetchSupabaseRowsByIds('indubindu_order_items', 'id', itemIds);
    const itemById = new Map(itemRows.map((item: any) => {
      const raw = item?.raw && typeof item.raw === 'object' && !Array.isArray(item.raw) ? item.raw : {};
      return [String(item.id || '').trim(), item];
    }));

    return notices.map((notice) => {
      const item = itemById.get(notice.itemId) || {};
      const raw = item?.raw && typeof item.raw === 'object' && !Array.isArray(item.raw) ? item.raw : {};
      const imageUrl = String(item.image_url || raw.productImage || '').trim();
      const sku = String(item.sku || raw.displaySku || item.product_code || '').trim();
      const size = String(item.size || raw.size || 'NA').trim();

      // Dynamically recompute earnings from current wage rates so admin price changes are reflected
      let computedEarnings = notice.compensationEarnings;
      if (workerRole) {
        const productType = String(item.product_type || raw.productType || '').trim();
        const fakeItem = { productType } as ManufacturingItem;
        const dynamic = getWorkerItemEarningRate(workerRole, fakeItem);
        if (dynamic >= 0) computedEarnings = dynamic;
      }

      return {
        ...notice,
        compensationEarnings: computedEarnings,
        productImage: imageUrl || undefined,
        sku: sku || undefined,
        size: size || undefined,
        productName: notice.productName || String(item.product_name || '').trim() || 'Item',
      };
    });
  } catch (err) {
    console.warn('[cancel-notice] Failed to fetch cancellation notices:', err);
    return [];
  }
};

/**
 * Marks a cancellation notice as dismissed (so the popup doesn't show again).
 */
export const dismissCancellationNotice = async (noticeId: string): Promise<void> => {
  const client = supabaseWriteClient || supabaseClient;
  if (!client || !noticeId) return;
  try {
    await client
      .from('indubindu_worker_cancellation_notices')
      .update({ dismissed_at: new Date().toISOString() })
      .eq('id', noticeId);
  } catch (err) {
    console.warn('[cancel-notice] Failed to dismiss notice:', err);
  }
};

// ── Hold Notice helpers ─────────────────────────────────────────────────────────
// Created when an order is put ON HOLD while a worker is actively working. Unlike cancellation, the
// worker's pay is recorded in the normal wage ledger (the active stage entry is closed), so it shows
// in their normal earnings. This notice is ONLY a one-time popup ("put on hold, you've been paid") —
// its earnings are NOT folded into totals (that would double-count the ledger event).

export type WorkerHoldNotice = {
  id: string;
  itemId: string;
  orderId: string;
  orderNumber: string;
  productName: string;
  compensationEarnings: number;
  stageAtHold: string;
  heldAt: string;
};

export const fetchWorkerHoldNotices = async (workerId: number, workerRole?: User['role']): Promise<WorkerHoldNotice[]> => {
  const client = supabaseWriteClient || supabaseClient;
  if (!client || !workerId) return [];
  try {
    const { data, error } = await client
      .from('indubindu_worker_hold_notices')
      .select('id, item_id, order_id, order_number, product_name, compensation_earnings, stage_at_hold, held_at')
      .eq('worker_id', workerId)
      .is('dismissed_at', null)
      .order('held_at', { ascending: false })
      .limit(20);
    if (error) {
      if (error.code === '42P01' || /does not exist|schema cache/i.test(String(error.message || ''))) return [];
      throw error;
    }
    const notices = (data || []).map((row: any): WorkerHoldNotice => ({
      id: String(row.id || ''),
      itemId: String(row.item_id || ''),
      orderId: String(row.order_id || ''),
      orderNumber: String(row.order_number || ''),
      productName: String(row.product_name || ''),
      compensationEarnings: Math.max(0, Number(row.compensation_earnings || 0)),
      stageAtHold: String(row.stage_at_hold || ''),
      heldAt: String(row.held_at || ''),
    }));
    const itemIds = notices.map((notice) => notice.itemId).filter(Boolean);
    if (!itemIds.length) return notices;

    const itemRows = await fetchSupabaseRowsByIds('indubindu_order_items', 'id', itemIds);
    const itemById = new Map(itemRows.map((item: any) => [String(item.id || '').trim(), item]));

    return notices.map((notice) => {
      const item: any = itemById.get(notice.itemId) || {};
      const raw = item?.raw && typeof item.raw === 'object' && !Array.isArray(item.raw) ? item.raw : {};
      // Recompute from current rates so the popup amount matches what the ledger actually paid.
      let computedEarnings = notice.compensationEarnings;
      if (workerRole) {
        const productType = String(item.product_type || raw.productType || '').trim();
        const dynamic = getWorkerItemEarningRate(workerRole, { productType } as ManufacturingItem);
        if (dynamic >= 0) computedEarnings = dynamic;
      }
      return {
        ...notice,
        compensationEarnings: computedEarnings,
        productName: notice.productName || String(item.product_name || '').trim() || 'Item',
      };
    });
  } catch (err) {
    console.warn('[hold-notice] Failed to fetch hold notices:', err);
    return [];
  }
};

export const dismissHoldNotice = async (noticeId: string): Promise<void> => {
  const client = supabaseWriteClient || supabaseClient;
  if (!client || !noticeId) return;
  try {
    await client
      .from('indubindu_worker_hold_notices')
      .update({ dismissed_at: new Date().toISOString() })
      .eq('id', noticeId);
  } catch (err) {
    console.warn('[hold-notice] Failed to dismiss notice:', err);
  }
};

// ── Active-data refresh ─────────────────────────────────────────────────────────
//
// Previously this pulled the entire manufacturing queue into an in-memory DB on every call —
// ~MBs to every phone, on a timer — even though the queue, scans, and detail screens all read
// from the remote API instead. Nothing consumed that snapshot in a production build, so the pull
// has been removed. We keep the function (and its call sites) and use it to refresh wage rates,
// which the queue screen does need for the per-item earnings display. `force` is accepted for
// call-site compatibility (pull-to-refresh) and is a no-op here since the rate fetch is cheap.
export const refreshActiveDatabase = async (_options?: { force?: boolean }): Promise<void> => {
  await syncMockWagesRates();
};
