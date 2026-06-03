import axios from 'axios';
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

apiClient.interceptors.request.use((config) => {
  if (!useRemoteApi && !useLocalAdapter) {
    return Promise.reject(new Error('Live API is not configured. This build is blocked from using mock data.'));
  }
  const token = useAuthStore.getState().token;
  config.headers = config.headers || {};
  config.headers['x-indubindu-data-mode'] = getDataMode();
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
  (error) => {
    const status = error.response?.status;
    if (status === 401) {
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
