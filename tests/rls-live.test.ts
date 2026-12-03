import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { runMigrations } from '../src/server/db/migrate.ts';
import { createPgPool } from '../src/server/db/postgres.ts';

const liveDbUrl = process.env.TEST_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim();

/**
 * Live PostgreSQL / Supabase RLS test suite.
 * Requires a real PostgreSQL instance (e.g., Supabase) via TEST_DATABASE_URL or DATABASE_URL.
 * When running in a sandbox without a live PostgreSQL server, the test cleanly skips
 * rather than claiming RLS was runtime-verified.
 */
test(
  'Live PostgreSQL RLS enforces school, coach category, and parent child boundaries across all 5 roles',
  { skip: !liveDbUrl },
  async () => {
    const pool = createPgPool(liveDbUrl!);
    const cleanupIds: { schools: string[]; users: string[] } = { schools: [], users: [] };

    try {
      await runMigrations(pool);

      const schoolAId = crypto.randomUUID();
      const schoolBId = crypto.randomUUID();
      cleanupIds.schools.push(schoolAId, schoolBId);

      const superAuthId = crypto.randomUUID();
      const adminAAuthId = crypto.randomUUID();
      const headAAuthId = crypto.randomUUID();
      const assistAAuthId = crypto.randomUUID();
      const parentAAuthId = crypto.randomUUID();
      const adminBAuthId = crypto.randomUUID();

      const superUserId = crypto.randomUUID();
      const adminAUserId = crypto.randomUUID();
      const headAUserId = crypto.randomUUID();
      const assistAUserId = crypto.randomUUID();
      const parentAUserId = crypto.randomUUID();
      const adminBUserId = crypto.randomUUID();
      cleanupIds.users.push(
        superUserId,
        adminAUserId,
        headAUserId,
        assistAUserId,
        parentAUserId,
        adminBUserId
      );

      const seasonAId = crypto.randomUUID();
      const seasonBId = crypto.randomUUID();
      const catA1Id = crypto.randomUUID();
      const catA2Id = crypto.randomUUID();
      const catB1Id = crypto.randomUUID();
      const playerA1Id = crypto.randomUUID();
      const playerA2Id = crypto.randomUUID();
      const playerB1Id = crypto.randomUUID();

      // Seed isolated test records as DB owner before testing RLS under authenticated role
      await pool.query(
        `INSERT INTO public.schools (id, name, short_name, country, active, is_demo)
         VALUES ($1, 'RLS Test School A', 'RLSA', 'HR', TRUE, FALSE),
                ($2, 'RLS Test School B', 'RLSB', 'HR', TRUE, FALSE)`,
        [schoolAId, schoolBId]
      );

      await pool.query(
        `INSERT INTO public.users (id, auth_user_id, school_id, first_name, last_name, email, password_hash, role, active, is_demo)
         VALUES ($1, $2, $3, 'Super', 'Admin', $4, 'hash', 'SUPERADMIN', TRUE, FALSE),
                ($5, $6, $3, 'Admin', 'A', $7, 'hash', 'SCHOOL_ADMIN', TRUE, FALSE),
                ($8, $9, $3, 'Head', 'A', $10, 'hash', 'HEAD_COACH', TRUE, FALSE),
                ($11, $12, $3, 'Assist', 'A', $13, 'hash', 'ASSISTANT_COACH', TRUE, FALSE),
                ($14, $15, $3, 'Parent', 'A', $16, 'hash', 'PARENT', TRUE, FALSE),
                ($17, $18, $19, 'Admin', 'B', $20, 'hash', 'SCHOOL_ADMIN', TRUE, FALSE)`,
        [
          superUserId,
          superAuthId,
          schoolAId,
          `rls-super-${superUserId}@test.local`,
          adminAUserId,
          adminAAuthId,
          `rls-admin-a-${adminAUserId}@test.local`,
          headAUserId,
          headAAuthId,
          `rls-head-a-${headAUserId}@test.local`,
          assistAUserId,
          assistAAuthId,
          `rls-assist-a-${assistAUserId}@test.local`,
          parentAUserId,
          parentAAuthId,
          `rls-parent-a-${parentAUserId}@test.local`,
          adminBUserId,
          adminBAuthId,
          schoolBId,
          `rls-admin-b-${adminBUserId}@test.local`,
        ]
      );

      await pool.query(
        `INSERT INTO public.seasons (id, school_id, name, start_date, end_date, is_current, active)
         VALUES ($1, $2, '2026/27', '2026-08-01', '2027-06-30', TRUE, TRUE),
                ($3, $4, '2026/27', '2026-08-01', '2027-06-30', TRUE, TRUE)`,
        [seasonAId, schoolAId, seasonBId, schoolBId]
      );

      await pool.query(
        `INSERT INTO public.categories (id, school_id, season_id, name, age_group, active)
         VALUES ($1, $2, $3, 'U11 RLS', 'U11', TRUE),
                ($4, $2, $3, 'U13 RLS', 'U13', TRUE),
                ($5, $6, $7, 'U15 RLS B', 'U15', TRUE)`,
        [catA1Id, schoolAId, seasonAId, catA2Id, catB1Id, schoolBId, seasonBId]
      );

      await pool.query(
        `INSERT INTO public.coach_category_assignments (id, school_id, category_id, user_id, assignment_role)
         VALUES ($1, $2, $3, $4, 'HEAD_COACH'),
                ($5, $2, $3, $6, 'ASSISTANT_COACH')`,
        [crypto.randomUUID(), schoolAId, catA1Id, headAUserId, crypto.randomUUID(), assistAUserId]
      );

      await pool.query(
        `INSERT INTO public.players (id, school_id, category_id, first_name, last_name, date_of_birth, gender, position, dominant_foot, joined_date, status, notes, is_demo)
         VALUES ($1, $2, $3, 'Player', 'A1', '2015-01-01', 'M', 'MF', 'right', '2026-09-01', 'active', '', FALSE),
                ($4, $2, $5, 'Player', 'A2', '2013-01-01', 'M', 'DF', 'left', '2026-09-01', 'active', '', FALSE),
                ($6, $7, $8, 'Player', 'B1', '2011-01-01', 'M', 'FW', 'right', '2026-09-01', 'active', '', FALSE)`,
        [playerA1Id, schoolAId, catA1Id, playerA2Id, catA2Id, playerB1Id, schoolBId, catB1Id]
      );

      await pool.query(
        `INSERT INTO public.parent_player_links (id, school_id, parent_user_id, player_id, relationship)
         VALUES ($1, $2, $3, $4, 'parent')`,
        [crypto.randomUUID(), schoolAId, parentAUserId, playerA1Id]
      );

      async function queryAsAuthUser<T>(authUid: string, fn: (client: import('pg').PoolClient) => Promise<T>): Promise<T> {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await client.query("SELECT set_config('request.jwt.claims', $1, true)", [
            JSON.stringify({ sub: authUid, role: 'authenticated' }),
          ]);
          await client.query('SET LOCAL ROLE authenticated');
          const res = await fn(client);
          await client.query('ROLLBACK');
          return res;
        } finally {
          client.release();
        }
      }

      // 1. SUPERADMIN sees both School A & School B players
      const superPlayers = await queryAsAuthUser(superAuthId, async (c) => {
        const r = await c.query('SELECT id FROM public.players WHERE id = ANY($1::uuid[])', [
          [playerA1Id, playerA2Id, playerB1Id],
        ]);
        return r.rows.map((x) => String(x.id));
      });
      assert.equal(superPlayers.length, 3);

      // 2. SCHOOL_ADMIN A sees School A players (A1, A2) and NEVER School B (B1)
      const adminAPlayers = await queryAsAuthUser(adminAAuthId, async (c) => {
        const r = await c.query('SELECT id FROM public.players WHERE id = ANY($1::uuid[])', [
          [playerA1Id, playerA2Id, playerB1Id],
        ]);
        return r.rows.map((x) => String(x.id));
      });
      assert.deepEqual(new Set(adminAPlayers), new Set([playerA1Id, playerA2Id]));

      // SCHOOL_ADMIN A cannot update SUPERADMIN row via RLS
      const adminUpdateSuper = await queryAsAuthUser(adminAAuthId, async (c) => {
        const r = await c.query("UPDATE public.users SET first_name = 'Hacked' WHERE id = $1 RETURNING id", [
          superUserId,
        ]);
        return r.rows.length;
      });
      assert.equal(adminUpdateSuper, 0);

      // 3. HEAD_COACH A & ASSISTANT_COACH A see only assigned catA1 player (A1), not unassigned catA2 (A2) or School B (B1)
      for (const coachUid of [headAAuthId, assistAAuthId]) {
        const coachPlayers = await queryAsAuthUser(coachUid, async (c) => {
          const r = await c.query('SELECT id FROM public.players WHERE id = ANY($1::uuid[])', [
            [playerA1Id, playerA2Id, playerB1Id],
          ]);
          return r.rows.map((x) => String(x.id));
        });
        assert.deepEqual(coachPlayers, [playerA1Id]);
      }

      // 4. PARENT A sees ONLY linked child (A1)
      const parentAPlayers = await queryAsAuthUser(parentAAuthId, async (c) => {
        const r = await c.query('SELECT id FROM public.players WHERE id = ANY($1::uuid[])', [
          [playerA1Id, playerA2Id, playerB1Id],
        ]);
        return r.rows.map((x) => String(x.id));
      });
      assert.deepEqual(parentAPlayers, [playerA1Id]);

      // 5. SCHOOL_ADMIN B sees ONLY School B (B1)
      const adminBPlayers = await queryAsAuthUser(adminBAuthId, async (c) => {
        const r = await c.query('SELECT id FROM public.players WHERE id = ANY($1::uuid[])', [
          [playerA1Id, playerA2Id, playerB1Id],
        ]);
        return r.rows.map((x) => String(x.id));
      });
      assert.deepEqual(adminBPlayers, [playerB1Id]);

      // 6. Phase 2: get_school_staff_profiles hides email from PARENT and exposes staff email to HEAD_COACH
      const coachStaffView = await queryAsAuthUser(headAAuthId, async (c) => {
        const r = await c.query(
          'SELECT id, email FROM public.get_school_staff_profiles($1::uuid[])',
          [[headAUserId, assistAUserId, adminBUserId]]
        );
        return r.rows;
      });
      assert.equal(coachStaffView.length, 2);
      assert.ok(coachStaffView.every((row) => String(row.email).includes('@')));

      const parentStaffView = await queryAsAuthUser(parentAAuthId, async (c) => {
        const r = await c.query(
          'SELECT id, email FROM public.get_school_staff_profiles($1::uuid[])',
          [[headAUserId]]
        );
        return r.rows;
      });
      assert.equal(parentStaffView.length, 1);
      assert.equal(parentStaffView[0].email, '');

      // 7. Phase 2: authenticated role cannot read revoked_tokens directly
      await assert.rejects(() =>
        queryAsAuthUser(adminAAuthId, (c) => c.query('SELECT * FROM public.revoked_tokens LIMIT 1'))
      );
    } finally {
      if (cleanupIds.schools.length > 0) {
        await pool.query('DELETE FROM public.schools WHERE id = ANY($1::uuid[])', [cleanupIds.schools]);
      }
      await pool.end();
    }
  }
);
