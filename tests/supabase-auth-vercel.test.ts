import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import vercelHandler from '../api/index.ts';
import { createApp } from '../src/server/app.ts';
import { InMemoryRepository } from '../src/server/db/in-memory-repository.ts';
import { createSeededStore } from '../src/server/db/store.ts';
import type {
  CreateSupabaseUserParams,
  SupabaseAuthProvider,
  UpdateSupabaseUserParams,
  VerifiedSupabaseToken,
} from '../src/server/security/supabase-auth.ts';
import { UserRole } from '../src/shared/types.ts';

class MockSupabaseAuthProvider implements SupabaseAuthProvider {
  public authUsers = new Map<
    string,
    {
      authUserId: string;
      email: string;
      password: string;
      firstName: string;
      lastName: string;
      role: UserRole;
      active: boolean;
    }
  >();
  public tokens = new Map<string, { authUserId: string; email: string; tokenJti: string }>();
  public deletedAuthUserIds: string[] = [];

  public isEnabled(): boolean {
    return true;
  }

  public canProvisionUsers(): boolean {
    return true;
  }

  public issueMockToken(authUserId: string, email: string): string {
    const token = `sb-jwt-${crypto.randomUUID()}`;
    this.tokens.set(token, {
      authUserId,
      email: email.toLowerCase(),
      tokenJti: `sb-sess:${crypto.randomUUID()}`,
    });
    return token;
  }

  public async verifyAccessToken(token: string): Promise<VerifiedSupabaseToken | null> {
    return this.tokens.get(token) ?? null;
  }

  public async signInWithPassword(
    email: string,
    password: string
  ): Promise<{ accessToken: string; authUserId: string; email: string | null } | null> {
    const normalized = email.trim().toLowerCase();
    for (const u of this.authUsers.values()) {
      if (u.email === normalized && u.password === password && u.active) {
        const accessToken = this.issueMockToken(u.authUserId, u.email);
        return { accessToken, authUserId: u.authUserId, email: u.email };
      }
    }
    return null;
  }

  public async createAuthUser(params: CreateSupabaseUserParams): Promise<{ authUserId: string }> {
    const authUserId = crypto.randomUUID();
    this.authUsers.set(authUserId, {
      authUserId,
      email: params.email.trim().toLowerCase(),
      password: params.password,
      firstName: params.firstName,
      lastName: params.lastName,
      role: params.role,
      active: params.active,
    });
    return { authUserId };
  }

  public async updateAuthUser(authUserId: string, params: UpdateSupabaseUserParams): Promise<void> {
    const existing = this.authUsers.get(authUserId);
    if (!existing) return;
    if (params.email !== undefined) existing.email = params.email.trim().toLowerCase();
    if (params.password !== undefined) existing.password = params.password;
    if (params.firstName !== undefined) existing.firstName = params.firstName;
    if (params.lastName !== undefined) existing.lastName = params.lastName;
    if (params.role !== undefined) existing.role = params.role;
    if (params.active !== undefined) existing.active = params.active;
  }

  public async deleteAuthUser(authUserId: string): Promise<void> {
    this.authUsers.delete(authUserId);
    this.deletedAuthUserIds.push(authUserId);
  }
}

async function startSupabaseTestServer() {
  const store = createSeededStore();
  const mockSupabase = new MockSupabaseAuthProvider();
  const { app } = createApp(new InMemoryRepository(store), { supabaseAuth: mockSupabase });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind test server');
  }
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    store,
    mockSupabase,
    close: () =>
      new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

test('1. Supabase Auth JWT auto-links legacy user by email, enforces identity lock, and supports logout revocation', async () => {
  const ctx = await startSupabaseTestServer();
  try {
    const adminAuthId = crypto.randomUUID();
    const token = ctx.mockSupabase.issueMockToken(adminAuthId, 'admin@demo-skola.hr');

    const healthRes = await fetch(`${ctx.baseUrl}/api/health`);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.status, 'ok');

    // First request with Supabase JWT auto-links auth_user_id on public.users row
    const meRes = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(meRes.status, 200);
    const meJson = await meRes.json();
    assert.equal(meJson.user.email, 'admin@demo-skola.hr');
    assert.equal(meJson.user.auth_user_id, undefined);
    assert.equal(ctx.store.users.get(meJson.user.id)?.auth_user_id, adminAuthId);

    // Different authUserId claiming same email must be rejected
    const hijackToken = ctx.mockSupabase.issueMockToken(crypto.randomUUID(), 'admin@demo-skola.hr');
    const hijackRes = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${hijackToken}` },
    });
    assert.equal(hijackRes.status, 401);

    // Logout revokes tokenJti
    const logoutRes = await fetch(`${ctx.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(logoutRes.status, 200);

    const afterLogoutRes = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(afterLogoutRes.status, 401);
  } finally {
    await ctx.close();
  }
});

