import { create } from 'zustand';

export type DataMode = 'factory' | 'shopify';

interface DataModeState {
  mode: DataMode;
  setMode: (mode: DataMode) => void;
}

export const useDataModeStore = create<DataModeState>()((set) => ({
  mode: 'shopify',
  setMode: (mode) => set({ mode }),
}));

export const getDataMode = () => useDataModeStore.getState().mode;
