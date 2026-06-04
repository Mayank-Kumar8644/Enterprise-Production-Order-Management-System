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

const canonicalProductType = (value: unknown, pName = ''): string => {
  const token = String(value || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  const pNameLower = String(pName || '').trim().toLowerCase();
  
  if (token === 'misc' || token === '__misc__') {
    return '__misc__';
  }

  if (!token || token === 'none' || token === 'null' || token === 'undefined') {
    if (pNameLower.includes('kurta set') || pNameLower.includes('set of')) return 'kurta_set';
    if (pNameLower.includes('saree') || pNameLower.includes('sari')) return 'saree_dress';
    if (pNameLower.includes('jacket')) return pNameLower.includes('half') || pNameLower.includes('nehru') ? 'jackets_half' : 'jackets_full';
    if (pNameLower.includes('kurta') || pNameLower.includes('kaftan')) return 'kurta';
    if (pNameLower.includes('pants') || pNameLower.includes('pant') || pNameLower.includes('palazzo') || pNameLower.includes('salwar') || pNameLower.includes('plazo')) return 'pants';
    if (pNameLower.includes('top') || pNameLower.includes('shirt') || pNameLower.includes('blouse')) return 'top';
    if (pNameLower.includes('dress') || pNameLower.includes('anarkali')) return 'dress';
    return '__misc__';
  }

  if (token.includes('kurtaset') || token.includes('kurtapants') || token.includes('kurtapalazzo') || token.includes('kurtasalwar') || token.includes('kurtaplazo')) {
    return 'kurta_set';
  }
  if (token.includes('saree') || token.includes('sari')) {
    return 'saree_dress';
  }
  if (token.includes('jacket') || token.includes('blazer') || token.includes('nehru') || token.includes('bandhgala') || token.includes('sherwani')) {
    const isHalf = pNameLower.includes('half') || pNameLower.includes('nehru') || pNameLower.includes('sleeveless') || pNameLower.includes(' sleeveless') || pNameLower.includes('half sleeves') || pNameLower.includes('half sleeve');
    return isHalf ? 'jackets_half' : 'jackets_full';
  }
  if (token.includes('kurta') || token.includes('kaftan')) {
    return 'kurta';
  }
  if (token.includes('pants') || token.includes('pant') || token.includes('trouser') || token.includes('pajama') || token.includes('palazzo') || token.includes('salwar') || token.includes('plazo')) {
    return 'pants';
  }
  if (token.includes('top') || token.includes('shirt') || token.includes('blouse')) {
    return 'top';
  }
  if (token.includes('dress') || token.includes('anarkali')) {
    return 'dress';
  }
  if (token.includes('dupatta')) {
    return 'dupattas';
  }
  if (token.includes('suit')) {
    return 'suits';
  }

  return String(value || '')
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[\s-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase() || '__misc__';
};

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
    const { data: itemRows, error: itemError } = await supabase
      .from('indubindu_order_items')
      .select('product_type')
      .not('product_type', 'is', null)
      .order('created_at', { ascending: false })
      .limit(1000);

    if (itemError) throw itemError;

    // Fetch saved rates
    const { data: rateRows, error: rateError } = await supabase
      .from('indubindu_wages_rates')
      .select('item_category, rate');

    if (rateError) throw rateError;

    // Build ordered, canonical, de-duped product type list; blank → '__misc__'.
    // This keeps Shopify variants such as kurta_set, KurtaSet, KURTA_SET,
    // and "kurta set" in one wage bucket instead of falling to Miscellaneous.
    const seenTypes = new Set<string>();
    const productTypes: string[] = [];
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
