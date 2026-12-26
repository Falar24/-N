-- PostgreSQL 17+, read-only. Returns metadata only. Include SET ROLE paths
-- separately from privileges available without a role change.
WITH subjects AS (
  SELECT oid, rolname FROM pg_roles WHERE rolname IN
    ('anon','authenticated','academy_runtime','academy_work_system','academy_business_runtime','service_role')
), relations AS (
  SELECT c.oid,c.relname,c.relowner,c.relacl FROM pg_class c
  WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('r','p','f','v','m')
)
SELECT s.rolname, t.relname, pg_get_userbyid(t.relowner) AS owner, p.privilege,
  pg_has_role(s.oid,t.relowner,'USAGE') AS owner_rights,
  has_table_privilege(s.oid,t.oid,p.privilege) AS effective,
  p.privilege='REFERENCES' AND has_any_column_privilege(s.oid,t.oid,'REFERENCES') AS includes_column,
  EXISTS (SELECT FROM aclexplode(t.relacl) a WHERE a.grantee=0 AND a.privilege_type=p.privilege) AS via_public,
  ARRAY(SELECT r.rolname FROM pg_roles r WHERE pg_has_role(s.oid,r.oid,'SET') AND r.oid<>s.oid
    AND (has_table_privilege(r.oid,t.oid,p.privilege) OR
      (p.privilege='REFERENCES' AND has_any_column_privilege(r.oid,t.oid,'REFERENCES')))) AS set_roles,
  ARRAY(SELECT pg_get_userbyid(a.grantee) FROM aclexplode(t.relacl) a
    WHERE a.grantee<>0 AND a.privilege_type=p.privilege AND pg_has_role(s.oid,a.grantee,'USAGE')) AS grant_sources
FROM subjects s CROSS JOIN relations t CROSS JOIN (VALUES ('TRUNCATE'),('TRIGGER'),('REFERENCES')) p(privilege)
ORDER BY 1,2,4;

-- Future objects. Schema-specific ACLs are additive to global defaults.
SELECT pg_get_userbyid(d.defaclrole) AS creator, d.defaclnamespace,
       CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END AS recipient, a.privilege_type
FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
WHERE d.defaclobjtype='r' AND d.defaclnamespace IN (0,'public'::regnamespace)
  AND a.privilege_type IN ('TRUNCATE','TRIGGER','REFERENCES') AND a.grantee<>d.defaclrole;
