import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY } from '@/lib/server/env';

const getSupabase = () => {
  const key = SUPABASE_SERVICE_ROLE_KEY || SUPABASE_ANON_KEY;
  if (!SUPABASE_URL || !key) return null;
  return createClient(SUPABASE_URL, key, { auth: { persistSession: false } });
};

const ROLES = ['stitching', 'cutting', 'qc'] as const;
type WageRole = typeof ROLES[number];

/** Encode a (role, productType) pair into the item_category column value */
const encodeKey = (role: WageRole, productType: string) => `${role}__${productType}`;

/** Decode item_category back into { role, productType } — returns null if not new-format */
const decodeKey = (key: string): { role: WageRole; productType: string } | null => {
  const sep = key.indexOf('__');
  if (sep < 0) return null;
  const role = key.slice(0, sep) as WageRole;
  if (!ROLES.includes(role)) return null;
  return { role, productType: key.slice(sep + 2) };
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
    const { data: itemRows, error: itemError } = await supabase
      .from('indubindu_order_items')
      .select('product_type')
      .not('product_type', 'is', null)
      .order('created_at', { ascending: false })
      .limit(1000);

    if (itemError) throw itemError;

    // Build ordered, de-duped product type list; blank → '__misc__'
    const seenTypes = new Set<string>();
    const productTypes: string[] = [];
    for (const row of [...(productRows || []), ...(itemRows || [])]) {
      const pt = String(row.product_type || '').trim() || '__misc__';
      if (!seenTypes.has(pt)) {
        seenTypes.add(pt);
        productTypes.push(pt);
      }
    }
    // Ensure __misc__ is always present
    if (!seenTypes.has('__misc__')) productTypes.push('__misc__');

    // Fetch saved rates
    const { data: rateRows, error: rateError } = await supabase
      .from('indubindu_wages_rates')
      .select('item_category, rate');

    if (rateError) throw rateError;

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

    return ok({ productTypes, rates });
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

    return ok({ success: true, message: 'Wages rates updated successfully.' });
  } catch (error) {
    return fail('Unable to save wages rates.', 500, (error as Error).message);
  }
}
