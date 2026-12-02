-- ============================================================================
-- Football Academy Manager (ŠN) - Migration 0003: Indexes, Constraints & RLS Hardening
-- Target: Supabase PostgreSQL
-- ============================================================================

-- Additional foreign-key supporting indexes
CREATE INDEX IF NOT EXISTS idx_categories_season ON public.categories(season_id);
CREATE INDEX IF NOT EXISTS idx_trainings_coach ON public.training_sessions(coach_id);
CREATE INDEX IF NOT EXISTS idx_matches_coach ON public.matches(coach_id);
CREATE INDEX IF NOT EXISTS idx_evaluations_evaluator ON public.player_evaluations(evaluator_user_id);
CREATE INDEX IF NOT EXISTS idx_dev_plans_created_by ON public.development_plans(created_by_user_id);

-- Ensure overall_rating stays clamped in [1.0, 5.0] at the database level
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_player_evaluations_overall_rating_range'
      AND conrelid = 'public.player_evaluations'::regclass
  ) THEN
    ALTER TABLE public.player_evaluations
      ADD CONSTRAINT chk_player_evaluations_overall_rating_range
      CHECK (overall_rating >= 1.0 AND overall_rating <= 5.0);
  END IF;
END;
$$;

-- Hardened users_update_policy: SCHOOL_ADMIN cannot modify SUPERADMIN accounts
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

-- Hardened player_history_update_policy: HEAD_COACH strictly scoped to school & assigned category
DROP POLICY IF EXISTS player_history_update_policy ON public.player_category_history;
CREATE POLICY player_history_update_policy ON public.player_category_history
  FOR UPDATE USING (public.is_head_coach_assigned_to_category(school_id, category_id))
  WITH CHECK (public.is_head_coach_assigned_to_category(school_id, category_id));

-- Explicitly qualified table references inside subquery-based parent SELECT policies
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
