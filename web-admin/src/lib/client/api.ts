const WEB_STATE_STORAGE_KEY = 'indubindu.web.state-id';

export type WebStateId = 'factory' | 'shopify-cache';

export function getWebStateId(): WebStateId {
  if (typeof window === 'undefined') return 'factory';
  const token = String(window.localStorage.getItem(WEB_STATE_STORAGE_KEY) || '').trim();
  return token === 'shopify-cache' ? 'shopify-cache' : 'factory';
}

export function setWebStateId(stateId: WebStateId) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(WEB_STATE_STORAGE_KEY, stateId);
}

function buildHeaders() {
  return {
    'X-InduBindu-State-Id': getWebStateId(),
  };
}

export async function apiGet<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    cache: 'no-store',
    headers: buildHeaders(),
  });
  const payload = await response.json();
  if (!response.ok || !payload?.ok) {
    throw new Error(payload?.message || `Request failed: ${response.status}`);
  }
  return payload.data as T;
}

export async function apiPatch<T>(url: string, body: Record<string, unknown>): Promise<T> {
  const response = await fetch(url, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      ...buildHeaders(),
    },
    body: JSON.stringify(body),
  });
  const payload = await response.json();
  if (!response.ok || !payload?.ok) {
    throw new Error(payload?.message || `Request failed: ${response.status}`);
  }
  return payload.data as T;
}

export async function apiPost<T>(url: string, body: Record<string, unknown>): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...buildHeaders(),
    },
    body: JSON.stringify(body),
  });
  const payload = await response.json();
  if (!response.ok || !payload?.ok) {
    throw new Error(payload?.message || `Request failed: ${response.status}`);
  }
  return payload.data as T;
}

export async function apiDelete<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    method: 'DELETE',
    headers: buildHeaders(),
  });
  const payload = await response.json();
  if (!response.ok || !payload?.ok) {
    throw new Error(payload?.message || `Request failed: ${response.status}`);
  }
  return payload.data as T;
}
