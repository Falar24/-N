#!/usr/bin/env bash
# Runs against two disposable PostgreSQL 17 databases, with no network or external credentials.
set -euo pipefail
cd "$(dirname "$0")/.."
image=postgres:17.12
scratch=$(mktemp -d)
container=''
cleanup() {
  if [[ -n "$container" ]]; then docker stop "$container" >/dev/null; fi
  rm -rf "$scratch"
}
trap cleanup EXIT
container=$(docker run --rm -d --network none --tmpfs /var/lib/postgresql/data \
  -e POSTGRES_HOST_AUTH_METHOD=trust "$image")
for attempt in {1..30}; do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
sql() {
  docker exec -i -e PGOPTIONS='-c client_min_messages=warning' "$container" \
    psql -X -U postgres -qAt -v ON_ERROR_STOP=1 "$@"
}
apply() { sql -d "$1" --single-transaction -f - < "$2"; }
transfer=supabase/migrations/0012_multi_school_backfill.sql
structure=supabase/migrations/0011_multi_school_structure.sql
sql -c 'CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE ROLE academy_runtime;'
sql -c 'CREATE DATABASE historical;'
./node_modules/.bin/tsx -e "$(cat <<'TS'
  import { makeManifest, accounts } from './scripts/demo-school-data.ts';
  import { order } from './scripts/demo-school-db.ts';
  const authIds = Object.fromEntries(accounts.map((a, i) => [a.email, 'f0000000-0000-0000-0000-00000000000' + i]));
  const manifest = makeManifest('2026-12-12', authIds);
  for (const table of order) {
    if (table === 'semester_baselines') continue; // Populated by the legacy evaluation trigger.
    for (const row of manifest[table] ?? []) {
      const columns = Object.keys(row).map(key => '"' + key + '"').join(', ');
      const json = JSON.stringify(row).replaceAll("'", "''");
      console.log(`INSERT INTO public.${table} (${columns}) SELECT ${columns} FROM jsonb_populate_record(NULL::public.${table}, '${json}');`);
    }
  }
TS
)" > "$scratch/demo.sql"

for database in postgres historical; do
  sql -d "$database" -c 'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role, academy_runtime;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role, academy_runtime;'
  for migration in supabase/migrations/00{01,02,03,04,06,07,08,09}_*.sql supabase/migrations/0010_*.sql; do
    if [[ "$database" == historical && "$migration" == *0006* ]]; then
      apply "$database" docs/migration-archive/0005_rls_runtime_role.sql
    fi
    apply "$database" "$migration"
  done
  apply "$database" "$scratch/demo.sql"
  sql -d "$database" <<'SQL'
INSERT INTO public.schools (id, name, short_name) VALUES
  ('00000000-0000-0000-0000-000000000001', 'Platform Administration', 'System'),
  ('00000000-0000-0000-0000-000000000002', 'Other school', 'OTHER');
INSERT INTO public.users (id, auth_user_id, school_id, first_name, last_name, email, password_hash, role, active) VALUES
  ('00000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-000000000021', '00000000-0000-0000-0000-000000000001', 'Synthetic', 'Super', 'super@example.invalid', 'synthetic-hash', 'SUPERADMIN', true),
  ('00000000-0000-0000-0000-000000000012', '00000000-0000-0000-0000-000000000022', '00000000-0000-0000-0000-000000000002', 'Synthetic', 'Admin', 'admin@example.invalid', 'synthetic-hash', 'SCHOOL_ADMIN', true),
  ('00000000-0000-0000-0000-000000000013', NULL, '00000000-0000-0000-0000-000000000002', 'Synthetic', 'Inactive', 'inactive@example.invalid', 'synthetic-hash', 'PARENT', false);
CREATE TABLE public."NK MARSA" (marker text);
INSERT INTO public."NK MARSA" VALUES ('synthetic');
CREATE SCHEMA test_only;
CREATE TABLE test_only.legacy_snapshot (table_name regclass PRIMARY KEY, digest text);
DO $$
DECLARE
  relation regclass;
  digest text;
BEGIN
  FOR relation IN SELECT oid::regclass FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
  LOOP
    EXECUTE format('SELECT md5(string_agg(to_jsonb(t)::text, '','' ORDER BY to_jsonb(t)::text)) FROM %s t', relation) INTO digest;
    INSERT INTO test_only.legacy_snapshot VALUES (relation, digest);
  END LOOP;
