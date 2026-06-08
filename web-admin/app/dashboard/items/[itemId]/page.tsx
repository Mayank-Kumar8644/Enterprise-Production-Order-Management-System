'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Image from 'next/image';
import { BrandMotion } from '@/components/BrandMotion';
import { apiGet, getWebStateId } from '@/lib/client/api';
import { displayCatalogCode, displaySizeLabel, sortSizes, type CatalogInventoryRow } from '@/lib/client/catalog';
import { formatTimelineActorLabel } from '@/lib/shared/timelineDisplay';

type StageTimelineEntry = {
  stage: string;
  startedAt?: string;
  completedAt?: string;
  workerId?: number;
  workerName?: string;
  qcApproved?: boolean;
  qcRejectionReason?: string;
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
  stageTimeline?: StageTimelineEntry[];
  createdAt?: string;
  productImage?: string;
  qcDecision?: { approved: boolean; rejectionReason?: string; inspectedAt?: string };
};

type OrderPayload = {
  order: { id: string; items: ItemRow[] };
  item: ItemRow;
};

type SessionUser = {
  id: number;
  name: string;
  role: string;
};

type ItemCache = {
  item: ItemRow;
  inventory: CatalogInventoryRow[];
  selectedSize?: string;
  savedAt: string;
};

const ITEM_CACHE_PREFIX = 'indubindu:web-admin:item-cache:';
const NAV_LINKS = [
  { label: 'Home', path: '/dashboard' },
  { label: 'Orders', path: '/dashboard?tab=orders' },
  { label: 'Products', path: '/dashboard/products' },
  { label: 'Manufacturing', path: '/dashboard?tab=manufacturing' },
  { label: 'Inventory', path: '/dashboard?tab=inventory' },
  { label: 'Team', path: '/dashboard?tab=team' },
] as const;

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
    timeZone: 'Asia/Kolkata',
  }).format(stamp);
};

const formatPrice = (value?: number) => {
  const amount = Number(value || 0);
  return amount > 0 ? `Rs ${amount.toLocaleString('en-IN')}.00` : 'N/A';
};

