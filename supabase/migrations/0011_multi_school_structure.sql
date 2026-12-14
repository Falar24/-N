-- Additive, dormant schema. The caller must run this file in a transaction.
ALTER TABLE public.categories ADD CONSTRAINT multi_school_category_scope UNIQUE (school_id, id);
ALTER TABLE public.players ADD CONSTRAINT multi_school_player_scope UNIQUE (school_id, id);

CREATE TABLE public.platform_administration_schools (
  school_id uuid PRIMARY KEY REFERENCES public.schools(id) ON DELETE CASCADE,
  singleton boolean NOT NULL DEFAULT true UNIQUE CHECK (singleton)
);

CREATE TABLE public.global_user_roles (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'SUPERADMIN' CHECK (role = 'SUPERADMIN')
);

CREATE TABLE public.school_memberships (
  school_id uuid REFERENCES public.schools(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.users(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('active', 'inactive')),
  PRIMARY KEY (school_id, user_id)
);
CREATE INDEX school_memberships_by_user ON public.school_memberships (user_id, school_id);

CREATE TABLE public.school_membership_roles (
  school_id uuid,
  user_id uuid,
  role text CHECK (role IN ('SCHOOL_ADMIN', 'HEAD_COACH', 'ASSISTANT_COACH', 'PARENT')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  PRIMARY KEY (school_id, user_id, role),
  FOREIGN KEY (school_id, user_id) REFERENCES public.school_memberships (school_id, user_id) ON DELETE CASCADE
);
CREATE INDEX school_membership_roles_by_school_role ON public.school_membership_roles (school_id, role, status);

CREATE TABLE public.school_coach_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL,
  category_id uuid NOT NULL,
  user_id uuid NOT NULL,
  assignment_role text NOT NULL CHECK (assignment_role IN ('HEAD_COACH', 'ASSISTANT_COACH')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, category_id, user_id, assignment_role),
  FOREIGN KEY (school_id, category_id) REFERENCES public.categories (school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, user_id, assignment_role)
    REFERENCES public.school_membership_roles (school_id, user_id, role) ON DELETE CASCADE
);
CREATE INDEX school_coach_assignments_by_role ON public.school_coach_assignments (school_id, user_id, assignment_role);

CREATE TABLE public.school_parent_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL,
  parent_user_id uuid NOT NULL,
  player_id uuid NOT NULL,
  role text NOT NULL DEFAULT 'PARENT' CHECK (role = 'PARENT'),
  relationship text NOT NULL DEFAULT 'parent' CHECK (relationship IN ('parent', 'guardian')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, parent_user_id, player_id),
  FOREIGN KEY (school_id, player_id) REFERENCES public.players (school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, parent_user_id, role)
    REFERENCES public.school_membership_roles (school_id, user_id, role) ON DELETE CASCADE
);
CREATE INDEX school_parent_links_by_player ON public.school_parent_links (school_id, player_id);

CREATE TABLE public.school_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  email text NOT NULL CHECK (email <> '' AND email = lower(btrim(email))),
  issued_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz GENERATED ALWAYS AS (((issued_at AT TIME ZONE 'UTC') + interval '7 days') AT TIME ZONE 'UTC') STORED,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'declined', 'revoked', 'expired', 'replaced')),
  resolved_at timestamptz,
  accepted_user_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  CHECK ((status = 'pending') = (resolved_at IS NULL)),
  CHECK (resolved_at IS NULL OR resolved_at >= issued_at),
  CHECK ((status = 'accepted') = (accepted_user_id IS NOT NULL)),
  CHECK (status <> 'accepted' OR resolved_at < expires_at),
  UNIQUE (school_id, id)
);
CREATE UNIQUE INDEX school_invitations_one_pending ON public.school_invitations (school_id, email)
  WHERE status = 'pending';
CREATE INDEX school_invitations_by_email ON public.school_invitations (email) WHERE status = 'pending';

CREATE TABLE public.school_invitation_roles (
  school_id uuid,
  invitation_id uuid,
  role text CHECK (role IN ('SCHOOL_ADMIN', 'HEAD_COACH', 'ASSISTANT_COACH', 'PARENT')),
  PRIMARY KEY (school_id, invitation_id, role),
  FOREIGN KEY (school_id, invitation_id) REFERENCES public.school_invitations (school_id, id) ON DELETE CASCADE
);

