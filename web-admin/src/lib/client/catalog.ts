export type CatalogInventoryRow = {
  id: string;
  sku: string;
  size: string;
  quantity: number;
  source: string;
  isManualQuantity?: boolean;
  productId?: string;
  productHandle?: string;
  productTitle?: string;
  productVendor?: string;
  productType?: string;
  productTags?: string[];
  variantTitle?: string;
  variantPrice?: number;
  imageUrl?: string;
  descriptionHtml?: string;
  onlineStoreUrl?: string;
};

export type CatalogSizeGroup = {
  label: string;
  quantity: number;
  rows: CatalogInventoryRow[];
};

export type CatalogProductGroup = {
  key: string;
  sku: string;
  title: string;
  quantity: number;
  image?: string;
  productId?: string;
  productHandle?: string;
  productVendor?: string;
  productType?: string;
  productTags: string[];
  descriptionHtml?: string;
  onlineStoreUrl?: string;
  sizes: CatalogSizeGroup[];
  rows: CatalogInventoryRow[];
};

const STANDARD_SIZE_ORDER = ['XXS', 'XS', 'S', 'M', 'L', 'XL'];
const SPECIAL_SIZE_ORDER = ['FREE SIZE', 'FREE', 'ONE SIZE', 'N/A', 'NA'];

const normalizeSizeToken = (value: unknown) => {
  const token = String(value || '').trim().toUpperCase();
  if (!token) return 'N/A';
  return token
    .replace(/\s+/g, ' ')
    .replace(/[_.]+/g, ' ')
    .replace(/\s*\/\s*/g, '/')
    .trim();
};

const compactSizeToken = (value: unknown) => normalizeSizeToken(value).replace(/[^A-Z0-9]/g, '');

export const extractCatalogCode = (value: unknown) => {
  const token = String(value || '').trim();
  if (!token) return '';
  const matches = token.match(/\b[A-Z]{1,4}\d{1,3}[A-Z]\d{2,5}[A-Z]?\b/gi);
  return matches?.length ? String(matches[matches.length - 1]).toUpperCase() : '';
};

export const isGenericSku = (value: unknown) => {
  const token = String(value || '').trim();
  if (!token) return true;
  if (/^\d+$/.test(token)) return true;
  return ['default', 'default title', 'na', 'n/a'].includes(token.toLowerCase());
};

export const displayCatalogCode = (row: Partial<CatalogInventoryRow>) => {
  const sku = String(row.sku || '').trim();
  if (sku && !isGenericSku(sku)) return sku;
  return extractCatalogCode(row.productTitle)
    || extractCatalogCode(row.productHandle)
    || extractCatalogCode(row.productType)
    || sku
    || String(row.productId || row.id || '').trim();
};

export const displaySizeLabel = (value: unknown) => {
  const token = normalizeSizeToken(value);
  const compact = token.replace(/[^A-Z0-9]/g, '');
  if (!compact || compact === 'NA') return 'N/A';
  if (compact === 'FREESIZE' || compact === 'FREE') return 'Free Size';
  if (compact === 'ONESIZE' || compact === 'OS') return 'One Size';
  if (/^\d+XL$/.test(compact)) return compact;
  return token;
};

export const sortSizeRank = (value: unknown) => {
  const token = normalizeSizeToken(value);
  const compact = compactSizeToken(token);

  const standardIndex = STANDARD_SIZE_ORDER.indexOf(compact);
  if (standardIndex >= 0) return standardIndex;

  const numericXl = compact.match(/^(\d+)XL$/);
  if (numericXl) {
    return STANDARD_SIZE_ORDER.length + Number(numericXl[1]);
  }

  const specialIndex = SPECIAL_SIZE_ORDER.findIndex((entry) => compact === entry.replace(/[^A-Z0-9]/g, ''));
  if (specialIndex >= 0) {
    return 100 + specialIndex;
  }

  return 200 + token.localeCompare('');
};

export const sortSizes = <T extends { size?: string; variantTitle?: string }>(rows: T[]) => {
  return [...rows].sort((a, b) => {
    const byRank = sortSizeRank(a.size || a.variantTitle) - sortSizeRank(b.size || b.variantTitle);
    if (byRank !== 0) return byRank;
    return String(a.size || a.variantTitle || '').localeCompare(String(b.size || b.variantTitle || ''));
  });
};

export const groupInventoryBySku = (rows: CatalogInventoryRow[]): CatalogProductGroup[] => {
  const grouped = new Map<string, CatalogProductGroup>();

  rows.forEach((row) => {
    const sku = displayCatalogCode(row);
    if (!sku) return;
    const key = sku.toLowerCase();
    const quantity = Math.max(0, Math.floor(Number(row.quantity || 0)));
    const group = grouped.get(key) || {
      key,
      sku,
      title: row.productTitle || row.variantTitle || row.sku,
      quantity: 0,
      image: row.imageUrl,
      productId: row.productId,
      productHandle: row.productHandle,
      productVendor: row.productVendor,
      productType: row.productType,
      productTags: Array.isArray(row.productTags) ? row.productTags : [],
      descriptionHtml: row.descriptionHtml,
      onlineStoreUrl: row.onlineStoreUrl,
      sizes: [],
      rows: [],
    };

    group.quantity += quantity;
    if (!group.image && row.imageUrl) group.image = row.imageUrl;
    if (!group.productId && row.productId) group.productId = row.productId;
    if (!group.productHandle && row.productHandle) group.productHandle = row.productHandle;
    if (!group.productVendor && row.productVendor) group.productVendor = row.productVendor;
    if (!group.productType && row.productType) group.productType = row.productType;
    if (!group.descriptionHtml && row.descriptionHtml) group.descriptionHtml = row.descriptionHtml;
    if (!group.onlineStoreUrl && row.onlineStoreUrl) group.onlineStoreUrl = row.onlineStoreUrl;
    if (!group.productTags.length && Array.isArray(row.productTags) && row.productTags.length) {
      group.productTags = row.productTags;
    }

    group.rows.push(row);

    const sizeLabel = displaySizeLabel(row.size || row.variantTitle || 'N/A');
    const sizeGroup = group.sizes.find((entry) => entry.label === sizeLabel);
    if (sizeGroup) {
      sizeGroup.quantity += quantity;
      sizeGroup.rows.push(row);
    } else {
      group.sizes.push({
        label: sizeLabel,
        quantity,
        rows: [row],
      });
    }

    grouped.set(key, group);
  });

  return Array.from(grouped.values())
    .map((group) => ({
      ...group,
      sizes: sortSizes(group.sizes.map((entry) => ({ size: entry.label, variantTitle: entry.label }))).map((entry) => {
        const label = displaySizeLabel(entry.size || entry.variantTitle);
        const found = group.sizes.find((candidate) => candidate.label === label);
        return found || { label, quantity: 0, rows: [] };
      }),
      rows: sortSizes(group.rows),
    }))
    .sort((a, b) => a.title.localeCompare(b.title) || a.sku.localeCompare(b.sku));
};
