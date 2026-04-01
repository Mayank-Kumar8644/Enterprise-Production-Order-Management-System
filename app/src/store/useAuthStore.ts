import { create } from 'zustand';
import type { User } from '../types';

interface AuthState {
  user: User | null;
  token: string | null;
  hasHydrated: boolean;
  login: (user: User, token: string) => void;
  logout: () => void;
  setHasHydrated: (hydrated: boolean) => void;
}

export const useAuthStore = create<AuthState>()(
  (set) => ({
    user: null,
    token: null,
    hasHydrated: true,
    login: (user, token) => set({ user, token }),
    logout: () => set({ user: null, token: null }),
    setHasHydrated: (hasHydrated) => set({ hasHydrated }),
  })
);
