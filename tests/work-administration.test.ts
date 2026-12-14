import assert from 'node:assert/strict';
import test from 'node:test';
import { administer, assignmentDraft } from '../src/client/lib/work-administration.ts';
import { bindWorkspace, browserWorkHeaders, clearWorkspace } from '../src/client/lib/work-session.ts';

test('administrative drafts contain only assignments matching selected roles', () => {
  const form = new FormData();
  form.set('role:HEAD_COACH', 'on');
  form.set('role:PARENT', 'on');
  form.append('category:HEAD_COACH', 'category-one');
  form.append('category:HEAD_COACH', 'category-two');
  form.append('category:ASSISTANT_COACH', 'ignored');
  form.set('player:child', 'guardian');
  form.set('player:unselected', '');
  assert.deepEqual(assignmentDraft(form), {
    roles: ['HEAD_COACH','PARENT'],
    coaching_assignments: [{ role:'HEAD_COACH', category_id:'category-one' }, { role:'HEAD_COACH', category_id:'category-two' }],
    parent_links: [{ player_id:'child', relationship:'guardian' }],
  });
});

test('step-up uses a distinct login and only attaches its proof to the scoped mutation', async (t) => {
  const previousWindow = globalThis.window;
  Object.defineProperty(globalThis, 'window', { configurable:true, value:{location:{origin:'http://localhost'}} });
  t.after(() => {
    Object.defineProperty(globalThis, 'window', { configurable:true, value:previousWindow });
    clearWorkspace();
  });
  const calls: {path:string; headers:Headers; body:unknown}[] = [];
  t.mock.method(globalThis, 'fetch', async (path:string, init?:RequestInit) => {
    calls.push({path, headers:new Headers(init?.headers), body:JSON.parse(String(init?.body))});
    return Response.json(path==='/api/auth/login' ? {token:'fresh-proof'} : {success:true});
  });
  const context = bindWorkspace(browserWorkHeaders({sessionId:'session',contextVersion:'3'},'scope'), () => undefined);
  const mutation = {path:'/api/users/member', method:'PATCH' as const, label:'Confirm', reauthenticate:true, body:{action:'revoke_role',role:'SCHOOL_ADMIN'}};
  assert.deepEqual(await administer(context,'admin@example.invalid',mutation,'synthetic-password'),{success:true});
  assert.equal(calls[0].path,'/api/auth/login');
  assert.equal(calls[0].headers.has('X-Work-Session-Transport'),false);
  assert.deepEqual(calls[0].body,{email:'admin@example.invalid',password:'synthetic-password'});
  assert.equal(calls[1].headers.get('X-Work-Session-Reauth'),'fresh-proof');
  assert.equal(calls[1].headers.get('X-Work-Scope'),'scope');
  assert.equal(calls[1].headers.get('X-Work-Session-Id'),'session');
  assert.deepEqual(calls[1].body,mutation.body);
});
