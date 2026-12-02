-- ============================================================================
-- Football Academy Manager (ŠN) - Migration 0002: Multi-Tenant Row Level Security
-- Target: Supabase PostgreSQL
--
-- Design:
--   - Every tenant-owned table enforces strict school_id isolation.
--   - SUPERADMIN has global access across schools.
--   - SCHOOL_ADMIN manages data strictly within their own school_id.
--   - HEAD_COACH / ASSISTANT_COACH access only assigned categories within own school.
--   - PARENT accesses only linked children within own school.
--   - Helper functions use SECURITY DEFINER with search_path = public to avoid
--     infinite RLS recursion when checking users / assignments / links.
-- ============================================================================

-- Resolves current JWT subject UUID from Supabase request context
CREATE OR REPLACE FUNCTION public.current_jwt_sub()
RETURNS UUID
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(
    COALESCE(
      NULLIF(current_setting('request.jwt.claim.sub', true), ''),
      (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
    ),
    ''
  )::uuid;
$$;

-- Resolves active application user row ID (supports either auth_user_id = sub or id = sub)
CREATE OR REPLACE FUNCTION public.current_app_user_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.id
  FROM public.users u
  WHERE (u.auth_user_id = public.current_jwt_sub() OR u.id = public.current_jwt_sub())
    AND u.active = TRUE
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.current_app_user_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.role
  FROM public.users u
  JOIN public.schools s ON s.id = u.school_id
  WHERE u.id = public.current_app_user_id()
    AND u.active = TRUE
    AND (u.role = 'SUPERADMIN' OR s.active = TRUE)
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.current_app_school_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.school_id
  FROM public.users u
  JOIN public.schools s ON s.id = u.school_id
  WHERE u.id = public.current_app_user_id()
    AND u.active = TRUE
    AND (u.role = 'SUPERADMIN' OR s.active = TRUE)
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_superadmin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.current_app_user_role() = 'SUPERADMIN', FALSE);
$$;

