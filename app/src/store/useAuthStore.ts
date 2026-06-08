import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { User } from '../types';

// Full worker app is for production roles only. Everyone else (admin/manager/unregistered Google
// accounts) is allowed in as a read-only viewer (viewOnly flag) — scan + view image, nothing else.
const WORKER_ROLES = new Set(['cutting', 'tailor', 'qc']);
const isAppUser = (user: User | null | undefined) =>
  !!user && (user.viewOnly === true || WORKER_ROLES.has(String(user.role || '').toLowerCase()));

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
        if (!isAppUser(user)) {
          throw new Error('This account cannot be used in the app.');
        }
        set({ user, token });
      },
      updateUser: (user) => {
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

        if (state?.user && !isAppUser(state.user)) {
          state.logout();
        }

        state?.setHasHydrated(true);
      },
    }
  )
);
