import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import { getPgPool, withPgTransaction, type PgConnectionLike } from './postgres.ts';
import { createSeededStore } from './store.ts';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function toDeterministicUuid(rawId: string): string {
  if (UUID_REGEX.test(rawId)) return rawId;
  const hex = crypto.createHash('sha256').update(`sn-academy:${rawId}`).digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

export async function seedPostgresDemoDataIfNeeded(pool: PgConnectionLike): Promise<boolean> {
  const existing = await pool.query('SELECT COUNT(*)::int AS cnt FROM public.schools');
  if (Number(existing.rows[0]?.cnt ?? 0) > 0) {
    return false;
  }

  const store = createSeededStore();

  await withPgTransaction(pool, async (client) => {
    const check = await client.query('SELECT COUNT(*)::int AS cnt FROM public.schools');
    if (Number(check.rows[0]?.cnt ?? 0) > 0) return;

    for (const s of store.schools.values()) {
      await client.query(
        `INSERT INTO public.schools (
           id, name, short_name, logo, address, city, country, contact_email, phone, active, is_demo, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          toDeterministicUuid(s.id),
          s.name,
          s.short_name,
          s.logo,
          s.address,
          s.city,
          s.country,
          s.contact_email,
          s.phone,
          s.active,
          s.is_demo,
          s.created_at,
          s.updated_at,
        ]
      );
    }

    for (const u of store.users.values()) {
      await client.query(
        `INSERT INTO public.users (
           id, school_id, first_name, last_name, email, password_hash, role, active, is_demo, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          toDeterministicUuid(u.id),
          toDeterministicUuid(u.school_id),
          u.first_name,
          u.last_name,
          u.email.toLowerCase(),
          u.password_hash,
          u.role,
          u.active,
          u.is_demo,
          u.created_at,
          u.updated_at,
        ]
      );
    }

    for (const season of store.seasons.values()) {
      await client.query(
        `INSERT INTO public.seasons (
           id, school_id, name, start_date, end_date, is_current, active, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          toDeterministicUuid(season.id),
          toDeterministicUuid(season.school_id),
          season.name,
          season.start_date,
          season.end_date,
          season.is_current,
          season.active,
          season.created_at,
          season.updated_at,
        ]
      );
    }

    for (const cat of store.categories.values()) {
      await client.query(
        `INSERT INTO public.categories (
           id, school_id, season_id, name, age_group, active, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          toDeterministicUuid(cat.id),
          toDeterministicUuid(cat.school_id),
          toDeterministicUuid(cat.season_id),
          cat.name,
          cat.age_group,
          cat.active,
          cat.created_at,
          cat.updated_at,
        ]
      );
    }

    for (const cca of store.coachAssignments.values()) {
      await client.query(
        `INSERT INTO public.coach_category_assignments (
           id, school_id, category_id, user_id, assignment_role, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          toDeterministicUuid(cca.id),
          toDeterministicUuid(cca.school_id),
          toDeterministicUuid(cca.category_id),
          toDeterministicUuid(cca.user_id),
          cca.assignment_role,
          cca.created_at,
        ]
      );
    }

    for (const p of store.players.values()) {
      await client.query(
        `INSERT INTO public.players (
           id, school_id, category_id, first_name, last_name, date_of_birth, gender, position,
           dominant_foot, joined_date, status, notes, is_demo, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          toDeterministicUuid(p.id),
          toDeterministicUuid(p.school_id),
          toDeterministicUuid(p.category_id),
          p.first_name,
          p.last_name,
          p.date_of_birth,
          p.gender,
          p.position,
          p.dominant_foot,
          p.joined_date,
          p.status,
          p.notes,
          p.is_demo,
          p.created_at,
          p.updated_at,
        ]
      );
    }

    for (const h of store.playerHistory.values()) {
      await client.query(
        `INSERT INTO public.player_category_history (
           id, school_id, player_id, category_id, season_id, valid_from, valid_to, notes, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          toDeterministicUuid(h.id),
          toDeterministicUuid(h.school_id),
          toDeterministicUuid(h.player_id),
          toDeterministicUuid(h.category_id),
          toDeterministicUuid(h.season_id),
          h.valid_from,
          h.valid_to,
          h.notes,
          h.created_at,
        ]
      );
    }

    for (const tr of store.trainingSessions.values()) {
      await client.query(
        `INSERT INTO public.training_sessions (
           id, school_id, category_id, season_id, coach_id, title, session_date,
           start_time, end_time, location, focus_area, status, notes, is_demo, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
        [
          toDeterministicUuid(tr.id),
          toDeterministicUuid(tr.school_id),
          toDeterministicUuid(tr.category_id),
          toDeterministicUuid(tr.season_id),
          toDeterministicUuid(tr.coach_id),
          tr.title,
          tr.session_date,
          tr.start_time,
          tr.end_time,
          tr.location,
          tr.focus_area,
          tr.status,
          tr.notes,
          tr.is_demo,
          tr.created_at,
          tr.updated_at,
        ]
      );
    }

    for (const ar of store.attendanceRecords.values()) {
      await client.query(
        `INSERT INTO public.attendance_records (
           id, school_id, training_session_id, player_id, category_id, season_id, status,
           absence_reason, training_rating, notes, recorded_by_user_id, created_at, updated_at, rating_scale
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [
          toDeterministicUuid(ar.id),
          toDeterministicUuid(ar.school_id),
          toDeterministicUuid(ar.training_session_id),
          toDeterministicUuid(ar.player_id),
          toDeterministicUuid(ar.category_id),
          toDeterministicUuid(ar.season_id),
          ar.status,
          ar.absence_reason,
          ar.training_rating,
          ar.notes,
          toDeterministicUuid(ar.recorded_by_user_id),
          ar.created_at,
          ar.updated_at,
          ar.rating_scale ?? 5,
        ]
      );
    }

    for (const ev of store.playerEvaluations.values()) {
      await client.query(
        `INSERT INTO public.player_evaluations (
           id, school_id, player_id, category_id, season_id, evaluator_user_id, evaluation_date,
           period_label, technical_rating, tactical_rating, physical_rating, mental_rating,
           base_rating, comment_adjustment, remark_tags, overall_rating, strengths,
           improvement_areas, notes, is_demo, created_at, updated_at, rating_scale
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::text[], $16, $17, $18, $19, $20, $21, $22, $23)`,
        [
          toDeterministicUuid(ev.id),
          toDeterministicUuid(ev.school_id),
          toDeterministicUuid(ev.player_id),
          toDeterministicUuid(ev.category_id),
          toDeterministicUuid(ev.season_id),
          toDeterministicUuid(ev.evaluator_user_id),
          ev.evaluation_date,
          ev.period_label,
          ev.technical_rating,
          ev.tactical_rating,
          ev.physical_rating,
          ev.mental_rating,
          ev.base_rating,
          ev.comment_adjustment,
          ev.remark_tags,
          ev.overall_rating,
          ev.strengths,
          ev.improvement_areas,
          ev.notes,
          ev.is_demo,
          ev.created_at,
          ev.updated_at,
          ev.rating_scale ?? 5,
        ]
      );
    }

    for (const dp of store.developmentPlans.values()) {
      await client.query(
        `INSERT INTO public.development_plans (
           id, school_id, player_id, category_id, season_id, created_by_user_id, title,
           focus_area, target_date, status, progress_percent, goal_description, action_steps,
           coach_feedback, is_demo, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
        [
          toDeterministicUuid(dp.id),
          toDeterministicUuid(dp.school_id),
          toDeterministicUuid(dp.player_id),
          toDeterministicUuid(dp.category_id),
          toDeterministicUuid(dp.season_id),
          toDeterministicUuid(dp.created_by_user_id),
          dp.title,
          dp.focus_area,
          dp.target_date,
          dp.status,
          dp.progress_percent,
          dp.goal_description,
          dp.action_steps,
          dp.coach_feedback,
          dp.is_demo,
          dp.created_at,
          dp.updated_at,
        ]
      );
    }

    for (const m of store.matches.values()) {
      await client.query(
        `INSERT INTO public.matches (
           id, school_id, category_id, season_id, coach_id, opponent, competition, match_date,
           kickoff_time, location, is_home, status, goals_for, goals_against, notes, is_demo, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
        [
          toDeterministicUuid(m.id),
          toDeterministicUuid(m.school_id),
          toDeterministicUuid(m.category_id),
          toDeterministicUuid(m.season_id),
          toDeterministicUuid(m.coach_id),
          m.opponent,
          m.competition,
          m.match_date,
          m.kickoff_time,
          m.location,
          m.is_home,
          m.status,
          m.goals_for,
          m.goals_against,
          m.notes,
          m.is_demo,
          m.created_at,
          m.updated_at,
        ]
      );
    }

    for (const ma of store.matchAppearances.values()) {
      await client.query(
        `INSERT INTO public.match_appearances (
           id, school_id, match_id, player_id, category_id, season_id, played, started,
           minutes_played, goals, assists, yellow_cards, red_cards, notes, recorded_by_user_id, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
        [
          toDeterministicUuid(ma.id),
          toDeterministicUuid(ma.school_id),
          toDeterministicUuid(ma.match_id),
          toDeterministicUuid(ma.player_id),
          toDeterministicUuid(ma.category_id),
          toDeterministicUuid(ma.season_id),
          ma.played,
          ma.started,
          ma.minutes_played,
          ma.goals,
          ma.assists,
          ma.yellow_cards,
          ma.red_cards,
          ma.notes,
          toDeterministicUuid(ma.recorded_by_user_id),
          ma.created_at,
          ma.updated_at,
        ]
      );
    }

    for (const ppl of store.parentPlayerLinks.values()) {
      await client.query(
        `INSERT INTO public.parent_player_links (
           id, school_id, parent_user_id, player_id, relationship, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          toDeterministicUuid(ppl.id),
          toDeterministicUuid(ppl.school_id),
          toDeterministicUuid(ppl.parent_user_id),
          toDeterministicUuid(ppl.player_id),
          ppl.relationship,
          ppl.created_at,
        ]
      );
    }
  });

  return true;
}

const isCli = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isCli) {
  dotenv.config();
  const pool = getPgPool();
  seedPostgresDemoDataIfNeeded(pool)
    .then((seeded) => {
      console.log(seeded ? 'Demo data seeded to PostgreSQL.' : 'PostgreSQL already contains schools; skipped seeding.');
    })
    .finally(() => pool.end());
}
