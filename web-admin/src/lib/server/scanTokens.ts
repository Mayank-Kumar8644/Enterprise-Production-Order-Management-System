import { stripPieceSuffix } from '@/lib/shared/itemIdentity';

// Pure token-extraction helpers for resolving a scanned QR/barcode payload to candidate item/order
// ids. These mirror the (module-local) helpers in app/api/lookup/route.ts verbatim. They live here so
// the read-only /api/lookup-image route can resolve the SAME garment labels the worker scanner does,
// without importing from — or modifying — the critical worker /lookup path.

export const toOrderId = (value: string) => {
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

export const parseOrderItemScan = (value: string) => {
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

export const extractScanTokens = (value: string) => {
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
    // not a URL payload, fall through to direct token lookups
  }

  return Array.from(tokens);
};
