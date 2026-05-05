import axios from 'axios';
import { useAuthStore } from '../store/useAuthStore';
import { mockAxiosAdapter } from '../mock/mockBackend';

const cleanEnv = (value: unknown) => String(value || '')
  .trim()
  .replace(/^["']|["']$/g, '')
  .replace(/\\n$/g, '')
  .replace(/\n$/g, '');

const rawApiUrl = cleanEnv(process.env.EXPO_PUBLIC_API_URL || '');
const isLocalHostUrl = /localhost|127\.0\.0\.1/.test(rawApiUrl);
const forceRemoteApi = String(process.env.EXPO_PUBLIC_FORCE_REMOTE_API || '').trim() === '1';
const enableLocalAdapter = String(process.env.EXPO_PUBLIC_ENABLE_LOCAL_ADAPTER || '').trim() === '1';
const useRemoteApi = !!rawApiUrl && (!isLocalHostUrl || forceRemoteApi || !enableLocalAdapter);
const useLocalAdapter = !useRemoteApi;
const localAdapterBaseUrl = 'http://local-adapter';

if (!useRemoteApi && !enableLocalAdapter) {
  console.warn('EXPO_PUBLIC_API_URL is empty. Falling back to local adapter mode.');
}

export const apiClient = axios.create({
  baseURL: useRemoteApi ? rawApiUrl : localAdapterBaseUrl,
  timeout: 10000,
  headers: {
    'Content-Type': 'application/json',
    'x-indubindu-data-mode': 'shopify',
  },
  ...(useLocalAdapter ? { adapter: mockAxiosAdapter } : {}),
});

apiClient.interceptors.request.use((config) => {
  const token = useAuthStore.getState().token;
  config.headers = config.headers || {};
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
}, (error) => {
  console.error('[API Request Error]', error);
  return Promise.reject(error);
});

apiClient.interceptors.response.use(
  (response) => response,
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
