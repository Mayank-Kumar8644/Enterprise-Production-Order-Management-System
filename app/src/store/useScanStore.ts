import { create } from 'zustand';
import { normalizeScannedItemToken } from '../utils/itemIdentity';

interface ScanState {
  scannedBarcode: string | null;
  scannedAt: number | null;
  scannedBy: string | null;
  // Item IDs the worker just finished (and that leave their queue). The dashboard hides these
  // immediately so the card vanishes the instant Finish is pressed — instead of lingering for the
  // 1–3s it takes the focus-refresh round trips to complete. Reconciled against the next fresh
  // fetch (see pruneExitingItems), so a stale read can never resurrect a completed card.
  exitingItemIds: string[];
  markScan: (barcode: string, by?: string | null) => void;
  clearScan: () => void;
  hasValidScanFor: (barcode?: string | null, maxAgeMs?: number) => boolean;
  markItemExiting: (itemId: string) => void;
  // Drop any tracked id that is no longer present in the freshly-fetched queue (it's genuinely gone),
  // and stop tracking ids the server still reports (those get hidden until the write propagates).
  pruneExitingItems: (presentIds: string[]) => void;
}

export const useScanStore = create<ScanState>((set, get) => ({
  scannedBarcode: null,
  scannedAt: null,
  scannedBy: null,
  exitingItemIds: [],
  markScan: (barcode, by = null) => set({ scannedBarcode: barcode, scannedAt: Date.now(), scannedBy: by }),
  clearScan: () => set({ scannedBarcode: null, scannedAt: null, scannedBy: null }),
  markItemExiting: (itemId) => {
    const id = String(itemId || '').trim();
    if (!id) return;
    set((state) => (state.exitingItemIds.includes(id) ? state : { exitingItemIds: [...state.exitingItemIds, id] }));
  },
  pruneExitingItems: (presentIds) => {
    set((state) => {
      if (state.exitingItemIds.length === 0) return state;
      const present = new Set(presentIds.map((id) => String(id || '').trim()));
      // Keep an exiting id only while the server STILL reports it (write not yet visible); once it
      // disappears from the fresh queue it is confirmed gone and no longer needs tracking.
      const next = state.exitingItemIds.filter((id) => present.has(id));
      return next.length === state.exitingItemIds.length ? state : { exitingItemIds: next };
    });
  },
  hasValidScanFor: (barcode, maxAgeMs = 5 * 60 * 1000) => {
    const { scannedBarcode, scannedAt } = get();
    const expectedIdentity = normalizeScannedItemToken(barcode);
    const actualIdentity = normalizeScannedItemToken(scannedBarcode);
    const expected = expectedIdentity.canonical.toLowerCase();
    const actual = actualIdentity.canonical.toLowerCase();
    if (!expected || !actual || actual !== expected || !scannedAt) return false;
    return Date.now() - scannedAt <= maxAgeMs;
  },
}));
