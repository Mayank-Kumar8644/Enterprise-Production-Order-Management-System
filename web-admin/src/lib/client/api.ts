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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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
  let lastError: Error | null = null;
  const maxAttempts = options?.signal ? 1 : 2;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const response = await fetch(url, {
        cache: 'no-store',
        headers: buildHeaders(stateId),
        signal: options?.signal,
      });
      const payload = await parseApiPayload(response);
      if (response.ok && payload?.ok) return payload.data as T;

      const message = payload?.message || `Request failed: ${response.status}`;
      const retryable = response.status === 0 || response.status === 408 || response.status === 425 || response.status === 429 || response.status >= 500;
      if (!retryable || attempt >= maxAttempts) throw new Error(message);
      lastError = new Error(message);
    } catch (error) {
      if (options?.signal?.aborted) throw error;
      lastError = error as Error;
      if (attempt >= maxAttempts) throw lastError;
    }

    await sleep(350 * attempt);
  }

  throw lastError || new Error('Request failed.');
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
