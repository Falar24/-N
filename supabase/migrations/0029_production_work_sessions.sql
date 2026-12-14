CREATE ROLE academy_work_system NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
GRANT USAGE ON SCHEMA public TO academy_work_system;
GRANT SELECT (id,auth_user_id,email,first_name,last_name,active), UPDATE (id) ON public.users TO academy_work_system;
GRANT SELECT (id,name,active), UPDATE (id) ON public.schools TO academy_work_system;
GRANT SELECT (school_id,user_id,status), UPDATE (status) ON public.school_memberships TO academy_work_system;
GRANT SELECT (school_id,user_id,role,status), UPDATE (status) ON public.school_membership_roles TO academy_work_system;
GRANT SELECT (user_id), UPDATE (user_id) ON public.global_user_roles TO academy_work_system;
GRANT SELECT (school_id) ON public.platform_administration_schools TO academy_work_system;
GRANT SELECT (user_id,credential_version,fresh_password_after,must_change_password,pending_reset,pending_auth_activation),
  UPDATE (user_id) ON public.user_auth_security TO academy_work_system;

-- Row locks require UPDATE privilege. WITH CHECK false prevents actual writes.
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['users','schools','school_memberships','school_membership_roles',
    'global_user_roles','user_auth_security','platform_administration_schools'] LOOP
    EXECUTE format('CREATE POLICY work_system_read ON public.%I FOR SELECT TO academy_work_system USING (true)', relation);
    EXECUTE format('CREATE POLICY work_system_lock ON public.%I FOR UPDATE TO academy_work_system USING (true) WITH CHECK (false)', relation);
    EXECUTE format('CREATE POLICY work_system_no_update ON public.%I AS RESTRICTIVE FOR UPDATE TO academy_work_system USING (true) WITH CHECK (false)', relation);
  END LOOP;
END $$;

GRANT SELECT (id,user_id,auth_session_id,credential_version,context_version,school_id,school_role,system_context,expires_at,revoked_at)
  ON public.work_sessions TO academy_work_system;
GRANT INSERT (user_id,auth_session_id,credential_version,expires_at),
  UPDATE (school_id,school_role,system_context,system_reason,context_version,revoked_at)
  ON public.work_sessions TO academy_work_system;
CREATE POLICY work_system_session ON public.work_sessions TO academy_work_system USING (true) WITH CHECK (true);

GRANT INSERT (actor_user_id,work_session_id,school_id,effective_role,action,outcome,reason)
  ON public.work_session_security_events TO academy_work_system;
GRANT USAGE ON SEQUENCE public.work_session_security_events_id_seq TO academy_work_system;
CREATE POLICY work_system_audit ON public.work_session_security_events FOR INSERT TO academy_work_system WITH CHECK (true);

CREATE FUNCTION public.academy_finish_initial_password(target uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
  IF session_user <> 'academy_work_system' OR NOT EXISTS (
    SELECT 1 FROM public.user_auth_security WHERE user_id=target AND must_change_password
      AND pending_reset IS NULL AND pending_auth_activation IS NULL
  ) THEN RAISE EXCEPTION USING ERRCODE='42501'; END IF;
  PERFORM public.advance_work_session_credentials(target,false);
END $$;

CREATE TABLE academy_business_private.work_rate_limits (
  route_group text NOT NULL,
  fingerprint text NOT NULL,
  bucket bigint NOT NULL,
  attempts integer NOT NULL,
  PRIMARY KEY (route_group,fingerprint,bucket)
);
CREATE INDEX work_rate_limits_bucket ON academy_business_private.work_rate_limits(bucket);
ALTER TABLE academy_business_private.work_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON academy_business_private.work_rate_limits FROM PUBLIC;

CREATE FUNCTION public.academy_consume_work_rate(route_group text, fingerprint text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  window_seconds integer := CASE WHEN route_group='login' THEN 900 ELSE 60 END;
  cap integer := CASE route_group WHEN 'login' THEN 30 WHEN 'session' THEN 120 WHEN 'password' THEN 15 WHEN 'invitation' THEN 30 END;
  current_bucket bigint := floor(extract(epoch FROM clock_timestamp()) / window_seconds)::bigint * window_seconds;
  count_now integer;
BEGIN
  IF session_user <> 'academy_work_system' OR cap IS NULL OR fingerprint IS NULL OR fingerprint !~ '^[a-f0-9]{64}$'
    OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=session_user AND NOT rolsuper AND NOT rolbypassrls
      AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolinherit AND NOT rolreplication)
    OR EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member WHERE r.rolname=session_user)
  THEN RAISE EXCEPTION USING ERRCODE='42501'; END IF;
  DELETE FROM academy_business_private.work_rate_limits WHERE ctid IN (
    SELECT ctid FROM academy_business_private.work_rate_limits WHERE bucket < current_bucket - 1800 LIMIT 32 FOR UPDATE SKIP LOCKED
  );
  INSERT INTO academy_business_private.work_rate_limits AS counter VALUES(route_group,fingerprint,current_bucket,1)
  ON CONFLICT ON CONSTRAINT work_rate_limits_pkey DO UPDATE SET attempts=least(counter.attempts+1,cap+1)
  RETURNING attempts INTO count_now;
  RETURN count_now <= cap;
END $$;

DO $$
DECLARE signature text; role_name text;
BEGIN
  FOREACH signature IN ARRAY ARRAY['public.academy_finish_initial_password(uuid)','public.academy_consume_work_rate(text,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',signature);
    FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','academy_runtime','academy_business_runtime'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=role_name) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I',signature,role_name);
      END IF;
    END LOOP;
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO academy_work_system',signature);
  END LOOP;
END $$;
