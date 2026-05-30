const PIECE_SUFFIX_PATTERN = /(?:(?:::|-)(?:KK|KP|KURTA|PANT|PANTS|PAJAMA|PYJAMA))$/i;

export function normalizeScannedItemToken(value: unknown) {
  const original = String(value || '').trim();
  if (!original) {
    return {
      original: '',
      canonical: '',
      variants: [] as string[],
      hadPieceSuffix: false,
    };
  }

  const canonical = original.replace(PIECE_SUFFIX_PATTERN, '');
  const hadPieceSuffix = canonical !== original;
  const variants = Array.from(new Set([
    original,
    canonical,
    `${canonical}::KK`,
    `${canonical}::KP`,
    `${canonical}-KK`,
    `${canonical}-KP`,
  ].filter(Boolean)));

  return {
    original,
    canonical,
    variants,
    hadPieceSuffix,
  };
}

export function stripPieceSuffix(value: unknown) {
  return normalizeScannedItemToken(value).canonical;
}
