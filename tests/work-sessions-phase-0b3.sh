#!/usr/bin/env bash
# Disposable local PostgreSQL only. No Supabase, Vercel or production connection.
set -euo pipefail
cd "$(dirname "$0")/.."
container=$(docker run --rm -d -p 127.0.0.1::5432 --tmpfs /var/lib/postgresql/data \
  -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17.12)
trap 'docker stop "$container" >/dev/null' EXIT
for attempt in {1..30}; do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
sql() {
  docker exec -i -e PGOPTIONS='-c client_min_messages=warning' "$container" \
    psql -X -U postgres -qAt -v ON_ERROR_STOP=1 "$@"
}
test "$(sql -c 'SHOW server_version_num')" = 170012
sql -c 'CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
 ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
 ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
 ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;'
for migration in supabase/migrations/00{01,02,03,04,06,07,08,09}_*.sql supabase/migrations/00{10,11}_*.sql; do
  if [[ "${PHASE_0B4_HISTORY:-}" == historical && "$migration" == *0006* ]]; then
    sql --single-transaction -f - < docs/migration-archive/0005_rls_runtime_role.sql
  fi
  sql --single-transaction -f - < "$migration"
done
port=$(docker port "$container" 5432/tcp)
env -u DATABASE_URL -u TEST_DATABASE_URL -u VERCEL NODE_ENV=test \
  LOCAL_WORK_SESSION_TEST_URL="postgresql://postgres@$port/postgres" \
  ./node_modules/.bin/tsx --test "${LOCAL_INTEGRATION_TEST:-tests/work-sessions-phase-0b3.integration.ts}"
