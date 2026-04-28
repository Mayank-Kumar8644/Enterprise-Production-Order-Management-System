'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Image from 'next/image';
import JsBarcode from 'jsbarcode';
import { BrandMotion } from '@/components/BrandMotion';
import { apiGet, getWebStateId } from '@/lib/client/api';

type MetaFieldEntry = {
  namespace?: string;
  key: string;
  value: string;
  type?: string;
};

type StageTimelineEntry = {
  stage: string;
  startedAt?: string;
  completedAt?: string;
  workerId?: number;
  workerName?: string;
};

type ItemRow = {
  id: string;
  orderId: string;
  productName: string;
  sku: string;
  size: string;
  quantity: number;
  barcode: string;
  currentStage: string;
  workflowStatus?: string;
  inventoryUsed?: boolean;
  inventoryQuantityUsed?: number;
  inventoryStatus?: 'pending' | 'in_stock' | 'out_of_stock';
  qrGeneratedAt?: string;
  qrGeneratedBy?: number;
  itemNotes?: string;
  adminNote?: string;
  customerNote?: string;
  unitPrice?: number;
  linePrice?: number;
  currencyCode?: string;
  metafields?: MetaFieldEntry[];
  stageTimeline?: StageTimelineEntry[];
  createdAt?: string;
  productImage?: string;
};

type InventoryRow = {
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
  variantBarcode?: string;
  imageUrl?: string;
  descriptionHtml?: string;
  onlineStoreUrl?: string;
};

type SessionUser = {
  id: number;
  name: string;
  role: string;
};

type ItemDetailsPayload = {
  order: { id: string; items: ItemRow[] };
  item: ItemRow;
};

type DashboardPayload = {
  readyInventory: InventoryRow[];
};

type CachedItemPayload = {
  item: ItemRow;
  variants: InventoryRow[];
  selectedSize: string;
  savedAt: string;
};

const ITEM_CACHE_PREFIX = 'indubindu:web-admin:item-cache:';
const SIZE_ORDER = ['XXS', 'XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', '6XL', '7XL'];

const normalizeText = (value: unknown) => String(value || '').trim().toLowerCase();

const sizeRank = (value: unknown) => {
  const token = String(value || '').trim().toUpperCase();
  const index = SIZE_ORDER.indexOf(token);
  return index >= 0 ? index : SIZE_ORDER.length + token.localeCompare('');
};

const formatDateTime = (value?: string) => {
  if (!value) return 'N/A';
  const stamp = new Date(value);
  if (Number.isNaN(stamp.getTime())) return 'N/A';
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(stamp);
};

const readCachedJson = <T,>(key: string): T | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
};

const writeCachedJson = (key: string, value: unknown) => {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage errors.
  }
};

const makeSyntheticVariant = (item: ItemRow): InventoryRow => ({
  id: item.id,
  sku: item.sku,
  size: item.size,
  quantity: item.quantity,
  source: 'shopify',
  productTitle: item.productName,
  variantTitle: item.size,
  variantPrice: item.unitPrice,
  variantBarcode: item.barcode,
  imageUrl: item.productImage,
});

const selectVariants = (item: ItemRow, inventory: InventoryRow[]) => {
  const itemTitle = normalizeText(item.productName);
  const itemSku = normalizeText(item.sku);
  const itemSize = normalizeText(item.size);

  const matched = inventory.filter((row) => {
    const rowTitle = normalizeText(row.productTitle || row.variantTitle || '');
    const rowSku = normalizeText(row.sku);
    const rowSize = normalizeText(row.size || row.variantTitle);
    return (
      rowTitle === itemTitle
      || rowTitle.includes(itemTitle)
      || itemTitle.includes(rowTitle)
      || rowSku === itemSku
      || rowSize === itemSize
    );
  });

  const rows = matched.length ? matched : [makeSyntheticVariant(item)];
  return rows
    .slice()
    .sort((a, b) => sizeRank(a.size || a.variantTitle) - sizeRank(b.size || b.variantTitle) || String(a.sku || '').localeCompare(String(b.sku || '')));
};

const stageLabel = (stage: string) => String(stage || '')
  .replace(/([a-z])([A-Z])/g, '$1 $2')
  .replace(/^./, (ch) => ch.toUpperCase());

