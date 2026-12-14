ALTER TABLE public.work_session_security_events DROP CONSTRAINT work_session_security_events_action_check;
ALTER TABLE public.work_session_security_events ADD CONSTRAINT work_session_security_events_action_check
  CHECK (action IN ('login','inspect','contexts','select_context','school_administration','logout','revoke_sessions',
    'context_invalidated','change_initial_password'));
ALTER TABLE public.user_auth_security ADD COLUMN pending_reset uuid, ADD COLUMN pending_auth_activation uuid;

CREATE TABLE academy_business_private.pending_school_openings (
  school_id uuid PRIMARY KEY REFERENCES public.schools(id),
  user_id uuid NOT NULL UNIQUE REFERENCES public.users(id)
);
ALTER TABLE academy_business_private.pending_school_openings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON academy_business_private.pending_school_openings FROM PUBLIC;

CREATE FUNCTION academy_business_private.open_provisioned_school()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
  IF OLD.must_change_password AND NOT NEW.must_change_password THEN
    UPDATE public.schools s SET active=true
    FROM academy_business_private.pending_school_openings p
    WHERE p.school_id=s.id AND p.user_id=NEW.user_id;
    DELETE FROM academy_business_private.pending_school_openings WHERE user_id=NEW.user_id;
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION academy_business_private.open_provisioned_school() FROM PUBLIC;
CREATE TRIGGER open_provisioned_school AFTER UPDATE OF must_change_password ON public.user_auth_security
FOR EACH ROW EXECUTE FUNCTION academy_business_private.open_provisioned_school();

CREATE FUNCTION public.academy_system_admin(operation text, target uuid, data jsonb,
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

  IF operation IS NULL OR operation NOT IN ('grant_global','revoke_global','deactivate','reset_password','grant_school_admin','revoke_school_admin') OR target=scope.actor_id THEN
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
    WHEN 'revoke_global' THEN DELETE FROM public.global_user_roles WHERE user_id=target;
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
ALTER TABLE academy_business_private.administration_events ADD COLUMN target_id uuid;
CREATE OR REPLACE FUNCTION public.audit_academy_administration(operation text, outcome text, target_school uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF operation IS NULL OR operation NOT IN ('school_profile', 'school_logo', 'school_status',
    'season_create', 'season_update', 'semester_update', 'category_create', 'category_update',
    'player_create', 'player_update', 'player_move', 'training_create', 'training_update',
    'training_delete', 'training_roster', 'training_attendance', 'training_discipline', 'scoring_rule',
    'evaluation_create', 'evaluation_update', 'plan_create', 'plan_update', 'baseline_correct',
    'evaluation_frequency', 'periodic_evaluation_create', 'competition_write', 'membership_change', 'invitation_change', 'system_user_create', 'system_school_create', 'system_deactivate', 'system_reset_password', 'system_grant_global', 'system_revoke_global', 'system_grant_school_admin', 'system_revoke_school_admin') THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'INVALID_AUDIT_OPERATION';
  END IF;
  INSERT INTO academy_business_private.administration_events
    (actor_id, session_id, school_id, effective_role, action, outcome, reason, target_id)
  SELECT b.actor_id, b.session_id,
    CASE WHEN starts_with(operation,'system_') THEN b.school_id ELSE coalesce(b.school_id,target_school) END,
    b.effective_role, operation, outcome, b.reason,
    CASE WHEN starts_with(operation,'system_') THEN target_school END
  FROM academy_business_private.request_scope b
  WHERE session_user = 'academy_business_runtime' AND b.backend_pid = pg_backend_pid()
    AND b.transaction_id = pg_current_xact_id_if_assigned() AND b.school_write
    AND b.actor_id IS NOT NULL AND (b.school_id IS NOT NULL OR b.effective_role = 'SYSTEM_GLOBAL');
END;
$$;

REVOKE ALL ON FUNCTION public.academy_system_admin(text,uuid,jsonb,uuid,bigint,bigint) FROM PUBLIC;
DO $$
DECLARE grantee text;
BEGIN
  FOREACH grantee IN ARRAY ARRAY['anon','authenticated','service_role','academy_runtime'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=grantee) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.academy_system_admin(text,uuid,jsonb,uuid,bigint,bigint) FROM %I',grantee);
    END IF;
  END LOOP;
END
$$;
GRANT EXECUTE ON FUNCTION public.academy_system_admin(text,uuid,jsonb,uuid,bigint,bigint) TO academy_business_runtime;

-- Only the caller holding the unreturned one-time capability can perform the
-- Auth step. Preserve the credential gate across vendor errors and retries.
CREATE FUNCTION public.academy_complete_auth_transition(target uuid, capability uuid, transition text, completed boolean)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE subject uuid;
BEGIN
  IF session_user <> 'academy_business_runtime' OR capability IS NULL OR transition NOT IN ('activate','reset') THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='CONTEXT_NOT_AVAILABLE';
  END IF;
  SELECT auth_user_id INTO subject FROM public.users WHERE id=target AND active FOR UPDATE;
  IF subject IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.user_auth_security WHERE user_id=target AND must_change_password AND
      ((transition='activate' AND pending_auth_activation=capability)
        OR (transition='reset' AND pending_reset=capability))
  ) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='CONTEXT_NOT_AVAILABLE'; END IF;
  IF completed THEN
    IF transition='activate' THEN
      UPDATE public.user_auth_security SET pending_auth_activation=NULL WHERE user_id=target;
    ELSE
      UPDATE public.user_auth_security SET pending_reset=NULL WHERE user_id=target;
    END IF;
  END IF;
  RETURN subject;
END
$$;
REVOKE ALL ON FUNCTION public.academy_complete_auth_transition(uuid,uuid,text,boolean) FROM PUBLIC;
DO $$
DECLARE grantee text;
BEGIN
  FOREACH grantee IN ARRAY ARRAY['anon','authenticated','service_role','academy_runtime'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=grantee) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.academy_complete_auth_transition(uuid,uuid,text,boolean) FROM %I',grantee);
    END IF;
  END LOOP;
END
$$;
GRANT EXECUTE ON FUNCTION public.academy_complete_auth_transition(uuid,uuid,text,boolean) TO academy_business_runtime;
