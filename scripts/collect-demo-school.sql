-- Enter the reference shown in the Supabase Dashboard and the UUID from the app.
-- Run the whole file in the SQL Editor for that project. Copy the manifest cell.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL search_path = pg_catalog, public;
WITH input AS (
  SELECT 'REPLACE_PROJECT_REF'::text AS project_ref, 'REPLACE_SCHOOL_UUID'::uuid AS school_id
), expected(email, role) AS (
  VALUES ('nk-demo-2026-admin@example.com', 'SCHOOL_ADMIN'),
         ('nk-demo-2026-trener@example.com', 'HEAD_COACH'),
         ('nk-demo-2026-pomocnik@example.com', 'ASSISTANT_COACH'),
         ('nk-demo-2026-roditelj1@example.com', 'PARENT'),
         ('nk-demo-2026-roditelj2@example.com', 'PARENT')
)
SELECT jsonb_build_object(
  'version', 1,
  'projectRef', i.project_ref,
  'date', (statement_timestamp() AT TIME ZONE 'Europe/Zagreb')::date,
  'schoolId', s.id,
  'schoolFingerprint', md5((to_jsonb(s) - ARRAY['updated_at', 'is_demo'])::text),
  'initialSeasonId', se.id,
  'seasonFingerprint', md5((to_jsonb(se) - ARRAY['updated_at', 'is_current'])::text),
  'accounts', (
    SELECT jsonb_agg(jsonb_build_object('id', u.id, 'authId', a.id, 'email', u.email, 'role', u.role)
      ORDER BY u.email)
    FROM public.users u
    JOIN expected e ON e.email = u.email AND e.role = u.role
    JOIN auth.users a ON a.id = u.auth_user_id AND a.email = u.email
    WHERE u.school_id = s.id AND u.active AND NOT u.is_demo
      AND a.raw_app_meta_data->>'school_id' = s.id::text
      AND a.raw_app_meta_data->>'role' = u.role
    HAVING count(*) = 5
  )
) AS manifest
FROM input i
JOIN public.schools s ON s.id = i.school_id
JOIN public.seasons se ON se.school_id = s.id
WHERE i.project_ref ~ '^[a-z0-9]{20}$'
  AND s.name = 'NK Demo – demonstracijska škola' AND s.short_name = 'NK Demo'
  AND s.active AND NOT s.is_demo
  AND se.name = '2026/27' AND se.start_date = DATE '2026-08-01'
  AND se.end_date = DATE '2027-06-30' AND se.active AND se.is_current
  AND (SELECT count(*) FROM public.seasons t WHERE t.school_id = s.id) = 1
  AND (SELECT count(*) FROM public.users u WHERE u.school_id = s.id) = 5;
COMMIT;
