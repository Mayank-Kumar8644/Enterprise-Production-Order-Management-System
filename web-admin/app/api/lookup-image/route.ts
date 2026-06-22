import { requireAuthenticated } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { getSupabase } from '@/lib/server/normalizedDb';
import { extractScanTokens, parseOrderItemScan } from '@/lib/server/scanTokens';

// Read-only, minimal-egress lookup for the app's "scan a QR → just see the product image" mode.
// Authorizes ANY signed-in Google account (incl. non-team / admin / manager) via requireAuthenticated,
// and returns ONLY product image URLs — never customer/order PII, prices, stages, notes or earnings.

const normalizeImage = (value: unknown) => {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (raw.startsWith('//')) return `https:${raw}`;
  return raw;
};

const collectImages = (row: { image_url?: string; raw?: any } | null | undefined) => {
  if (!row) return [] as string[];
  const raw = row.raw && typeof row.raw === 'object' ? row.raw : {};
  const candidates = [
    ...(Array.isArray(raw.productImages) ? raw.productImages : []),
    raw.productImage,
    row.image_url,
    raw.imageUrl,
    raw.image,
  ];
  const images = candidates.map(normalizeImage).filter(Boolean);
  return Array.from(new Set(images));
};

export async function GET(request: Request) {
  const auth = await requireAuthenticated(request);
  if (!auth.ok) return auth.response;

  const supabase = getSupabase();
  if (!supabase) return fail('Database is not configured.', 500);

  try {
    const url = new URL(request.url);
    const raw = String(url.searchParams.get('token') || '').trim();
    if (!raw) return fail('Token parameter is required.', 400);

    const tokens = extractScanTokens(raw);
    const parsedPair = tokens.map((token) => parseOrderItemScan(token)).find(Boolean) || null;

    const candidates = Array.from(new Set([
      ...tokens,
      parsedPair?.itemId,
      parsedPair?.canonicalBarcode,
    ].filter(Boolean) as string[])).map((value) => value.toUpperCase());

    if (!candidates.length) return fail('Image not found for this code.', 404);

    // Match the scanned candidates against the order item by id or barcode. Select only what we need
    // to build image URLs — no customer/order columns are read.
    const [idLookup, barcodeLookup] = await Promise.all([
      supabase.from('indubindu_order_items').select('id, barcode, image_url, workflow_status, raw').in('id', candidates).limit(5),
      supabase.from('indubindu_order_items').select('id, barcode, image_url, workflow_status, raw').in('barcode', candidates).limit(5),
    ]);
    if (idLookup.error) throw new Error(idLookup.error.message);
    if (barcodeLookup.error) throw new Error(barcodeLookup.error.message);

    const rows = [...(idLookup.data || []), ...(barcodeLookup.data || [])];
    const match = rows.find((row: any) => {
      const id = String(row.id || '').trim().toUpperCase();
      const barcode = String(row.barcode || '').trim().toUpperCase();
      return candidates.includes(id) || candidates.includes(barcode);
    }) || rows[0];

    // An item already in No Fabric, or removed/replaced, is no longer a live order — its old QR must be
    // dead. Report it as not found so the view-only scanner shows "no image"/not-found and never offers
    // the No Fabric button again (the item will be removed, or replaced with a brand-new QR).
    const matchRaw = (match as any)?.raw && typeof (match as any).raw === 'object' ? (match as any).raw : {};
    const matchStage = String((match as any)?.workflow_status || matchRaw.currentStage || matchRaw.workflowStatus || '');
    if (match && (matchStage === 'noFabric' || matchStage === 'removed' || matchRaw.removed === true)) {
      return fail('This code is no longer valid.', 404);
    }

    const images = collectImages(match as any);
    if (!images.length) return fail('Image not found for this code.', 404);

    return ok({ images, image: images[0] });
  } catch (error) {
    return fail('Unable to load image.', 500, (error as Error).message);
  }
}