export default function GenericItemDetailsPage() {
  const params = useParams<{ itemId: string }>();
  const router = useRouter();
  const stateId = getWebStateId();
  const itemId = String(params?.itemId || '').trim();

  const [cachedItem] = useState(() => readCachedJson<ItemCache>(`${ITEM_CACHE_PREFIX}${itemId}`));
  const [loading, setLoading] = useState(!cachedItem?.item);
  const [error, setError] = useState<string | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [item, setItem] = useState<ItemRow | null>(cachedItem?.item || null);
  const [inventory, setInventory] = useState<CatalogInventoryRow[]>(cachedItem?.inventory || []);
  const [selectedSize, setSelectedSize] = useState(String(cachedItem?.selectedSize || cachedItem?.item?.size || cachedItem?.inventory?.[0]?.size || ''));

  const goBack = useCallback(() => {
    if (typeof window !== 'undefined' && window.history.length > 1) {
      router.back();
      return;
    }
    router.push('/dashboard/products');
  }, [router]);

  const navigateTab = useCallback((path: string) => {
    router.push(path);
  }, [router]);

  const load = useCallback(async (options?: { background?: boolean }) => {
    if (!itemId) return;
    if (!options?.background) setLoading(true);
    setError(null);
    try {
      const [auth, itemPayload] = await Promise.all([
        apiGet<{ user: SessionUser }>('/api/auth/me', stateId),
        apiGet<OrderPayload>(`/api/items/${encodeURIComponent(itemId)}`, stateId),
      ]);

      setUser(auth.user);
      setItem(itemPayload.item);
      setSelectedSize(String(itemPayload.item.size || ''));

      const skuToken = String(itemPayload.item.sku || '').trim();
      let inventoryRows = await apiGet<CatalogInventoryRow[]>(
        `/api/inventory?sku=${encodeURIComponent(skuToken)}`,
        stateId
      );

      if (!inventoryRows.length) {
        const allInventory = await apiGet<CatalogInventoryRow[]>('/api/inventory', stateId);
        const itemName = String(itemPayload.item.productName || '').trim().toLowerCase();
        inventoryRows = allInventory.filter((row) => {
          const rowSku = String(row.sku || '').trim().toLowerCase();
          const catalogCode = displayCatalogCode(row).toLowerCase();
          const rowTitle = String(row.productTitle || row.variantTitle || '').trim().toLowerCase();
          const rowProductId = String(row.productId || '').trim().toLowerCase();
          return rowSku === skuToken.toLowerCase()
            || catalogCode === skuToken.toLowerCase()
            || rowProductId === skuToken.toLowerCase()
            || rowTitle === itemName
            || rowTitle.includes(itemName)
            || itemName.includes(rowTitle);
        });
      }

      const nextInventory = sortSizes(inventoryRows);
      setInventory(nextInventory);
      writeCachedJson(`${ITEM_CACHE_PREFIX}${itemId}`, {
        item: itemPayload.item,
        inventory: nextInventory,
        selectedSize: String(itemPayload.item.size || nextInventory[0]?.size || ''),
        savedAt: new Date().toISOString(),
      });
    } catch (err) {
      if (!options?.background) {
        setError((err as Error).message || 'Unable to load item details.');
        setItem(null);
        setInventory([]);
      }
    } finally {
      if (!options?.background) setLoading(false);
    }
  }, [itemId, stateId]);

  useEffect(() => {
    void load({ background: Boolean(cachedItem?.item) });
  }, [load, cachedItem?.item]);

  const selectedVariant = useMemo(() => {
    if (!inventory.length) return null;
    const preferred = inventory.find((row) => displaySizeLabel(row.size) === displaySizeLabel(selectedSize || item?.size || ''));
    return preferred || inventory[0] || null;
  }, [inventory, item?.size, selectedSize]);

  const totalQty = useMemo(() => inventory.reduce((sum, row) => sum + Math.max(0, Number(row.quantity || 0)), 0), [inventory]);
  const selectedPrice = Number(item?.unitPrice || selectedVariant?.variantPrice || 0);
  const linePrice = Number(item?.linePrice || selectedPrice * Math.max(1, Number(item?.quantity || selectedVariant?.quantity || 1)));

  const timelineRows = useMemo(() => {
    if (!item) return [] as Array<{ label: string; at?: string; worker?: string }>;

    const normalized = (Array.isArray(item.stageTimeline) ? item.stageTimeline : [])
      .filter((entry) => String(entry.stage || '').trim())
      .map((entry) => {
        const rawStage = String(entry.stage || '').trim();
        const stage = (rawStage === 'readyForPackaging' || rawStage === 'inPackaging') ? 'readyForShipping' : rawStage;
        return { ...entry, stage };
      });

    // onHold is stamped by when it was put on hold (startedAt), NOT its completedAt (= the resume time).
    // Using completedAt would tie it with the resume row and stable-sort it BELOW "Resumed → …"; the
    // hold must read between the held-from stage and the resume (… X → On Hold → Resumed → Y).
    const stampOf = (entry: any) =>
      (entry?.stage === 'onHold' ? (entry.startedAt || entry.completedAt) : (entry?.completedAt || entry?.startedAt)) || '';

    // Deduplicate by stage name, keeping the latest timestamp — EXCEPT inQualityCheck, where each
    // pass is kept so its Accepted/Rejected outcome shows (a reworked item is QC'd more than once).
    const bestByStage = new Map<string, any>();
    normalized.forEach((entry) => {
      // inQualityCheck (each QC pass) and onHold (each hold cycle) keyed by timestamp so every one
      // shows; all other stages collapse to their latest entry.
      const key = (entry.stage === 'inQualityCheck' || entry.stage === 'onHold')
        ? `${entry.stage}|${stampOf(entry)}`
        : entry.stage;
      const existing = bestByStage.get(key);
      if (!existing) {
        bestByStage.set(key, entry);
      } else {
        const stamp = Date.parse(stampOf(entry)) || 0;
        const existStamp = Date.parse(stampOf(existing)) || 0;
        if (stamp > existStamp) {
          bestByStage.set(key, entry);
        }
      }
    });

    const rows: Array<{ label: string; at?: string; worker?: string }> = [
      { label: 'Created At', at: item.createdAt },
    ];

    const sorted = Array.from(bestByStage.values())
      .sort((a, b) => {
        const aTime = Date.parse(stampOf(a));
        const bTime = Date.parse(stampOf(b));
        return (Number.isNaN(aTime) ? 0 : aTime) - (Number.isNaN(bTime) ? 0 : bTime);
      });
    // Only the last QC pass may fall back to the item-level qcDecision when the entry itself lacks a
    // stamped outcome (older rows); earlier unstamped QC entries stay neutral.
    let lastQcIdx = -1;
    sorted.forEach((entry, idx) => { if (entry.stage === 'inQualityCheck') lastQcIdx = idx; });

    sorted.forEach((entry, idx) => {
      let label = String(entry.stage || '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (ch) => ch.toUpperCase());
      if (entry.stage === 'inQualityCheck') {
        let approved: boolean | undefined = typeof entry.qcApproved === 'boolean' ? entry.qcApproved : undefined;
        if (approved === undefined && idx === lastQcIdx && item.qcDecision) approved = item.qcDecision.approved;
        if (approved === true) label += ' (Accepted)';
        else if (approved === false) label += ' (Rejected)';
      }
      rows.push({
        label,
        at: String(stampOf(entry)),
        worker: formatTimelineActorLabel(entry),
      });
      // A resolved hold renders as two separate rows: "On Hold" (above) and "Resumed". The stage it
      // resumed to is its own normal row — nothing combined. (Older data's `resumedFromHold` flag on
      // that stage row is now ignored and renders plainly.)
      if (entry.stage === 'onHold' && entry.completedAt) {
        rows.push({ label: 'Resumed', at: String(entry.completedAt), worker: '' });
      }
    });

    return rows;
  }, [item]);

  const productTitle = selectedVariant?.productTitle || item?.productName || 'Item details';
  const productVendor = selectedVariant?.productVendor || 'N/A';
  const productType = selectedVariant?.productType || 'N/A';
  const productHandle = selectedVariant?.productHandle || 'N/A';
  const productImage = selectedVariant?.imageUrl || item?.productImage || '';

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

      <section className="shopify-shell">
        <aside className="shopify-sidebar">
          {NAV_LINKS.map((tab) => (
            <button
              key={tab.path}
              type="button"
              className={tab.label === 'Products' ? 'shopify-nav-btn active' : 'shopify-nav-btn'}
              onClick={() => navigateTab(tab.path)}
            >
              {tab.label}
            </button>
          ))}
        </aside>

        <div className="shopify-main">
          <section className="panel shopify-orders-panel">
            <div className="shopify-section-head">
              <div>
                <h2>{productTitle}</h2>
                <p className="field-hint">
                  {selectedVariant?.variantTitle || displaySizeLabel(item?.size || selectedVariant?.size || 'N/A')} • {totalQty} total units
                </p>
              </div>
              <div className="action-row">
                <span className="status-pill status-confirmed">Active</span>
                {selectedVariant?.onlineStoreUrl ? (
                  <a className="solid-btn" href={selectedVariant.onlineStoreUrl} target="_blank" rel="noreferrer">Open in Shopify</a>
                ) : null}
              </div>
            </div>

            <div className="item-shopify-layout">
              <aside className="item-sidebar-card">
                <div className="item-sidebar-product">
                  {productImage ? (
                    <Image
                      src={productImage}
                      alt={productTitle}
                      width={120}
                      height={120}
                      unoptimized
                      className="item-sidebar-thumb"
                    />
                  ) : (
                    <div className="item-sidebar-thumb item-sidebar-thumb-fallback">No Image</div>
                  )}
                  <div>
                    <h3>{productTitle}</h3>
                    <p className="field-hint">{inventory.length} variants</p>
                    <span className="status-pill status-confirmed">Products</span>
                  </div>
                </div>

                <div className="variant-list">
                  {inventory.length ? sortSizes(inventory).map((row) => (
                    <button
                      key={row.id}
                      type="button"
                      className={displaySizeLabel(row.size) === displaySizeLabel(selectedSize || item?.size || '') ? 'variant-row active' : 'variant-row'}
                      onClick={() => {
                        if (!row.id) return;
                        setSelectedSize(row.size);
                        const cacheKey = `${ITEM_CACHE_PREFIX}${itemId}`;
                        writeCachedJson(cacheKey, {
                          item: item || cachedItem?.item,
                          inventory,
                          selectedSize: row.size,
                          savedAt: new Date().toISOString(),
                        });
                      }}
                    >
                      <span>{displaySizeLabel(row.size || row.variantTitle || 'N/A')}</span>
                      <small>{Math.max(0, Number(row.quantity || 0))} units</small>
                    </button>
                  )) : (
                    <p className="field-hint">No internal inventory rows matched this SKU.</p>
                  )}
                </div>
              </aside>

              <div className="item-detail-stack">
                <section className="item-detail-card">
                  <div className="item-detail-hero">
                    {productImage ? (
                      <Image
                        src={productImage}
                        alt={productTitle}
                        width={260}
                        height={260}
                        unoptimized
                        className="item-detail-image"
                      />
                    ) : (
                      <div className="item-detail-image item-detail-image-fallback">No Image</div>
                    )}
                    <div className="item-detail-copy">
                      <h3>{displaySizeLabel(selectedVariant?.size || item?.size || 'N/A')}</h3>
                      <div className="item-badge-row">
                        <span className="status-pill status-confirmed">Code {displayCatalogCode(selectedVariant || {}) || item?.sku || 'N/A'}</span>
                      </div>
                    </div>
                  </div>
                </section>

                <section className="item-detail-card">
                  <h3>Size</h3>
                  <div className="history-grid">
                    <div className="mini-row"><strong>Size</strong><span>{displaySizeLabel(selectedVariant?.size || item?.size || 'N/A')}</span></div>
                    <div className="mini-row"><strong>Code</strong><span>{displayCatalogCode(selectedVariant || {}) || item?.sku || 'N/A'}</span></div>
                    <div className="mini-row"><strong>Quantity</strong><span>{selectedVariant?.quantity ?? item?.quantity ?? 0}</span></div>
                    <div className="mini-row"><strong>Total Stock</strong><span>{totalQty}</span></div>
                  </div>
                </section>

                <section className="item-detail-card">
                  <h3>Price</h3>
                  <div className="history-grid">
                    <div className="mini-row"><strong>Price</strong><span>{formatPrice(selectedPrice)}</span></div>
                    <div className="mini-row"><strong>Line Total</strong><span>{formatPrice(linePrice)}</span></div>
                    <div className="mini-row"><strong>Charge tax</strong><span>{selectedPrice > 0 ? 'Yes' : 'N/A'}</span></div>
                    <div className="mini-row"><strong>Sell when out of stock</strong><span>Off</span></div>
                  </div>
                </section>

                <section className="item-detail-card">
                  <h3>Inventory</h3>
                  <div className="history-grid">
                    <div className="mini-row"><strong>On hand</strong><span>{totalQty}</span></div>
                    <div className="mini-row"><strong>Matched sizes</strong><span>{inventory.length}</span></div>
                    <div className="mini-row"><strong>Vendor</strong><span>{productVendor}</span></div>
                  </div>
                </section>

                <section className="item-detail-card">
                  <h3>Product</h3>
                  <div className="history-grid">
                    <div className="mini-row"><strong>Product type</strong><span>{productType}</span></div>
                    <div className="mini-row"><strong>Handle</strong><span>{productHandle}</span></div>
                    <div className="mini-row"><strong>Current Stage</strong><span>{item?.currentStage || 'N/A'}</span></div>
                    <div className="mini-row"><strong>Created</strong><span>{formatDateTime(item?.createdAt)}</span></div>
                  </div>
                </section>

                <section className="item-detail-card">
                  <h3>Timeline</h3>
                  <ol className="item-timeline-list">
                    {timelineRows.map((row, index) => (
                      <li key={`${item?.id || itemId}-timeline-${index}`}>
                        <div>
                          <strong>{row.label}</strong>
                          {row.at ? <span className="field-hint">{formatDateTime(row.at)}</span> : null}
                          {row.worker ? <span className="field-hint">{row.worker}</span> : null}
                        </div>
                      </li>
                    ))}
                  </ol>
                </section>

                {item?.itemNotes || item?.adminNote || item?.customerNote ? (
                  <section className="item-detail-card">
                    <h3>Notes</h3>
                    <p className="note-card-text">{item.itemNotes || item.adminNote || item.customerNote}</p>
                  </section>
                ) : null}
              </div>
            </div>
          </section>
        </div>
      </section>

      {loading && !item ? (
        <div className="floating-notice notice-info" style={{ bottom: 16, right: 16 }}>
          <span className="notice-spinner" aria-hidden="true" />
          <span>Loading item details...</span>
        </div>
      ) : null}
    </main>
  );
}
