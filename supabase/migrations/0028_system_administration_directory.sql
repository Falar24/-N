-- Administrative projections only. The runtime keeps its existing table privileges.
CREATE FUNCTION public.academy_system_administration_directory(resource text)
RETURNS SETOF jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
BEGIN
  IF session_user <> 'academy_business_runtime' OR NOT EXISTS (
    SELECT 1 FROM academy_business_private.request_scope sc
    WHERE sc.backend_pid=pg_backend_pid() AND sc.transaction_id=pg_current_xact_id_if_assigned()
      AND sc.effective_role='SYSTEM_GLOBAL'
  ) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='CONTEXT_NOT_AVAILABLE'; END IF;

  IF resource='users' THEN
    RETURN QUERY SELECT jsonb_build_object(
      'id',u.id,'first_name',u.first_name,'last_name',u.last_name,'email',u.email,
      'is_demo',u.is_demo,
      'global_admin',EXISTS(SELECT 1 FROM public.global_user_roles g WHERE g.user_id=u.id),
      'account_status',CASE
        WHEN NOT u.active THEN 'inactive'
        WHEN u.auth_user_id IS NULL THEN 'unlinked'
        WHEN sec.pending_auth_activation IS NOT NULL THEN 'pending_activation'
        WHEN sec.pending_reset IS NOT NULL THEN 'pending_reset'
        WHEN sec.must_change_password THEN 'password_change_required'
        ELSE 'active' END,
      'memberships',coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'school_id',s.id,'status',m.status,
          'roles',coalesce((
            SELECT jsonb_agg(jsonb_build_object('role',r.role,'status',r.status) ORDER BY r.role)
            FROM public.school_membership_roles r WHERE (r.school_id,r.user_id)=(m.school_id,m.user_id)
          ),'[]'::jsonb)
        ) ORDER BY s.name,s.id)
        FROM public.school_memberships m JOIN public.schools s ON s.id=m.school_id WHERE m.user_id=u.id
      ),'[]'::jsonb))
    FROM public.users u LEFT JOIN public.user_auth_security sec ON sec.user_id=u.id
    ORDER BY u.last_name,u.first_name,u.id;
  ELSIF resource='enrollment-categories' THEN
    RETURN QUERY SELECT jsonb_build_object('id',c.id,'school_id',c.school_id,'name',c.name,'season_name',se.name)
      FROM public.categories c JOIN public.schools s ON s.id=c.school_id
      JOIN public.seasons se ON (se.id,se.school_id)=(c.season_id,c.school_id)
      WHERE c.active AND s.active AND NOT s.is_demo
        AND NOT EXISTS (SELECT 1 FROM public.platform_administration_schools p WHERE p.school_id=s.id)
      ORDER BY c.school_id,se.name,c.name,c.id;
  ELSE
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='INVALID_DIRECTORY_RESOURCE';
  END IF;
END
$$;
REVOKE ALL ON FUNCTION public.academy_system_administration_directory(text) FROM PUBLIC;
DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','academy_runtime'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=role_name) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.academy_system_administration_directory(text) FROM %I',role_name);
    END IF;
  END LOOP;
END
$$;
GRANT EXECUTE ON FUNCTION public.academy_system_administration_directory(text) TO academy_business_runtime;
