import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { readWorkspaceDisplay, saveWorkspaceDisplay } from '../src/client/lib/workspace-display.ts';

test('workspace preference defaults to full and is isolated by user', (t) => {
  const values = new Map<string, string>();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key),
    setItem: (key: string, value: string) => values.set(key, value),
  } });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  assert.equal(readWorkspaceDisplay('first'), 'full');
  saveWorkspaceDisplay('first', 'quick');
  assert.equal(readWorkspaceDisplay('first'), 'quick');
  assert.equal(readWorkspaceDisplay('second'), 'full');
});

test('manifest icons have their declared sizes and include a maskable variant', () => {
  const root = new URL('../public/', import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL('manifest.webmanifest', root), 'utf8'));
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, manifest.scope);
  assert.ok(manifest.icons.some((entry: { purpose: string }) => entry.purpose === 'maskable'));
  for (const icon of manifest.icons) {
    const bytes = readFileSync(new URL(icon.src.slice(1), root));
    assert.equal(bytes.readUInt32BE(16) + 'x' + bytes.readUInt32BE(20), icon.sizes);
  }
});

test('worker only handles root navigation and generates an offline notice without caches', async () => {
  const handlers = new Map<string, (event: object) => void>();
  runInNewContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), {
    self: { addEventListener: (name: string, handler: (event: object) => void) => handlers.set(name, handler), location: { origin: 'https://app.invalid' } },
    fetch: async () => { throw new Error('offline'); }, URL, Response,
  });
  let response: Promise<Response> | undefined;
  function request(path: string, mode = 'navigate', method = 'GET') {
    handlers.get('fetch')?.({
      request: { url: 'https://app.invalid' + path, mode, method },
      respondWith: (value: Promise<Response>) => { response = value; },
    });
  }
  request('/api/players');
  request('/api/auth/login', 'cors', 'POST');
  request('/?invitation=synthetic');
  request('/assets/script.js', 'cors');
  assert.equal(response, undefined);
  request('/');
  assert.equal((await response!)?.status, 503);
  assert.match(await (await response!)!.text(), /Nema internetske veze/);
});
