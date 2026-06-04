// Single source of truth for the wage product type.
//
// PRODUCT DECISION (2026-06-05, supersedes the 2026-06-04 canonicalization):
// the wage category is the RAW Shopify product type, verbatim — NO grouping,
// NO synonym folding, NO name/SKU heuristics. Each distinct Shopify type
// (e.g. "KURTASET", "KURTAS", "DRESSES", "JACKETS", "FABRIC LENGTHS",
// "Palazzos", "Trousers") is its own wage field, and any new Shopify type
// auto-creates its own section. Casing/plural variants Shopify actually
// returns (e.g. "KURTASET" vs "KURTASETS", "Trousers" vs "TROUSERS") are kept
// as separate fields on purpose — they are distinct strings in Shopify.
//
// The only normalization applied is trimming and collapsing internal
// whitespace runs; an item with no Shopify product type at all falls to
// '__misc__' (the honest "no type set in Shopify" bucket).
//
// The function keeps the name `canonicalProductType` so existing call sites
// (ingestion, the wage rate key encode/decode, the /api/wages grid) keep
// working — it is now a near-identity passthrough rather than a folder.

export const MISC_PRODUCT_TYPE = '__misc__';

// `pName` is accepted for backward compatibility with legacy callers but is
// intentionally IGNORED — product type alone decides the wage.
export const canonicalProductType = (value: unknown, _pName = ''): string => {
  const raw = String(value ?? '').trim().replace(/\s+/g, ' ');
  const token = raw.toLowerCase();
  if (!raw || token === 'misc' || token === '__misc__' || token === 'none' || token === 'null' || token === 'undefined') {
    return MISC_PRODUCT_TYPE;
  }
  return raw;
};

// Human-readable label for a wage key. Since the key IS the raw Shopify type,
// the label is the key verbatim; only '__misc__' gets a friendly name.
export const productTypeLabel = (key: unknown): string => {
  const k = String(key ?? '').trim();
  if (!k || k === MISC_PRODUCT_TYPE || k.toLowerCase() === 'misc') return 'Miscellaneous';
  return k;
};
