'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { BrandMotion } from '@/components/BrandMotion';
import { apiGet, getWebStateId } from '@/lib/client/api';
import { displaySizeLabel, groupInventoryBySku, sortSizes, type CatalogInventoryRow } from '@/lib/client/catalog';
import { shopifyThumb } from '@/lib/client/imageUrl';

type SessionUser = {
  id: number;
  name: string;
  role: string;
};

type ProductCache = {
  rows: CatalogInventoryRow[];
  savedAt: string;
};

const PRODUCTS_CACHE_KEY = 'indubindu:web-admin:products-cache';
const NAV_LINKS = [
  { label: 'Orders', path: '/dashboard?tab=orders' },
  { label: 'Products', path: '/dashboard/products' },
  { label: 'Manufacturing', path: '/dashboard?tab=manufacturing' },
  { label: 'Inventory', path: '/dashboard?tab=inventory' },
  { label: 'Team', path: '/dashboard?tab=team' },
  { label: 'Home', path: '/dashboard' },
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

// Public storefront URL for a product, derived from its title (same slug logic as the order detail
// page) so a product card opens the live indubindu.com listing.
const getPublicProductUrl = (productName?: string) => {
  const slug = String(productName || '')
    .trim()
    .toLowerCase()
    .replace(/['"]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug ? `https://www.indubindu.com/products/${slug}` : null;
};

export default function ProductsPage() {
  const router = useRouter();
  const stateId = getWebStateId();
  const cached = useMemo(() => readCachedJson<ProductCache>(PRODUCTS_CACHE_KEY), []);

  const [loading, setLoading] = useState(!cached?.rows?.length);
  const [error, setError] = useState<string | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [rows, setRows] = useState<CatalogInventoryRow[]>(cached?.rows || []);
  const [search, setSearch] = useState('');

  const load = useCallback(async (options?: { background?: boolean }) => {
    if (!options?.background) setLoading(true);
    setError(null);
    try {
      const [auth, inventoryRows] = await Promise.all([
        apiGet<{ user: SessionUser }>('/api/auth/me', stateId),
        apiGet<CatalogInventoryRow[]>('/api/inventory', stateId),
      ]);
      setUser(auth.user);
      setRows(inventoryRows);
      writeCachedJson(PRODUCTS_CACHE_KEY, {
        rows: inventoryRows,
        savedAt: new Date().toISOString(),
      });
    } catch (err) {
      if (!options?.background) {
        setError((err as Error).message || 'Unable to load products.');
        setRows([]);
      }
    } finally {
      if (!options?.background) setLoading(false);
    }
  }, [stateId]);

  useEffect(() => {
    void load({ background: Boolean(cached?.rows?.length) });
  }, [cached?.rows?.length, load]);

  const grouped = useMemo(() => groupInventoryBySku(rows), [rows]);
  const filtered = useMemo(() => {
    const token = search.trim().toLowerCase();
    if (!token) return grouped;
    return grouped.filter((entry) => {
      const haystack = [
        entry.title,
        entry.sku,
        entry.productType,
        entry.productVendor,
        entry.productHandle,
        ...(entry.productTags || []),
      ].join(' ').toLowerCase();
      return haystack.includes(token);
    });
  }, [grouped, search]);

  return (
    <main className="page-shell">
      <header className="page-header">
        <BrandMotion />
        <div className="header-actions">
          <div className="user-chip">
            <strong>{user?.name || 'User'}</strong>
            <span>{user?.role || 'role'}</span>
          </div>
          <button className="ghost-btn" type="button" onClick={() => router.push('/dashboard')}>Back</button>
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
                <h2>Products</h2>
                <p className="field-hint">Internal product catalog grouped from InduBindu inventory.</p>
              </div>
              <div className="action-row">
                <span className="status-pill status-confirmed">{filtered.length} products</span>
              </div>
            </div>

            <div className="control-row" style={{ marginBottom: 10 }}>
              <input
                className="search-input"
                placeholder="Search product, SKU, vendor, tag"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>

            <div className="inventory-product-grid">
              {filtered.map((product) => (
                <a
                  key={product.key}
                  className="inventory-product-card clickable"
                  href={getPublicProductUrl(product.title) || '#'}
                  target="_blank"
                  rel="noreferrer"
                  title="Open this product on indubindu.com"
                  style={{ textDecoration: 'none', color: 'inherit' }}
                >
                  {product.image ? (
                    <Image
                      src={shopifyThumb(product.image, 192)}
                      alt={product.title}
                      className="inventory-product-thumb"
                      width={96}
                      height={96}
                      sizes="96px"
                      unoptimized
                    />
                  ) : (
                    <div className="inventory-product-thumb inventory-product-thumb-fallback">No Image</div>
                  )}
                  <div className="inventory-product-copy">
                    <strong>{product.title}</strong>
                    <p>{product.sku}</p>
                    <small>Total stock: {product.quantity} units</small>
                    <small>
                      {sortSizes(product.sizes.map((entry) => ({ size: entry.label, variantTitle: entry.label, quantity: entry.quantity })))
                        .map((entry) => {
                          const size = product.sizes.find((candidate) => candidate.label === displaySizeLabel(entry.size || entry.variantTitle));
                          return `${displaySizeLabel(entry.size || entry.variantTitle)} ${size?.quantity ?? 0}`;
                        })
                        .join(' • ') || 'No sizes'}
                    </small>
                  </div>
                </a>
              ))}
            </div>

            {!filtered.length ? <p className="empty-text">No products matched your search.</p> : null}
          </section>
        </div>
      </section>

      {loading && !grouped.length ? (
        <div className="floating-notice notice-info" style={{ bottom: 16, right: 16 }}>
          <span className="notice-spinner" aria-hidden="true" />
          <span>Loading products...</span>
        </div>
      ) : null}
    </main>
  );
}
