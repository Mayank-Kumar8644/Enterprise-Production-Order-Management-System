'use client';

import { useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';

export default function OrderItemRedirectPage() {
  const params = useParams<{ itemId: string }>();
  const router = useRouter();
  const itemId = String(params?.itemId || '').trim();

  useEffect(() => {
    if (!itemId) return;
    router.replace(`/dashboard/items/${encodeURIComponent(itemId)}`);
  }, [itemId, router]);

  return null;
}
