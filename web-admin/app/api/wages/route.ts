import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY } from '@/lib/server/env';
import { canonicalProductType } from '@/lib/server/productType';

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
    const { data: productRows, error: productError } = await supabase
      .from('indubindu_inventory_products')
      .select('product_type')
      .not('product_type', 'is', null)
      .limit(1000);

    if (productError && !/does not exist|schema cache/i.test(String(productError.message || ''))) {
      throw productError;
    }

    // Keep the fallback bounded. This endpoint only needs category names for rate setup.
    // `raw` carries shopifyProductType, the original Shopify label we show admins.
    const { data: itemRows, error: itemError } = await supabase
      .from('indubindu_order_items')
      .select('product_type, raw')
      .not('product_type', 'is', null)
      .order('created_at', { ascending: false })
      .limit(1000);

    if (itemError) throw itemError;

    // The wage key IS the raw Shopify product type now (no folding), so the label
    // equals the key. We still build this map from raw.shopifyProductType as a
    // fallback display label for any older row whose key predates the raw re-key.
    const labelCounts = new Map<string, Map<string, number>>();
    for (const row of (itemRows || [])) {
      const key = canonicalProductType((row as any).product_type);
      const rawName = String((row as any).raw?.shopifyProductType || '').trim();
      if (!rawName) continue;
      const counts = labelCounts.get(key) || new Map<string, number>();
      counts.set(rawName, (counts.get(rawName) || 0) + 1);
      labelCounts.set(key, counts);
    }
    const labels: Record<string, string> = {};
    for (const [key, counts] of labelCounts.entries()) {
      labels[key] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
    }

    // Fetch saved rates
    const { data: rateRows, error: rateError } = await supabase
      .from('indubindu_wages_rates')
      .select('item_category, rate');

    if (rateError) throw rateError;

    // Build ordered, de-duped product type list of RAW Shopify types; blank →
    // '__misc__'. No grouping: each distinct Shopify type (KURTASET, KURTAS,
    // JACKETS, "FABRIC LENGTHS", Palazzos, …) is its own wage section.
    const seenTypes = new Set<string>();
    const productTypes: string[] = [];

    // Primary source: the COMPLETE distinct set of product types across all
    // order_items + inventory_products (not just the recent 1000), so every
    // category — including any new Shopify type — gets a wage section. Falls
    // back silently to the recent-rows scan if the RPC isn't deployed yet.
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

    for (const row of [...(productRows || []), ...(itemRows || [])]) {
      const pt = canonicalProductType(row.product_type);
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

    return ok({ productTypes, rates, labels });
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
    // Expect: { rates: { stitching: { KURTAS: 120, ... }, cutting: {...}, qc: {...} } }
    const { rates } = body as { rates: Record<string, Record<string, number>> };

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
