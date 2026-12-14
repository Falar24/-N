-- Security state is keyed by the existing application identity.
CREATE TABLE public.user_auth_security (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  credential_version bigint NOT NULL DEFAULT 0 CHECK (credential_version >= 0),
  fresh_password_after bigint NOT NULL DEFAULT 0 CHECK (fresh_password_after >= 0),
  must_change_password boolean NOT NULL DEFAULT false
);

CREATE TABLE public.work_session_security_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  actor_user_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  target_user_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  work_session_id uuid REFERENCES public.work_sessions(id) ON DELETE RESTRICT,
  school_id uuid REFERENCES public.schools(id) ON DELETE RESTRICT,
  effective_role text CHECK (effective_role IN ('SUPERADMIN', 'SCHOOL_ADMIN', 'HEAD_COACH', 'ASSISTANT_COACH', 'PARENT')),
  action text NOT NULL CHECK (action IN ('login', 'inspect', 'contexts', 'select_context', 'school_administration',
    'logout', 'revoke_sessions', 'context_invalidated')),
  outcome text NOT NULL CHECK (outcome IN ('success', 'denied')),
  reason text CHECK (length(reason) <= 240),
  CHECK (action <> 'school_administration' OR outcome = 'denied' OR (
    school_id IS NOT NULL AND effective_role IS NOT DISTINCT FROM 'SUPERADMIN'
    AND coalesce(btrim(reason), '') <> ''
  ))
);
CREATE INDEX work_session_security_events_by_actor
  ON public.work_session_security_events(actor_user_id, occurred_at);

ALTER TABLE public.user_auth_security ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_session_security_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_auth_security, public.work_session_security_events FROM PUBLIC;
REVOKE ALL ON SEQUENCE public.work_session_security_events_id_seq FROM PUBLIC;
DO $$
DECLARE
  grantee text;
BEGIN
  FOREACH grantee IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'academy_runtime'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = grantee) THEN
      EXECUTE format('REVOKE ALL ON public.user_auth_security, public.work_session_security_events FROM %I', grantee);
      EXECUTE format('REVOKE ALL ON SEQUENCE public.work_session_security_events_id_seq FROM %I', grantee);
    END IF;
  END LOOP;
END;
$$;

-- Server-side building block for a future credential workflow. Invalidate first,
-- then perform the external Auth operation. Completion remains a separate action.
CREATE FUNCTION public.advance_work_session_credentials(target_user uuid, require_password_change boolean)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  PERFORM 1 FROM public.users WHERE id = target_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown application identity'; END IF;

  INSERT INTO public.user_auth_security AS security
    (user_id, credential_version, fresh_password_after, must_change_password)
  VALUES (target_user, 1, floor(extract(epoch FROM clock_timestamp()))::bigint, require_password_change)
  ON CONFLICT (user_id) DO UPDATE SET
    credential_version = security.credential_version + 1,
    fresh_password_after = greatest(security.fresh_password_after, EXCLUDED.fresh_password_after),
    must_change_password = EXCLUDED.must_change_password;

  UPDATE public.work_sessions SET revoked_at = clock_timestamp()
  WHERE user_id = target_user AND revoked_at IS NULL;

  INSERT INTO public.work_session_security_events(target_user_id, action, outcome)
  VALUES (target_user, 'revoke_sessions', 'success');
END;
$$;

-- Synchronize legacy global deactivation without granting the old caller
-- direct access to either the session or the security state tables.
CREATE FUNCTION public.invalidate_changed_work_session_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF (OLD.active AND NOT NEW.active) OR OLD.auth_user_id IS DISTINCT FROM NEW.auth_user_id
    OR OLD.password_hash IS DISTINCT FROM NEW.password_hash THEN
    PERFORM public.advance_work_session_credentials(NEW.id, coalesce((
      SELECT must_change_password FROM public.user_auth_security WHERE user_id = NEW.id
    ), false));
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.advance_work_session_credentials(uuid, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.invalidate_changed_work_session_identity() FROM PUBLIC;
DO $$
DECLARE
  grantee text;
BEGIN
  FOREACH grantee IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'academy_runtime'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = grantee) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.advance_work_session_credentials(uuid, boolean) FROM %I', grantee);
      EXECUTE format('REVOKE ALL ON FUNCTION public.invalidate_changed_work_session_identity() FROM %I', grantee);
    END IF;
  END LOOP;
END;
$$;

CREATE TRIGGER invalidate_changed_work_session_identity
AFTER UPDATE OF active, auth_user_id, password_hash ON public.users
FOR EACH ROW EXECUTE FUNCTION public.invalidate_changed_work_session_identity();
