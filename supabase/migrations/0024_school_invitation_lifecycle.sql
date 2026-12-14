ALTER TABLE public.school_invitations ADD COLUMN secret_hash text UNIQUE
 CHECK (secret_hash ~ '^[0-9a-f]{64}$');
CREATE TABLE academy_business_private.invitation_resolution_limits (
 subject uuid PRIMARY KEY, attempts integer NOT NULL, window_start timestamptz NOT NULL
);
ALTER TABLE academy_business_private.invitation_resolution_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON academy_business_private.invitation_resolution_limits FROM PUBLIC;
CREATE TABLE academy_business_private.invitation_resolution_audit (
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(), subject uuid NOT NULL,
 invitation_id uuid, outcome text NOT NULL
);
ALTER TABLE academy_business_private.invitation_resolution_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON academy_business_private.invitation_resolution_audit FROM PUBLIC;

CREATE FUNCTION academy_business_private.invitation_details(invitation uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT jsonb_build_object('id',i.id,'email',i.email,'issued_at',i.issued_at,'expires_at',i.expires_at,
 'status',CASE WHEN i.status='pending' AND i.expires_at<=clock_timestamp() THEN 'expired' ELSE i.status END,
 'roles',ARRAY(SELECT r.role FROM public.school_invitation_roles r WHERE r.invitation_id=i.id ORDER BY r.role),
 'coaching_assignments',ARRAY(SELECT jsonb_build_object('category_id',a.category_id,'role',a.role)
   FROM public.school_invitation_coach_assignments a WHERE a.invitation_id=i.id ORDER BY a.category_id,a.role),
 'parent_links',ARRAY(SELECT jsonb_build_object('player_id',l.player_id,'relationship',l.relationship)
   FROM public.school_invitation_parent_links l WHERE l.invitation_id=i.id ORDER BY l.player_id))
 FROM public.school_invitations i WHERE i.id=invitation
$$;

CREATE FUNCTION public.academy_list_invitations()
RETURNS SETOF jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT academy_business_private.invitation_details(i.id)
 FROM academy_business_private.request_scope sc JOIN public.school_invitations i ON i.school_id=sc.school_id
 WHERE session_user='academy_business_runtime' AND sc.backend_pid=pg_backend_pid()
 AND sc.transaction_id=pg_current_xact_id_if_assigned() AND sc.effective_role='SCHOOL_ADMIN'
 ORDER BY i.issued_at DESC,i.id
$$;

CREATE FUNCTION public.academy_manage_invitation(operation text, target uuid, address text, digest text,
 roles text[], coaches jsonb, parents jsonb, secondary uuid, password_at bigint, expiry bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
 sc academy_business_private.request_scope;
 old public.school_invitations;
 invitation uuid;
BEGIN
 SELECT * INTO sc FROM academy_business_private.request_scope WHERE session_user='academy_business_runtime'
 AND backend_pid=pg_backend_pid() AND transaction_id=pg_current_xact_id_if_assigned()
 AND effective_role='SCHOOL_ADMIN' AND school_write;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501'; END IF;
 IF operation NOT IN ('create','resend','revoke') OR operation IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023'; END IF;
 IF operation<>'create' THEN
   SELECT * INTO old FROM public.school_invitations WHERE id=target AND school_id=sc.school_id FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='INVITATION_NOT_FOUND'; END IF;
   IF old.status<>'pending' AND NOT (operation='resend' AND old.status='expired') THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVITATION_CLOSED'; END IF;
   address := old.email;
 END IF;
 IF (operation='create' AND 'SCHOOL_ADMIN'=ANY(roles)) OR (operation='resend' AND EXISTS (
   SELECT 1 FROM public.school_invitation_roles r WHERE r.invitation_id=target AND r.role='SCHOOL_ADMIN'
 )) THEN
   PERFORM academy_business_private.consume_membership_step_up(sc.session_id,sc.actor_id,secondary,password_at,expiry);
 END IF;
 IF operation='revoke' THEN
   invitation:=target;
   UPDATE public.school_invitations SET status=CASE WHEN expires_at<=clock_timestamp() THEN 'expired' ELSE 'revoked' END,
      resolved_at=clock_timestamp() WHERE id=target;
 ELSE
   IF address IS NULL OR length(address)>254 OR address !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
     OR digest IS NULL OR digest !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION USING ERRCODE='22023'; END IF;
   address:=lower(btrim(address));
   IF (SELECT count(*) FROM public.membership_audit_events WHERE school_id=sc.school_id
     AND action IN ('invitation_create','invitation_resend') AND occurred_at>clock_timestamp()-interval '1 minute')>=10 THEN
      RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='INVITATION_RATE_LIMIT';
   END IF;
   UPDATE public.school_invitations SET status='expired',resolved_at=clock_timestamp()
     WHERE school_id=sc.school_id AND email=address AND status='pending' AND expires_at<=clock_timestamp();
   IF operation='resend' THEN
     UPDATE public.school_invitations SET status='replaced',resolved_at=clock_timestamp() WHERE id=target AND status='pending';
   END IF;
   INSERT INTO public.school_invitations(school_id,email,issued_by,issued_at,secret_hash)
     VALUES(sc.school_id,address,sc.actor_id,clock_timestamp(),digest) RETURNING id INTO invitation;
   IF operation='create' THEN
     IF coalesce(cardinality(roles),0) NOT BETWEEN 1 AND 4 THEN RAISE EXCEPTION USING ERRCODE='22023'; END IF;
     INSERT INTO public.school_invitation_roles SELECT sc.school_id,invitation,r FROM unnest(roles) r;
     INSERT INTO public.school_invitation_coach_assignments SELECT sc.school_id,invitation,c.category_id,c.role
       FROM jsonb_to_recordset(coaches) c(category_id uuid,role text);
     INSERT INTO public.school_invitation_parent_links(school_id,invitation_id,player_id,relationship)
       SELECT sc.school_id,invitation,p.player_id,p.relationship FROM jsonb_to_recordset(parents) p(player_id uuid,relationship text);
   ELSE
     INSERT INTO public.school_invitation_roles SELECT school_id,invitation,role FROM public.school_invitation_roles WHERE invitation_id=target;
     INSERT INTO public.school_invitation_coach_assignments SELECT school_id,invitation,category_id,role
       FROM public.school_invitation_coach_assignments WHERE invitation_id=target;
     INSERT INTO public.school_invitation_parent_links SELECT school_id,invitation,player_id,role,relationship
       FROM public.school_invitation_parent_links WHERE invitation_id=target;
   END IF;
 END IF;
 INSERT INTO public.membership_audit_events(actor_user_id,school_id,effective_role,action,target_id,outcome)
 VALUES(sc.actor_id,sc.school_id,sc.effective_role,'invitation_'||operation,invitation,'success');
 RETURN academy_business_private.invitation_details(invitation);
END
$$;

-- Caller supplies claims obtained exclusively from the verified Auth provider.
CREATE FUNCTION public.academy_resolve_invitation(subject uuid,address text,digest text,decision text,given_name text,family_name text,auth_session uuid,password_at bigint,expiry bigint)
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
   PERFORM 1 FROM public.schools WHERE id=i.school_id AND active FOR UPDATE;
   IF FOUND THEN SELECT * INTO i FROM public.school_invitations WHERE id=i.id FOR UPDATE;
   ELSE i.id:=NULL; END IF;
 END IF;
 IF i.id IS NULL OR i.status<>'pending' THEN outcome:='unavailable';
 ELSIF i.expires_at<=clock_timestamp() THEN
   UPDATE public.school_invitations SET status='expired',resolved_at=clock_timestamp() WHERE id=i.id;
   outcome:='unavailable';
 ELSIF decision='decline' THEN
   UPDATE public.school_invitations SET status='declined',resolved_at=clock_timestamp() WHERE id=i.id;
   outcome:='declined';
 ELSE
   SELECT * INTO u FROM public.users WHERE auth_user_id=subject;
   IF FOUND AND (NOT u.active OR lower(btrim(u.email))<>i.email OR EXISTS(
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

DO $$
DECLARE signature text; grantee text;
BEGIN
 FOREACH signature IN ARRAY ARRAY['academy_business_private.invitation_details(uuid)','public.academy_list_invitations()',
 'public.academy_manage_invitation(text,uuid,text,text,text[],jsonb,jsonb,uuid,bigint,bigint)',
 'public.academy_resolve_invitation(uuid,text,text,text,text,text,uuid,bigint,bigint)'] LOOP
   EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',signature);
   FOREACH grantee IN ARRAY ARRAY['anon','authenticated','service_role','academy_runtime'] LOOP
     IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=grantee) THEN
       EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I',signature,grantee);
     END IF;
   END LOOP;
   IF starts_with(signature,'public.') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO academy_business_runtime',signature); END IF;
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
    'evaluation_frequency', 'periodic_evaluation_create', 'competition_write', 'membership_change', 'invitation_change') THEN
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
