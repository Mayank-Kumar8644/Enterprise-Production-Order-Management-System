'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Image from 'next/image';
import { BrandMotion } from '@/components/BrandMotion';
import { apiGet, getWebStateId } from '@/lib/client/api';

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

type DashboardPayload = {
  readyInventory: InventoryRow[];
};

export default function ProductDetailsPage() {
  const params = useParams<{ productId: string }>();
  const router = useRouter();
  const stateId = getWebStateId();
  const productId = String(params?.productId || '').trim();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [rows, setRows] = useState<InventoryRow[]>([]);

  const goBack = useCallback(() => {
    if (typeof window !== 'undefined' && window.history.length > 1) {
      router.back();
      return;
    }
    router.push('/dashboard');
  }, [router]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const auth = await apiGet<{ user: SessionUser }>('/api/auth/me', stateId);
      setUser(auth.user);
      const payload = await apiGet<DashboardPayload>('/api/dashboard', stateId);
      const all = payload.readyInventory || [];

      const direct = all.filter((row) => String(row.productId || row.id) === productId || String(row.id) === productId);
      let matched = direct;
      if (!matched.length) {
        const seed = all.find((row) => String(row.id) === productId);
        if (seed?.productId) {
          matched = all.filter((row) => row.productId === seed.productId);
        }
      }

      setRows(matched);
      if (!matched.length) {
        setError('Product details not found in current Shopify catalog snapshot.');
      }
    } catch (err) {
      setError((err as Error).message || 'Unable to load product details.');
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [productId, stateId]);

  useEffect(() => {
    void load();
  }, [load]);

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

  if (loading) {
    return (
      <main className="page-shell loading-shell">
        <BrandMotion />
        <p className="loading-text">Loading product details...</p>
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
          <button className="ghost-btn" onClick={() => goBack()}>Back</button>
        </div>
      </header>

      {error ? <p className="error-banner">{error}</p> : null}

      {!product ? null : (
        <section className="panel shopify-orders-panel">
          <div className="shopify-section-head">
            <div>
              <h2>{product.title}</h2>
              <p className="field-hint">Vendor: {product.vendor} • Type: {product.productType}</p>
            </div>
            <div className="action-row">
              <span className="status-pill status-confirmed">Total Qty {product.totalQty}</span>
              {product.onlineStoreUrl ? (
                <a className="solid-btn" href={product.onlineStoreUrl} target="_blank" rel="noreferrer">Open Online Store</a>
              ) : null}
            </div>
          </div>

          <div className="history-grid">
            <div className="mini-row"><strong>Handle</strong><span>{product.handle}</span></div>
            <div className="mini-row"><strong>Tags</strong><span>{product.tags.length ? product.tags.join(', ') : 'No tags'}</span></div>
          </div>

          {product.imageUrl ? (
            <div style={{ marginBottom: 12 }}>
              <Image src={product.imageUrl} alt={product.title} width={160} height={160} unoptimized style={{ borderRadius: 10, border: '1px solid #ecd1d6', objectFit: 'cover' }} />
            </div>
          ) : null}

          {product.descriptionHtml ? (
            <article className="panel" style={{ padding: 12, marginBottom: 12 }}>
              <h3 style={{ marginTop: 0 }}>Description</h3>
              <div dangerouslySetInnerHTML={{ __html: product.descriptionHtml }} />
            </article>
          ) : null}

          <div className="shopify-table-wrap">
            <table className="shopify-table">
              <thead>
                <tr>
                  <th>Variant</th>
                  <th>SKU</th>
                  <th>Size</th>
                  <th>Barcode</th>
                  <th>Price</th>
                  <th>Quantity</th>
                  <th>Source</th>
                </tr>
              </thead>
              <tbody>
                {product.variants.map((row) => (
                  <tr key={row.id}>
                    <td>{row.variantTitle || 'Default'}</td>
                    <td>{row.sku}</td>
                    <td>{row.size}</td>
                    <td>{row.variantBarcode || 'N/A'}</td>
                    <td>{Number(row.variantPrice || 0) > 0 ? `Rs ${Number(row.variantPrice).toLocaleString('en-IN')}` : 'N/A'}</td>
                    <td>{row.quantity}</td>
                    <td>{row.isManualQuantity ? 'manual' : row.source}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </main>
  );
}
