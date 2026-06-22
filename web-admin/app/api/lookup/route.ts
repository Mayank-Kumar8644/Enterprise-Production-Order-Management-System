import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { getItemFromDb, getOrderDetailsFromDb } from '@/lib/server/normalizedDb';
import { stripPieceSuffix } from '@/lib/shared/itemIdentity';

const toOrderId = (value: string) => {
  const token = String(value || '').trim().toUpperCase();
  if (!token) return null;
  if (/^O-\d+$/.test(token)) return token;
  if (/^#\d+$/.test(token)) return `O-${token.slice(1)}`;
  if (/^\d+$/.test(token)) return `O-${token}`;
  return null;
};

const decodeSafe = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const parseOrderItemScan = (value: string) => {
  const compact = String(value || '').trim().replace(/\s+/g, '').toUpperCase();
  const match = compact.match(/^([A-Z0-9#-]+)[\-_|:/]+(MI-[A-Z0-9-]+)$/i);
  if (!match) return null;

  const orderId = toOrderId(match[1]) || match[1];
  const itemId = String(match[2] || '').toUpperCase();
  if (!orderId || !itemId) return null;
  return {
    orderId,
    itemId,
    canonicalBarcode: `${orderId}-${itemId}`,
  };
};

const extractScanTokens = (value: string) => {
  const tokens = new Set<string>();

  const pushToken = (entry: string | null | undefined) => {
    const token = String(entry || '').trim();
    if (!token) return;

    const compact = token.replace(/\s+/g, '');
    const decoded = decodeSafe(token);
    const decodedCompact = decoded.replace(/\s+/g, '');
    const stripped = stripPieceSuffix(token);
    const strippedCompact = stripped.replace(/\s+/g, '');
    const decodedStripped = stripPieceSuffix(decoded);
    const decodedStrippedCompact = decodedStripped.replace(/\s+/g, '');

    [
      token,
      compact,
      token.toUpperCase(),
      compact.toUpperCase(),
      decoded,
      decodedCompact,
      decoded.toUpperCase(),
      decodedCompact.toUpperCase(),
      stripped,
      strippedCompact,
      stripped.toUpperCase(),
      strippedCompact.toUpperCase(),
      decodedStripped,
      decodedStrippedCompact,
      decodedStripped.toUpperCase(),
      decodedStrippedCompact.toUpperCase(),
    ]
      .filter(Boolean)
      .forEach((candidate) => tokens.add(candidate));
  };

  pushToken(value);

  try {
    const url = new URL(String(value || '').trim());
    const scanParamKeys = ['barcode', 'code', 'item', 'itemId', 'id', 'token', 'qr', 'value'];
    scanParamKeys.forEach((key) => pushToken(url.searchParams.get(key)));

    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length > 0) {
      pushToken(parts[parts.length - 1]);
    }
    if (parts.length > 1) {
      pushToken(parts[parts.length - 2]);
    }
  } catch {
    // not a URL payload, fall through
  }

  return Array.from(tokens);
};

export async function GET(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager', 'cutting', 'tailor', 'handwork', 'qc', 'packing']);
  if (!auth.ok) return auth.response;

  try {
    const url = new URL(request.url);
    const rawToken = url.searchParams.get('token') || '';
    const raw = String(rawToken || '').trim();
    if (!raw) {
      return fail('Token parameter is required.', 400);
    }

    const extractedTokens = extractScanTokens(raw);
    const compact = raw.replace(/\s+/g, '');
    const upper = compact.toUpperCase();
    const parsedPair = extractedTokens
      .map((token) => parseOrderItemScan(token))
      .find((value) => !!value) || null;

    const itemCandidates = Array.from(new Set([
      ...extractedTokens,
      parsedPair?.itemId,
      parsedPair?.canonicalBarcode,
    ].filter(Boolean) as string[]));

    const orderCandidates = new Set<string>();
    extractedTokens.forEach((token) => {
      const orderToken = toOrderId(token);
      if (orderToken) orderCandidates.add(orderToken);
    });
    const directOrder = toOrderId(upper);
    if (directOrder) orderCandidates.add(directOrder);
    if (parsedPair?.orderId) orderCandidates.add(parsedPair.orderId);

    // Resolve helpers that never throw — a single bad candidate (or a transient enrichment error) must
    // not abort the whole lookup and make the app report "no matching item" for a code that exists.
    const tryItem = async (candidate: string) => {
      try { return await getItemFromDb(candidate); } catch { return null; }
    };
    const tryOrder = async (orderId: string) => {
      try { return await getOrderDetailsFromDb(orderId); } catch { return null; }
    };

    // 1. If it doesn't look like an item but has order candidates, look up order first
    if (!parsedPair && orderCandidates.size > 0) {
      for (const orderId of orderCandidates) {
        const resolvedOrder = await tryOrder(orderId);
        if (resolvedOrder?.order) {
          return ok({
            type: 'order',
            order: resolvedOrder.order,
            orderId: orderId,
          });
        }
      }
    }

    // 2. Look up items
    for (const candidate of itemCandidates) {
      const resolvedItem = await tryItem(candidate);
      if (resolvedItem?.id) {
        // An item parked in No Fabric, or removed/replaced, is no longer a live order — its old QR is
        // dead (the item will be removed, or replaced with a brand-new QR). Reject so the app shows the
        // standard not-found instead of treating it as a valid item/order.
        const stage = String((resolvedItem as any).currentStage || (resolvedItem as any).workflowStatus || '');
        if (stage === 'noFabric' || stage === 'removed' || (resolvedItem as any).removed) {
          return fail('This code is no longer valid (item moved to No Fabric / removed).', 404);
        }
        const resolvedBarcode = String(resolvedItem.barcode || candidate).trim();
        return ok({
          type: 'item',
          item: resolvedItem,
          barcode: resolvedBarcode,
        });
      }
    }

    // 3. Fallback: look up orders if not done yet
    for (const orderId of orderCandidates) {
      const resolvedOrder = await tryOrder(orderId);
      if (resolvedOrder?.order) {
        return ok({
          type: 'order',
          order: resolvedOrder.order,
          orderId: orderId,
        });
      }
    }

    return fail('Item or order not found.', 404);
  } catch (error) {
    return fail('Unable to complete lookup.', 500, (error as Error).message);
  }
}
