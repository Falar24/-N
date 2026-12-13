import assert from 'node:assert/strict';
import test from 'node:test';
import type { Request, Response } from 'express';
import { acceptsBrowserWorkSession, clearWorkCookie, readWorkCookie, setWorkCookie } from '../src/server/security/work-session-cookie.ts';

function request(secure: boolean, headers: Record<string, string>) {
  return {
    secure, protocol: secure ? 'https' : 'http',
    get: (name: string) => headers[name.toLowerCase()],
  } as unknown as Request;
}

test('cookie transport requires protocol and rejects other origins and cross-site fetch metadata', () => {
  const allowed = {
    host: 'academy.example.invalid', origin: 'https://academy.example.invalid', 'x-work-session-protocol': '1',
    'sec-fetch-site': 'same-origin',
  };
  assert.equal(acceptsBrowserWorkSession(request(true, allowed)), true);
  assert.equal(acceptsBrowserWorkSession(request(true, { ...allowed, origin: 'https://elsewhere.invalid' })), false);
  assert.equal(acceptsBrowserWorkSession(request(true, { ...allowed, 'sec-fetch-site': 'same-site' })), false);
  assert.equal(acceptsBrowserWorkSession(request(true, { ...allowed, 'x-work-session-protocol': '0' })), false);
  assert.equal(acceptsBrowserWorkSession(request(false, { ...allowed, origin: 'http://academy.example.invalid' })), false);
  assert.equal(acceptsBrowserWorkSession(request(false, {
    ...allowed, host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000',
  })), true);
});

test('HTTPS cookie and deletion share host-only security attributes and the cookie is short-lived', () => {
  const writes: unknown[][] = [];
  const response = {
    cookie: (...args: unknown[]) => { writes.push(args); },
    clearCookie: (...args: unknown[]) => { writes.push(args); },
  } as unknown as Response;
  const req = request(true, {});
  const sessionId = 'c3845ead-ab55-4433-8140-2dd4c91c5f9a';
  setWorkCookie(req, response, sessionId, 'sample.token', Math.floor(Date.now() / 1000) + 7200);
  clearWorkCookie(req, response);
  const options = { httpOnly: true, secure: true, sameSite: 'strict', path: '/' };
  assert.deepEqual(writes, [
    ['__Host-academy-work', sessionId + ':sample.token', { ...options, maxAge: 3_600_000 }],
    ['__Host-academy-work', options],
  ]);
  const value = '__Host-academy-work=' + encodeURIComponent(sessionId + ':sample.token');
  assert.deepEqual(readWorkCookie(request(true, { cookie: value })), { sessionId, token: 'sample.token' });
  assert.equal(readWorkCookie(request(true, { cookie: value + '; ' + value })), undefined);
});
