// Single source of truth for turning a Shopify product type into a canonical
// wage-category key, and for displaying that key as a clean human label.
//
// IMPORTANT (per product decision 2026-06-04): wage categorization is driven by
// the Shopify product type ONLY — never the product name or SKU. The optional
// `pName` argument exists for legacy callers but the sync path passes type only,
// so an item with no Shopify product type deterministically falls to '__misc__'
// (the genuine "no type set in Shopify" bucket) rather than being guessed.
//
// Canonicalization folds messy Shopify casing/pluralization into one stable key
// ("KURTASET" / "Kurta Set" / "kurta_set" → kurta_set) so existing saved rates
// keep matching, while any genuinely new product type (e.g. "Fabric") gets its
// own clean key and therefore auto-creates its own wage section.

export const MISC_PRODUCT_TYPE = '__misc__';

export const canonicalProductType = (value: unknown, pName = ''): string => {
  const token = String(value || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  const pNameLower = String(pName || '').trim().toLowerCase();

  if (token === 'misc' || token === '__misc__') {
    return MISC_PRODUCT_TYPE;
  }

  if (!token || token === 'none' || token === 'null' || token === 'undefined') {
    if (pNameLower.includes('kurta set') || pNameLower.includes('set of')) return 'kurta_set';
    if (pNameLower.includes('saree') || pNameLower.includes('sari')) return 'saree_dress';
    if (pNameLower.includes('jacket')) return pNameLower.includes('half') || pNameLower.includes('nehru') ? 'jackets_half' : 'jackets_full';
    if (pNameLower.includes('kurta') || pNameLower.includes('kaftan')) return 'kurta';
    if (pNameLower.includes('pants') || pNameLower.includes('pant') || pNameLower.includes('palazzo') || pNameLower.includes('salwar') || pNameLower.includes('plazo')) return 'pants';
    if (pNameLower.includes('top') || pNameLower.includes('shirt') || pNameLower.includes('blouse')) return 'top';
    if (pNameLower.includes('dress') || pNameLower.includes('anarkali')) return 'dress';
    return MISC_PRODUCT_TYPE;
  }

  if (token.includes('kurtaset') || token.includes('kurtapants') || token.includes('kurtapalazzo') || token.includes('kurtasalwar') || token.includes('kurtaplazo')) {
    return 'kurta_set';
  }
  if (token.includes('saree') || token.includes('sari')) {
    return 'saree_dress';
  }
  if (token.includes('jacket') || token.includes('blazer') || token.includes('nehru') || token.includes('bandhgala') || token.includes('sherwani')) {
    const isHalf = pNameLower.includes('half') || pNameLower.includes('nehru') || pNameLower.includes('sleeveless') || pNameLower.includes('half sleeves') || pNameLower.includes('half sleeve');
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

  // Unknown but non-empty Shopify type → its own clean snake_case key so it
  // auto-creates a dedicated wage section (e.g. "Fabric" → fabric).
  return String(value || '')
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[\s-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase() || MISC_PRODUCT_TYPE;
};

// Human-readable label for a canonical key, shown to admins/managers.
// '__misc__' → 'Miscellaneous'; 'kurta_set' → 'Kurta Set'; 'fabric' → 'Fabric'.
export const productTypeLabel = (key: unknown): string => {
  const k = String(key || '').trim();
  if (!k || k === MISC_PRODUCT_TYPE || k.toLowerCase() === 'misc') return 'Miscellaneous';
  return k
    .replace(/_+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map((word) => word ? word.charAt(0).toUpperCase() + word.slice(1) : word)
    .join(' ');
};
