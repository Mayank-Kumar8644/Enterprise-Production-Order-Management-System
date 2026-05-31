import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { User } from '../types';

const APP_ALLOWED_ROLES = new Set(['cutting', 'tailor', 'handwork', 'qc']);

interface AuthState {
  user: User | null;
  token: string | null;
  hasHydrated: boolean;
  login: (user: User, token: string) => void;
  updateUser: (user: User) => void;
  logout: () => void;
  setHasHydrated: (hydrated: boolean) => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      token: null,
      hasHydrated: false,
      login: (user, token) => {
        if (!APP_ALLOWED_ROLES.has(String(user.role || '').toLowerCase())) {
          throw new Error('This account is web-only. Please use a worker role in the app.');
        }
        set({ user, token });
      },
      updateUser: (user) => {
        if (!APP_ALLOWED_ROLES.has(String(user.role || '').toLowerCase())) {
          throw new Error('This account is web-only. Please use a worker role in the app.');
        }
        set((state) => ({ user: { ...(state.user || ({} as User)), ...user } }));
      },
      logout: () => set({ user: null, token: null }),
      setHasHydrated: (hasHydrated) => set({ hasHydrated }),
    }),
    {
      name: 'indubindu.auth',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({ user: state.user, token: state.token }),
      onRehydrateStorage: () => (state, error) => {
        if (error) {
          state?.setHasHydrated(true);
          return;
        }

        if (state?.user && !APP_ALLOWED_ROLES.has(String(state.user.role || '').toLowerCase())) {
          state.logout();
        }

        state?.setHasHydrated(true);
      },
    }
  )
);
