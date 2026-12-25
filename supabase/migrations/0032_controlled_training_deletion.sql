CREATE TABLE academy_business_private.training_deletion_audit (
  training_id uuid PRIMARY KEY,
  title text NOT NULL,
  session_date date NOT NULL,
  school_id uuid NOT NULL,
  category_id uuid NOT NULL,
  season_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  effective_role text NOT NULL,
  deleted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  reason text,
  counts jsonb NOT NULL
);
ALTER TABLE academy_business_private.training_deletion_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON academy_business_private.training_deletion_audit FROM PUBLIC, anon, authenticated, service_role, academy_business_runtime;

-- Close the old cascading delete path. Only the scoped server can request a deletion.
REVOKE EXECUTE ON FUNCTION public.academy_training_delete(uuid) FROM academy_business_runtime;
CREATE POLICY controlled_training_delete ON public.training_sessions AS RESTRICTIVE
  FOR DELETE TO anon, authenticated USING (false);

CREATE FUNCTION public.academy_controlled_training_delete(
  event uuid, preview boolean, expected text, explanation text, legacy_actor uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  t public.training_sessions;
  actor uuid;
  acting_role text;
  category_name text;
  snapshot jsonb;
  counts jsonb;
  revision text;
  protected boolean;
BEGIN
  IF session_user = 'academy_business_runtime' THEN
    IF NOT public.academy_lock_training(event,true) THEN RETURN NULL; END IF;
    SELECT b.actor_id,b.effective_role INTO actor,acting_role
      FROM academy_business_private.request_scope b
      WHERE b.backend_pid=pg_backend_pid() AND b.transaction_id=pg_current_xact_id_if_assigned()
        AND b.school_write AND b.effective_role IN ('SCHOOL_ADMIN','HEAD_COACH');
  ELSIF session_user = current_user THEN
    -- Owner connection used by the legacy authenticated server. No client role grant.
    SELECT u.id,u.role INTO actor,acting_role FROM public.users u
      WHERE u.id=legacy_actor AND u.active FOR SHARE;
  END IF;
  IF actor IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO t FROM public.training_sessions WHERE id=event FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF session_user <> 'academy_business_runtime' AND NOT EXISTS (
    SELECT 1 FROM public.users u WHERE u.id=actor AND (u.role='SUPERADMIN' OR
      (u.school_id=t.school_id AND (u.role='SCHOOL_ADMIN' OR (u.role='HEAD_COACH' AND EXISTS (
        SELECT 1 FROM public.coach_category_assignments a WHERE a.school_id=t.school_id
          AND a.category_id=t.category_id AND a.user_id=actor AND a.assignment_role='HEAD_COACH' FOR SHARE
      )))))
  ) THEN RETURN NULL; END IF;
  SELECT name INTO STRICT category_name FROM public.categories WHERE id=t.category_id AND school_id=t.school_id FOR SHARE;

  -- Parent FK locks exclude new references. Lock intermediate parents before leaves.
  PERFORM 1 FROM public.training_roster_revisions WHERE training_id=event FOR UPDATE;
  PERFORM 1 FROM public.player_evaluations WHERE training_id=event FOR UPDATE;
  PERFORM 1 FROM public.training_roster_members WHERE training_id=event FOR UPDATE;
  PERFORM 1 FROM public.semester_baselines WHERE training_id=event FOR UPDATE;
  PERFORM 1 FROM public.attendance_records WHERE training_session_id=event FOR UPDATE;
  PERFORM 1 FROM public.event_discipline WHERE training_id=event FOR UPDATE;

  -- Physical tuple versions also detect edits that leave every count unchanged.
  SELECT jsonb_build_array(category_name, (SELECT xmin::text FROM public.training_sessions WHERE id=event),
    (SELECT jsonb_agg(ROW(xmin,ctid) ORDER BY ctid) FROM public.attendance_records WHERE training_session_id=event),
    (SELECT jsonb_agg(ROW(xmin,ctid) ORDER BY ctid) FROM public.player_evaluations WHERE training_id=event),
    (SELECT jsonb_agg(ROW(xmin,ctid) ORDER BY ctid) FROM public.event_discipline WHERE training_id=event),
    (SELECT jsonb_agg(ROW(xmin,ctid) ORDER BY ctid) FROM public.training_roster_revisions WHERE training_id=event),
    (SELECT jsonb_agg(ROW(xmin,ctid) ORDER BY ctid) FROM public.training_roster_members WHERE training_id=event),
    (SELECT jsonb_agg(ROW(xmin,ctid) ORDER BY ctid) FROM public.semester_baselines WHERE training_id=event)
  ) INTO snapshot;
  revision := encode(sha256(convert_to(jsonb_build_array(event,actor,acting_role,t,snapshot)::text,'UTF8')),'hex');
  SELECT jsonb_build_object(
    'attendance',count(*),'ratings',count(training_rating),
    'evaluations',(SELECT count(*) FROM public.player_evaluations WHERE training_id=event),
    'discipline',(SELECT count(*) FROM public.event_discipline WHERE training_id=event),
    'revisions',(SELECT count(*) FROM public.training_roster_revisions WHERE training_id=event),
    'members',(SELECT count(*) FROM public.training_roster_members WHERE training_id=event),
    'baselines',(SELECT count(*) FROM public.semester_baselines WHERE training_id=event)
  ) INTO counts FROM public.attendance_records WHERE training_session_id=event;
  protected := EXISTS (SELECT FROM jsonb_each_text(counts) WHERE value <> '0');
  IF acting_role='SUPERADMIN' AND ((counts->>'evaluations')::int>0 OR (counts->>'revisions')::int>0)
    THEN RETURN NULL; END IF;
  IF preview IS TRUE THEN
    RETURN jsonb_build_object('title',t.title,'date',t.session_date,'category',category_name,
      'counts',counts,'revision',revision,'protected',protected);
  END IF;
  IF preview IS NULL OR expected IS DISTINCT FROM revision OR
    (protected AND coalesce(explanation,'') !~ '[^[:space:]]') THEN
    RETURN jsonb_build_object('conflict',true);
  END IF;
  DELETE FROM public.semester_baselines WHERE training_id=event;
  DELETE FROM public.player_evaluations WHERE training_id=event;
  DELETE FROM public.event_discipline WHERE training_id=event;
  DELETE FROM public.attendance_records WHERE training_session_id=event;
  DELETE FROM public.training_roster_members WHERE training_id=event;
  DELETE FROM public.training_roster_revisions WHERE training_id=event;
  DELETE FROM public.training_sessions WHERE id=event;
  IF NOT FOUND THEN RAISE EXCEPTION 'Training deletion failed'; END IF;
  INSERT INTO academy_business_private.training_deletion_audit
    (training_id,title,session_date,school_id,category_id,season_id,actor_id,effective_role,reason,counts)
    VALUES(event,t.title,t.session_date,t.school_id,t.category_id,t.season_id,actor,acting_role,nullif(trim(explanation),''),counts);
  RETURN jsonb_build_object('success',true,'id',event);
END $$;
REVOKE ALL ON FUNCTION public.academy_controlled_training_delete(uuid,boolean,text,text,uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.academy_controlled_training_delete(uuid,boolean,text,text,uuid) TO academy_business_runtime;