CREATE TABLE public.school_invitation_coach_assignments (
  school_id uuid,
  invitation_id uuid,
  category_id uuid,
  role text CHECK (role IN ('HEAD_COACH', 'ASSISTANT_COACH')),
  PRIMARY KEY (school_id, invitation_id, category_id, role),
  FOREIGN KEY (school_id, invitation_id, role)
    REFERENCES public.school_invitation_roles (school_id, invitation_id, role) ON DELETE CASCADE,
  FOREIGN KEY (school_id, category_id) REFERENCES public.categories (school_id, id) ON DELETE CASCADE
);
CREATE INDEX school_invitation_coaches_by_category ON public.school_invitation_coach_assignments (school_id, category_id);

CREATE TABLE public.school_invitation_parent_links (
  school_id uuid,
  invitation_id uuid,
  player_id uuid,
  role text NOT NULL DEFAULT 'PARENT' CHECK (role = 'PARENT'),
  relationship text NOT NULL DEFAULT 'parent' CHECK (relationship IN ('parent', 'guardian')),
  PRIMARY KEY (school_id, invitation_id, player_id),
  FOREIGN KEY (school_id, invitation_id, role)
    REFERENCES public.school_invitation_roles (school_id, invitation_id, role) ON DELETE CASCADE,
  FOREIGN KEY (school_id, player_id) REFERENCES public.players (school_id, id) ON DELETE CASCADE
);
CREATE INDEX school_invitation_parents_by_player ON public.school_invitation_parent_links (school_id, player_id);

CREATE TABLE public.work_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  auth_session_id uuid NOT NULL,
  credential_version bigint NOT NULL CHECK (credential_version >= 0),
  context_version bigint NOT NULL DEFAULT 0 CHECK (context_version >= 0),
  school_id uuid REFERENCES public.schools(id) ON DELETE RESTRICT,
  school_role text,
  system_context boolean NOT NULL DEFAULT false,
  system_user_id uuid GENERATED ALWAYS AS (CASE WHEN system_context THEN user_id END) STORED
    REFERENCES public.global_user_roles(user_id) ON DELETE RESTRICT,
  system_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  revoked_at timestamptz CHECK (revoked_at >= created_at),
  UNIQUE (auth_session_id),
  FOREIGN KEY (school_id, user_id, school_role)
    REFERENCES public.school_membership_roles (school_id, user_id, role) ON DELETE RESTRICT,
  CHECK (
    (system_context AND school_role IS NULL AND
      ((school_id IS NULL AND system_reason IS NULL) OR
       (school_id IS NOT NULL AND COALESCE(btrim(system_reason), '') <> '')))
    OR
    (NOT system_context AND system_reason IS NULL AND ((school_id IS NULL) = (school_role IS NULL)))
  )
);
CREATE INDEX work_sessions_by_user ON public.work_sessions (user_id) WHERE revoked_at IS NULL;

CREATE TABLE public.membership_audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  actor_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  school_id uuid REFERENCES public.schools(id) ON DELETE RESTRICT,
  effective_role text NOT NULL CHECK (effective_role IN ('SUPERADMIN', 'SCHOOL_ADMIN', 'HEAD_COACH', 'ASSISTANT_COACH', 'PARENT')),
  action text NOT NULL CHECK (btrim(action) <> ''),
  target_id uuid,
  system_reason text,
  outcome text NOT NULL CHECK (outcome IN ('success', 'denied', 'failure')),
  CHECK (school_id IS NOT NULL OR effective_role = 'SUPERADMIN'),
  CHECK ((effective_role = 'SUPERADMIN' AND school_id IS NOT NULL) =
         (COALESCE(btrim(system_reason), '') <> ''))
);
CREATE INDEX membership_audit_by_school ON public.membership_audit_events (school_id, occurred_at);
CREATE INDEX membership_audit_by_actor ON public.membership_audit_events (actor_user_id, occurred_at);

-- Revoke grants inherited from broad Supabase default ACLs. No client policies.
DO $$
DECLARE
  relation_name text;
  grantee text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY[
    'platform_administration_schools', 'global_user_roles', 'school_memberships', 'school_membership_roles',
    'school_coach_assignments', 'school_parent_links', 'school_invitations', 'school_invitation_roles',
    'school_invitation_coach_assignments', 'school_invitation_parent_links', 'work_sessions', 'membership_audit_events'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', relation_name);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', relation_name);
    FOREACH grantee IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'academy_runtime'] LOOP
      IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = grantee) THEN
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', relation_name, grantee);
      END IF;
    END LOOP;
  END LOOP;
  REVOKE ALL ON SEQUENCE public.membership_audit_events_id_seq FROM PUBLIC;
  FOREACH grantee IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'academy_runtime'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = grantee) THEN
      EXECUTE format('REVOKE ALL ON SEQUENCE public.membership_audit_events_id_seq FROM %I', grantee);
    END IF;
  END LOOP;
END;
$$;
