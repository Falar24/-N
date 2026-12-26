-- Only the runtime can supply an address verified by Supabase Auth.
CREATE FUNCTION public.academy_pending_invitations(address text)
RETURNS TABLE(id uuid, school text) LANGUAGE sql SECURITY DEFINER SET search_path=''
AS $$
 SELECT i.id, s.name::text
 FROM public.school_invitations i JOIN public.schools s ON s.id=i.school_id
 WHERE session_user='academy_business_runtime' AND s.active
   AND i.email=lower(btrim($1)) AND i.status='pending'
   AND i.expires_at>clock_timestamp() AND i.secret_hash IS NOT NULL
 ORDER BY s.name,i.id
$$;

-- An ID selects one exact issuance. Never return its digest to the caller.
-- The original resolver still validates and locks the invitation on redemption.
CREATE FUNCTION public.academy_resolve_identity_invitation(subject uuid,address text,target uuid,decision text,
 given_name text,family_name text,auth_session uuid,password_at bigint,expiry bigint)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE matched text;
BEGIN
 IF session_user<>'academy_business_runtime' THEN RAISE EXCEPTION USING ERRCODE='42501'; END IF;
 SELECT i.secret_hash INTO matched FROM public.school_invitations i
 WHERE i.id=target AND i.email=lower(btrim(address));
 RETURN public.academy_resolve_invitation(subject,address,matched,decision,given_name,family_name,auth_session,password_at,expiry);
END
$$;

REVOKE ALL ON FUNCTION public.academy_pending_invitations(text),
 public.academy_resolve_identity_invitation(uuid,text,uuid,text,text,text,uuid,bigint,bigint)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.academy_pending_invitations(text),
 public.academy_resolve_identity_invitation(uuid,text,uuid,text,text,text,uuid,bigint,bigint)
 TO academy_business_runtime;