CREATE OR REPLACE FUNCTION public.is_school_admin(target_school_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_superadmin()
    OR (
      public.current_app_user_role() = 'SCHOOL_ADMIN'
      AND public.current_app_school_id() = target_school_id
    );
$$;

CREATE OR REPLACE FUNCTION public.is_school_member(target_school_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_superadmin()
    OR public.current_app_school_id() = target_school_id;
$$;

CREATE OR REPLACE FUNCTION public.is_coach_assigned_to_category(target_school_id UUID, target_category_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_school_admin(target_school_id)
    OR (
      public.current_app_school_id() = target_school_id
      AND public.current_app_user_role() IN ('HEAD_COACH', 'ASSISTANT_COACH')
      AND EXISTS (
        SELECT 1
        FROM public.coach_category_assignments cca
        WHERE cca.school_id = target_school_id
          AND cca.category_id = target_category_id
          AND cca.user_id = public.current_app_user_id()
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.is_head_coach_assigned_to_category(target_school_id UUID, target_category_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_school_admin(target_school_id)
    OR (
      public.current_app_school_id() = target_school_id
      AND public.current_app_user_role() = 'HEAD_COACH'
      AND EXISTS (
        SELECT 1
        FROM public.coach_category_assignments cca
        WHERE cca.school_id = target_school_id
          AND cca.category_id = target_category_id
          AND cca.user_id = public.current_app_user_id()
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.is_parent_linked_to_player(target_school_id UUID, target_player_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.current_app_school_id() = target_school_id
    AND public.current_app_user_role() = 'PARENT'
    AND EXISTS (
      SELECT 1
      FROM public.parent_player_links ppl
      WHERE ppl.school_id = target_school_id
        AND ppl.player_id = target_player_id
        AND ppl.parent_user_id = public.current_app_user_id()
    );
$$;

-- Enable RLS on all tables
ALTER TABLE public.schools ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seasons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coach_category_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.players ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.player_category_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.training_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.player_evaluations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.development_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.match_appearances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.parent_player_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.revoked_tokens ENABLE ROW LEVEL SECURITY;

-- 1. schools
DROP POLICY IF EXISTS schools_select_policy ON public.schools;
CREATE POLICY schools_select_policy ON public.schools
  FOR SELECT USING (public.is_school_member(id));

DROP POLICY IF EXISTS schools_insert_policy ON public.schools;
CREATE POLICY schools_insert_policy ON public.schools
  FOR INSERT WITH CHECK (public.is_superadmin());

DROP POLICY IF EXISTS schools_update_policy ON public.schools;
CREATE POLICY schools_update_policy ON public.schools
  FOR UPDATE USING (public.is_school_admin(id))
  WITH CHECK (public.is_school_admin(id));

DROP POLICY IF EXISTS schools_delete_policy ON public.schools;
CREATE POLICY schools_delete_policy ON public.schools
  FOR DELETE USING (public.is_superadmin());

-- 2. users
DROP POLICY IF EXISTS users_select_policy ON public.users;
CREATE POLICY users_select_policy ON public.users
  FOR SELECT USING (
    public.is_school_admin(school_id)
    OR id = public.current_app_user_id()
  );

DROP POLICY IF EXISTS users_insert_policy ON public.users;
CREATE POLICY users_insert_policy ON public.users
  FOR INSERT WITH CHECK (
    public.is_superadmin()
    OR (
      public.is_school_admin(school_id)
      AND role <> 'SUPERADMIN'
    )
  );

DROP POLICY IF EXISTS users_update_policy ON public.users;
CREATE POLICY users_update_policy ON public.users
  FOR UPDATE USING (
    public.is_superadmin()
    OR (
      public.is_school_admin(school_id)
      AND role <> 'SUPERADMIN'
    )
  )
  WITH CHECK (
    public.is_superadmin()
    OR (
      public.is_school_admin(school_id)
      AND role <> 'SUPERADMIN'
    )
  );

DROP POLICY IF EXISTS users_delete_policy ON public.users;
CREATE POLICY users_delete_policy ON public.users
  FOR DELETE USING (public.is_superadmin());

-- 3. seasons
DROP POLICY IF EXISTS seasons_select_policy ON public.seasons;
CREATE POLICY seasons_select_policy ON public.seasons
  FOR SELECT USING (public.is_school_member(school_id));

DROP POLICY IF EXISTS seasons_write_policy ON public.seasons;
CREATE POLICY seasons_write_policy ON public.seasons
  FOR ALL USING (public.is_school_admin(school_id))
  WITH CHECK (public.is_school_admin(school_id));

-- 4. categories
DROP POLICY IF EXISTS categories_select_policy ON public.categories;
CREATE POLICY categories_select_policy ON public.categories
  FOR SELECT USING (
    public.is_coach_assigned_to_category(school_id, id)
    OR (
      public.current_app_school_id() = school_id
      AND public.current_app_user_role() = 'PARENT'
      AND EXISTS (
        SELECT 1
        FROM public.players p
        WHERE p.school_id = categories.school_id
          AND p.category_id = categories.id
          AND public.is_parent_linked_to_player(categories.school_id, p.id)
      )
    )
  );

DROP POLICY IF EXISTS categories_write_policy ON public.categories;
CREATE POLICY categories_write_policy ON public.categories
  FOR ALL USING (public.is_school_admin(school_id))
  WITH CHECK (public.is_school_admin(school_id));

-- 5. coach_category_assignments
DROP POLICY IF EXISTS coach_assignments_select_policy ON public.coach_category_assignments;
CREATE POLICY coach_assignments_select_policy ON public.coach_category_assignments
  FOR SELECT USING (
    public.is_school_admin(school_id)
    OR (
      public.current_app_school_id() = school_id
      AND user_id = public.current_app_user_id()
    )
  );

DROP POLICY IF EXISTS coach_assignments_write_policy ON public.coach_category_assignments;
CREATE POLICY coach_assignments_write_policy ON public.coach_category_assignments
  FOR ALL USING (public.is_school_admin(school_id))
  WITH CHECK (public.is_school_admin(school_id));

-- 6. players
DROP POLICY IF EXISTS players_select_policy ON public.players;
CREATE POLICY players_select_policy ON public.players
  FOR SELECT USING (
    public.is_coach_assigned_to_category(school_id, category_id)
    OR public.is_parent_linked_to_player(school_id, id)
  );

DROP POLICY IF EXISTS players_insert_policy ON public.players;
CREATE POLICY players_insert_policy ON public.players
  FOR INSERT WITH CHECK (public.is_head_coach_assigned_to_category(school_id, category_id));

DROP POLICY IF EXISTS players_update_policy ON public.players;
CREATE POLICY players_update_policy ON public.players
  FOR UPDATE USING (public.is_head_coach_assigned_to_category(school_id, category_id))
  WITH CHECK (public.is_head_coach_assigned_to_category(school_id, category_id));

DROP POLICY IF EXISTS players_delete_policy ON public.players;
CREATE POLICY players_delete_policy ON public.players
  FOR DELETE USING (public.is_school_admin(school_id));

-- 7. player_category_history
DROP POLICY IF EXISTS player_history_select_policy ON public.player_category_history;
CREATE POLICY player_history_select_policy ON public.player_category_history
  FOR SELECT USING (
    public.is_coach_assigned_to_category(school_id, category_id)
    OR public.is_parent_linked_to_player(school_id, player_id)
  );

DROP POLICY IF EXISTS player_history_insert_policy ON public.player_category_history;
CREATE POLICY player_history_insert_policy ON public.player_category_history
  FOR INSERT WITH CHECK (public.is_head_coach_assigned_to_category(school_id, category_id));

DROP POLICY IF EXISTS player_history_update_policy ON public.player_category_history;
CREATE POLICY player_history_update_policy ON public.player_category_history
  FOR UPDATE USING (public.is_head_coach_assigned_to_category(school_id, category_id))
  WITH CHECK (public.is_head_coach_assigned_to_category(school_id, category_id));

-- 8. training_sessions
DROP POLICY IF EXISTS trainings_select_policy ON public.training_sessions;
CREATE POLICY trainings_select_policy ON public.training_sessions
  FOR SELECT USING (
    public.is_coach_assigned_to_category(school_id, category_id)
    OR (
      public.current_app_school_id() = school_id
      AND public.current_app_user_role() = 'PARENT'
      AND EXISTS (
        SELECT 1
        FROM public.attendance_records ar
        WHERE ar.training_session_id = training_sessions.id
          AND public.is_parent_linked_to_player(training_sessions.school_id, ar.player_id)
      )
    )
  );

DROP POLICY IF EXISTS trainings_write_policy ON public.training_sessions;
CREATE POLICY trainings_write_policy ON public.training_sessions
  FOR ALL USING (public.is_head_coach_assigned_to_category(school_id, category_id))
  WITH CHECK (public.is_head_coach_assigned_to_category(school_id, category_id));

-- 9. attendance_records
DROP POLICY IF EXISTS attendance_select_policy ON public.attendance_records;
CREATE POLICY attendance_select_policy ON public.attendance_records
  FOR SELECT USING (
    public.is_coach_assigned_to_category(school_id, category_id)
    OR public.is_parent_linked_to_player(school_id, player_id)
  );

DROP POLICY IF EXISTS attendance_write_policy ON public.attendance_records;
CREATE POLICY attendance_write_policy ON public.attendance_records
  FOR ALL USING (public.is_coach_assigned_to_category(school_id, category_id))
  WITH CHECK (public.is_coach_assigned_to_category(school_id, category_id));

-- 10. player_evaluations
DROP POLICY IF EXISTS evaluations_select_policy ON public.player_evaluations;
CREATE POLICY evaluations_select_policy ON public.player_evaluations
  FOR SELECT USING (
    public.is_coach_assigned_to_category(school_id, category_id)
    OR public.is_parent_linked_to_player(school_id, player_id)
  );

DROP POLICY IF EXISTS evaluations_insert_policy ON public.player_evaluations;
CREATE POLICY evaluations_insert_policy ON public.player_evaluations
  FOR INSERT WITH CHECK (public.is_coach_assigned_to_category(school_id, category_id));

DROP POLICY IF EXISTS evaluations_update_policy ON public.player_evaluations;
CREATE POLICY evaluations_update_policy ON public.player_evaluations
  FOR UPDATE USING (
    public.is_head_coach_assigned_to_category(school_id, category_id)
    OR (
      public.is_coach_assigned_to_category(school_id, category_id)
      AND evaluator_user_id = public.current_app_user_id()
    )
  )
  WITH CHECK (public.is_coach_assigned_to_category(school_id, category_id));

DROP POLICY IF EXISTS evaluations_delete_policy ON public.player_evaluations;
CREATE POLICY evaluations_delete_policy ON public.player_evaluations
  FOR DELETE USING (public.is_school_admin(school_id));

-- 11. development_plans
DROP POLICY IF EXISTS dev_plans_select_policy ON public.development_plans;
CREATE POLICY dev_plans_select_policy ON public.development_plans
  FOR SELECT USING (
    public.is_coach_assigned_to_category(school_id, category_id)
    OR public.is_parent_linked_to_player(school_id, player_id)
  );

DROP POLICY IF EXISTS dev_plans_write_policy ON public.development_plans;
CREATE POLICY dev_plans_write_policy ON public.development_plans
  FOR ALL USING (public.is_head_coach_assigned_to_category(school_id, category_id))
  WITH CHECK (public.is_head_coach_assigned_to_category(school_id, category_id));

-- 12. matches
DROP POLICY IF EXISTS matches_select_policy ON public.matches;
CREATE POLICY matches_select_policy ON public.matches
  FOR SELECT USING (
    public.is_coach_assigned_to_category(school_id, category_id)
    OR (
      public.current_app_school_id() = school_id
      AND public.current_app_user_role() = 'PARENT'
      AND EXISTS (
        SELECT 1
        FROM public.match_appearances ma
        WHERE ma.match_id = matches.id
          AND public.is_parent_linked_to_player(matches.school_id, ma.player_id)
      )
    )
  );

DROP POLICY IF EXISTS matches_write_policy ON public.matches;
CREATE POLICY matches_write_policy ON public.matches
  FOR ALL USING (public.is_head_coach_assigned_to_category(school_id, category_id))
  WITH CHECK (public.is_head_coach_assigned_to_category(school_id, category_id));

-- 13. match_appearances
DROP POLICY IF EXISTS match_appearances_select_policy ON public.match_appearances;
CREATE POLICY match_appearances_select_policy ON public.match_appearances
  FOR SELECT USING (
    public.is_coach_assigned_to_category(school_id, category_id)
    OR public.is_parent_linked_to_player(school_id, player_id)
  );

DROP POLICY IF EXISTS match_appearances_write_policy ON public.match_appearances;
CREATE POLICY match_appearances_write_policy ON public.match_appearances
  FOR ALL USING (public.is_coach_assigned_to_category(school_id, category_id))
  WITH CHECK (public.is_coach_assigned_to_category(school_id, category_id));

-- 14. parent_player_links
DROP POLICY IF EXISTS parent_links_select_policy ON public.parent_player_links;
CREATE POLICY parent_links_select_policy ON public.parent_player_links
  FOR SELECT USING (
    public.is_school_admin(school_id)
    OR (
      public.current_app_school_id() = school_id
      AND parent_user_id = public.current_app_user_id()
    )
  );

DROP POLICY IF EXISTS parent_links_write_policy ON public.parent_player_links;
CREATE POLICY parent_links_write_policy ON public.parent_player_links
  FOR ALL USING (public.is_school_admin(school_id))
  WITH CHECK (public.is_school_admin(school_id));

-- 15. revoked_tokens (server-side / service role only; deny all direct client access)
DROP POLICY IF EXISTS revoked_tokens_deny_all ON public.revoked_tokens;
CREATE POLICY revoked_tokens_deny_all ON public.revoked_tokens
  FOR ALL USING (FALSE)
  WITH CHECK (FALSE);
