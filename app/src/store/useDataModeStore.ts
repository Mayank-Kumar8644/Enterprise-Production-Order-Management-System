import { create } from 'zustand';

export type DataMode = 'factory' | 'shopify';

interface DataModeState {
  mode: DataMode;
  setMode: (mode: DataMode) => void;
}

export const useDataModeStore = create<DataModeState>()((set) => ({
  mode: 'shopify',
  setMode: (_mode) => set({ mode: 'shopify' }),
}));

export const getDataMode = () => useDataModeStore.getState().mode;
