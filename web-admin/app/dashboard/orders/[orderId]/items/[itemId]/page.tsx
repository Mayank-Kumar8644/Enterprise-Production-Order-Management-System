'use client';

import { useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { BrandMotion } from '@/components/BrandMotion';

export default function OrderItemRedirectPage() {
  const params = useParams<{ itemId: string }>();
  const router = useRouter();
  const itemId = String(params?.itemId || '').trim();

  useEffect(() => {
    if (!itemId) return;
    router.replace(`/dashboard/items/${encodeURIComponent(itemId)}`);
  }, [itemId, router]);

  return (
    <main className="page-shell loading-shell">
      <BrandMotion />
      <p className="loading-text">Loading item details...</p>
    </main>
  );
}
