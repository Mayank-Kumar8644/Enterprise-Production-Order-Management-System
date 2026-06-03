import axios from 'axios';
import auth from '@react-native-firebase/auth';
import { useAuthStore } from '../store/useAuthStore';
import { getDataMode } from '../store/useDataModeStore';
import { mockAxiosAdapter } from '../mock/mockBackend';

const cleanEnv = (value: unknown) => String(value || '')
  .trim()
  .replace(/^["']|["']$/g, '')
  .replace(/\\n$/g, '')
  .replace(/\n$/g, '');

const rawApiUrl = cleanEnv(process.env.EXPO_PUBLIC_API_URL || '');
const isLocalHostUrl = /localhost|127\.0\.0\.1/.test(rawApiUrl);
const enableLocalAdapter = String(process.env.EXPO_PUBLIC_ENABLE_LOCAL_ADAPTER || '').trim() === '1';
const forceRemoteApi = String(process.env.EXPO_PUBLIC_FORCE_REMOTE_API || '').trim() === '1';
const explicitlyDisableRemote = String(process.env.EXPO_PUBLIC_DISABLE_REMOTE_API || '').trim() === '1';
const useRemoteApi = !!rawApiUrl && !isLocalHostUrl && !explicitlyDisableRemote;
// Hard guard: the local/mock adapter can ONLY ever attach in a dev build. There is deliberately no
// release escape hatch — a production APK must never be able to write to a mock backend, so it can
// never desync from Supabase (the single source of truth) or silently swallow workflow writes.
const allowLocalAdapter = enableLocalAdapter && __DEV__;
const useLocalAdapter = !useRemoteApi && allowLocalAdapter && !forceRemoteApi;
const localAdapterBaseUrl = 'http://local-adapter';
const apiBaseUrl = rawApiUrl
  ? (rawApiUrl.endsWith('/api') ? rawApiUrl : `${rawApiUrl.replace(/\/+$/, '')}/api`)
  : localAdapterBaseUrl;

export const apiRuntimeMode = useRemoteApi ? 'remote' : (useLocalAdapter ? 'local-adapter' : 'blocked');
export const isRemoteApiConfigured = useRemoteApi;

if (forceRemoteApi && !useRemoteApi) {
  console.error('EXPO_PUBLIC_FORCE_REMOTE_API is set, but the remote API URL is missing, localhost, or explicitly disabled.');
}

if (useLocalAdapter) {
  console.warn('Local adapter mode is explicitly enabled for development.');
}

if (!useRemoteApi && !useLocalAdapter) {
  console.error('Live API is not configured. Set EXPO_PUBLIC_API_URL to the web-admin URL.');
}

export const apiClient = axios.create({
  baseURL: useRemoteApi ? apiBaseUrl : localAdapterBaseUrl,
  timeout: 10000,
  headers: {
    'Content-Type': 'application/json',
    'x-indubindu-data-mode': 'shopify',
  },
  ...(useLocalAdapter ? { adapter: mockAxiosAdapter } : {}),
});

// Firebase ID tokens expire ~1 hour after they are minted. The token captured at login was being
// stored once and reused forever, so after an hour every request 401'd and the response interceptor
// logged the worker out — the "it logs out in front of my eyes on open" bug. getIdToken() returns the
// cached token instantly when it is still valid and silently refreshes it when it is near/at expiry,
// so fetching it on every request keeps the session alive for as long as Firebase persists it.
async function getFreshToken(forceRefresh = false): Promise<string | null> {
  try {
    const fbUser = auth().currentUser;
    if (!fbUser) return null;
    const fresh = await fbUser.getIdToken(forceRefresh);
    if (fresh) {
      if (fresh !== useAuthStore.getState().token) {
        useAuthStore.setState({ token: fresh });
      }
      return fresh;
    }
  } catch {
    // Fall back to whatever token is in the store (offline, or firebase not ready yet).
  }
  return null;
}

apiClient.interceptors.request.use(async (config) => {
  if (!useRemoteApi && !useLocalAdapter) {
    return Promise.reject(new Error('Live API is not configured. This build is blocked from using mock data.'));
  }
  config.headers = config.headers || {};
  config.headers['x-indubindu-data-mode'] = getDataMode();
  const token = (await getFreshToken(false)) || useAuthStore.getState().token;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
}, (error) => {
  console.error('[API Request Error]', error);
  return Promise.reject(error);
});

apiClient.interceptors.response.use(
  (response) => {
    if (response.data && typeof response.data === 'object' && response.data.ok === true && 'data' in response.data) {
      response.data = response.data.data;
    }
    return response;
  },
  async (error) => {
    const status = error.response?.status;
    const original = error.config;
    if (status === 401 && original && !(original as any).__indubinduRetried) {
      // Before logging the worker out, force a fresh token once and retry. Only a genuinely invalid
      // session (no firebase user / refresh failed) should ever reach logout().
      const refreshed = await getFreshToken(true);
      if (refreshed) {
        (original as any).__indubinduRetried = true;
        original.headers = original.headers || {};
        original.headers.Authorization = `Bearer ${refreshed}`;
        return apiClient(original);
      }
      useAuthStore.getState().logout();
    } else if (status === 401) {
      useAuthStore.getState().logout();
    }
    if (status === 403 || status === 409) {
      return Promise.reject(error);
    }
    const msg = error.response?.data?.message || error.message || 'Unknown Network Error';
    console.error(`[API Response Error] ${error.config?.url}: ${msg}`);
    return Promise.reject(error);
  }
);
