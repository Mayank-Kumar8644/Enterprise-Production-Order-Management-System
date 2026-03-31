import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useDataModeStore } from '../store/useDataModeStore';
import { refreshActiveDatabase } from '../mock/mockBackend';

const SHOPIFY_SYNC_INTERVAL_MS = 10 * 60 * 1000;

export const useShopifyAutoSync = (enabled: boolean) => {
  const dataMode = useDataModeStore((state) => state.mode);
  const inFlightRef = useRef<Promise<void> | null>(null);
  const appStateRef = useRef(AppState.currentState);

  useEffect(() => {
    if (!enabled || dataMode !== 'shopify') {
      return;
    }

    const runSync = () => {
      if (inFlightRef.current) {
        return inFlightRef.current;
      }

      const syncPromise = refreshActiveDatabase()
        .then(() => undefined)
        .catch(() => {
          // Keep the last good snapshot if the store is temporarily unavailable.
        })
        .finally(() => {
          inFlightRef.current = null;
        });

      inFlightRef.current = syncPromise;
      return syncPromise;
    };

    void runSync();

    const intervalId = setInterval(() => {
      void runSync();
    }, SHOPIFY_SYNC_INTERVAL_MS);

    const subscription = AppState.addEventListener('change', (nextState) => {
      const wasBackgrounded = appStateRef.current.match(/inactive|background/);
      appStateRef.current = nextState;

      if (nextState === 'active' && wasBackgrounded) {
        void runSync();
      }
    });

    return () => {
      clearInterval(intervalId);
      subscription.remove();
    };
  }, [dataMode, enabled]);
};