-- Assertions run after migration and exact legacy snapshot comparison.
DO $$
DECLARE
  demo uuid := 'c5ca9eb5-82f8-55cb-a15e-711d84094bd6';
  other uuid := '00000000-0000-0000-0000-000000000002';
  category uuid;
  player uuid;
  coach uuid;
  assistant uuid;
  admin uuid;
  superadmin_id uuid := '00000000-0000-0000-0000-000000000011';
  invitation uuid;
BEGIN
  SELECT id INTO STRICT category FROM public.categories WHERE school_id = demo;
  SELECT id INTO player FROM public.players WHERE school_id = demo ORDER BY id LIMIT 1;
  SELECT id INTO STRICT coach FROM public.users WHERE school_id = demo AND role = 'HEAD_COACH';
  SELECT id INTO STRICT assistant FROM public.users WHERE school_id = demo AND role = 'ASSISTANT_COACH';
  SELECT id INTO STRICT admin FROM public.users WHERE school_id = demo AND role = 'SCHOOL_ADMIN';

  IF (SELECT count(*) FROM public.school_memberships WHERE school_id = demo) <> 5
    OR (SELECT count(*) FROM public.school_coach_assignments WHERE school_id = demo) <> 2
    OR (SELECT count(*) FROM public.school_parent_links WHERE school_id = demo) = 0
    OR (SELECT count(*) FROM public.platform_administration_schools) <> 1
    OR NOT EXISTS (SELECT 1 FROM public.global_user_roles WHERE user_id = superadmin_id)
    OR EXISTS (SELECT 1 FROM public.school_memberships WHERE user_id = superadmin_id)
    OR NOT EXISTS (SELECT 1 FROM public.school_memberships
                   WHERE user_id = '00000000-0000-0000-0000-000000000013' AND status = 'inactive')
  THEN RAISE EXCEPTION 'Unexpected legacy projection'; END IF;

  INSERT INTO public.school_memberships VALUES (other, coach, 'active');
  INSERT INTO public.school_membership_roles (school_id, user_id, role)
    VALUES (demo, coach, 'ASSISTANT_COACH'), (demo, coach, 'PARENT'),
           (demo, assistant, 'HEAD_COACH'), (other, coach, 'HEAD_COACH');
  INSERT INTO public.school_coach_assignments (school_id, category_id, user_id, assignment_role)
    VALUES (demo, category, coach, 'ASSISTANT_COACH'), (demo, category, assistant, 'HEAD_COACH');
  INSERT INTO public.school_parent_links (school_id, parent_user_id, player_id) VALUES (demo, coach, player);

  BEGIN
    INSERT INTO public.school_coach_assignments (school_id, category_id, user_id, assignment_role)
      VALUES (other, category, coach, 'HEAD_COACH');
    RAISE EXCEPTION 'Cross-school coach assignment accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.school_coach_assignments (school_id, category_id, user_id, assignment_role)
      VALUES (demo, category, admin, 'HEAD_COACH');
    RAISE EXCEPTION 'Assignment without role accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.school_memberships VALUES (other, coach, 'active');
    RAISE EXCEPTION 'Duplicate membership accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  INSERT INTO public.school_membership_roles (school_id, user_id, role) VALUES (other, coach, 'PARENT');
  BEGIN
    INSERT INTO public.school_parent_links (school_id, parent_user_id, player_id) VALUES (other, coach, player);
    RAISE EXCEPTION 'Cross-school parent link accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.work_sessions (user_id, auth_session_id, credential_version, school_id, school_role, expires_at)
      VALUES (admin, gen_random_uuid(), 0, other, 'SCHOOL_ADMIN', now() + interval '1 hour');
    RAISE EXCEPTION 'Cross-school context accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  INSERT INTO public.work_sessions (user_id, auth_session_id, credential_version, school_id, school_role, expires_at)
    VALUES (coach, gen_random_uuid(), 0, demo, 'HEAD_COACH', now() + interval '1 hour');
  BEGIN
    INSERT INTO public.work_sessions (user_id, auth_session_id, credential_version, school_id, system_context, expires_at)
      VALUES (superadmin_id, gen_random_uuid(), 0, demo, true, now() + interval '1 hour');
    RAISE EXCEPTION 'System context without reason accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;

  BEGIN
    INSERT INTO public.work_sessions (user_id, auth_session_id, credential_version, system_context, expires_at)
      VALUES (coach, gen_random_uuid(), 0, true, now() + interval '1 hour');
    RAISE EXCEPTION 'System context without global role accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;

  INSERT INTO public.school_invitations (school_id, email, issued_by)
    VALUES (demo, 'invite@example.invalid', admin) RETURNING id INTO invitation;
  INSERT INTO public.school_invitation_roles VALUES (demo, invitation, 'PARENT');
  INSERT INTO public.school_invitation_parent_links (school_id, invitation_id, player_id)
    VALUES (demo, invitation, player);
  BEGIN
    INSERT INTO public.school_invitation_roles VALUES (other, invitation, 'PARENT');
    RAISE EXCEPTION 'Cross-school invitation role accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.school_invitations (school_id, email, issued_by) VALUES (demo, ' Invite@example.invalid ', admin);
    RAISE EXCEPTION 'Unnormalised email accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE public.school_invitations SET status = 'accepted', accepted_user_id = coach,
      resolved_at = expires_at WHERE id = invitation;
    RAISE EXCEPTION 'Expired invitation accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  IF NOT EXISTS (SELECT 1 FROM public.school_invitations WHERE id = invitation
                 AND expires_at - issued_at = interval '168 hours')
  THEN RAISE EXCEPTION 'Unexpected invitation lifetime'; END IF;
END;
$$;

DO $$
DECLARE
  grantee text;
  relation_name text;
BEGIN
  FOREACH grantee IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'academy_runtime'] LOOP
    FOREACH relation_name IN ARRAY ARRAY[
      'platform_administration_schools', 'global_user_roles', 'school_memberships', 'school_membership_roles',
      'school_coach_assignments', 'school_parent_links', 'school_invitations', 'school_invitation_roles',
      'school_invitation_coach_assignments', 'school_invitation_parent_links', 'work_sessions', 'membership_audit_events'
    ] LOOP
      IF has_table_privilege(grantee, 'public.' || relation_name, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
        OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = ('public.' || relation_name)::regclass)
      THEN RAISE EXCEPTION 'Unexpected privileges or RLS for % on %', grantee, relation_name; END IF;
    END LOOP;
    IF has_sequence_privilege(grantee, 'public.membership_audit_events_id_seq', 'SELECT,USAGE,UPDATE')
    THEN RAISE EXCEPTION 'Unexpected audit sequence grant for %', grantee; END IF;
  END LOOP;
END;
$$;

SET ROLE authenticated;
DO $$
BEGIN
  BEGIN
    PERFORM 1 FROM public.school_memberships;
    RAISE EXCEPTION 'Direct access by authenticated succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$$;
RESET ROLE;

-- An otherwise granted client role still cannot see rows because no policy applies.
GRANT SELECT ON public.school_memberships TO authenticated;
SET ROLE authenticated;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.school_memberships) THEN
    RAISE EXCEPTION 'RLS exposed membership rows';
  END IF;
END;
$$;
RESET ROLE;
REVOKE SELECT ON public.school_memberships FROM authenticated;