export default function GenericItemDetailsPage() {
  const params = useParams<{ itemId: string }>();
  const router = useRouter();
  const stateId = getWebStateId();
  const itemId = String(params?.itemId || '').trim();

  const [cachedItem] = useState(() => readCachedJson<CachedItemPayload>(`${ITEM_CACHE_PREFIX}${itemId}`));
  const [loading, setLoading] = useState(!cachedItem?.item);
  const [error, setError] = useState<string | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [item, setItem] = useState<ItemRow | null>(cachedItem?.item || null);
  const [variants, setVariants] = useState<InventoryRow[]>(cachedItem?.variants || []);
  const [selectedSize, setSelectedSize] = useState(cachedItem?.selectedSize || cachedItem?.item?.size || '');
  const [searchQuery, setSearchQuery] = useState('');
  const barcodeSvgRef = useRef<SVGSVGElement | null>(null);

  const goBack = useCallback(() => {
    if (typeof window !== 'undefined' && window.history.length > 1) {
      router.back();
      return;
    }
    router.push('/dashboard?tab=inventory');
  }, [router]);

  const load = useCallback(async (options?: { background?: boolean }) => {
    if (!itemId) return;
    if (!options?.background) setLoading(true);
    setError(null);
    try {
      const [auth, itemPayload, dashboard] = await Promise.all([
        apiGet<{ user: SessionUser }>('/api/auth/me', stateId),
        apiGet<ItemDetailsPayload>(`/api/items/${encodeURIComponent(itemId)}`, stateId),
        apiGet<DashboardPayload>('/api/dashboard', stateId),
      ]);

      setUser(auth.user);
      setItem(itemPayload.item);

      const nextVariants = selectVariants(itemPayload.item, dashboard.readyInventory || []);
      setVariants(nextVariants);
      const nextSelectedSize = nextVariants.find((row) => row.size === itemPayload.item.size)?.size
        || nextVariants[0]?.size
        || itemPayload.item.size
        || '';
      setSelectedSize(nextSelectedSize);
      writeCachedJson(`${ITEM_CACHE_PREFIX}${itemId}`, {
        item: itemPayload.item,
        variants: nextVariants,
        selectedSize: nextSelectedSize,
        savedAt: new Date().toISOString(),
      });
    } catch (err) {
      if (!options?.background) {
        setError((err as Error).message || 'Unable to load item details.');
        setItem(null);
        setVariants([]);
      }
    } finally {
      if (!options?.background) setLoading(false);
    }
  }, [itemId, stateId]);

  useEffect(() => {
    void load({ background: Boolean(cachedItem?.item) });
  }, [load, cachedItem?.item]);

  useEffect(() => {
    if (!barcodeSvgRef.current || !item?.barcode) return;
    try {
      JsBarcode(barcodeSvgRef.current, item.barcode, {
        format: 'CODE128',
        displayValue: true,
        margin: 0,
        height: 72,
        fontSize: 12,
        lineColor: '#5f1f2a',
        background: 'transparent',
      });
    } catch {
      // Ignore barcode render failures and keep the text fallback visible.
    }
  }, [item?.barcode]);

  const filteredVariants = useMemo(() => {
    const token = normalizeText(searchQuery);
    if (!token) return variants;
    return variants.filter((row) => {
      const haystack = [
        row.productTitle,
        row.variantTitle,
        row.size,
        row.sku,
        row.variantBarcode,
        row.productType,
      ].map(normalizeText).join(' ');
      return haystack.includes(token);
    });
  }, [searchQuery, variants]);

  const selectedVariant = useMemo(() => {
    const exact = filteredVariants.find((row) => row.size === selectedSize || row.variantTitle === selectedSize);
    return exact || filteredVariants[0] || variants[0] || null;
  }, [filteredVariants, selectedSize, variants]);

  const selectedPrice = Number(selectedVariant?.variantPrice || item?.unitPrice || 0);
  const linePrice = Number(item?.linePrice || selectedPrice * Math.max(1, Number(item?.quantity || selectedVariant?.quantity || 1)));
  const totalQty = variants.reduce((sum, row) => sum + Math.max(0, Number(row.quantity || 0)), 0) || Number(item?.quantity || 0);
  const timelineRows = useMemo(() => {
    if (!item) return [] as Array<{ label: string; at?: string; worker?: string }>;

    const rows: Array<{ label: string; at?: string; worker?: string }> = [
      { label: 'Created At', at: item.createdAt },
    ];

    const stageTimeline = Array.isArray(item.stageTimeline) ? item.stageTimeline : [];
    stageTimeline.forEach((entry) => {
      rows.push({
        label: stageLabel(String(entry.stage || '')),
        at: String(entry.completedAt || entry.startedAt || ''),
        worker: String(entry.workerName || ''),
      });
    });

    return rows;
  }, [item]);

  if (loading) {
    return (
      <main className="page-shell loading-shell">
        <BrandMotion />
        <p className="loading-text">Loading item details...</p>
      </main>
    );
  }

  return (
    <main className="page-shell">
      <header className="page-header">
        <BrandMotion />
        <div className="header-actions">
          <div className="user-chip">
            <strong>{user?.name || 'User'}</strong>
            <span>{user?.role || 'role'}</span>
          </div>
          <button className="ghost-btn" type="button" onClick={() => goBack()}>Back</button>
        </div>
      </header>

      {error ? <p className="error-banner">{error}</p> : null}

      {!item ? null : (
        <section className="panel shopify-orders-panel">
          <div className="shopify-section-head">
            <div>
              <h2>{selectedVariant?.productTitle || item.productName}</h2>
              <p className="field-hint">{selectedVariant?.variantTitle || selectedVariant?.size || item.size || 'Variant'} • {totalQty} total units</p>
            </div>
            <div className="action-row">
              <span className={`status-pill status-${item.currentStage}`}>{item.currentStage}</span>
              <span className={`status-pill status-${selectedVariant?.source || 'shopify'}`}>{selectedVariant?.source || 'shopify'}</span>
            </div>
          </div>

          <div className="item-shopify-layout">
            <aside className="item-sidebar-card">
              <div className="item-sidebar-product">
                {selectedVariant?.imageUrl || item.productImage ? (
                  <Image
                    src={selectedVariant?.imageUrl || item.productImage || ''}
                    alt={selectedVariant?.productTitle || item.productName}
                    width={120}
                    height={120}
                    unoptimized
                    className="item-sidebar-thumb"
                  />
                ) : (
                  <div className="item-sidebar-thumb item-sidebar-thumb-fallback">No Image</div>
                )}
                <div>
                  <h3>{selectedVariant?.productTitle || item.productName}</h3>
                  <p className="field-hint">{variants.length} variants</p>
                  <span className="status-pill status-confirmed">Active</span>
                </div>
              </div>

              <input
                className="search-input"
                placeholder="Search variants"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
              />

              <div className="variant-list">
                {filteredVariants.length ? filteredVariants.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    className={row.size === selectedSize ? 'variant-row active' : 'variant-row'}
                    onClick={() => setSelectedSize(row.size)}
                  >
                    <span>{row.size || row.variantTitle || 'Default'}</span>
                    <small>{row.sku}</small>
                  </button>
                )) : (
                  <p className="field-hint">No matching variants found.</p>
                )}
              </div>
            </aside>

            <div className="item-detail-stack">
              <section className="item-detail-card">
                <div className="item-detail-hero">
                  {selectedVariant?.imageUrl || item.productImage ? (
                    <Image
                      src={selectedVariant?.imageUrl || item.productImage || ''}
                      alt={selectedVariant?.productTitle || item.productName}
                      width={260}
                      height={260}
                      unoptimized
                      className="item-detail-image"
                    />
                  ) : (
                    <div className="item-detail-image item-detail-image-fallback">No Image</div>
                  )}
                  <div className="item-detail-copy">
                    <h3>{selectedVariant?.variantTitle || selectedVariant?.size || item.size || 'Variant'}</h3>
                    <div className="item-badge-row">
                      <span className="status-pill status-confirmed">Size {selectedVariant?.size || item.size || 'N/A'}</span>
                      <span className="status-pill status-cod">{selectedVariant?.sku || item.sku}</span>
                    </div>
                    <p className="field-hint">Variant and inventory details for this product are shown here independent of any order.</p>
                  </div>
                </div>
              </section>

              <section className="item-detail-card">
                <h3>Size</h3>
                <div className="history-grid">
                  <div className="mini-row"><strong>Size</strong><span>{selectedVariant?.size || item.size || 'N/A'}</span></div>
                  <div className="mini-row"><strong>SKU</strong><span>{selectedVariant?.sku || item.sku}</span></div>
                  <div className="mini-row"><strong>Barcode</strong><span>{selectedVariant?.variantBarcode || item.barcode || 'N/A'}</span></div>
                  <div className="mini-row"><strong>Quantity</strong><span>{selectedVariant?.quantity ?? item.quantity}</span></div>
                </div>
              </section>

              <section className="item-detail-card">
                <h3>Price</h3>
                <div className="history-grid">
                  <div className="mini-row"><strong>Price</strong><span>{selectedPrice > 0 ? `Rs ${selectedPrice.toLocaleString('en-IN')}.00` : 'N/A'}</span></div>
                  <div className="mini-row"><strong>Line Total</strong><span>{linePrice > 0 ? `Rs ${linePrice.toLocaleString('en-IN')}.00` : 'N/A'}</span></div>
                  <div className="mini-row"><strong>Charge tax</strong><span>{selectedVariant?.source ? 'Yes' : 'N/A'}</span></div>
                  <div className="mini-row"><strong>Sell when out of stock</strong><span>Off</span></div>
                </div>
              </section>

              <section className="item-detail-card">
                <div className="shopify-section-head">
                  <h3>Inventory</h3>
                  <span className="field-hint">Live stock from Shopify snapshot</span>
                </div>
                <div className="history-grid">
                  <div className="mini-row"><strong>Source</strong><span>{selectedVariant?.source || 'shopify'}</span></div>
                  <div className="mini-row"><strong>On hand</strong><span>{selectedVariant?.quantity ?? 0}</span></div>
                  <div className="mini-row"><strong>Committed</strong><span>0</span></div>
                  <div className="mini-row"><strong>Available</strong><span>{Math.max(0, Number(selectedVariant?.quantity || 0))}</span></div>
                </div>
              </section>

              <section className="item-detail-card">
                <h3>Barcode</h3>
                <div className="barcode-row">
                  <svg ref={barcodeSvgRef} aria-label={`Barcode for ${item.barcode}`} className="item-barcode-svg" />
                  <div className="field-hint" style={{ wordBreak: 'break-all', textAlign: 'center' }}>{item.barcode}</div>
                </div>
              </section>

              <section className="item-detail-card">
                <h3>Shipping</h3>
                <div className="history-grid">
                  <div className="mini-row"><strong>Product type</strong><span>{selectedVariant?.productType || 'N/A'}</span></div>
                  <div className="mini-row"><strong>Vendor</strong><span>{selectedVariant?.productVendor || 'N/A'}</span></div>
                  <div className="mini-row"><strong>Handle</strong><span>{selectedVariant?.productHandle || 'N/A'}</span></div>
                  <div className="mini-row"><strong>Online store</strong><span>{selectedVariant?.onlineStoreUrl ? 'Available' : 'N/A'}</span></div>
                </div>
                {selectedVariant?.onlineStoreUrl ? (
                  <div className="action-row" style={{ marginTop: 12 }}>
                    <a className="ghost-btn" href={selectedVariant.onlineStoreUrl} target="_blank" rel="noreferrer">Open in Shopify</a>
                  </div>
                ) : null}
              </section>

              <section className="item-detail-card">
                <h3>Metafields</h3>
                {item.metafields?.length ? (
                  <div className="history-grid">
                    {item.metafields.map((field, index) => (
                      <div key={`${field.namespace || 'global'}-${field.key}-${index}`} className="mini-row" style={{ alignItems: 'flex-start' }}>
                        <strong>{field.namespace ? `${field.namespace}.` : ''}{field.key}</strong>
                        <span>{field.value}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="field-hint">No item metafields available.</p>
                )}
              </section>

              <section className="item-detail-card">
                <h3>Timeline</h3>
                <ol className="item-timeline-list">
                  {timelineRows.map((row, index) => (
                    <li key={`${item.id}-timeline-${index}`}>
                      <div>
                        <strong>{row.label}</strong>
                        {row.at ? <span className="field-hint">{formatDateTime(row.at)}</span> : null}
                        {row.worker ? <span className="field-hint">{row.worker}</span> : null}
                      </div>
                    </li>
                  ))}
                </ol>
              </section>

              {item.itemNotes || item.adminNote || item.customerNote ? (
                <section className="item-detail-card">
                  <h3>Notes</h3>
                  <p className="note-card-text">{item.itemNotes || item.adminNote || item.customerNote}</p>
                </section>
              ) : null}
            </div>
          </div>
        </section>
      )}
    </main>
  );
}
