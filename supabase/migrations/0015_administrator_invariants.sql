-- Only enable after reconciliation of the new membership projection. Dormant
-- during legacy operation because old mutations do not maintain the projection.
CREATE TABLE academy_business_private.administrator_invariants (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  enabled boolean NOT NULL DEFAULT false,
  revision bigint NOT NULL DEFAULT 0
);
ALTER TABLE academy_business_private.administrator_invariants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON academy_business_private.administrator_invariants FROM PUBLIC;
INSERT INTO academy_business_private.administrator_invariants DEFAULT VALUES;

CREATE FUNCTION academy_business_private.check_administrator_invariants()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_TABLE_SCHEMA = 'academy_business_private' THEN
    IF NOT NEW.enabled THEN RETURN NULL; END IF;
  ELSE
    -- Serialize concurrent commits even when they modify different administrators.
    -- The following statements acquire a fresh snapshot at READ COMMITTED.
    UPDATE academy_business_private.administrator_invariants
      SET revision = revision + 1 WHERE singleton AND enabled;
    IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.global_user_roles g JOIN public.users u ON u.id = g.user_id
    LEFT JOIN public.user_auth_security sec ON sec.user_id = u.id
    WHERE u.active AND u.auth_user_id IS NOT NULL AND NOT coalesce(sec.must_change_password, false)
  ) THEN RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'LAST_GLOBAL_ADMINISTRATOR'; END IF;

  IF EXISTS (
    SELECT 1 FROM public.schools s WHERE s.active
      AND NOT EXISTS (SELECT 1 FROM public.platform_administration_schools p WHERE p.school_id = s.id)
      AND NOT EXISTS (
        SELECT 1 FROM public.school_memberships m
        JOIN public.school_membership_roles r USING (school_id, user_id)
        JOIN public.users u ON u.id = m.user_id
        LEFT JOIN public.user_auth_security sec ON sec.user_id = u.id
        WHERE m.school_id = s.id AND m.status = 'active' AND r.role = 'SCHOOL_ADMIN'
          AND r.status = 'active' AND u.active AND u.auth_user_id IS NOT NULL AND NOT coalesce(sec.must_change_password, false)
      )
  ) THEN RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'LAST_SCHOOL_ADMINISTRATOR'; END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION academy_business_private.check_administrator_invariants() FROM PUBLIC;

-- Constraint triggers run at transaction end, so atomic replacement is allowed.
CREATE CONSTRAINT TRIGGER check_invariants_after_enabling AFTER UPDATE OF enabled
  ON academy_business_private.administrator_invariants DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION academy_business_private.check_administrator_invariants();
CREATE CONSTRAINT TRIGGER check_invariants_after_membership AFTER INSERT OR UPDATE OR DELETE
  ON public.school_memberships DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION academy_business_private.check_administrator_invariants();
CREATE CONSTRAINT TRIGGER check_invariants_after_membership_role AFTER INSERT OR UPDATE OR DELETE
  ON public.school_membership_roles DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION academy_business_private.check_administrator_invariants();
CREATE CONSTRAINT TRIGGER check_invariants_after_global_role AFTER INSERT OR UPDATE OR DELETE
  ON public.global_user_roles DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION academy_business_private.check_administrator_invariants();
CREATE CONSTRAINT TRIGGER check_invariants_after_identity AFTER UPDATE OF active, auth_user_id OR DELETE
  ON public.users DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION academy_business_private.check_administrator_invariants();
CREATE CONSTRAINT TRIGGER check_invariants_after_school AFTER INSERT OR UPDATE OF active
  ON public.schools DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION academy_business_private.check_administrator_invariants();
CREATE CONSTRAINT TRIGGER check_invariants_after_platform AFTER INSERT OR UPDATE OR DELETE
  ON public.platform_administration_schools DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION academy_business_private.check_administrator_invariants();
CREATE CONSTRAINT TRIGGER check_invariants_after_credential_status AFTER INSERT OR UPDATE OF must_change_password
  ON public.user_auth_security DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION academy_business_private.check_administrator_invariants();
