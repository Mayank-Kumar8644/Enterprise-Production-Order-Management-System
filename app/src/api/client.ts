import axios from 'axios';
import { useAuthStore } from '../store/useAuthStore';
import { getDataMode } from '../store/useDataModeStore';
import { mockAxiosAdapter } from '../mock/mockBackend';

export const apiClient = axios.create({
  baseURL: 'http://mock.local',
  timeout: 10000,
  headers: {
    'Content-Type': 'application/json',
  },
  adapter: mockAxiosAdapter,
});

apiClient.interceptors.request.use((config) => {
  const token = useAuthStore.getState().token;
  const dataMode = getDataMode();
  config.headers = config.headers || {};
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  config.headers['X-InduBindu-Data-Mode'] = dataMode;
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
