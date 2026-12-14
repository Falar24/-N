-- Receipts are scoped to a verified Supabase login session, never a token or password.
CREATE TABLE academy_business_private.membership_step_up_receipts (
  auth_session_id uuid PRIMARY KEY,
  used_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE academy_business_private.membership_step_up_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON academy_business_private.membership_step_up_receipts FROM PUBLIC;

ALTER TABLE public.membership_audit_events ADD COLUMN change jsonb;

CREATE FUNCTION academy_business_private.school_member_state(school uuid, member uuid, include_inactive_edges boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT jsonb_build_object(
   'id',m.user_id,'school_id',m.school_id,'membership_status',m.status,
   'active',m.status='active' AND u.active,'first_name',u.first_name,'last_name',u.last_name,'email',u.email,
   'roles',coalesce((SELECT jsonb_agg(jsonb_build_object('role',r.role,'status',r.status) ORDER BY r.role)
     FROM public.school_membership_roles r WHERE (r.school_id,r.user_id)=(school,member)),'[]'::jsonb),
   'coaching_assignments',coalesce((SELECT jsonb_agg(jsonb_build_object('category_id',a.category_id,'role',a.assignment_role)
     ORDER BY a.assignment_role,a.category_id) FROM public.school_coach_assignments a
     JOIN public.school_membership_roles r ON (r.school_id,r.user_id,r.role)=(a.school_id,a.user_id,a.assignment_role)
     WHERE (a.school_id,a.user_id)=(school,member) AND (include_inactive_edges OR (m.status='active' AND u.active AND r.status='active'))),'[]'::jsonb),
   'parent_links',coalesce((SELECT jsonb_agg(jsonb_build_object('player_id',l.player_id,'relationship',l.relationship) ORDER BY l.player_id)
     FROM public.school_parent_links l JOIN public.school_membership_roles r
       ON (r.school_id,r.user_id,r.role)=(l.school_id,l.parent_user_id,l.role)
     WHERE (l.school_id,l.parent_user_id)=(school,member) AND (include_inactive_edges OR (m.status='active' AND u.active AND r.status='active'))),'[]'::jsonb)
 )
 FROM public.school_memberships m JOIN public.users u ON u.id=m.user_id
 WHERE (m.school_id,m.user_id)=(school,member)
$$;

CREATE FUNCTION public.academy_list_school_members()
RETURNS SETOF jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT academy_business_private.school_member_state(sc.school_id,m.user_id)
 FROM academy_business_private.request_scope sc
 JOIN public.school_memberships m ON m.school_id=sc.school_id
 JOIN public.users u ON u.id=m.user_id
 WHERE session_user='academy_business_runtime' AND sc.backend_pid=pg_backend_pid()
   AND sc.transaction_id=pg_current_xact_id_if_assigned() AND sc.effective_role='SCHOOL_ADMIN'
 ORDER BY u.last_name,u.first_name,m.user_id
$$;

CREATE FUNCTION academy_business_private.consume_membership_step_up(
  bound_session uuid, actor uuid, secondary uuid, password_at bigint, expiry bigint
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
 IF secondary IS NULL OR password_at IS NULL OR expiry IS NULL OR NOT EXISTS (
   SELECT 1 FROM public.work_sessions original
   JOIN public.work_sessions fresh ON fresh.user_id=original.user_id
   LEFT JOIN public.user_auth_security sec ON sec.user_id=original.user_id
   WHERE original.id=bound_session AND original.user_id=actor
     AND fresh.auth_session_id=secondary AND fresh.id<>original.id AND fresh.created_at>original.created_at
     AND fresh.revoked_at IS NULL AND fresh.expires_at>clock_timestamp()
     AND fresh.credential_version=original.credential_version
     AND password_at>coalesce(sec.fresh_password_after,0)
     AND password_at>=floor(extract(epoch FROM original.created_at))
     AND password_at BETWEEN extract(epoch FROM clock_timestamp())-300 AND extract(epoch FROM clock_timestamp())
     AND expiry>extract(epoch FROM clock_timestamp())
   FOR SHARE OF fresh
 ) THEN
   RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='MEMBERSHIP_REAUTH_REQUIRED';
 END IF;
 INSERT INTO academy_business_private.membership_step_up_receipts(auth_session_id) VALUES(secondary)
 ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='MEMBERSHIP_REAUTH_REQUIRED'; END IF;
END
$$;

CREATE FUNCTION public.academy_change_school_membership(
  member uuid, operation text, requested_role text, subject uuid, assigned boolean, relationship_kind text,
  secondary uuid, password_at bigint, expiry bigint
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  scope academy_business_private.request_scope;
  prior jsonb;
  before_permissions jsonb;
  after_permissions jsonb;
  member_active boolean;
  role_active boolean;
  had_admin boolean;
BEGIN
  SELECT sc.* INTO scope FROM academy_business_private.request_scope sc
  WHERE session_user='academy_business_runtime' AND sc.backend_pid=pg_backend_pid()
    AND sc.transaction_id=pg_current_xact_id_if_assigned() AND sc.school_write
    AND sc.effective_role='SCHOOL_ADMIN' AND sc.school_id IS NOT NULL AND sc.actor_id IS NOT NULL;
  IF NOT FOUND OR current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='CONTEXT_NOT_AVAILABLE';
  END IF;

  -- The binder takes this school lock before membership locks. A second
  -- request sees the committed state before removing another administrator.
  PERFORM 1 FROM public.schools s WHERE s.id=scope.school_id AND s.active FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='CONTEXT_NOT_AVAILABLE'; END IF;
  prior := academy_business_private.school_member_state(scope.school_id,member);
  IF prior IS NULL THEN RAISE EXCEPTION USING ERRCODE='P0002', MESSAGE='SCHOOL_MEMBER_NOT_FOUND'; END IF;
  before_permissions := academy_business_private.school_member_state(scope.school_id,member,true);
  member_active := (prior->>'active')::boolean;
  IF prior->>'membership_status' <> 'active' AND operation<>'deactivate_membership' THEN
    RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='SCHOOL_MEMBERSHIP_INACTIVE';
  END IF;
  SELECT EXISTS (SELECT 1 FROM public.school_membership_roles r
    WHERE (r.school_id,r.user_id,r.role,r.status)=(scope.school_id,member,requested_role,'active')) INTO role_active;
  SELECT EXISTS (SELECT 1 FROM public.school_membership_roles r
    WHERE (r.school_id,r.user_id,r.role,r.status)=(scope.school_id,member,'SCHOOL_ADMIN','active')) INTO had_admin;

  CASE operation
    WHEN 'grant_role', 'revoke_role' THEN
      IF requested_role IS NULL OR requested_role NOT IN ('SCHOOL_ADMIN','HEAD_COACH','ASSISTANT_COACH','PARENT')
        OR subject IS NOT NULL OR assigned IS NOT NULL OR relationship_kind IS NOT NULL THEN
        RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='INVALID_MEMBERSHIP_CHANGE';
      END IF;
      IF operation='grant_role' AND NOT member_active THEN
        RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='SCHOOL_MEMBERSHIP_INACTIVE';
      END IF;
      IF role_active = (operation='grant_role') THEN RETURN prior; END IF;
      IF requested_role='SCHOOL_ADMIN' THEN
        PERFORM academy_business_private.consume_membership_step_up(scope.session_id,scope.actor_id,secondary,password_at,expiry);
      END IF;

      IF operation='grant_role' THEN
        INSERT INTO public.school_membership_roles(school_id,user_id,role,status)
        VALUES(scope.school_id,member,requested_role,'active')
        ON CONFLICT(school_id,user_id,role) DO UPDATE SET status='active';
      ELSE
        UPDATE public.school_membership_roles r SET status='inactive'
        WHERE (r.school_id,r.user_id,r.role)=(scope.school_id,member,requested_role);
        DELETE FROM public.school_coach_assignments a
        WHERE (a.school_id,a.user_id,a.assignment_role)=(scope.school_id,member,requested_role);
        IF requested_role='PARENT' THEN
          DELETE FROM public.school_parent_links l WHERE (l.school_id,l.parent_user_id)=(scope.school_id,member);
        END IF;
      END IF;

    WHEN 'deactivate_membership' THEN
      IF requested_role IS NOT NULL OR subject IS NOT NULL OR assigned IS NOT NULL OR relationship_kind IS NOT NULL THEN
        RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='INVALID_MEMBERSHIP_CHANGE';
      END IF;
      IF prior->>'membership_status'='inactive' THEN RETURN prior; END IF;
      IF had_admin THEN
        PERFORM academy_business_private.consume_membership_step_up(scope.session_id,scope.actor_id,secondary,password_at,expiry);
      END IF;
      UPDATE public.school_memberships m SET status='inactive' WHERE (m.school_id,m.user_id)=(scope.school_id,member);
      UPDATE public.school_membership_roles r SET status='inactive'
      WHERE (r.school_id,r.user_id)=(scope.school_id,member) AND r.status='active';
      DELETE FROM public.school_coach_assignments a WHERE (a.school_id,a.user_id)=(scope.school_id,member);
      DELETE FROM public.school_parent_links l WHERE (l.school_id,l.parent_user_id)=(scope.school_id,member);

    WHEN 'set_coach_assignment' THEN
      IF requested_role IS NULL OR requested_role NOT IN ('HEAD_COACH','ASSISTANT_COACH')
        OR subject IS NULL OR assigned IS NULL OR relationship_kind IS NOT NULL THEN
        RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='INVALID_MEMBERSHIP_CHANGE';
      END IF;
      IF NOT role_active OR NOT member_active THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='CONTEXT_NOT_AVAILABLE'; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.categories c WHERE (c.school_id,c.id)=(scope.school_id,subject)) THEN
        RAISE EXCEPTION USING ERRCODE='P0002', MESSAGE='CATEGORY_NOT_FOUND';
      END IF;
      IF assigned THEN
        INSERT INTO public.school_coach_assignments(school_id,category_id,user_id,assignment_role)
        VALUES(scope.school_id,subject,member,requested_role) ON CONFLICT DO NOTHING;
      ELSE
        DELETE FROM public.school_coach_assignments a
        WHERE (a.school_id,a.category_id,a.user_id,a.assignment_role)=(scope.school_id,subject,member,requested_role);
      END IF;

    WHEN 'set_parent_link' THEN
      IF requested_role IS DISTINCT FROM 'PARENT' OR subject IS NULL OR assigned IS NULL
        OR (assigned AND (relationship_kind IS NULL OR relationship_kind NOT IN ('parent','guardian')))
        OR (NOT assigned AND relationship_kind IS NOT NULL) THEN
        RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='INVALID_MEMBERSHIP_CHANGE';
      END IF;
      IF NOT role_active OR NOT member_active THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='CONTEXT_NOT_AVAILABLE'; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.players p WHERE (p.school_id,p.id)=(scope.school_id,subject)) THEN
        RAISE EXCEPTION USING ERRCODE='P0002', MESSAGE='PLAYER_NOT_FOUND';
      END IF;
      IF assigned THEN
        INSERT INTO public.school_parent_links(school_id,parent_user_id,player_id,relationship)
        VALUES(scope.school_id,member,subject,relationship_kind)
        ON CONFLICT(school_id,parent_user_id,player_id) DO UPDATE SET relationship=EXCLUDED.relationship
        WHERE school_parent_links.relationship IS DISTINCT FROM EXCLUDED.relationship;
      ELSE
        DELETE FROM public.school_parent_links l WHERE (l.school_id,l.parent_user_id,l.player_id)=(scope.school_id,member,subject);
      END IF;

    ELSE RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='INVALID_MEMBERSHIP_CHANGE';
  END CASE;

  IF had_admin AND (operation='deactivate_membership' OR (operation='revoke_role' AND requested_role='SCHOOL_ADMIN'))
    AND NOT EXISTS (
      SELECT 1 FROM public.school_memberships m
      JOIN public.school_membership_roles r USING(school_id,user_id)
      JOIN public.users u ON u.id=m.user_id
      LEFT JOIN public.user_auth_security sec ON sec.user_id=u.id
      WHERE m.school_id=scope.school_id AND m.status='active' AND r.role='SCHOOL_ADMIN' AND r.status='active'
        AND u.active AND u.auth_user_id IS NOT NULL AND NOT coalesce(sec.must_change_password,false)
    ) THEN RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='LAST_SCHOOL_ADMINISTRATOR';
  END IF;

  after_permissions := academy_business_private.school_member_state(scope.school_id,member,true);
  IF after_permissions IS DISTINCT FROM before_permissions THEN
    INSERT INTO public.membership_audit_events(actor_user_id,school_id,effective_role,action,target_id,outcome,change)
    VALUES(scope.actor_id,scope.school_id,scope.effective_role,operation,member,'success',jsonb_build_object(
      'before',before_permissions-ARRAY['id','school_id','first_name','last_name','email'],
      'after',after_permissions-ARRAY['id','school_id','first_name','last_name','email']));
  END IF;
  RETURN academy_business_private.school_member_state(scope.school_id,member);
END
$$;

DO $$
DECLARE signature text; grantee text;
BEGIN
 FOREACH signature IN ARRAY ARRAY[
   'academy_business_private.school_member_state(uuid,uuid,boolean)',
   'academy_business_private.consume_membership_step_up(uuid,uuid,uuid,bigint,bigint)',
   'public.academy_list_school_members()',
   'public.academy_change_school_membership(uuid,text,text,uuid,boolean,text,uuid,bigint,bigint)'
 ] LOOP
   EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',signature);
   FOREACH grantee IN ARRAY ARRAY['anon','authenticated','service_role','academy_runtime','academy_business_runtime'] LOOP
     IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=grantee) THEN
       EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I',signature,grantee);
     END IF;
   END LOOP;
   IF starts_with(signature,'public.') THEN
     EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO academy_business_runtime',signature);
   END IF;
 END LOOP;
END
$$;

CREATE OR REPLACE FUNCTION public.audit_academy_administration(operation text, outcome text, target_school uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF operation IS NULL OR operation NOT IN ('school_profile', 'school_logo', 'school_status',
    'season_create', 'season_update', 'semester_update', 'category_create', 'category_update',
    'player_create', 'player_update', 'player_move', 'training_create', 'training_update',
    'training_delete', 'training_roster', 'training_attendance', 'training_discipline', 'scoring_rule',
    'evaluation_create', 'evaluation_update', 'plan_create', 'plan_update', 'baseline_correct',
    'evaluation_frequency', 'periodic_evaluation_create', 'competition_write', 'membership_change') THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'INVALID_AUDIT_OPERATION';
  END IF;
  INSERT INTO academy_business_private.administration_events
    (actor_id, session_id, school_id, effective_role, action, outcome, reason)
  SELECT b.actor_id, b.session_id, coalesce(b.school_id, target_school), b.effective_role,
    operation, outcome, b.reason
  FROM academy_business_private.request_scope b
  WHERE session_user = 'academy_business_runtime' AND b.backend_pid = pg_backend_pid()
    AND b.transaction_id = pg_current_xact_id_if_assigned() AND b.school_write
    AND b.actor_id IS NOT NULL AND (b.school_id IS NOT NULL OR b.effective_role = 'SYSTEM_GLOBAL');
END;
$$;
