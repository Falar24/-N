CREATE OR REPLACE FUNCTION public.academy_resolve_invitation(subject uuid,address text,digest text,decision text,given_name text,family_name text,auth_session uuid,password_at bigint,expiry bigint)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
 i public.school_invitations;
 u public.users;
 attempts integer;
 outcome text;
BEGIN
 IF session_user<>'academy_business_runtime' OR subject IS NULL OR address IS NULL OR
   auth_session IS NULL OR password_at IS NULL OR coalesce(expiry,0)<=extract(epoch FROM clock_timestamp()) OR
   decision IS NULL OR decision NOT IN ('accept','decline') THEN RAISE EXCEPTION USING ERRCODE='42501'; END IF;
 INSERT INTO academy_business_private.invitation_resolution_limits AS rate VALUES(subject,1,clock_timestamp())
 ON CONFLICT ON CONSTRAINT invitation_resolution_limits_pkey DO UPDATE SET
   attempts=CASE WHEN rate.window_start<=clock_timestamp()-interval '1 minute' THEN 1 ELSE least(rate.attempts+1,21) END,
   window_start=CASE WHEN rate.window_start<=clock_timestamp()-interval '1 minute' THEN clock_timestamp() ELSE rate.window_start END
 RETURNING rate.attempts INTO attempts;
 IF attempts>20 THEN RETURN 'rate_limited'; END IF;
 SELECT * INTO i FROM public.school_invitations WHERE secret_hash=digest AND email=lower(btrim(address));
 IF FOUND THEN
   -- Serialize identity changes with system deactivation and credential reset.
   IF decision='accept' THEN
     SELECT * INTO u FROM public.users WHERE auth_user_id=subject FOR UPDATE;
   END IF;
   PERFORM 1 FROM public.schools WHERE id=i.school_id AND active FOR UPDATE;
   IF FOUND THEN SELECT * INTO i FROM public.school_invitations WHERE id=i.id FOR UPDATE;
   ELSE i.id:=NULL; END IF;
 END IF;
 IF i.id IS NULL OR i.status<>'pending' THEN outcome:='unavailable';
 ELSIF expiry<=extract(epoch FROM clock_timestamp()) THEN outcome:='unavailable';
 ELSIF i.expires_at<=clock_timestamp() THEN
   UPDATE public.school_invitations SET status='expired',resolved_at=clock_timestamp() WHERE id=i.id;
   outcome:='unavailable';
 ELSIF decision='decline' THEN
   UPDATE public.school_invitations SET status='declined',resolved_at=clock_timestamp() WHERE id=i.id;
   outcome:='declined';
 ELSE
   IF u.id IS NOT NULL AND (NOT u.active OR lower(btrim(u.email))<>i.email OR EXISTS(
     SELECT 1 FROM public.user_auth_security sec WHERE sec.user_id=u.id AND (sec.must_change_password OR password_at<=sec.fresh_password_after)
   ) OR EXISTS (SELECT 1 FROM public.work_sessions w WHERE w.auth_session_id=auth_session AND w.user_id=u.id
     AND (w.revoked_at IS NOT NULL OR w.expires_at<=clock_timestamp())
   )) THEN outcome:='unavailable';
   ELSIF u.id IS NULL AND (EXISTS (SELECT 1 FROM public.users WHERE lower(btrim(email))=i.email)
      OR coalesce(length(btrim(given_name)),0) NOT BETWEEN 1 AND 100
      OR coalesce(length(btrim(family_name)),0) NOT BETWEEN 1 AND 100) THEN outcome:='unavailable';
   ELSE
     IF u.id IS NULL THEN
       INSERT INTO public.users(auth_user_id,school_id,first_name,last_name,email,role)
       VALUES(subject,i.school_id,btrim(given_name),btrim(family_name),i.email,'PARENT')
       ON CONFLICT DO NOTHING RETURNING * INTO u;
     END IF;
     IF u.id IS NULL OR i.expires_at<=clock_timestamp() THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVITATION_CLOSED'; END IF;
     INSERT INTO public.school_memberships VALUES(i.school_id,u.id,'active')
       ON CONFLICT(school_id,user_id) DO UPDATE SET status='active';
     INSERT INTO public.school_membership_roles(school_id,user_id,role)
       SELECT school_id,u.id,role FROM public.school_invitation_roles WHERE invitation_id=i.id
       ON CONFLICT(school_id,user_id,role) DO UPDATE SET status='active';
     INSERT INTO public.school_coach_assignments(school_id,user_id,category_id,assignment_role)
       SELECT school_id,u.id,category_id,role FROM public.school_invitation_coach_assignments WHERE invitation_id=i.id ON CONFLICT DO NOTHING;
     INSERT INTO public.school_parent_links(school_id,parent_user_id,player_id,relationship)
       SELECT school_id,u.id,player_id,relationship FROM public.school_invitation_parent_links WHERE invitation_id=i.id ON CONFLICT DO NOTHING;
     UPDATE public.school_invitations SET status='accepted',resolved_at=clock_timestamp(),accepted_user_id=u.id WHERE id=i.id;
     outcome:='accepted';
   END IF;
 END IF;
 INSERT INTO academy_business_private.invitation_resolution_audit(subject,invitation_id,outcome) VALUES(subject,i.id,outcome);
 RETURN outcome;
