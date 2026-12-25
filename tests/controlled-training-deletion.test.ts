import { sequentialBusinessClient } from '../src/server/routes/business-context-api.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { PostgresRepository } from '../src/server/db/postgres-repository.ts';
import { configurePgTypeParsers } from '../src/server/db/postgres.ts';

const url = process.env.TEST_DATABASE_URL;
test('controlled training deletion locks the reviewed snapshot, rolls back and preserves audit and unrelated facts',
  { skip: !url }, async () => {
    configurePgTypeParsers();
    const db = new pg.Client({ connectionString: url });
    await db.connect();
    const key = async (sql: string, values: string[] = []) => (await db.query(sql + ' RETURNING id', values)).rows[0].id;
    try {
      await db.query('BEGIN');
      const school_id = await key("insert into schools(name,short_name) values ('Synthetic','S')");
      const season_id = await key("insert into seasons(school_id,name,start_date,end_date) values ($1,'Season','2026-01-01','2026-12-31')",[school_id]);
      const category_id = await key("insert into categories(school_id,season_id,name,age_group) values ($1,$2,'A','U11')",[school_id,season_id]);
      const player_id = await key("insert into players(school_id,category_id,first_name,last_name,date_of_birth,gender,position,dominant_foot,joined_date,status) values($1,$2,'A','B','2016-01-01','M','MF','right','2026-01-01','active')",[school_id,category_id]);
      const coach_id = await key("insert into users(school_id,first_name,last_name,email,role) values($1,'Local','Coach',$2,'HEAD_COACH')",[school_id,crypto.randomUUID()+'@example.invalid']);
      const event = () => key(`INSERT INTO training_sessions
        (school_id,category_id,season_id,coach_id,title,session_date,focus_area,status)
        VALUES ($1,$2,$3,$4,'Synthetic','2026-03-10','unknown','completed')`, [school_id, category_id, season_id, coach_id]);
      const id = await event();
      const other = await event();
      const call = async (target: string, preview = true, revision?: string, reason?: string) =>
        (await db.query('SELECT public.academy_controlled_training_delete($1,$2,$3,$4,$5) AS result',
          [target, preview, revision, reason, coach_id])).rows[0].result;
      assert.equal(await call(id), null); // unassigned category
      await db.query(`INSERT INTO coach_category_assignments(school_id,category_id,user_id,assignment_role)
        VALUES ($1,$2,$3,'HEAD_COACH')`, [school_id, category_id, coach_id]);
      const empty = await call(id);
      assert.equal(empty.protected, false);
      const values = [id, school_id, category_id, season_id, player_id, coach_id];
      await db.query(`INSERT INTO attendance_records(training_session_id,school_id,category_id,season_id,player_id,
        recorded_by_user_id,status,absence_reason,training_rating,rating_scale)
        VALUES ($1,$2,$3,$4,$5,$6,'present','none',8,10)`, values);
      await db.query(`INSERT INTO training_roster_revisions(training_id,school_id,category_id,season_id,version,confirmed_by)
        VALUES ($1,$2,$3,$4,1,$5)`, [...values.slice(0,4), coach_id]);
      await db.query('INSERT INTO training_roster_members(training_id,school_id,player_id,version) VALUES ($1,$2,$3,1)',
        [id,school_id,player_id]);
      await db.query(`INSERT INTO event_discipline(event_id,school_id,category_id,season_id,player_id,changed_by,
        event_type,event_date,expected,status,reason) VALUES ($1,$2,$3,$4,$5,$6,'training','2026-03-10',true,'on_time','Test')`, values);
      await db.query("INSERT INTO season_semesters VALUES ($1,$2,'spring','2026-01-01','2026-06-30')", [school_id,season_id]);
      await db.query(`INSERT INTO player_evaluations(training_id,school_id,category_id,season_id,player_id,evaluator_user_id,
        evaluation_date,period_label,technical_rating,tactical_rating,physical_rating,mental_rating,base_rating,overall_rating,rating_scale)
        VALUES ($1,$2,$3,$4,$5,$6,'2026-03-10','Test',8,8,8,8,8,8,10)`, values);
      const before = await call(id);
      assert.deepEqual(before.counts, { attendance: 1, ratings: 1, discipline: 1, evaluations: 1,
        baselines: 1, revisions: 1, members: 1 });
      assert.ok((await call(id,false,empty.revision,'Duplicate')).conflict);
      await db.query('UPDATE attendance_records SET training_rating=9 WHERE training_session_id=$1', [id]);
      assert.ok((await call(id,false,before.revision,'Duplicate')).conflict);
      const reviewed = await call(id);
      assert.ok((await call(id,false,reviewed.revision,'  ')).conflict);

      const repo = new PostgresRepository({
        ...sequentialBusinessClient(db),
        connect: async () => { throw new Error('Expected reads on the existing transaction'); },
        end: async () => {},
      });
      const completed = async () => (await repo.getAnalyticsOverview(school_id, {
        assignedCatIds: null, categoryId: category_id,
      })).details.training.completed;
      assert.equal(await completed(), 2);
      const audit = 'academy_business_private.training_deletion_audit';
      await db.query('SAVEPOINT fault');
      await db.query(`INSERT INTO ${audit}(training_id,school_id,category_id,season_id,actor_id,title,session_date,effective_role,counts)
        VALUES ($1,$2,$3,$4,$5,'Fault',current_date,'HEAD_COACH','{}')`, [...values.slice(0,4),coach_id]);
      await assert.rejects(call(id,false,reviewed.revision,'Duplicate'), { code: '23505' });
      await db.query('ROLLBACK TO fault');
      assert.deepEqual(await call(id), reviewed);
      assert.ok((await call(id,false,reviewed.revision,'Duplicate')).success);
      assert.equal(await call(id,false,reviewed.revision,'Duplicate'), null);
      assert.equal(await completed(), 1);
      const record = (await db.query(`SELECT * FROM ${audit} WHERE training_id=$1`, [id])).rows[0];
      assert.deepEqual(record.counts, reviewed.counts);
      assert.equal(record.actor_id, coach_id);
      assert.equal(record.reason, 'Duplicate');
      assert.equal((await db.query(`SELECT has_table_privilege('academy_business_runtime',$1,'UPDATE,DELETE,TRUNCATE') AS allowed`,
        [audit])).rows[0].allowed, false);
      // Simulate bound runtime transactions with no client-supplied identity.
      await db.query('SAVEPOINT scope');
      const scoped = new PostgresRepository({ transactionClient: db });
      for (const [role,school,categories,allowed] of [
        ['ASSISTANT_COACH',school_id,[category_id],false],
        ['PARENT',school_id,[category_id],false],
        ['HEAD_COACH',school_id,[],false],
        ['SCHOOL_ADMIN',crypto.randomUUID(),[],false],
        ['HEAD_COACH',school_id,[category_id],true],
        ['SCHOOL_ADMIN',school_id,[],true],
      ] as const) {
        await db.query('ROLLBACK TO scope');
        await db.query(`INSERT INTO academy_business_private.request_scope
          (backend_pid,transaction_id,school_id,effective_role,category_ids,school_write,actor_id)
          VALUES (pg_backend_pid(),pg_current_xact_id(),$1,$2,$3,true,$4)`, [school,role,categories,coach_id]);
        await db.query('SET LOCAL SESSION AUTHORIZATION academy_business_runtime');
        const result = await scoped.trainingDeletion(other, coach_id, { preview: true, reason: '', revision: null });
        assert.equal(Boolean(result), allowed, role);
        if (allowed) {
          assert.ok(result && 'revision' in result);
          assert.deepEqual(await scoped.trainingDeletion(other, coach_id, {
            preview: false, revision: result.revision, reason: '',
          }), { success: true, id: other });
        }
        await db.query('RESET SESSION AUTHORIZATION');
      }
      assert.equal(await completed(), 0);
    } finally {
      await db.query('ROLLBACK');
      await db.end();
    }
  });
