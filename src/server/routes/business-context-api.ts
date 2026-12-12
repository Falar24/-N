import { Router, type Request, type Response } from 'express';
import { withPgTransaction, type PgConnectionLike, type QueryableDb } from '../db/postgres.ts';
import type { SupabaseAuthProvider } from '../security/supabase-auth.ts';
import { uuidPattern, WorkSessionError } from '../security/work-sessions.ts';
import { contextVersion } from './work-session-api.ts';

interface SchoolScope {
  school_id: string;
  effective_role: string;
  session_expires_at: string;
}

export function createBusinessContextRouter(pool: PgConnectionLike, auth: SupabaseAuthProvider) {
  const router = Router();
  const endpoint = (
    handler: (db: QueryableDb, scope: SchoolScope, req: Request) => Promise<object>,
    write = false,
  ) => async (req: Request, res: Response) => {
    try {
      if (req.get('X-Work-Session-Protocol') !== '1') throw new WorkSessionError(426, 'WORK_SESSION_PROTOCOL_REQUIRED');
      const sessionId = req.get('X-Work-Session-Id');
      if (!sessionId || !uuidPattern.test(sessionId)) throw new WorkSessionError(400, 'INVALID_WORK_SESSION');
      const version = contextVersion(req.get('X-Context-Version'));
      const token = req.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
      const verified = token ? await auth.verifyAccessToken(token) : null;
      if (!verified?.workSession) throw new WorkSessionError(401, 'INVALID_ACCESS_TOKEN');

      const payload = await withPgTransaction(pool, async (db) => {
        const { rows: [role] } = await db.query(
          `SELECT session_user AS login, current_user AS effective, r.rolsuper, r.rolbypassrls,
                  r.rolcreaterole, r.rolcreatedb, r.rolinherit, r.rolreplication,
                  has_schema_privilege(current_user, 'public', 'CREATE') AS can_create,
                  EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid OR m.roleid = r.oid) AS has_membership,
                  EXISTS(SELECT 1 FROM pg_catalog.pg_class c
                    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
                    WHERE c.relowner = r.oid AND n.nspname IN ('public', 'academy_business_private')) AS owns_tables,
                  (SELECT count(*) = 3 FROM pg_catalog.pg_class c
                    WHERE c.relnamespace = 'public'::regnamespace
                      AND c.relname IN ('schools', 'seasons', 'categories') AND c.relrowsecurity) AS rls_enabled
           FROM pg_catalog.pg_roles r WHERE r.rolname = current_user`,
        );
        if (!role || role.login !== 'academy_business_runtime' || role.effective !== role.login ||
            role.rolsuper || role.rolbypassrls || role.rolcreaterole || role.rolcreatedb || role.rolinherit ||
            role.rolreplication || role.can_create || role.has_membership || role.owns_tables || !role.rls_enabled) {
          throw new WorkSessionError(503, 'BUSINESS_RUNTIME_UNSAFE');
        }
        const proof = verified.workSession!;
        const { rows: [scope] } = await db.query<SchoolScope>(
          'SELECT * FROM public.bind_academy_business_scope($1, $2, $3, $4, $5, $6, $7)',
          [verified.authUserId, proof.id, sessionId, version, proof.passwordAuthenticatedAt, proof.expiresAt, write],
        );
        const requested = req.query.schoolId;
        if (!scope || (requested !== undefined && requested !== scope.school_id)) {
          throw new WorkSessionError(403, 'CONTEXT_NOT_AVAILABLE');
        }
        const result = await handler(db, scope, req);
        if (proof.expiresAt * 1000 <= Date.now() || Date.parse(scope.session_expires_at) <= Date.now()) {
          throw new WorkSessionError(401, 'SESSION_EXPIRED');
        }
        return result;
      });
      return res.json(payload);
    } catch (error) {
      if (error instanceof WorkSessionError) return res.status(error.status).json({ error: error.code });
      if (error && typeof error === 'object' && 'code' in error) {
        if (error.code === '42501') return res.status(403).json({ error: 'CONTEXT_NOT_AVAILABLE' });
        if (error.code === '40001' || error.code === '40P01') return res.status(409).json({
          error: error instanceof Error && error.message === 'STALE_CONTEXT' ? 'STALE_CONTEXT' : 'CONCURRENT_CHANGE',
        });
      }
      return res.status(500).json({ error: 'BUSINESS_OPERATION_UNAVAILABLE' });
    }
  };

  const getSchool = endpoint(async (db, scope, req) => {
    if (req.params.id && req.params.id !== scope.school_id) throw new WorkSessionError(404, 'SCHOOL_NOT_FOUND');
    const { rows: [school] } = await db.query('SELECT * FROM public.schools WHERE id = $1', [scope.school_id]);
    if (!school) throw new WorkSessionError(404, 'SCHOOL_NOT_FOUND');
    return { school };
  });
  router.get('/schools/current', getSchool);
  router.get('/schools/:id', getSchool);

  router.patch('/schools/:id', endpoint(async (db, scope, req) => {
    if (req.params.id !== scope.school_id) throw new WorkSessionError(404, 'SCHOOL_NOT_FOUND');
    if (!['SCHOOL_ADMIN', 'SUPERADMIN'].includes(scope.effective_role)) {
      throw new WorkSessionError(403, 'CONTEXT_NOT_AVAILABLE');
    }
    const fields = ['name', 'short_name', 'address', 'city', 'country', 'contact_email', 'phone'];
    const values = fields.map((field) => {
      const value = req.body?.[field];
      if ((field === 'name' || field === 'short_name') && value !== undefined &&
          (typeof value !== 'string' || !value.trim())) throw new WorkSessionError(400, 'INVALID_SCHOOL_NAME');
      return typeof value === 'string' ? value.trim() : null;
    });
    const sql = fields.map((field, index) => `${field} = coalesce($${index + 2}, ${field})`).join(', ');
    const { rows: [school] } = await db.query(
      `UPDATE public.schools SET ${sql} WHERE id = $1 RETURNING *`, [scope.school_id, ...values],
    );
    if (!school) throw new WorkSessionError(403, 'CONTEXT_NOT_AVAILABLE');
    return { school };
  }, true));

  router.get('/seasons', endpoint(async (db, scope) => {
    if (scope.effective_role === 'PARENT') throw new WorkSessionError(403, 'CONTEXT_NOT_AVAILABLE');
    return { seasons: (await db.query('SELECT * FROM public.seasons WHERE school_id = $1 ORDER BY name DESC', [scope.school_id])).rows };
  }));

  const getCategories = endpoint(async (db, scope, req) => {
    if (scope.effective_role === 'PARENT') throw new WorkSessionError(403, 'CONTEXT_NOT_AVAILABLE');
    const season = req.query.seasonId ?? null;
    const category = req.params.id ?? null;
    if ([season, category].some((value) => value !== null && (typeof value !== 'string' || !uuidPattern.test(value)))) {
      throw new WorkSessionError(400, 'INVALID_FILTER');
    }
    const result = await db.query<{ category: object }>(
      `SELECT public.academy_business_category_details(c.id) AS category
       FROM public.categories c WHERE c.school_id = $1
         AND ($2::uuid IS NULL OR c.season_id = $2) AND ($3::uuid IS NULL OR c.id = $3)
       ORDER BY c.created_at`, [scope.school_id, season, category],
    );
    if (category) {
      if (!result.rows[0]?.category) throw new WorkSessionError(404, 'CATEGORY_NOT_FOUND');
      return { category: result.rows[0].category };
    }
    return { categories: result.rows.map((row) => row.category) };
  });
  router.get('/categories', getCategories);
  router.get('/categories/:id', getCategories);
  return router;
}
