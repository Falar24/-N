-- Dodatak fazi 0B.1. Ručno u SQL Editoru uz zasebno odobrenje.
-- Čita samo katalog. Ne pristupa retcima tablice ili sadržaju definicija.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;

WITH target AS (
  SELECT c.oid, n.nspname, c.relname, c.relkind, c.relowner, c.relrowsecurity,
         c.relforcerowsecurity, c.relacl, c.reltuples
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE regexp_replace(lower(c.relname), '[[:space:]_-]+', ' ', 'g') = 'nk marsa'
    AND n.nspname <> 'information_schema' AND left(n.nspname, 3) <> 'pg_'
)
SELECT jsonb_build_object(
  'candidate_count', count(*),
  'relations', coalesce(jsonb_agg(jsonb_build_object(
    'schema', t.nspname, 'name', t.relname, 'kind', t.relkind,
    'owner', pg_get_userbyid(t.relowner), 'estimated_rows', t.reltuples,
    'rls_enabled', t.relrowsecurity, 'rls_forced', t.relforcerowsecurity, 'acl', t.relacl,
    'columns', (SELECT jsonb_agg(jsonb_build_object(
      'name', a.attname, 'type', format_type(a.atttypid, a.atttypmod), 'nullable', NOT a.attnotnull
    ) ORDER BY a.attnum) FROM pg_catalog.pg_attribute a
      WHERE a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped),
    'foreign_keys', (SELECT jsonb_agg(jsonb_build_object(
      'name', k.conname, 'source', k.conrelid::regclass::text,
      'target', k.confrelid::regclass::text, 'validated', k.convalidated
    ) ORDER BY k.conname) FROM pg_catalog.pg_constraint k
      WHERE k.contype = 'f' AND (k.conrelid = t.oid OR k.confrelid = t.oid)),
    'dependent_views', (SELECT jsonb_agg(DISTINCT r.ev_class::regclass::text)
      FROM pg_catalog.pg_depend d JOIN pg_catalog.pg_rewrite r ON r.oid = d.objid
      JOIN pg_catalog.pg_class v ON v.oid = r.ev_class AND v.relkind IN ('v', 'm')
      WHERE d.refclassid = 'pg_catalog.pg_class'::regclass AND d.refobjid = t.oid
        AND d.classid = 'pg_catalog.pg_rewrite'::regclass AND r.ev_class <> t.oid),
    'triggers', (SELECT jsonb_agg(jsonb_build_object(
      'name', g.tgname, 'function', g.tgfoid::regprocedure::text, 'enabled', g.tgenabled
    ) ORDER BY g.tgname) FROM pg_catalog.pg_trigger g WHERE g.tgrelid = t.oid AND NOT g.tgisinternal),
    'policies', (SELECT jsonb_agg(jsonb_build_object('name', p.polname, 'command', p.polcmd)
      ORDER BY p.polname) FROM pg_catalog.pg_policy p WHERE p.polrelid = t.oid)
  ) ORDER BY t.nspname, t.relname), '[]'::jsonb)
) AS nk_marsa_catalog FROM target t;

ROLLBACK;
