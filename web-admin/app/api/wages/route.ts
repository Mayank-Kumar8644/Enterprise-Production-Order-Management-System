import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY } from '@/lib/server/env';
import { canonicalProductType, productTypeLabel } from '@/lib/server/productType';

const getSupabase = () => {
  const key = SUPABASE_SERVICE_ROLE_KEY || SUPABASE_ANON_KEY;
  if (!SUPABASE_URL || !key) return null;
  return createClient(SUPABASE_URL, key, { auth: { persistSession: false } });
};

const ROLES = ['stitching', 'cutting', 'qc'] as const;
type WageRole = typeof ROLES[number];

/** Encode a (role, productType) pair into the item_category column value */
const encodeKey = (role: WageRole, productType: string) => `${role}__${canonicalProductType(productType)}`;

/** Decode item_category back into { role, productType } — returns null if not new-format */
const decodeKey = (key: string): { role: WageRole; productType: string } | null => {
  const sep = key.indexOf('__');
  if (sep < 0) return null;
  const role = key.slice(0, sep) as WageRole;
  if (!ROLES.includes(role)) return null;
  return { role, productType: canonicalProductType(key.slice(sep + 2)) };
};

export async function GET(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager']);
  if (!auth.ok) return auth.response;

  const supabase = getSupabase();
  if (!supabase) return fail('Supabase client not configured.', 500);

  try {
    // Fetch saved rates (small table: ~#types × 3 roles)
    const { data: rateRows, error: rateError } = await supabase
      .from('indubindu_wages_rates')
      .select('item_category, rate');

    if (rateError) throw rateError;

    // Build ordered, de-duped product type list of RAW Shopify types; blank →
    // '__misc__'. No grouping: each distinct Shopify type (KURTASET, KURTAS,
    // JACKETS, "FABRIC LENGTHS", Palazzos, …) is its own wage section.
    const seenTypes = new Set<string>();
    const productTypes: string[] = [];

    // Primary source: the product-type REGISTRY (a tiny ~37-row table kept
    // current by a trigger), exposed via indubindu_distinct_product_types().
    // This replaced a `select distinct` over the ~247k-row order_items table, so
    // opening the Wages tab is now O(#types), not O(#order_items). A new Shopify
    // type is registered on ingest and shows here automatically at rate 0.
    const { data: distinctTypes, error: distinctError } = await supabase
      .rpc('indubindu_distinct_product_types');
    if (distinctError && !/does not exist|schema cache|function/i.test(String(distinctError.message || ''))) {
      throw distinctError;
    }
    for (const row of (distinctTypes || [])) {
      const pt = canonicalProductType((row as any).product_type);
      if (!seenTypes.has(pt)) {
        seenTypes.add(pt);
        productTypes.push(pt);
      }
    }

    // Include any saved rate categories that aren't in active items/products
    for (const row of (rateRows || [])) {
      const decoded = decodeKey(String(row.item_category));
      if (decoded) {
        const pt = decoded.productType;
        if (!seenTypes.has(pt)) {
          seenTypes.add(pt);
          productTypes.push(pt);
        }
      }
    }

    // Ensure __misc__ is always present
    if (!seenTypes.has('__misc__')) {
      seenTypes.add('__misc__');
      productTypes.push('__misc__');
    }

    // Build nested rates map: { stitching: { KURTAS: 0, ... }, cutting: {...}, qc: {...} }
    const rates: Record<WageRole, Record<string, number>> = {
      stitching: {},
      cutting: {},
      qc: {},
    };

    // Seed all product types with 0 first
    for (const pt of productTypes) {
      for (const role of ROLES) {
        rates[role][pt] = 0;
      }
    }

    // Overlay saved values
    for (const row of (rateRows || [])) {
      const decoded = decodeKey(String(row.item_category));
      if (!decoded) continue;
      const { role, productType } = decoded;
      if (productTypes.includes(productType)) {
        rates[role][productType] = Number(row.rate ?? 0);
      }
    }

    // The wage key IS the raw Shopify product type now (no folding), so the
    // display label equals the key (with '__misc__' shown as "Miscellaneous").
    const labels: Record<string, string> = {};
    for (const pt of productTypes) labels[pt] = productTypeLabel(pt);

    // Rejection wage: a SINGLE global rate (not per role/product type), stored under the
    // sentinel item_category 'rejection'. Paid extra to QC on every rejection and deducted
    // from the tailor on every rework. See migration 20260613120000_rejection_wage.sql.
    const rejectionRow = (rateRows || []).find((row) => String(row.item_category) === 'rejection');
    const rejectionRate = Number(rejectionRow?.rate ?? 0) || 0;

    return ok({ productTypes, rates, labels, rejectionRate });
  } catch (error) {
    return fail('Unable to load wages data.', 500, (error as Error).message);
  }
}

export async function POST(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager']);
  if (!auth.ok) return auth.response;

  const supabase = getSupabase();
  if (!supabase) return fail('Supabase client not configured.', 500);

  try {
    const body = await request.json();
    // Expect: { rates: { stitching: { KURTAS: 120, ... }, cutting: {...}, qc: {...} }, rejectionRate?: number }
    const { rates, rejectionRate } = body as {
      rates: Record<string, Record<string, number>>;
      rejectionRate?: number;
    };

    if (!rates || typeof rates !== 'object') {
      return fail('Invalid request: rates must be an object.', 400);
    }

    const upsertRows: { item_category: string; rate: number; updated_at: string }[] = [];
    const now = new Date().toISOString();

    for (const role of ROLES) {
      const roleRates = rates[role];
      if (!roleRates || typeof roleRates !== 'object') continue;
      for (const [productType, rate] of Object.entries(roleRates)) {
        upsertRows.push({
          item_category: encodeKey(role, productType),
          rate: typeof rate === 'number' ? rate : 0,
          updated_at: now,
        });
      }
    }

    // The single rejection wage (sentinel key 'rejection'). Always upsert when provided so the
    // admin can set it to 0 (feature off) and have the rebuild clear the adjustment rows.
    if (rejectionRate !== undefined) {
      upsertRows.push({
        item_category: 'rejection',
        rate: typeof rejectionRate === 'number' && rejectionRate >= 0 ? rejectionRate : 0,
        updated_at: now,
      });
    }

    if (upsertRows.length === 0) return fail('No rates provided.', 400);

    const { error } = await supabase
      .from('indubindu_wages_rates')
      .upsert(upsertRows, { onConflict: 'item_category' });

    if (error) throw error;

    // Trigger rebuild of worker wages to propagate the new rates. The rebuild is now
    // non-destructive (no global ledger truncate), so a failure here leaves the
    // existing ledger intact rather than blanking it — but we must NOT report a blind
    // success, because the new rates would not yet be reflected. Surface it so the UI
    // can prompt a retry (rates are already saved; re-running propagates them).
    const { error: rebuildError } = await supabase.rpc('indubindu_rebuild_worker_wages');
    if (rebuildError) {
      console.error('Failed to trigger indubindu_rebuild_worker_wages:', rebuildError);
      return ok({
        success: true,
        rebuildOk: false,
        message: 'Rates saved, but recalculating worker wages failed. Please retry to apply the new rates.',
        rebuildError: rebuildError.message,
      });
    }

    return ok({ success: true, rebuildOk: true, message: 'Wages rates updated successfully.' });
  } catch (error) {
    return fail('Unable to save wages rates.', 500, (error as Error).message);
  }
}
