import { browserWorkTransport } from '../security/work-session-cookie.ts';
import { AccountCreated, AccountDeactivated, PasswordReset, registerSystemAdministration } from './business-system-administration.ts';
import { InvitationIssued, registerInvitationRoutes } from './business-invitations.ts';
import { ReportingResponse, registerReportingBusinessRoutes } from './business-reporting.ts';
import { registerMembershipRoutes } from './business-memberships.ts';
import { parentContext, registerParentRoutes } from './business-parent.ts';
import { EventResponse, registerMatchBusinessRoutes } from './business-events.ts';
import { Router, type Request, type Response } from 'express';
import type { QueryResultRow } from 'pg';
import { withPgTransaction, type PgConnectionLike, type QueryableDb } from '../db/postgres.ts';
import type { SupabaseAuthProvider } from '../security/supabase-auth.ts';
import { uuidPattern, WorkSessionError } from '../security/work-sessions.ts';
import { PostgresRepository } from '../db/postgres-repository.ts';
import { RepositoryError } from '../db/repository.ts';
import { registerMasterDataRoutes, type BusinessHandler, type SchoolScope } from './business-master-data.ts';
import { registerTrainingBusinessRoutes } from './business-training.ts';
import { registerEvaluationBusinessRoutes } from './business-evaluations.ts';
import { contextVersion } from './work-session-api.ts';

// Repository projections can request independent reads in parallel. Keep their
// execution ordered on the single transaction connection.
export function sequentialBusinessClient(client: QueryableDb) {
  let pending = Promise.resolve();
  let closed = false;
  return {
    query<R extends QueryResultRow>(text: string, values?: unknown[]) {
      if (closed) return Promise.reject(new Error('Business transaction client is closed'));
      const current = pending.then(() => client.query<R>(text, values));
      pending = current.then(() => undefined, () => undefined);
      return current;
    },
    close() {
      closed = true;
      return pending;
    },
  };
}

