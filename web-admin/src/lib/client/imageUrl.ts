// Shopify product images are stored at full resolution (often 1–2.5 MB each). Anywhere we render a
// small thumbnail we cap the download size via Shopify's CDN `width` query param — a ~1.5 MB image
// becomes ~12 KB at width=160 — which keeps order/product/inventory pages fast even on slow
// connections (loading many full-size images was making multi-item orders take minutes to open).
//
// Width-only resize preserves the image's aspect ratio (safe for both square and rectangular
// thumbnails). The ORIGINAL full-resolution URL is always kept for click-to-expand / open-in-new-tab
// so the high-resolution image is still available on demand.
export const shopifyThumb = (url?: string | null, width = 200): string => {
  const raw = String(url || '').trim();
  if (!raw) return '';
  const normalized = raw.startsWith('//') ? `https:${raw}` : raw;
  // Only Shopify's CDN supports this on-the-fly resize; leave other hosts untouched.
  if (!/cdn\.shopify\.com/i.test(normalized)) return normalized;
  if (/[?&]width=/.test(normalized)) return normalized; // already sized
  const sep = normalized.includes('?') ? '&' : '?';
  return `${normalized}${sep}width=${width}`;
};

// Normalize a (possibly protocol-relative `//cdn...`) image URL to a full-resolution, openable URL.
export const fullImageUrl = (url?: string | null): string => {
  const raw = String(url || '').trim();
  if (!raw) return '';
  return raw.startsWith('//') ? `https:${raw}` : raw;
};
