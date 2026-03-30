import { create } from 'zustand';

interface ScanState {
  scannedBarcode: string | null;
  scannedAt: number | null;
  scannedBy: string | null;
  markScan: (barcode: string, by?: string | null) => void;
  clearScan: () => void;
  hasValidScanFor: (barcode?: string | null, maxAgeMs?: number) => boolean;
}

export const useScanStore = create<ScanState>((set, get) => ({
  scannedBarcode: null,
  scannedAt: null,
  scannedBy: null,
  markScan: (barcode, by = null) => set({ scannedBarcode: barcode, scannedAt: Date.now(), scannedBy: by }),
  clearScan: () => set({ scannedBarcode: null, scannedAt: null, scannedBy: null }),
  hasValidScanFor: (barcode, maxAgeMs = 5 * 60 * 1000) => {
    const { scannedBarcode, scannedAt } = get();
    const expected = String(barcode || '').trim().toLowerCase();
    const actual = String(scannedBarcode || '').trim().toLowerCase();
    if (!expected || !actual || actual !== expected || !scannedAt) return false;
    return Date.now() - scannedAt <= maxAgeMs;
  },
}));