END
$$;

CREATE OR REPLACE FUNCTION public.academy_system_admin(operation text, target uuid, data jsonb,
  secondary uuid, password_at bigint, expiry bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  scope academy_business_private.request_scope;
  identity public.users;
  school uuid;
  schools uuid[];
  enrollment jsonb;
  assignment record;
  result jsonb;
BEGIN
  SELECT * INTO scope FROM academy_business_private.request_scope
    WHERE backend_pid=pg_backend_pid() AND transaction_id=pg_current_xact_id_if_assigned()
      AND school_write AND effective_role='SYSTEM_GLOBAL';
  IF session_user <> 'academy_business_runtime' OR scope.actor_id IS NULL
    OR current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='CONTEXT_NOT_AVAILABLE';
  END IF;
  PERFORM academy_business_private.consume_membership_step_up(scope.session_id,scope.actor_id,secondary,password_at,expiry);
  IF operation IN ('prepare_create','finish_create') THEN
    IF EXISTS (SELECT 1 FROM public.users WHERE lower(email)=data->>'email') THEN
      RAISE EXCEPTION USING ERRCODE='23505', MESSAGE='DUPLICATE_RESOURCE';
    END IF;
    IF operation = 'prepare_create' THEN RETURN '{}'::jsonb; END IF;
    IF data ? 'school' THEN
      INSERT INTO public.schools(name,short_name,active)
      VALUES(data#>>'{school,name}',data#>>'{school,short_name}',false) RETURNING id INTO school;
      data := jsonb_set(data,'{enrollments}',jsonb_build_array(jsonb_build_object(
        'school_id',school,'roles',jsonb_build_array('SCHOOL_ADMIN'))));
    END IF;
    SELECT array_agg(DISTINCT (item->>'school_id')::uuid) INTO schools
      FROM jsonb_array_elements(data->'enrollments') item;
    PERFORM 1 FROM public.schools s WHERE s.id=ANY(schools) ORDER BY s.id FOR UPDATE;
    IF coalesce(cardinality(schools),0)=0 OR EXISTS (
      SELECT 1 FROM unnest(schools) AS selected(id) WHERE NOT EXISTS (
        SELECT 1 FROM public.schools s WHERE s.id=selected.id AND NOT s.is_demo AND (s.active OR s.id=school)
          AND NOT EXISTS (SELECT 1 FROM public.platform_administration_schools p WHERE p.school_id=s.id)
      )
    ) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='CONTEXT_NOT_AVAILABLE'; END IF;
    INSERT INTO public.users(auth_user_id,school_id,first_name,last_name,email,role)
    VALUES(target,schools[1],data->>'first_name',data->>'last_name',data->>'email','PARENT')
    RETURNING * INTO identity;
    PERFORM public.advance_work_session_credentials(identity.id,true);
    IF data->>'activation_id' IS NULL THEN
      RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='ACTIVATION_ID_REQUIRED';
    END IF;
    UPDATE public.user_auth_security SET pending_auth_activation=(data->>'activation_id')::uuid WHERE user_id=identity.id;
    FOR enrollment IN SELECT * FROM jsonb_array_elements(data->'enrollments') LOOP
      INSERT INTO public.school_memberships(school_id,user_id,status)
      VALUES((enrollment->>'school_id')::uuid,identity.id,'active');
      INSERT INTO public.school_membership_roles(school_id,user_id,role)
      SELECT (enrollment->>'school_id')::uuid,identity.id,value FROM jsonb_array_elements_text(enrollment->'roles');
      FOR assignment IN SELECT * FROM jsonb_to_recordset(coalesce(enrollment->'coaching_assignments','[]'))
        AS a(category_id uuid,role text) LOOP
        INSERT INTO public.school_coach_assignments(school_id,user_id,category_id,assignment_role)
        VALUES((enrollment->>'school_id')::uuid,identity.id,assignment.category_id,assignment.role);
      END LOOP;
      INSERT INTO public.school_parent_links(school_id,parent_user_id,player_id,relationship)
      SELECT (enrollment->>'school_id')::uuid,identity.id,a.player_id,a.relationship
      FROM jsonb_to_recordset(coalesce(enrollment->'parent_links','[]')) AS a(player_id uuid,relationship text);
    END LOOP;
    IF school IS NOT NULL THEN
      INSERT INTO academy_business_private.pending_school_openings(school_id,user_id) VALUES(school,identity.id);
    END IF;
    RETURN jsonb_build_object('id',identity.id,'school_id',school);
  END IF;

  IF operation IS NULL OR operation NOT IN ('grant_global','revoke_global','deactivate','reset_password','grant_school_admin','revoke_school_admin') OR (target=scope.actor_id AND operation NOT IN ('revoke_global','revoke_school_admin')) THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='CONTEXT_NOT_AVAILABLE';
  END IF;
  UPDATE academy_business_private.administrator_invariants SET revision=revision+1 WHERE singleton;
  SELECT * INTO identity FROM public.users WHERE id=target AND NOT is_demo AND (active OR operation='deactivate') FOR UPDATE;
  IF NOT FOUND OR identity.auth_user_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='P0002', MESSAGE='SYSTEM_USER_NOT_FOUND';
  END IF;
  IF operation='deactivate' AND NOT identity.active THEN
    RETURN jsonb_build_object('id',target,'auth_id',identity.auth_user_id);
  END IF;
  IF operation='deactivate' AND EXISTS (
    SELECT 1 FROM academy_business_private.pending_school_openings WHERE user_id=target
  ) THEN RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='LAST_SCHOOL_ADMINISTRATOR'; END IF;
  -- School administration serializes on these same rows. Re-read roles after
  -- acquiring the locks because a grant can commit while this request waits.
  PERFORM 1 FROM public.schools s WHERE s.id IN (
    SELECT school_id FROM public.school_memberships WHERE user_id=target AND status='active'
  ) ORDER BY s.id FOR UPDATE;
  SELECT array_agg(m.school_id) INTO schools FROM public.school_memberships m
    JOIN public.school_membership_roles r USING(school_id,user_id)
    WHERE m.user_id=target AND m.status='active' AND r.role='SCHOOL_ADMIN' AND r.status='active';
  IF operation IN ('grant_school_admin','revoke_school_admin') THEN
    school := (data->>'school_id')::uuid;
    PERFORM 1 FROM public.schools s WHERE s.id=school AND s.active AND NOT s.is_demo
      AND NOT EXISTS (SELECT 1 FROM public.platform_administration_schools p WHERE p.school_id=s.id)
    FOR UPDATE;
    IF NOT FOUND OR NOT EXISTS (
      SELECT 1 FROM public.school_memberships WHERE school_id=school AND user_id=target AND status='active'
    ) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='CONTEXT_NOT_AVAILABLE'; END IF;
  END IF;
  IF operation IN ('revoke_global','deactivate','reset_password') AND EXISTS (
    SELECT 1 FROM public.global_user_roles WHERE user_id=target
  ) AND NOT EXISTS (
    SELECT 1 FROM public.global_user_roles g JOIN public.users u ON u.id=g.user_id
    LEFT JOIN public.user_auth_security sec ON sec.user_id=u.id
    WHERE u.id<>target AND u.active AND u.auth_user_id IS NOT NULL AND NOT coalesce(sec.must_change_password,false)
  ) THEN RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='LAST_GLOBAL_ADMINISTRATOR'; END IF;
  IF operation IN ('deactivate','reset_password','revoke_school_admin') AND EXISTS (
    SELECT 1 FROM public.schools s WHERE s.id=ANY(schools) AND s.active
      AND (operation<>'revoke_school_admin' OR s.id=school) AND NOT EXISTS (
      SELECT 1 FROM public.school_memberships m JOIN public.school_membership_roles r USING(school_id,user_id)
      JOIN public.users u ON u.id=m.user_id LEFT JOIN public.user_auth_security sec ON sec.user_id=u.id
      WHERE m.school_id=s.id AND u.id<>target AND m.status='active' AND r.role='SCHOOL_ADMIN' AND r.status='active'
        AND u.active AND u.auth_user_id IS NOT NULL AND NOT coalesce(sec.must_change_password,false)
    )
  ) THEN RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='LAST_SCHOOL_ADMINISTRATOR'; END IF;
  CASE operation
    WHEN 'grant_global' THEN INSERT INTO public.global_user_roles(user_id) VALUES(target) ON CONFLICT DO NOTHING;
    WHEN 'revoke_global' THEN
      -- Historical sessions also reference the global role. Preserve their
      -- audit trail while clearing system context and invalidating old versions.
      UPDATE public.work_sessions
      SET system_context=false, school_id=NULL, school_role=NULL, system_reason=NULL,
          context_version=context_version+1
      WHERE user_id=target AND system_context;
      DELETE FROM public.global_user_roles WHERE user_id=target;
    WHEN 'grant_school_admin' THEN
      INSERT INTO public.school_membership_roles(school_id,user_id,role)
      VALUES(school,target,'SCHOOL_ADMIN') ON CONFLICT(school_id,user_id,role) DO UPDATE SET status='active';
    WHEN 'revoke_school_admin' THEN
      UPDATE public.school_membership_roles SET status='inactive'
      WHERE school_id=school AND user_id=target AND role='SCHOOL_ADMIN';
    WHEN 'deactivate' THEN UPDATE public.users SET active=false WHERE id=target;
    WHEN 'reset_password' THEN
      PERFORM public.advance_work_session_credentials(target,true);
      UPDATE public.user_auth_security SET pending_reset=(data->>'reset_id')::uuid WHERE user_id=target;
      IF NOT (data ? 'reset_id') OR data->>'reset_id' IS NULL THEN
        RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='RESET_ID_REQUIRED';
      END IF;
  END CASE;
  RETURN jsonb_build_object('id',target) || CASE WHEN operation='deactivate'
    THEN jsonb_build_object('auth_id',identity.auth_user_id) ELSE '{}'::jsonb END;
END
$$;