END;
$$;
SQL

  apply "$database" "$structure"
  apply "$database" "$transfer" &
  first=$!
  apply "$database" "$transfer" &
  second=$!
  wait "$first"
  wait "$second"

  if [[ "${PHASE_0B4_PRESERVE:-}" == 1 ]]; then
    for migration in supabase/migrations/00{13,14,15,16,17,18}_*.sql; do
      apply "$database" "$migration"
    done
  fi

  sql -d "$database" <<'SQL'
DO $$
DECLARE
  snapshot record;
  digest text;
BEGIN
  FOR snapshot IN SELECT * FROM test_only.legacy_snapshot LOOP
    EXECUTE format('SELECT md5(string_agg(to_jsonb(t)::text, '','' ORDER BY to_jsonb(t)::text)) FROM %s t',
                   snapshot.table_name) INTO digest;
    IF digest IS DISTINCT FROM snapshot.digest THEN
      RAISE EXCEPTION 'Legacy table changed: %', snapshot.table_name;
    END IF;
  END LOOP;
  IF EXISTS (
    SELECT id, school_id, category_id, user_id, assignment_role, created_at FROM public.coach_category_assignments
    EXCEPT SELECT id, school_id, category_id, user_id, assignment_role, created_at FROM public.school_coach_assignments
  ) OR EXISTS (
    SELECT id, school_id, parent_user_id, player_id, relationship, created_at FROM public.parent_player_links
    EXCEPT SELECT id, school_id, parent_user_id, player_id, relationship, created_at FROM public.school_parent_links
  ) THEN RAISE EXCEPTION 'Relationship identifiers or values changed'; END IF;
END;
$$;
SQL
  sql -d "$database" -c "UPDATE public.users SET active = true WHERE email = 'inactive@example.invalid';
    DELETE FROM public.global_user_roles WHERE user_id = '00000000-0000-0000-0000-000000000011';"
  if apply "$database" "$transfer" > "$scratch/expected-error" 2>&1; then
    echo 'Expected transfer to reject drift' >&2
    exit 1
  fi
  grep -q 'projekcija school_memberships odstupa' "$scratch/expected-error"
  test "$(sql -d "$database" -c 'SELECT count(*) FROM public.global_user_roles;')" = 0
  sql -d "$database" -c "UPDATE public.users SET active = false WHERE email = 'inactive@example.invalid';"
  apply "$database" "$transfer"

  sql -d "$database" -c "UPDATE public.users SET active = false WHERE email = 'admin@example.invalid';"
  if apply "$database" "$transfer" > "$scratch/expected-error" 2>&1; then
    echo 'Expected transfer to reject a school without an administrator' >&2
    exit 1
  fi
  grep -q 'aktivna škola nema aktivnog administratora' "$scratch/expected-error"
  sql -d "$database" -c "UPDATE public.users SET active = true WHERE email = 'admin@example.invalid';"

  sql -d "$database" -c "UPDATE public.coach_category_assignments SET school_id = '00000000-0000-0000-0000-000000000002'
    WHERE assignment_role = 'HEAD_COACH';"
  if apply "$database" "$transfer" > "$scratch/expected-error" 2>&1; then
    echo 'Expected transfer to reject inconsistent legacy assignment' >&2
    exit 1
  fi
  grep -q 'neusklađeno trenersko zaduženje' "$scratch/expected-error"
  sql -d "$database" -c 'UPDATE public.coach_category_assignments a SET school_id = c.school_id FROM public.categories c WHERE a.category_id = c.id;'
  apply "$database" tests/sql/multi-school-phase-0b2.sql

  invitation="INSERT INTO public.school_invitations (school_id, email, issued_by)
    VALUES ('00000000-0000-0000-0000-000000000002', 'race@example.invalid', '00000000-0000-0000-0000-000000000012');"
  sql -d "$database" -c "BEGIN; $invitation SELECT pg_sleep(0.4); COMMIT;" > "$scratch/race-owner" &
  first=$!
  # Observe the competing transaction after its insert, while the key is locked.
  for attempt in {1..20}; do
    if [[ "$(sql -d "$database" -c "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE wait_event = 'PgSleep' AND datname = current_database());")" == t ]]; then
      break
    fi
    sleep 0.02
  done
  if sql -d "$database" -c "$invitation" > "$scratch/race-conflict" 2>&1; then
    echo 'Expected unique rejection for concurrent invitation' >&2
    exit 1
  fi
  wait "$first"
  grep -q 'school_invitations_one_pending' "$scratch/race-conflict"
  test "$(sql -d "$database" -c "SELECT count(*) FROM public.school_invitations WHERE email = 'race@example.invalid';")" = 1
  printf '%s: migration, snapshot, transfer, rollback, access and concurrency checks passed\n' "$database"
done
