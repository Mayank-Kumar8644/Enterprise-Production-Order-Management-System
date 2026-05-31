export type WebStateId = 'shopify-cache';

export function getWebStateId(): WebStateId {
  return 'shopify-cache';
}

export function setWebStateId(_stateId: WebStateId) {
  // Single-state mode: keep API contract but ignore writes.
}

function buildHeaders(stateId?: WebStateId) {
  return {
    'X-InduBindu-State-Id': stateId || getWebStateId(),
  };
}

async function parseApiPayload(response: Response): Promise<any> {
  const contentType = String(response.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('application/json')) {
    return response.json();
  }

  const raw = await response.text();
  return {
    ok: false,
    message: raw?.slice(0, 200)?.trim() || `Request failed: ${response.status}`,
  };
}

export async function apiGet<T>(url: string, stateId?: WebStateId, options?: { signal?: AbortSignal }): Promise<T> {
  const response = await fetch(url, {
    cache: 'no-store',
    headers: buildHeaders(stateId),
    signal: options?.signal,
  });
  const payload = await parseApiPayload(response);
  if (!response.ok || !payload?.ok) {
    throw new Error(payload?.message || `Request failed: ${response.status}`);
  }
  return payload.data as T;
}

export async function apiPatch<T>(url: string, body: Record<string, unknown>, stateId?: WebStateId): Promise<T> {
  const response = await fetch(url, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      ...buildHeaders(stateId),
    },
    body: JSON.stringify(body),
  });
  const payload = await parseApiPayload(response);
  if (!response.ok || !payload?.ok) {
    throw new Error(payload?.message || `Request failed: ${response.status}`);
  }
  return payload.data as T;
}

export async function apiPost<T>(url: string, body: Record<string, unknown>, stateId?: WebStateId): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...buildHeaders(stateId),
    },
    body: JSON.stringify(body),
  });
  const payload = await parseApiPayload(response);
  if (!response.ok || !payload?.ok) {
    throw new Error(payload?.message || `Request failed: ${response.status}`);
  }
  return payload.data as T;
}

export async function apiDelete<T>(url: string, stateId?: WebStateId): Promise<T> {
  const response = await fetch(url, {
    method: 'DELETE',
    headers: buildHeaders(stateId),
  });
  const payload = await parseApiPayload(response);
  if (!response.ok || !payload?.ok) {
    throw new Error(payload?.message || `Request failed: ${response.status}`);
  }
  return payload.data as T;
}
