-- Migration 0004: Allow multiple head coaches per category and coaches in multiple categories
-- 1. Remove the unique partial index restricting each category to at most one HEAD_COACH.
DROP INDEX IF EXISTS public.idx_one_head_coach_per_category;

-- 2. Add composite index on (category_id, assignment_role) for fast lookup of assigned head and assistant coaches.
CREATE INDEX IF NOT EXISTS idx_coach_assignments_category_role
  ON public.coach_category_assignments(category_id, assignment_role);