test('2. Provisioning, rollback on DB rejection, and user sync via SupabaseAuthProvider', async () => {
  const ctx = await startSupabaseTestServer();
  try {
    const superAdminAuthId = crypto.randomUUID();
    const superAdminUser = ctx.store.findUserByEmail('superadmin@academy-platform.hr');
    assert.ok(superAdminUser);
    superAdminUser.auth_user_id = superAdminAuthId;
    const superToken = ctx.mockSupabase.issueMockToken(superAdminAuthId, 'superadmin@academy-platform.hr');

    // Create new school with initial_admin -> provisions Supabase Auth user & stores auth_user_id
    const createSchoolRes = await fetch(`${ctx.baseUrl}/api/schools`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${superToken}`,
      },
      body: JSON.stringify({
        name: 'NK Test Produkcija',
        short_name: 'NKTP',
        initial_admin: {
          first_name: 'Ivan',
          last_name: 'Kralj',
          email: 'ivan.kralj@nktp.hr',
          password: 'SecurePassword2026!',
        },
      }),
    });
    assert.equal(createSchoolRes.status, 201);
    const schoolJson = await createSchoolRes.json();
    const createdAdminId = schoolJson.initial_admin.id as string;
    const createdAuthId = ctx.store.users.get(createdAdminId)?.auth_user_id;
    assert.ok(createdAuthId);
    assert.ok(ctx.mockSupabase.authUsers.has(createdAuthId!));

    // Newly provisioned school admin can sign in via /api/auth/login (Supabase password mode)
    const loginRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ivan.kralj@nktp.hr', password: 'SecurePassword2026!' }),
    });
    assert.equal(loginRes.status, 200);
    const loginJson = await loginRes.json();
    assert.ok(loginJson.token);
    const schoolAdminToken = loginJson.token as string;

    // Cross-school category assignment triggers 403 -> provisioned auth user must be rolled back
    const beforeCount = ctx.mockSupabase.authUsers.size;
    const rollbackRes = await fetch(`${ctx.baseUrl}/api/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${schoolAdminToken}`,
      },
      body: JSON.stringify({
        first_name: 'Bad',
        last_name: 'Coach',
        email: 'bad.coach@nktp.hr',
        password: 'CoachPassword2026!',
        role: UserRole.HEAD_COACH,
        category_assignments: [{ category_id: 'cat-demo-a-26-u9', assignment_role: 'HEAD_COACH' }],
      }),
    });
    assert.equal(rollbackRes.status, 403);
    assert.equal(ctx.mockSupabase.authUsers.size, beforeCount);
    assert.equal(ctx.mockSupabase.deletedAuthUserIds.length, 1);

    // Updating user email & active status syncs to Supabase Auth
    const patchRes = await fetch(`${ctx.baseUrl}/api/users/${createdAdminId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${superToken}`,
      },
      body: JSON.stringify({
        email: 'ivan.novi@nktp.hr',
        active: false,
      }),
    });
    assert.equal(patchRes.status, 200);
    const syncedAuth = ctx.mockSupabase.authUsers.get(createdAuthId!);
    assert.equal(syncedAuth?.email, 'ivan.novi@nktp.hr');
    assert.equal(syncedAuth?.active, false);
  } finally {
    await ctx.close();
  }
});

test('3. CORS allows APP_URL and same-origin host while blocking unauthorized origins', async () => {
  const prevAppUrl = process.env.APP_URL;
  process.env.APP_URL = 'https://academy.example.com';
  const { app } = createApp(new InMemoryRepository(createSeededStore()));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind CORS test server');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const blockedRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.attacker.com' },
    });
    assert.equal(blockedRes.status, 403);

    const allowedConfiguredRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://academy.example.com' },
    });
    assert.equal(allowedConfiguredRes.status, 200);
    assert.equal(allowedConfiguredRes.headers.get('access-control-allow-origin'), 'https://academy.example.com');

    const sameOriginRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: baseUrl },
    });
    assert.equal(sameOriginRes.status, 200);
    assert.equal(sameOriginRes.headers.get('access-control-allow-origin'), baseUrl);
  } finally {
    if (prevAppUrl === undefined) {
      delete process.env.APP_URL;
    } else {
      process.env.APP_URL = prevAppUrl;
    }
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});

test('4. Vercel serverless handler serves /api/health', async () => {
  const server = http.createServer((req, res) => vercelHandler(req, res));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind Vercel handler test server');
  }

  try {
    const res = await fetch(`http://127.0.0.1:${address.port}/api/health`);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.status, 'ok');
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});
