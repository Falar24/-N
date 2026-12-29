import test from 'node:test';
import assert from 'node:assert/strict';
import { EnvSupabaseAuthProvider } from '../src/server/security/supabase-auth.ts';

const address = 'member@example.invalid';
const redirect = 'https://academy.example.invalid/';

test('Supabase SDK routes delivery without disclosing account state', async t => {
  const calls: string[] = [];
  let existing = false;
  let conflict = '';
  let rejectMail = false;
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const path = url.pathname.replace('/auth/v1/', '');
    calls.push(path);
    if (path === 'admin/users') {
      return Response.json({ users: existing ? [{ email: address.toUpperCase() }] : [] });
    }
    assert.equal(url.searchParams.get('redirect_to'), redirect);
    const body = JSON.parse(String(init.body));
    assert.equal(body.email, address);
    if (path === 'invite' && conflict) {
      return Response.json({ error_code: conflict, msg: 'Rejected' }, { status: 422 });
    }
    if (path === 'otp') assert.equal(body.create_user, false);
    if (rejectMail) return Response.json({ msg: 'Rate limited' }, { status: 429 });
    return Response.json({});
  });
  const provider = new EnvSupabaseAuthProvider({
    SUPABASE_URL: 'https://auth.example.invalid', SUPABASE_ANON_KEY: 'synthetic',
    SUPABASE_SERVICE_ROLE_KEY: 'synthetic', SUPABASE_INVITATION_REDIRECT_URL: redirect,
  });
  async function check(expected: string, ...paths: string[]) {
    assert.equal(await provider.sendAccountInvitation(address), expected);
    assert.deepEqual(calls.splice(0), ['admin/users', ...paths]);
  }
  await check('sent', 'invite');
  conflict = 'validation_failed';
  await check('rejected', 'invite');
  conflict = 'email_exists';
  await check('sent', 'invite', 'otp');
  existing = true;
  rejectMail = true;
  await check('rejected', 'otp');
  rejectMail = false;
  await check('sent', 'otp');
});
