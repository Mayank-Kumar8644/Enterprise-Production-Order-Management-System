'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Image from 'next/image';
import { BrandMotion } from '@/components/BrandMotion';
import { apiGet, getWebStateId } from '@/lib/client/api';
import { displaySizeLabel, sortSizes, type CatalogInventoryRow } from '@/lib/client/catalog';

type SessionUser = {
  id: number;
  name: string;
  role: string;
};

type ProductCache = {
  rows: CatalogInventoryRow[];
  selectedSize?: string;
  savedAt: string;
};

const PRODUCT_CACHE_PREFIX = 'indubindu:web-admin:product-cache:';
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

const formatPrice = (value?: number) => {
  const amount = Number(value || 0);
  return amount > 0 ? `Rs ${amount.toLocaleString('en-IN')}.00` : 'N/A';
};

export default function ProductDetailsPage() {
  const params = useParams<{ productId: string }>();
  const router = useRouter();
  const stateId = getWebStateId();
  const productId = String(params?.productId || '').trim();

  const [cachedProduct] = useState(() => readCachedJson<ProductCache>(`${PRODUCT_CACHE_PREFIX}${productId}`));
  const [loading, setLoading] = useState(!cachedProduct?.rows?.length);
  const [error, setError] = useState<string | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [rows, setRows] = useState<CatalogInventoryRow[]>(cachedProduct?.rows || []);
  const [selectedSize, setSelectedSize] = useState(String(cachedProduct?.selectedSize || ''));

  const goBack = useCallback(() => {
    if (typeof window !== 'undefined' && window.history.length > 1) {
      router.back();
      return;
    }
    router.push('/dashboard/products');
  }, [router]);

  const load = useCallback(async (options?: { background?: boolean }) => {
    if (!productId) return;
    if (!options?.background) setLoading(true);
    setError(null);
    try {
      const [auth, inventoryRows] = await Promise.all([
        apiGet<{ user: SessionUser }>('/api/auth/me', stateId),
        apiGet<CatalogInventoryRow[]>('/api/inventory', stateId),
      ]);

      setUser(auth.user);

      const direct = inventoryRows.filter((row) => {
        const rowKey = String(row.sku || row.id || '').trim();
        const rowProductId = String(row.productId || '').trim();
        return rowKey === productId || rowProductId === productId || String(row.id || '').trim() === productId;
      });

      let matched = direct;
      if (!matched.length) {
        const seed = inventoryRows.find((row) => String(row.productId || row.sku || row.id || '').trim() === productId);
        if (seed?.productId) {
          matched = inventoryRows.filter((row) => String(row.productId || '').trim() === String(seed.productId || '').trim());
        } else if (seed?.sku) {
          matched = inventoryRows.filter((row) => String(row.sku || '').trim() === String(seed.sku || '').trim());
        }
      }

      const nextRows = sortSizes(matched);
      setRows(nextRows);
      setSelectedSize(nextRows[0]?.size || '');
      if (nextRows.length) {
        writeCachedJson(`${PRODUCT_CACHE_PREFIX}${productId}`, {
          rows: nextRows,
          selectedSize: String(nextRows[0]?.size || ''),
          savedAt: new Date().toISOString(),
        });
      } else {
        setError('Product details not found in current InduBindu inventory.');
      }
    } catch (err) {
      if (!options?.background) {
        setError((err as Error).message || 'Unable to load product details.');
        setRows([]);
      }
    } finally {
      if (!options?.background) setLoading(false);
    }
  }, [productId, stateId]);

  useEffect(() => {
    void load({ background: Boolean(cachedProduct?.rows?.length) });
  }, [load, cachedProduct?.rows?.length]);

  const product = useMemo(() => {
    if (!rows.length) return null;
    const first = rows[0];
    const totalQty = rows.reduce((sum, row) => sum + Math.max(0, Number(row.quantity || 0)), 0);
    return {
      title: first.productTitle || first.variantTitle || first.sku,
      vendor: first.productVendor || 'N/A',
      productType: first.productType || 'N/A',
      handle: first.productHandle || 'N/A',
      tags: first.productTags || [],
      imageUrl: first.imageUrl,
      onlineStoreUrl: first.onlineStoreUrl,
      descriptionHtml: first.descriptionHtml,
      totalQty,
      variants: rows,
    };
  }, [rows]);

  const selectedVariant = useMemo(() => {
    if (!rows.length) return null;
    const preferred = rows.find((row) => displaySizeLabel(row.size) === displaySizeLabel(selectedSize || rows[0]?.size || ''));
    return preferred || rows[0] || null;
  }, [rows, selectedSize]);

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
              onClick={() => router.push(tab.path)}
            >
              {tab.label}
            </button>
          ))}
        </aside>

        <div className="shopify-main">
          <section className="panel shopify-orders-panel">
            <div className="shopify-section-head">
              <div>
                <h2>{product?.title || 'Product details'}</h2>
                <p className="field-hint">Internal product inventory grouped by SKU and size.</p>
              </div>
              <div className="action-row">
                <span className="status-pill status-confirmed">Total Qty {product?.totalQty || 0}</span>
                {product?.onlineStoreUrl ? (
                  <a className="solid-btn" href={product.onlineStoreUrl} target="_blank" rel="noreferrer">Open in Shopify</a>
                ) : null}
              </div>
            </div>

            <div className="item-shopify-layout">
              <aside className="item-sidebar-card">
                <div className="item-sidebar-product">
                  {product?.imageUrl ? (
                    <Image
                      src={product.imageUrl}
                      alt={product.title}
                      width={120}
                      height={120}
                      unoptimized
                      className="item-sidebar-thumb"
                    />
                  ) : (
                    <div className="item-sidebar-thumb item-sidebar-thumb-fallback">No Image</div>
                  )}
                  <div>
                    <h3>{product?.title || 'Product'}</h3>
                    <p className="field-hint">{product?.variants.length || 0} variants</p>
                    <span className="status-pill status-confirmed">Products</span>
                  </div>
                </div>

                <div className="variant-list">
                  {product?.variants?.length ? sortSizes(product.variants).map((row) => (
                    <button
                      key={row.id}
                      type="button"
                      className={displaySizeLabel(row.size) === displaySizeLabel(selectedSize || product?.variants?.[0]?.size || '') ? 'variant-row active' : 'variant-row'}
                      onClick={() => {
                        setSelectedSize(row.size);
                        writeCachedJson(`${PRODUCT_CACHE_PREFIX}${productId}`, {
                          rows,
                          selectedSize: row.size,
                          savedAt: new Date().toISOString(),
                        });
                      }}
                    >
                      <span>{displaySizeLabel(row.size || row.variantTitle || 'N/A')}</span>
                      <small>{row.sku}</small>
                    </button>
                  )) : (
                    <p className="field-hint">No internal inventory found for this product.</p>
                  )}
                </div>
              </aside>

              <div className="item-detail-stack">
                <section className="item-detail-card">
                  <div className="item-detail-hero">
                    {selectedVariant?.imageUrl || product?.imageUrl ? (
                      <Image
                        src={selectedVariant?.imageUrl || product?.imageUrl || ''}
                        alt={product?.title || 'Product'}
                        width={260}
                        height={260}
                        unoptimized
                        className="item-detail-image"
                      />
                    ) : (
                      <div className="item-detail-image item-detail-image-fallback">No Image</div>
                    )}
                    <div className="item-detail-copy">
                      <h3>{displaySizeLabel(selectedVariant?.size || 'N/A')}</h3>
                      <div className="item-badge-row">
                        <span className="status-pill status-confirmed">SKU {selectedVariant?.sku || 'N/A'}</span>
                        <span className="status-pill status-cod">{selectedVariant?.source || 'internal'}</span>
                      </div>
                      <p className="field-hint">This page is driven by InduBindu inventory, not the Shopify product snapshot.</p>
                    </div>
                  </div>
                </section>

                <section className="item-detail-card">
                  <h3>Size</h3>
                  <div className="history-grid">
                    <div className="mini-row"><strong>Size</strong><span>{displaySizeLabel(selectedVariant?.size || product?.variants?.[0]?.size || 'N/A')}</span></div>
                    <div className="mini-row"><strong>SKU</strong><span>{selectedVariant?.sku || 'N/A'}</span></div>
                    <div className="mini-row"><strong>Quantity</strong><span>{selectedVariant?.quantity ?? 0}</span></div>
                    <div className="mini-row"><strong>Total Stock</strong><span>{product?.totalQty || 0}</span></div>
                  </div>
                </section>

                <section className="item-detail-card">
                  <h3>Price</h3>
                  <div className="history-grid">
                    <div className="mini-row"><strong>Price</strong><span>{formatPrice(selectedVariant?.variantPrice)}</span></div>
                    <div className="mini-row"><strong>Charge tax</strong><span>{selectedVariant?.variantPrice ? 'Yes' : 'N/A'}</span></div>
                    <div className="mini-row"><strong>Sell when out of stock</strong><span>Off</span></div>
                    <div className="mini-row"><strong>Handle</strong><span>{product?.handle || 'N/A'}</span></div>
                  </div>
                </section>

                <section className="item-detail-card">
                  <h3>Inventory</h3>
                  <div className="history-grid">
                    <div className="mini-row"><strong>Source</strong><span>InduBindu inventory</span></div>
                    <div className="mini-row"><strong>On hand</strong><span>{selectedVariant?.quantity ?? 0}</span></div>
                    <div className="mini-row"><strong>Vendor</strong><span>{product?.vendor || 'N/A'}</span></div>
                    <div className="mini-row"><strong>Type</strong><span>{product?.productType || 'N/A'}</span></div>
                  </div>
                </section>

                {product?.descriptionHtml ? (
                  <section className="item-detail-card">
                    <h3>Description</h3>
                    <div dangerouslySetInnerHTML={{ __html: product.descriptionHtml }} />
                  </section>
                ) : null}
              </div>
            </div>
          </section>
        </div>
      </section>

      {loading && !product ? (
        <div className="floating-notice notice-info" style={{ bottom: 16, right: 16 }}>
          <span className="notice-spinner" aria-hidden="true" />
          <span>Loading product details...</span>
        </div>
      ) : null}
    </main>
  );
}
