import { getWorkspace } from './work-session.ts';

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function apiFetch(path: string, options: RequestInit & { token?: string | null } = {}) {
  const { token, ...init } = options;
  const headers = new Headers(init.headers);
  const scope = token?.startsWith('workspace:') ? getWorkspace(token) : undefined;
  if (token?.startsWith('workspace:') && !scope) throw new ApiError(409, 'STALE_CONTEXT');
  if (scope) {
    const target = new URL(path, window.location.origin);
    if (target.origin !== window.location.origin || !target.pathname.startsWith('/api/')) {
      throw new ApiError(403, 'CONTEXT_NOT_AVAILABLE');
    }
    for (const [name, value] of Object.entries(scope.headers)) headers.set(name, value);
  } else if (token) {
    headers.set('Authorization', 'Bearer ' + token);
  }
  const response = await fetch(path, { ...init, headers });
  if (scope && getWorkspace(scope.handle) !== scope) throw new ApiError(409, 'STALE_CONTEXT');
  if (scope && [401, 403, 409].includes(response.status)) {
    const data = await response.clone().json().catch(() => ({}));
    if (response.status === 401 || ['STALE_CONTEXT', 'CONTEXT_NOT_AVAILABLE'].includes(data.error)) {
      if (getWorkspace(scope.handle) === scope) scope.invalidated();
      throw new ApiError(409, 'STALE_CONTEXT');
    }
  }
  return response;
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    token?: string | null;
    body?: unknown;
    headers?: Record<string, string>;
    signal?: AbortSignal;
    onUnauthorized?: () => void;
  } = {}
): Promise<T> {
  const response = await apiFetch(path, {
    method: options.method ?? 'GET',
    headers: { 'Content-Type': 'application/json', ...options.headers },
    token: options.token,
    signal: options.signal,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (response.status === 401) options.onUnauthorized?.();
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(response.status, typeof data?.error === 'string' ? data.error : `Request failed (${response.status})`);
  }
  return data as T;
}