export function createBusinessContextRouter(pool: PgConnectionLike, auth: SupabaseAuthProvider, distributedLimits = false) {
  const router = Router();
  const endpoint = (
    handler: BusinessHandler,
    operation?: string,
    allowGlobal = false,
    verifyReauth = false,
  ) => async (req: Request, res: Response) => {
    try {
      if (req.get('X-Work-Session-Protocol') !== '1') throw new WorkSessionError(426, 'WORK_SESSION_PROTOCOL_REQUIRED');
      const sessionId = req.get('X-Work-Session-Id');
      if (!sessionId || !uuidPattern.test(sessionId)) throw new WorkSessionError(400, 'INVALID_WORK_SESSION');
      const version = contextVersion(req.get('X-Context-Version'));
      const token = req.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
      const verified = token ? await auth.verifyAccessToken(token) : null;
      if (!verified?.workSession) throw new WorkSessionError(401, 'INVALID_ACCESS_TOKEN');
      const reauthToken = verifyReauth ? req.get('X-Work-Session-Reauth') : undefined;
      const reauth = reauthToken ? await auth.verifyAccessToken(reauthToken) : null;
      const reauthProof = reauth?.authUserId === verified.authUserId ? reauth.workSession : undefined;

      // Preview requires write authority but must never log a completed deletion.
      const requiresWriteScope = operation !== undefined;
      const write = requiresWriteScope && operation !== 'training_deletion_preview';
      const response = await withPgTransaction(pool, async (client) => {
        const db = sequentialBusinessClient(client);
        await db.query('SET LOCAL row_security = on');
        await db.query('SET LOCAL search_path = pg_catalog, public');
        const { rows: [role] } = await db.query(
          `WITH facts(name) AS (VALUES
               ('schools'),('seasons'),('categories'),('season_semesters'),('players'),('player_category_history'),
               ('training_sessions'),('attendance_records'),('event_discipline'),('scoring_rule_versions'),
               ('training_roster_revisions'),('training_roster_members'),('player_evaluations'),
               ('development_plans'),('semester_baselines'),('periodic_player_evaluations'),
               ('category_evaluation_frequency'),('matches'),('tournaments'),('tournament_players'),('match_appearances')
             ), protected_relations(schema_name, name) AS (
               SELECT 'public', name FROM facts UNION ALL VALUES
               ('public','global_user_roles'),('public','school_memberships'),('public','school_membership_roles'),
               ('public','school_coach_assignments'),('public','school_parent_links'),('public','membership_audit_events'),
               ('public','work_sessions'),('public','user_auth_security'),('public','school_invitations'),
               ('public','school_invitation_roles'),('public','school_invitation_coach_assignments'),('public','school_invitation_parent_links'),
               ('academy_business_private','invitation_resolution_limits'),('academy_business_private','invitation_resolution_audit'),
               ('academy_business_private','request_scope'),('academy_business_private','administration_events'),
               ('academy_business_private','training_deletion_audit'),
               ('academy_business_private','administrator_invariants'),('academy_business_private','membership_step_up_receipts')
             )
             SELECT session_user AS login, current_user AS effective, r.rolsuper, r.rolbypassrls,
                  r.rolcreaterole, r.rolcreatedb, r.rolinherit, r.rolreplication,
                  EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname IN ('public','academy_parent','academy_business_private')
                    AND has_schema_privilege(r.oid, n.oid, 'CREATE')) AS can_create,
                  EXISTS (
                    SELECT 1 FROM pg_auth_members m
                    WHERE (m.member = r.oid OR m.roleid = r.oid)
                      AND NOT EXISTS (
                        SELECT 1 FROM pg_roles administrator, pg_roles grantor
                        WHERE m.roleid = r.oid AND m.member = administrator.oid AND administrator.rolname = 'postgres'
                          AND m.grantor = grantor.oid AND grantor.rolname = 'supabase_admin'
                          AND m.admin_option AND NOT m.inherit_option AND NOT m.set_option
                      )
                  ) AS has_membership,
                  EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                    WHERE c.relowner = r.oid AND n.nspname IN ('public','academy_parent','academy_business_private')) AS owns_tables,
                  EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                    WHERE p.proowner = r.oid AND n.nspname IN ('public','academy_parent','academy_business_private')) AS owns_functions,
                  NOT EXISTS (SELECT 1 FROM protected_relations wanted
                    WHERE NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                      WHERE n.nspname=wanted.schema_name AND c.relname=wanted.name AND c.relrowsecurity)) AS rls_enabled,
                  EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                    WHERE n.nspname IN ('public','academy_parent','academy_business_private')
                      AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
                      AND (has_table_privilege(r.oid,c.oid,'INSERT,UPDATE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') OR
                        ((n.nspname,c.relname) <> ('public','tournament_players') AND has_table_privilege(r.oid,c.oid,'DELETE')) OR
                        (n.nspname = 'academy_parent' AND (c.relkind <> 'v' OR
                          NOT coalesce(c.reloptions @> ARRAY['security_barrier=true'],false) OR
                          has_any_column_privilege(r.oid,c.oid,'INSERT,UPDATE,REFERENCES'))) OR
                        EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid=c.oid
                          AND a.attnum > 0 AND NOT a.attisdropped
                          AND a.attname IN ('id','school_id','is_demo','created_at')
                          AND has_column_privilege(r.oid,c.oid,a.attnum,'UPDATE')) OR
                        (n.nspname <> 'academy_parent' AND NOT EXISTS (SELECT 1 FROM facts f WHERE n.nspname='public' AND f.name=c.relname)
                         AND has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')))) AS excess_grants
           FROM pg_roles r WHERE r.rolname = current_user`,
        );
        if (!role || role.login !== 'academy_business_runtime' || role.effective !== role.login ||
            role.rolsuper || role.rolbypassrls || role.rolcreaterole || role.rolcreatedb || role.rolinherit ||
            role.rolreplication || role.can_create || role.has_membership || role.owns_tables || role.owns_functions || !role.rls_enabled || role.excess_grants) {
          throw new WorkSessionError(503, 'BUSINESS_RUNTIME_UNSAFE');
        }
        // Acquire the system mutation lock before the binder takes a shared
        // lock on the actor's global role. Concurrent self-revocations would
        // otherwise contend while upgrading the role and invariant locks.
        if (operation?.startsWith('system_')) {
          await client.query('SELECT pg_advisory_xact_lock(62503, 1)');
        }
        const proof = verified.workSession!;
        const { rows: [scope] } = await db.query<SchoolScope>(
          'SELECT * FROM public.bind_academy_business_scope($1, $2, $3, $4, $5, $6, $7)',
          [verified.authUserId, proof.id, sessionId, version, proof.passwordAuthenticatedAt, proof.expiresAt, requiresWriteScope],
        );
        const requested = req.query.schoolId;
        if (!scope || (!scope.school_id && !allowGlobal) || (requested !== undefined && requested !== scope.school_id)) {
          throw new WorkSessionError(403, 'CONTEXT_NOT_AVAILABLE');
        }
        if (browserWorkTransport(req)) {
          const { rows: [bound] } = await db.query<{ revision: string | null }>(
            'SELECT public.academy_work_scope_revision() AS revision',
          );
          const expected = req.get('X-Work-Scope');
          const bootstrap = req.method === 'GET' && req.path === '/schools/current';
          if (!bound?.revision || (scope.school_id && !bootstrap && expected !== bound.revision) ||
              (expected && expected !== bound.revision)) {
            throw new WorkSessionError(409, 'STALE_CONTEXT');
          }
          res.set('X-Work-Scope', bound.revision);
        }
        if (write) await db.query('SAVEPOINT business_mutation');
        const target = typeof req.params.id === 'string' && uuidPattern.test(req.params.id) ? req.params.id : null;
        try {
          const result = await handler(db, scope, req, reauthProof);
          await db.close();
          if (proof.expiresAt * 1000 <= Date.now() || Date.parse(scope.session_expires_at) <= Date.now()) {
            throw new WorkSessionError(401, 'SESSION_EXPIRED');
          }
          if (write) {
            await client.query('SET CONSTRAINTS ALL IMMEDIATE');
            await client.query('SELECT public.audit_academy_administration($1,$2,$3)', [operation, 'success', req.systemAuditTarget ?? target]);
          }
          await client.query('SELECT public.seal_academy_business_scope()');
          return { result };
        } catch (error) {
          // A failed Promise.all can leave sibling reads queued. Finish them
          // before rollback and refuse new work on the closed scoped client.
          await db.close();
          if (!write) throw error;
          await client.query('ROLLBACK TO SAVEPOINT business_mutation');
          await client.query('SELECT public.audit_academy_administration($1,$2,$3)', [operation, 'denied', target]);
          await client.query('SELECT public.seal_academy_business_scope()');
          return { error };
        }
      });
      if ('error' in response) {
        if (req.systemProvisionedAuthId) {
          try {
            await auth.deleteAuthUser(req.systemProvisionedAuthId);
          } catch {
            throw new WorkSessionError(503, 'AUTH_PROVISIONING_CLEANUP_REQUIRED');
          }
        }
        throw response.error;
      }
      if (response.result instanceof PasswordReset) {
        const result = await response.result.apply(auth, pool);
        return res.status(result.status).json(result.body);
      }
      if (response.result instanceof AccountDeactivated) {
        const result = await response.result.apply(auth);
        return res.status(result.status).json(result.body);
      }
      if (response.result instanceof AccountCreated) {
        const result = await response.result.confirm(auth, pool);
        return res.status(result.status).json(result.body);
      }
      if (response.result instanceof InvitationIssued) return response.result.send(res, auth);
      if (response.result instanceof ReportingResponse) return response.result.send(res);
      if (response.result instanceof EventResponse) return res.status(response.result.status).json(response.result.body);
      return res.status(req.method === 'POST' && ['season_create', 'category_create', 'player_create', 'training_create', 'scoring_rule',
        'evaluation_create', 'plan_create', 'periodic_evaluation_create'].includes(operation ?? '') ? 201 : 200).json(response.result);
    } catch (error) {
      if (error instanceof EventResponse) return res.status(error.status).json(error.body);
      if (error instanceof RepositoryError) return res.status(error.status).json({ error: error.message });
      if (error instanceof WorkSessionError) return res.status(error.status).json({ error: error.code });
      if (error && typeof error === 'object' && 'code' in error) {
        if (error.code === '23514') return res.status(409).json({
          error: error instanceof Error && ['LAST_SCHOOL_ADMINISTRATOR', 'LAST_GLOBAL_ADMINISTRATOR', 'SCHOOL_MEMBERSHIP_INACTIVE', 'INVITATION_CLOSED',
            'ACTIVATION_REQUIRES_ADMIN_GUARD', 'TRAINING_HAS_PROTECTED_RECORDS', 'ROSTER_HAS_PLAYER_RECORDS', 'CANCELLED_TRAINING'].includes(error.message) ? error.message : 'INVALID_RESOURCE_STATE',
        });
        if (error.code === 'P0002' && error instanceof Error &&
          ['INVITATION_NOT_FOUND', 'SYSTEM_USER_NOT_FOUND', 'SCHOOL_MEMBER_NOT_FOUND', 'CATEGORY_NOT_FOUND', 'PLAYER_NOT_FOUND'].includes(error.message)) {
          return res.status(404).json({ error: error.message });
        }
        if (error.code === '22023' && error instanceof Error && error.message === 'INVALID_MEMBERSHIP_CHANGE') {
          return res.status(400).json({ error: error.message });
        }
        if (error.code === 'P0001' && error instanceof Error && error.message === 'INVITATION_RATE_LIMIT') {
          return res.status(429).json({ error: error.message });
        }
        if (error.code === '23505') return res.status(409).json({ error: 'DUPLICATE_RESOURCE' });
        if (error.code === '23503') return res.status(409).json({ error: 'INVALID_RESOURCE_LINK' });
        if (error.code === '42501') return res.status(403).json({
          error: error instanceof Error && ['EXCUSED_CLASSIFICATION_FORBIDDEN', 'MEMBERSHIP_REAUTH_REQUIRED'].includes(error.message)
            ? error.message : 'CONTEXT_NOT_AVAILABLE',
        });
        if (error.code === '40001' || error.code === '40P01') return res.status(409).json({
          error: error instanceof Error && ['STALE_CONTEXT', 'ROSTER_CHANGED'].includes(error.message) ? error.message : 'CONCURRENT_CHANGE',
        });
      }
      return res.status(500).json({ error: 'BUSINESS_OPERATION_UNAVAILABLE' });
    }
  };

  const getSchool = endpoint(async (db, scope, req) => {
    if (req.params.id && req.params.id !== scope.school_id) throw new WorkSessionError(404, 'SCHOOL_NOT_FOUND');
    const school = scope.school_id && await new PostgresRepository({ transactionClient: db }).getSchoolById(scope.school_id);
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
      if (value !== undefined && (typeof value !== 'string' ||
          ((field === 'name' || field === 'short_name') && !value.trim()))) {
        throw new WorkSessionError(400, 'INVALID_SCHOOL_PROFILE');
      }
      return typeof value === 'string' ? value.trim() : null;
    });
    const sql = fields.map((field, index) => `${field} = coalesce($${index + 2}, ${field})`).join(', ');
    await db.query(`UPDATE public.schools SET ${sql} WHERE id = $1`, [scope.school_id, ...values]);
    const school = scope.school_id && await new PostgresRepository({ transactionClient: db }).getSchoolById(scope.school_id);
    if (!school) throw new WorkSessionError(403, 'CONTEXT_NOT_AVAILABLE');
    return { school };
  }, 'school_profile'));

  router.get('/seasons', endpoint(async (db, scope) => {
    if (!scope.school_id) throw new WorkSessionError(403, 'CONTEXT_NOT_AVAILABLE');
    if (scope.effective_role === 'PARENT') {
      const { repo, school } = await parentContext(db, scope);
      return { seasons: (await repo.listSeasons(school)).map(({ id, school_id, name, start_date, end_date, is_current, active }) =>
        ({ id, school_id, name, start_date, end_date, is_current, active })) };
    }
    return { seasons: await new PostgresRepository({ transactionClient: db }).listSeasons(scope.school_id) };
  }));

  const getCategories = endpoint(async (db, scope, req) => {
    if (!scope.school_id || scope.effective_role === 'PARENT') throw new WorkSessionError(403, 'CONTEXT_NOT_AVAILABLE');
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
  registerMasterDataRoutes(router, endpoint);
  registerMembershipRoutes(router, endpoint);
  registerSystemAdministration(router, endpoint, auth);
  registerInvitationRoutes(router, endpoint, pool, auth, distributedLimits);
  registerMatchBusinessRoutes(router, endpoint);
  registerReportingBusinessRoutes(router, endpoint);
  registerParentRoutes(router, endpoint);
  registerTrainingBusinessRoutes(router, endpoint);
  registerEvaluationBusinessRoutes(router, endpoint);
  return router;
}
