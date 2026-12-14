-- Run as one transaction, including locks, validations and all writes.
-- Repetition verifies the same projection. It deliberately refuses legacy drift.
LOCK TABLE public.schools, public.users, public.categories, public.players,
  public.coach_category_assignments, public.parent_player_links IN SHARE MODE;
LOCK TABLE public.platform_administration_schools, public.global_user_roles,
  public.school_memberships, public.school_membership_roles, public.school_coach_assignments,
  public.school_parent_links IN SHARE ROW EXCLUSIVE MODE;

DO $$
BEGIN
  IF (SELECT count(*) FROM public.schools WHERE lower(btrim(name)) = 'platform administration') > 1 THEN
    RAISE EXCEPTION '0B.2: Platform Administration nije jednoznačno identificiran.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.schools s
    WHERE lower(btrim(s.name)) = 'platform administration' AND (
      s.is_demo OR EXISTS (SELECT 1 FROM public.users u WHERE u.school_id = s.id AND u.role <> 'SUPERADMIN')
      OR EXISTS (SELECT 1 FROM public.categories c WHERE c.school_id = s.id)
      OR EXISTS (SELECT 1 FROM public.players p WHERE p.school_id = s.id)
    )
  ) THEN
    RAISE EXCEPTION '0B.2: zapis Platform Administration ima demonstracijske, školske ili sportske veze.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE role = 'SUPERADMIN' AND active) THEN
    RAISE EXCEPTION '0B.2: nema aktivnog globalnog administratora.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.schools s WHERE s.active AND lower(btrim(s.name)) <> 'platform administration'
    AND NOT EXISTS (
      SELECT 1 FROM public.users u WHERE u.school_id = s.id AND u.role = 'SCHOOL_ADMIN' AND u.active
    )
  ) THEN
    RAISE EXCEPTION '0B.2: aktivna škola nema aktivnog administratora.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.coach_category_assignments a
    LEFT JOIN public.users u ON u.id = a.user_id
    LEFT JOIN public.categories c ON c.id = a.category_id
    WHERE u.school_id IS DISTINCT FROM a.school_id OR c.school_id IS DISTINCT FROM a.school_id
      OR u.role IS DISTINCT FROM a.assignment_role
  ) THEN
    RAISE EXCEPTION '0B.2: neusklađeno trenersko zaduženje naslijeđenog modela.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.parent_player_links l
    LEFT JOIN public.users u ON u.id = l.parent_user_id
    LEFT JOIN public.players p ON p.id = l.player_id
    WHERE u.school_id IS DISTINCT FROM l.school_id OR p.school_id IS DISTINCT FROM l.school_id
      OR u.role IS DISTINCT FROM 'PARENT'
  ) THEN
    RAISE EXCEPTION '0B.2: neusklađena roditeljska veza naslijeđenog modela.';
  END IF;
END;
$$;

CREATE TEMP TABLE m02_platform ON COMMIT DROP AS
SELECT id AS school_id, true AS singleton FROM public.schools
WHERE lower(btrim(name)) = 'platform administration';

CREATE TEMP TABLE m02_global ON COMMIT DROP AS
SELECT id AS user_id, role FROM public.users WHERE role = 'SUPERADMIN';

CREATE TEMP TABLE m02_memberships ON COMMIT DROP AS
SELECT school_id, id AS user_id, CASE WHEN active THEN 'active' ELSE 'inactive' END AS status
FROM public.users WHERE role <> 'SUPERADMIN';

CREATE TEMP TABLE m02_roles ON COMMIT DROP AS
SELECT school_id, id AS user_id, role, 'active'::text AS status
FROM public.users WHERE role <> 'SUPERADMIN';

CREATE TEMP TABLE m02_coaches ON COMMIT DROP AS
SELECT id, school_id, category_id, user_id, assignment_role, created_at
FROM public.coach_category_assignments;

CREATE TEMP TABLE m02_parents ON COMMIT DROP AS
SELECT id, school_id, parent_user_id, player_id, 'PARENT'::text AS role, relationship, created_at
FROM public.parent_player_links;

INSERT INTO public.platform_administration_schools (school_id, singleton)
SELECT school_id, singleton FROM pg_temp.m02_platform ON CONFLICT DO NOTHING;
INSERT INTO public.global_user_roles (user_id, role)
SELECT user_id, role FROM pg_temp.m02_global ON CONFLICT DO NOTHING;
INSERT INTO public.school_memberships (school_id, user_id, status)
SELECT school_id, user_id, status FROM pg_temp.m02_memberships ON CONFLICT DO NOTHING;
INSERT INTO public.school_membership_roles (school_id, user_id, role, status)
SELECT school_id, user_id, role, status FROM pg_temp.m02_roles ON CONFLICT DO NOTHING;
INSERT INTO public.school_coach_assignments (id, school_id, category_id, user_id, assignment_role, created_at)
SELECT id, school_id, category_id, user_id, assignment_role, created_at FROM pg_temp.m02_coaches ON CONFLICT DO NOTHING;
INSERT INTO public.school_parent_links (id, school_id, parent_user_id, player_id, role, relationship, created_at)
SELECT id, school_id, parent_user_id, player_id, role, relationship, created_at FROM pg_temp.m02_parents ON CONFLICT DO NOTHING;

-- Compare both directions. Conflicting or extra rows are preserved by rollback.
DO $$
DECLARE
  target text;
  source text;
  differs boolean;
BEGIN
  FOR target, source IN SELECT * FROM (VALUES
    ('platform_administration_schools', 'm02_platform'), ('global_user_roles', 'm02_global'),
    ('school_memberships', 'm02_memberships'), ('school_membership_roles', 'm02_roles'),
    ('school_coach_assignments', 'm02_coaches'), ('school_parent_links', 'm02_parents')
  ) AS projection(target_name, source_name)
  LOOP
    EXECUTE format(
      'SELECT EXISTS (SELECT to_jsonb(t) FROM public.%1$I t EXCEPT SELECT to_jsonb(s) FROM pg_temp.%2$I s)
           OR EXISTS (SELECT to_jsonb(s) FROM pg_temp.%2$I s EXCEPT SELECT to_jsonb(t) FROM public.%1$I t)',
      target, source
    ) INTO differs;
    IF differs THEN
      RAISE EXCEPTION '0B.2: postojeća projekcija % odstupa od izvora. Prijenos je zaustavljen.', target;
    END IF;
  END LOOP;
END;
$$;
