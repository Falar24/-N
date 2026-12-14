-- Publish a revision of the scope already established by the transaction binder.
-- The result contains no assignment or child identifiers.
CREATE FUNCTION public.academy_work_scope_revision()
RETURNS text LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=''
AS $$
  SELECT encode(sha256(convert_to(jsonb_build_array(
    b.school_id, b.effective_role, b.category_ids,
    CASE WHEN b.effective_role='PARENT' THEN (
      SELECT coalesce(jsonb_agg(children.player_id ORDER BY children.player_id), '[]'::jsonb)
      FROM public.academy_parent_children(b.actor_id, b.school_id) children(player_id)
    ) END
  )::text, 'UTF8')), 'hex')
  FROM academy_business_private.request_scope b
  WHERE session_user='academy_business_runtime' AND b.backend_pid=pg_backend_pid()
    AND b.transaction_id=pg_current_xact_id_if_assigned()
$$;

REVOKE ALL ON FUNCTION public.academy_work_scope_revision() FROM PUBLIC;
DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','academy_runtime'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=role_name) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.academy_work_scope_revision() FROM %I',role_name);
    END IF;
  END LOOP;
END
$$;
GRANT EXECUTE ON FUNCTION public.academy_work_scope_revision() TO academy_business_runtime;
