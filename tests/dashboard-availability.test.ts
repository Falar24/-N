import { readFile } from 'node:fs/promises';
import { dashboardObligations } from '../src/server/dashboard-obligations.ts';
import { sequentialBusinessClient } from '../src/server/routes/business-context-api.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { PostgresRepository } from '../src/server/db/postgres-repository.ts';
import { configurePgTypeParsers } from '../src/server/db/postgres.ts';

const url = process.env.TEST_DATABASE_URL;
test('dashboard reads imported availability and roster ratings without changing attendance or averaging missing scores',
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
      const repo = new PostgresRepository({
        ...sequentialBusinessClient(db),
        connect: async () => { throw new Error('Expected reads on the existing transaction'); },
        end: async () => {},
      });
      const cup = await key(`INSERT INTO tournaments (school_id,category_id,season_id,name,start_date,end_date,status,teams)
        VALUES ($1,$2,$3,'Cup','2026-03-08','2026-03-09','completed','[{"id":"a","name":"A","placement":null}]')`,
        [school_id,category_id,season_id]);
      await db.query(`INSERT INTO tournament_players(school_id,category_id,season_id,tournament_id,player_id,team_id,played)
        VALUES ($1,$2,$3,$4,$5,'a',true)`, [school_id,category_id,season_id,cup,player_id]);
      await db.query(`INSERT INTO attendance_records(training_session_id,school_id,category_id,season_id,player_id,
        recorded_by_user_id,status,absence_reason,rating_scale)
        VALUES ($1,$2,$3,$4,$5,$6,'present','none',10)`, [id,school_id,category_id,season_id,player_id,coach_id]);
      await db.query(`INSERT INTO player_category_history(school_id,category_id,season_id,player_id,valid_from)
        VALUES ($1,$2,$3,$4,'2026-01-01')`, [school_id,category_id,season_id,player_id]);
      const category = await repo.getCategoryById(category_id);
      assert.ok(category);
      const tasks = async () => dashboardObligations(
        await repo.getDashboardOperations(school_id,[category],'2026-03-11','2026-04-10'),
        '2026-03-11',new Date('2026-03-11T12:00Z')).obligations.map(item => item.type);
      assert.deepEqual(await tasks(), ['TOURNAMENT_EVALUATION','TRAINING_RATING']);
      const script = await readFile('scripts/mark-historical-records.sql','utf8');
      await db.query(script.slice(script.indexOf('CREATE TEMP'),script.indexOf('-- INSERT INTO requested ...')));
      await db.query(`INSERT INTO requested VALUES
        ($1,$2,$3,'training',$4,'TRAINING_RATING',true),($1,$2,$3,'tournament',$5,'TOURNAMENT_EVALUATION',true)`,
        [school_id,category_id,season_id,id,cup]);
      const apply = script.slice(script.indexOf('DO $$'),script.indexOf('SELECT kind,record_kind'));
      await db.query(apply);
      assert.deepEqual(await tasks(), []);
      const stats = () => repo.getAnalyticsOverview(school_id,{ assignedCatIds: null, categoryId: category_id });
      const overview = await stats();
      assert.equal(overview.details.training.completed,1);
      assert.equal(overview.attendance_breakdown.avg_training_rating,null);
      assert.equal(overview.summary.attendance_rate,100);
      await db.query('UPDATE attendance_records SET training_rating=9 WHERE training_session_id=$1',[id]);
      assert.equal((await stats()).attendance_breakdown.avg_training_rating,9);
      await db.query('UPDATE requested SET unavailable=false');
      await db.query(apply);
      assert.deepEqual(await tasks(), ['TOURNAMENT_EVALUATION']);
      await db.query('UPDATE tournament_players SET rating=8 WHERE tournament_id=$1',[cup]);
      assert.deepEqual(await tasks(), []);
    } finally {
      await db.query('ROLLBACK');
      await db.end();
    }
  });
