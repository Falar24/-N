import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiError, apiRequest } from '../src/client/lib/api.ts';
import { bindWorkspace, clearWorkspace, invitationFromUrl, onlySchoolContext, workHeaders, type WorkSnapshot } from '../src/client/lib/work-session.ts';

const school = { schoolId: 'school', name: 'School A', role: 'HEAD_COACH' } as const;
const snapshot: WorkSnapshot = {
  user: { id: 'user', email: 'user@example.invalid', first_name: 'Test', last_name: 'User' },
  sessionId: 'session', contextVersion: '7', context: null, mustChangePassword: false,
  contexts: { schools: [school], system: false },
};

test('only one eligible school and role can be selected automatically', () => {
  assert.deepEqual(onlySchoolContext(snapshot), { kind: 'school', schoolId: 'school', role: 'HEAD_COACH' });
  assert.equal(onlySchoolContext({ ...snapshot, mustChangePassword: true }), undefined);
  assert.equal(onlySchoolContext({ ...snapshot, contexts: { schools: [school], system: true } }), undefined);
  assert.equal(onlySchoolContext({ ...snapshot, contexts: { schools: [], system: false } }), undefined);
  assert.equal(onlySchoolContext({
    ...snapshot, contexts: { schools: [school, { ...school, role: 'PARENT' }], system: false },
  }), undefined);
});

test('invitation is removed from the URL without consuming other callback fields', () => {
  const url = new URL('http://localhost/?code=callback&invitation=secret#type=invite');
  assert.equal(invitationFromUrl(url), 'secret');
  assert.equal(url.search, '?code=callback');
  assert.equal(url.hash, '#type=invite');
});

test('work requests bind protocol headers and invalidate only their own context', async (t) => {
  const previousWindow = globalThis.window;
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { origin: 'http://localhost' } } });
  t.after(() => {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: previousWindow });
    clearWorkspace();
  });

  let invalidated = 0;
  let sent: Headers | undefined;
  const fetchMock = t.mock.method(globalThis, 'fetch', async (_path: string, init?: RequestInit) => {
    sent = new Headers(init?.headers);
    return Response.json({ error: 'CONTEXT_NOT_AVAILABLE' }, { status: 403 });
  });
  const first = bindWorkspace(workHeaders('bearer', snapshot), () => { invalidated++; });
  await assert.rejects(apiRequest('/api/players', { token: first }), { message: 'STALE_CONTEXT' });
  assert.equal(invalidated, 1);
  assert.equal(sent?.get('Authorization'), 'Bearer bearer');
  assert.equal(sent?.get('X-Work-Session-Protocol'), '1');
  assert.equal(sent?.get('X-Work-Session-Id'), 'session');
  assert.equal(sent?.get('X-Context-Version'), '7');

  const next = bindWorkspace(workHeaders('other-bearer', { ...snapshot, contextVersion: '8' }), () => { invalidated++; });
  await assert.rejects(apiRequest('/api/players', { token: first }), ApiError);
  await assert.rejects(apiRequest('https://outside.invalid/api/players', { token: next }), ApiError);
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.equal(invalidated, 1);
});

test('browser revalidation needs no credentials accessible to JavaScript', async (t) => {
  const { browserWorkHeaders } = await import('../src/client/lib/work-session.ts');
  const headers = browserWorkHeaders();
  assert.equal('Authorization' in headers, false);
  assert.equal('X-Work-Session-Id' in headers, false);
  assert.equal(headers['X-Work-Session-Transport'], 'cookie');
  t.mock.method(globalThis, 'fetch', async (_path: string, init?: RequestInit) => {
    assert.equal(init?.credentials, 'same-origin');
    assert.equal(init?.cache, 'no-store');
    return Response.json(snapshot);
  });
  assert.equal((await apiRequest<WorkSnapshot>('/api/auth/me', { headers })).sessionId, snapshot.sessionId);
});

test('changing context aborts old requests and rejects a late response from the old workspace', async (t) => {
  const previousWindow = globalThis.window;
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { origin: 'http://localhost' } } });
  t.after(() => {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: previousWindow });
    clearWorkspace();
  });
  let finish: (value: Response) => void = () => undefined;
  let signal: AbortSignal | undefined;
  t.mock.method(globalThis, 'fetch', (_path: string, init?: RequestInit) => {
    signal = init?.signal ?? undefined;
    return new Promise<Response>((resolve) => { finish = resolve; });
  });
  const first = bindWorkspace(workHeaders('old', snapshot), () => assert.fail('superseded context must stay discarded'));
  const request = apiRequest('/api/report', { token: first });
  bindWorkspace(workHeaders('new', { ...snapshot, contextVersion: '8' }), () => undefined);
  assert.equal(signal?.aborted, true);
  finish(Response.json({ school: 'previous school' }));
  await assert.rejects(request, { message: 'STALE_CONTEXT' });
});

test('denial inside a validated scope preserves the workspace and displays the operation error', async (t) => {
  const previousWindow = globalThis.window;
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { origin: 'http://localhost' } } });
  t.after(() => {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: previousWindow });
    clearWorkspace();
  });
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'CONTEXT_NOT_AVAILABLE' }, {
    status: 403, headers: { 'X-Work-Scope': 'validated' },
  }));
  const token = bindWorkspace(workHeaders('bearer', snapshot), () => assert.fail('an operation denial is not a revoked session'));
  await assert.rejects(apiRequest('/api/players', { token }), { status: 403, message: 'CONTEXT_NOT_AVAILABLE' });
});

test('context changes during response decoding discard the old payload', async (t) => {
  const previousWindow = globalThis.window;
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { origin: 'http://localhost' } } });
  t.after(() => {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: previousWindow });
    clearWorkspace();
  });
  let finish: (data: object) => void = () => undefined;
  let decoding: () => void = () => undefined;
  const started = new Promise<void>((resolve) => { decoding = resolve; });
  t.mock.method(globalThis, 'fetch', async () => {
    const response = Response.json({});
    response.json = () => {
      decoding();
      return new Promise<object>((resolve) => { finish = resolve; });
    };
    return response;
  });
  const token = bindWorkspace(workHeaders('old', snapshot), () => undefined);
  const old = apiRequest('/api/players', { token });
  await started;
  clearWorkspace();
  finish({ school: 'previous school' });
  await assert.rejects(old, { message: 'STALE_CONTEXT' });
});
