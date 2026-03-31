import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export type DataMode = 'factory' | 'shopify';

interface DataModeState {
  mode: DataMode;
  setMode: (mode: DataMode) => void;
}

export const useDataModeStore = create<DataModeState>()(
  persist(
    (set) => ({
      mode: 'factory',
      setMode: (mode) => set({ mode }),
    }),
    {
      name: 'indubindu-data-mode',
      storage: createJSONStorage(() => AsyncStorage),
    }
  )
);

export const getDataMode = () => useDataModeStore.getState().mode;
