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
  let response: Response;
  try {
    const signal = scope ? (init.signal ? AbortSignal.any([init.signal, scope.controller.signal]) : scope.controller.signal) : init.signal;
    response = await fetch(path, { ...init, headers, signal,
      ...(scope || headers.has('X-Work-Session-Transport') ? { cache: 'no-store', credentials: 'same-origin' } : {}),
    });
  } catch (error) {
    if (scope && getWorkspace(scope.handle) !== scope) throw new ApiError(409, 'STALE_CONTEXT');
    throw error;
  }
  if (scope && getWorkspace(scope.handle) !== scope) throw new ApiError(409, 'STALE_CONTEXT');
  if (scope && [401, 403, 409].includes(response.status)) {
    const data = await response.clone().json().catch(() => ({}));
    if (getWorkspace(scope.handle) !== scope) throw new ApiError(409, 'STALE_CONTEXT');
    // A bound scope can deny a specific operation without revoking the workspace.
    const rejectedBeforeBinding = data.error === 'CONTEXT_NOT_AVAILABLE' && !response.headers.has('X-Work-Scope');
    if (response.status === 401 || data.error === 'STALE_CONTEXT' || rejectedBeforeBinding) {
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
  if (options.token?.startsWith('workspace:') && !getWorkspace(options.token)) {
    throw new ApiError(409, 'STALE_CONTEXT');
  }
  if (!response.ok) {
    throw new ApiError(response.status, typeof data?.error === 'string' ? data.error : `Request failed (${response.status})`);
  }
  return data as T;
}
