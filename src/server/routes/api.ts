import { changesExcuse } from '../discipline-authorization.ts';
import {
  publicChild as publicChildProfile, publicChildPlayer, publicParentAttendance, publicParentEvaluation, publicParentMatch, publicParentPlan,
} from './business-parent.ts';
import { isValidProgress, parseRemarkTags } from '../evaluation-input.ts';
import { percentage } from '../../shared/analytics-format.ts';
import { confirmTrainingRoster, trainingRosterDetails } from '../training-roster.ts';
import type { TrainingSession, AttendanceRosterItem } from '../../shared/types.ts';
import { attendanceCoverageForRecords } from '../training-attendance-coverage.ts';
import { advancedDashboard, dashboardCoach } from '../dashboard.ts';
import { buildParentReport, listReportChildren, parentReportScope } from '../parent-reports.ts';
import { buildGeneratedReport, generatedReportCsv, parseReportConfiguration, reportMetadata } from '../report-generator.ts';
import { buildReportDocument, reportCsv } from '../reports.ts';
import { abilityMean, assessmentKinds, evaluationFrequencies, type AssessmentPeriod } from '../../shared/periodic-evaluation.ts';
import { assessmentWorkspace, playerInAssessmentPeriod, trainingRatingSuggestions } from '../periodic-evaluation.ts';
import { readAbilityRatings, semesterKinds, semesterOnDate } from '../../shared/semester.ts';
import { playerSemesterProgress, trainingEvaluationEditor, trainingPresence } from '../semester.ts';
import { abilityFields, computeSportsScores as computeEvaluationScores, disciplineStatuses, excusedAbsenceReasons, isSportsRating as isValidRating, scoringEventTypes, type ScoringRuleVersion } from '../../shared/scoring.ts';
import { getScoringEvent, playerScoring, rulesForEvent } from '../scoring.ts';
import { validRoster, type TournamentMember, type TournamentTeam, competitionTypes, tournamentStages, tournamentStatuses, type MatchEventFields, type Tournament } from '../../shared/match-events.ts';
import { RepositoryError } from '../db/repository.ts';
import { Router, type NextFunction, type Request, type Response } from 'express';
import {
  AbsenceReason,
  AttendanceStatus,
  CoachAssignmentRole,
  DevelopmentFocus,
  DevelopmentPlanStatus,
  DominantFoot,
  EVALUATION_REMARK_CATALOG,
  EvaluationRemarkCode,
  MatchStatus,
  PlayerGender,
  PlayerPosition,
  PlayerStatus,
  ReportType,
  TrainingFocus,
  TrainingStatus,
  UserRole,
} from '../../shared/types.ts';
import { validTrainingMetadata, computeTrainingsSummary, getTodayInZagreb } from '../../shared/training-dates.ts';
import type {
  AcademyRepository,
  UpsertAttendanceEntry,
  UpsertMatchAppearanceEntry,
} from '../db/repository.ts';
import {
  assertCoachCategoryAccess,
  assertParentLinkedToPlayer,
  assertResourceBelongsToTenant,
  requireAuth,
  requireRole,
  resolveScopedSchoolId,
  type AuthenticatedRequest,
} from '../middleware/security.ts';
import { hashPassword, signSessionToken, verifyPassword } from '../security/auth.ts';
import type { SupabaseAuthProvider } from '../security/supabase-auth.ts';

const VALID_ROLES = new Set<string>(Object.values(UserRole));
const VALID_STATUSES = new Set<string>(Object.values(PlayerStatus));
const VALID_FEET = new Set<string>(Object.values(DominantFoot));
const VALID_POSITIONS = new Set<string>(Object.values(PlayerPosition));
const VALID_GENDERS = new Set<string>(Object.values(PlayerGender));
const VALID_TRAINING_STATUSES = new Set<string>(Object.values(TrainingStatus));
const VALID_TRAINING_FOCUSES = new Set<string>(Object.values(TrainingFocus));
const VALID_ATTENDANCE_STATUSES = new Set<string>(Object.values(AttendanceStatus));
const VALID_ABSENCE_REASONS = new Set<string>(Object.values(AbsenceReason));
const VALID_DEV_FOCUSES = new Set<string>(Object.values(DevelopmentFocus));
const VALID_DEV_STATUSES = new Set<string>(Object.values(DevelopmentPlanStatus));
const VALID_MATCH_STATUSES = new Set<string>(Object.values(MatchStatus));
const VALID_REPORT_TYPES = new Set<string>(Object.values(ReportType));

function scoringToday() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Zagreb', dateStyle: 'short' }).format(new Date());
}

function isCalendarDate(value: unknown): value is string {
  if (!isValidDateString(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function matchEventFields(body: Record<string, unknown>, existing?: MatchEventFields): MatchEventFields {
  const fields: MatchEventFields = {};
  const tournamentId = existing ? existing.tournament_id : body.tournament_id;
  if (tournamentId != null && !isNonEmptyString(tournamentId)) throw new RepositoryError(400, 'Invalid tournament');
  if (!existing && tournamentId) fields.tournament_id = tournamentId;
  if (body.competition_type !== undefined) {
    const value = competitionTypes.find((type) => type === body.competition_type);
    if ((body.competition_type !== null && !value) || (value && tournamentId)) {
      throw new RepositoryError(400, 'Invalid competition type');
    }
    fields.competition_type = value ?? null;
  }
  if (body.stage !== undefined || (tournamentId && !existing?.stage)) {
    const stage = tournamentStages.find((value) => value === body.stage);
    if (!stage || !tournamentId) throw new RepositoryError(400, 'Invalid tournament stage');
    fields.stage = stage;
  }
  if (body.duration_minutes !== undefined) {
    const value = body.duration_minutes;
    if (value !== null && (!isNonNegativeInt(value) || value < 1 || value > 32767)) {
      throw new RepositoryError(400, 'Invalid match duration');
    }
    fields.duration_minutes = value;
  }
  if (body.penalties_for !== undefined || body.penalties_against !== undefined) {
    if (body.penalties_for === null && body.penalties_against === null) {
      fields.penalties_for = fields.penalties_against = null;
    } else {
      const { penalties_for, penalties_against, goals_for, goals_against } = body;
      if (!tournamentId || !isNonNegativeInt(penalties_for) || !isNonNegativeInt(penalties_against) ||
        penalties_for > 32767 || penalties_against > 32767 || penalties_for === penalties_against ||
        !isNonNegativeInt(goals_for) || goals_for !== goals_against) {
        throw new RepositoryError(400, 'Penalties require a tied score and a decisive shootout');
      }
      fields.penalties_for = penalties_for;
      fields.penalties_against = penalties_against;
    }
  }
  return fields;
}

function asyncHandler<Req extends Request = Request>(
  fn: (req: Req, res: Response, next: NextFunction) => Promise<unknown>
) {
  return (req: Req, res: Response, next: NextFunction) => {
    void fn(req, res, next).catch(next);
  };
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

const LOGO_DATA_URL_REGEX = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_LOGO_BYTES = 1_200_000;

function isValidDateString(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function isValidTimeString(value: unknown): value is string {
  return typeof value === 'string' && /^\d{2}:\d{2}$/.test(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function createApiRouter(
  repo: AcademyRepository,
  supabaseAuth?: SupabaseAuthProvider
): Router {
  const router = Router();
  const auth = requireAuth(repo, supabaseAuth);
  const legacyReportingRoute: ReportingRegistrar = (method, path, handler) => {
    const guards = typeof path === 'string' && path.startsWith('/dashboard') ? [] :
      [requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH, UserRole.ASSISTANT_COACH)];
    router[method](path, auth, ...guards, asyncHandler<AuthenticatedRequest>((req, res) => handler(req, res, repo)));
  };
  const legacyEventRoute: EventRegistrar = (method, path, handler) => {
    const roles = method === 'get' && !path.startsWith('/scoring/events') ? []
      : [UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH,
         ...(eventStaffWrite(path) ? [UserRole.ASSISTANT_COACH] : [])];
    router[method](path, auth, ...roles.length ? [requireRole(...roles)] : [],
      asyncHandler<AuthenticatedRequest>((req,res) => handler(req,res,repo)));
  };

  // ---------------------------------------------------------------------------
  // 1. AUTHENTICATION
  // ---------------------------------------------------------------------------
  router.post(
    '/auth/login',
    asyncHandler(async (req, res: Response) => {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!email || !password) {
        return res.status(400).json({ error: 'Email and password are required' });
      }

      if (supabaseAuth?.isEnabled()) {
        const sbSignIn = await supabaseAuth.signInWithPassword(email, password);
        if (!sbSignIn) {
          return res.status(401).json({ error: 'Invalid email or password' });
        }

        let user = await repo.findUserByAuthUserId(sbSignIn.authUserId);
        if (!user && sbSignIn.email) {
          const matchedByEmail = await repo.findUserByEmail(sbSignIn.email);
          if (matchedByEmail) {
            if (matchedByEmail.auth_user_id && matchedByEmail.auth_user_id !== sbSignIn.authUserId) {
              return res.status(401).json({ error: 'Invalid email or password' });
            }
            if (!matchedByEmail.auth_user_id) {
              await repo.linkAuthUserId(matchedByEmail.id, sbSignIn.authUserId);
            }
            user = { ...matchedByEmail, auth_user_id: sbSignIn.authUserId };
          }
        }

        if (!user) {
          return res.status(401).json({ error: 'Invalid email or password' });
        }
        if (!user.active) {
          return res.status(403).json({ error: 'User account is deactivated' });
        }

        if (await repo.requiresPasswordChange?.(user.id)) {
          return res.status(403).json({ error: 'PASSWORD_CHANGE_REQUIRED' });
        }

        const school = await repo.getSchoolById(user.school_id);
        if (!school) {
          return res.status(403).json({ error: 'Associated school was not found' });
        }
        if (user.role !== UserRole.SUPERADMIN && !school.active) {
          return res.status(403).json({ error: 'Your football school is currently deactivated' });
        }

        return res.json({
          token: sbSignIn.accessToken,
          user: await repo.toPublicUser(user),
          school,
        });
      }

      const user = await repo.findUserByEmail(email);
      if (!user || !verifyPassword(password, user.password_hash)) {
        return res.status(401).json({ error: 'Invalid email or password' });
      }

      if (!user.active) {
        return res.status(403).json({ error: 'User account is deactivated' });
      }

      if (await repo.requiresPasswordChange?.(user.id)) {
        return res.status(403).json({ error: 'PASSWORD_CHANGE_REQUIRED' });
      }

      const school = await repo.getSchoolById(user.school_id);
      if (!school) {
        return res.status(403).json({ error: 'Associated school was not found' });
      }

      if (user.role !== UserRole.SUPERADMIN && !school.active) {
        return res.status(403).json({ error: 'Your football school is currently deactivated' });
      }

      const { token } = signSessionToken({
        userId: user.id,
        schoolId: user.school_id,
        role: user.role,
      });

      return res.json({
        token,
        user: await repo.toPublicUser(user),
        school,
      });
    })
  );

  router.post(
    '/auth/logout',
    auth,
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      if (req.auth?.tokenJti) {
        await repo.revokeToken(req.auth.tokenJti);
      }
      return res.json({ success: true });
    })
  );

  router.get(
    '/auth/me',
    auth,
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const user = req.auth!.user;
      const school = await repo.getSchoolById(user.school_id);
      return res.json({
        user: await repo.toPublicUser(user),
        school,
      });
    })
  );

  // ---------------------------------------------------------------------------
  // 2. DASHBOARD SUMMARY (ROLE-BASED)
  // ---------------------------------------------------------------------------
  router.use('/dashboard', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  registerReportingHandlers(legacyReportingRoute, 'dashboard');

  // ---------------------------------------------------------------------------
  // 3. SCHOOLS (SUPERADMIN PLATFORM + SCHOOL_ADMIN OWN SCHOOL)
  // ---------------------------------------------------------------------------
  router.get(
    '/schools',
    auth,
    requireRole(UserRole.SUPERADMIN),
    asyncHandler<AuthenticatedRequest>(async (_req, res: Response) => {
      const schools = await repo.listSchoolsWithCounts();
      return res.json({ schools });
    })
  );

  router.post(
    '/schools',
    auth,
    requireRole(UserRole.SUPERADMIN),
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const { name, short_name, address, city, country, contact_email, phone, initial_admin } = req.body ?? {};
      if (!isNonEmptyString(name) || !isNonEmptyString(short_name)) {
        return res.status(400).json({ error: 'School name and short_name are required' });
      }

      const initialAdminInput =
        initial_admin &&
        isNonEmptyString(initial_admin.email) &&
        isNonEmptyString(initial_admin.password) &&
        isNonEmptyString(initial_admin.first_name) &&
        isNonEmptyString(initial_admin.last_name)
          ? {
              first_name: initial_admin.first_name.trim(),
              last_name: initial_admin.last_name.trim(),
              email: initial_admin.email.trim().toLowerCase(),
              password_hash: hashPassword(initial_admin.password),
              raw_password: initial_admin.password as string,
            }
          : undefined;

      let provisionedAuthUserId: string | null = null;
      if (initialAdminInput && supabaseAuth?.canProvisionUsers()) {
        const existingAdmin = await repo.findUserByEmail(initialAdminInput.email);
        if (existingAdmin) {
          return res.status(409).json({ error: 'Admin email already exists' });
        }
        const createdAuth = await supabaseAuth.createAuthUser({
          email: initialAdminInput.email,
          password: initialAdminInput.raw_password,
          firstName: initialAdminInput.first_name,
          lastName: initialAdminInput.last_name,
          schoolId: 'pending',
          role: UserRole.SCHOOL_ADMIN,
          active: true,
        });
        provisionedAuthUserId = createdAuth.authUserId;
      }

      try {
        const result = await repo.createSchoolWithDefaults({
          name: name.trim(),
          short_name: short_name.trim(),
          address: typeof address === 'string' ? address.trim() : '',
          city: typeof city === 'string' ? city.trim() : '',
          country: typeof country === 'string' ? country.trim() : '',
          contact_email: typeof contact_email === 'string' ? contact_email.trim() : '',
          phone: typeof phone === 'string' ? phone.trim() : '',
          initial_admin: initialAdminInput
            ? {
                auth_user_id: provisionedAuthUserId,
                first_name: initialAdminInput.first_name,
                last_name: initialAdminInput.last_name,
                email: initialAdminInput.email,
                password_hash: initialAdminInput.password_hash,
              }
            : undefined,
        });

        if (provisionedAuthUserId && supabaseAuth?.canProvisionUsers()) {
          await supabaseAuth
            .updateAuthUser(provisionedAuthUserId, { schoolId: result.school.id })
            .catch(() => {});
        }

        return res.status(201).json(result);
      } catch (err) {
        if (provisionedAuthUserId && supabaseAuth?.canProvisionUsers()) {
          await supabaseAuth.deleteAuthUser(provisionedAuthUserId).catch(() => {});
        }
        throw err;
      }
    })
  );

  router.patch(
    '/schools/:id/status',
    auth,
    requireRole(UserRole.SUPERADMIN),
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const existing = await repo.getSchoolById(req.params.id);
      if (!existing) {
        return res.status(404).json({ error: 'School not found' });
      }
      if (typeof req.body?.active !== 'boolean') {
        return res.status(400).json({ error: 'active boolean is required' });
      }
      const school = await repo.updateSchoolStatus(existing.id, req.body.active);
      return res.json({ school });
    })
  );

  router.get(
    '/schools/current',
    auth,
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const requestedSchoolId = typeof req.query.schoolId === 'string' ? req.query.schoolId : undefined;
      const scopedSchoolId = await resolveScopedSchoolId(req, res, repo, requestedSchoolId);
      if (!scopedSchoolId) return;

      const school = await repo.getSchoolById(scopedSchoolId);
      if (!school) {
        return res.status(404).json({ error: 'School not found' });
      }
      return res.json({ school });
    })
  );

  router.get(
    '/schools/:id',
    auth,
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const school = await repo.getSchoolById(req.params.id);
      if (!school) {
        return res.status(404).json({ error: 'School not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, school.id)) return;
      return res.json({ school });
    })
  );

  router.patch(
    '/schools/:id',
    auth,
    requireRole(UserRole.SCHOOL_ADMIN, UserRole.SUPERADMIN),
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const existing = await repo.getSchoolById(req.params.id);
      if (!existing) {
        return res.status(404).json({ error: 'School not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, existing.id)) return;

      const { name, short_name, address, city, country, contact_email, phone } = req.body ?? {};
      if (name !== undefined && !isNonEmptyString(name)) {
        return res.status(400).json({ error: 'School name cannot be empty' });
      }
      if (short_name !== undefined && !isNonEmptyString(short_name)) {
        return res.status(400).json({ error: 'Short name cannot be empty' });
      }

      const school = await repo.updateSchoolProfile(existing.id, {
        name: isNonEmptyString(name) ? name.trim() : undefined,
        short_name: isNonEmptyString(short_name) ? short_name.trim() : undefined,
        address: typeof address === 'string' ? address.trim() : undefined,
        city: typeof city === 'string' ? city.trim() : undefined,
        country: typeof country === 'string' ? country.trim() : undefined,
        contact_email: typeof contact_email === 'string' ? contact_email.trim() : undefined,
        phone: typeof phone === 'string' ? phone.trim() : undefined,
      });

      return res.json({ school });
    })
  );

  router.post(
    '/schools/:id/logo',
    auth,
    requireRole(UserRole.SCHOOL_ADMIN, UserRole.SUPERADMIN),
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const existing = await repo.getSchoolById(req.params.id);
      if (!existing) {
        return res.status(404).json({ error: 'School not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, existing.id)) return;

      const { logo } = req.body ?? {};
      if (logo === null) {
        const school = await repo.updateSchoolLogo(existing.id, null);
        return res.json({ school });
      }

      if (typeof logo !== 'string' || !LOGO_DATA_URL_REGEX.test(logo)) {
        return res.status(400).json({
          error: 'Invalid logo format. Allowed formats: PNG, JPEG, or WebP base64 image.',
        });
      }

      if (logo.length > MAX_LOGO_BYTES) {
        return res.status(400).json({ error: 'Logo image exceeds maximum allowed size (1MB)' });
      }

      const school = await repo.updateSchoolLogo(existing.id, logo);
      return res.json({ school });
    })
  );

  // ---------------------------------------------------------------------------
  // 4. USERS & MULTI-CATEGORY COACH ASSIGNMENTS
  // ---------------------------------------------------------------------------
  router.get(
    '/users',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN),
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const caller = req.auth!.user;
      const requestedSchoolId = typeof req.query.schoolId === 'string' ? req.query.schoolId : undefined;

      if (caller.role === UserRole.SUPERADMIN && !requestedSchoolId) {
        const users = await repo.listUsers();
        return res.json({ users });
      }

      const scopedSchoolId = await resolveScopedSchoolId(req, res, repo, requestedSchoolId);
      if (!scopedSchoolId) return;

      const users = await repo.listUsers(scopedSchoolId);
      return res.json({ users });
    })
  );

  router.post(
    '/users',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN),
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const caller = req.auth!.user;
      const {
        first_name,
        last_name,
        email,
        password,
        role,
        school_id,
        active,
        category_assignments,
        linked_player_ids,
      } = req.body ?? {};

      if (!isNonEmptyString(first_name) || !isNonEmptyString(last_name) || !isNonEmptyString(email)) {
        return res.status(400).json({ error: 'first_name, last_name, and email are required' });
      }
      if (typeof password !== 'string' || password.length < 8) {
        return res.status(400).json({ error: 'Password must be at least 8 characters long' });
      }
      if (!VALID_ROLES.has(role)) {
        return res.status(400).json({ error: 'Invalid user role' });
      }

      if (caller.role !== UserRole.SUPERADMIN && role === UserRole.SUPERADMIN) {
        return res.status(403).json({ error: 'Forbidden: Only SUPERADMIN can assign SUPERADMIN role' });
      }

      const targetSchoolId = await resolveScopedSchoolId(req, res, repo, school_id);
      if (!targetSchoolId) return;

      const parsedLinkedPlayerIds = Array.isArray(linked_player_ids)
        ? linked_player_ids.filter((id): id is string => typeof id === 'string')
        : undefined;

      const parsedAssignments = Array.isArray(category_assignments)
        ? category_assignments
            .filter((item): item is { category_id: string; assignment_role?: unknown } =>
              Boolean(item && typeof item.category_id === 'string')
            )
            .map((item) => ({
              category_id: item.category_id,
              assignment_role:
                item.assignment_role === CoachAssignmentRole.HEAD_COACH
                  ? CoachAssignmentRole.HEAD_COACH
                  : CoachAssignmentRole.ASSISTANT_COACH,
            }))
        : undefined;

      const normalizedEmail = email.trim().toLowerCase();
      const targetActive = typeof active === 'boolean' ? active : true;
      let provisionedAuthUserId: string | null = null;

      if (supabaseAuth?.canProvisionUsers()) {
        const existingUser = await repo.findUserByEmail(normalizedEmail);
        if (existingUser) {
          return res.status(409).json({ error: 'A user with this email already exists' });
        }
        const createdAuth = await supabaseAuth.createAuthUser({
          email: normalizedEmail,
          password,
          firstName: first_name.trim(),
          lastName: last_name.trim(),
          schoolId: targetSchoolId,
          role: role as UserRole,
          active: targetActive,
        });
        provisionedAuthUserId = createdAuth.authUserId;
      }

      try {
        const user = await repo.createUser({
          auth_user_id: provisionedAuthUserId,
          school_id: targetSchoolId,
          first_name: first_name.trim(),
          last_name: last_name.trim(),
          email: normalizedEmail,
          password_hash: hashPassword(password),
          role: role as UserRole,
          active: targetActive,
          category_assignments: parsedAssignments,
          linked_player_ids: parsedLinkedPlayerIds,
        });

        return res.status(201).json({ user });
      } catch (err) {
        if (provisionedAuthUserId && supabaseAuth?.canProvisionUsers()) {
          await supabaseAuth.deleteAuthUser(provisionedAuthUserId).catch(() => {});
        }
        throw err;
      }
    })
  );

  router.patch(
    '/users/:id',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN),
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const targetUser = await repo.findUserById(req.params.id);
      if (!targetUser) {
        return res.status(404).json({ error: 'User not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, targetUser.school_id)) return;

      const caller = req.auth!.user;
      if (caller.role !== UserRole.SUPERADMIN && targetUser.role === UserRole.SUPERADMIN) {
        return res.status(403).json({ error: 'Forbidden: Only SUPERADMIN can modify a SUPERADMIN account' });
      }

      const { first_name, last_name, email, role, active, password, category_assignments, linked_player_ids } =
        req.body ?? {};

      if (role !== undefined) {
        if (!VALID_ROLES.has(role)) {
          return res.status(400).json({ error: 'Invalid user role' });
        }
        if (caller.role !== UserRole.SUPERADMIN && role === UserRole.SUPERADMIN) {
          return res.status(403).json({ error: 'Forbidden: Cannot assign SUPERADMIN role' });
        }
      }

      if (active === false && targetUser.id === caller.id) {
        return res.status(400).json({ error: 'You cannot deactivate your own active account' });
      }

      let passwordHash: string | undefined;
      if (typeof password === 'string' && password.length > 0) {
        if (password.length < 8) {
          return res.status(400).json({ error: 'Password must be at least 8 characters long' });
        }
        passwordHash = hashPassword(password);
      }

      const parsedLinkedPlayerIds = Array.isArray(linked_player_ids)
        ? linked_player_ids.filter((id): id is string => typeof id === 'string')
        : undefined;

      const parsedAssignments = Array.isArray(category_assignments)
        ? category_assignments
            .filter((item): item is { category_id: string; assignment_role?: unknown } =>
              Boolean(item && typeof item.category_id === 'string')
            )
            .map((item) => ({
              category_id: item.category_id,
              assignment_role:
                item.assignment_role === CoachAssignmentRole.HEAD_COACH
                  ? CoachAssignmentRole.HEAD_COACH
                  : CoachAssignmentRole.ASSISTANT_COACH,
            }))
        : undefined;

      const user = await repo.updateUser(targetUser.id, {
        first_name: isNonEmptyString(first_name) ? first_name.trim() : undefined,
        last_name: isNonEmptyString(last_name) ? last_name.trim() : undefined,
        email: isNonEmptyString(email) ? email.trim().toLowerCase() : undefined,
        role: role !== undefined ? (role as UserRole) : undefined,
        active: typeof active === 'boolean' ? active : undefined,
        password_hash: passwordHash,
        category_assignments: parsedAssignments,
        linked_player_ids: parsedLinkedPlayerIds,
      });

      if (user && targetUser.auth_user_id && supabaseAuth?.canProvisionUsers()) {
        await supabaseAuth.updateAuthUser(targetUser.auth_user_id, {
          email: isNonEmptyString(email) ? email.trim().toLowerCase() : undefined,
          password: typeof password === 'string' && password.length > 0 ? password : undefined,
          active: typeof active === 'boolean' ? active : undefined,
          role: role !== undefined ? (role as UserRole) : undefined,
          firstName: isNonEmptyString(first_name) ? first_name.trim() : undefined,
          lastName: isNonEmptyString(last_name) ? last_name.trim() : undefined,
        });
      }

      return res.json({ user });
    })
  );

  // ---------------------------------------------------------------------------
  // 5. SEASONS
  // ---------------------------------------------------------------------------
  router.get(
    '/seasons',
    auth,
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const requestedSchoolId = typeof req.query.schoolId === 'string' ? req.query.schoolId : undefined;
      const scopedSchoolId = await resolveScopedSchoolId(req, res, repo, requestedSchoolId);
      if (!scopedSchoolId) return;

      const seasons = await repo.listSeasons(scopedSchoolId);
      return res.json({ seasons });
    })
  );

  router.post(
    '/seasons',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN),
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const { name, start_date, end_date, is_current, school_id } = req.body ?? {};
      const scopedSchoolId = await resolveScopedSchoolId(req, res, repo, school_id);
      if (!scopedSchoolId) return;

      if (!isNonEmptyString(name) || !isValidDateString(start_date) || !isValidDateString(end_date)) {
        return res.status(400).json({ error: 'Season name, start_date (YYYY-MM-DD), and end_date are required' });
      }

      if (await repo.findSeasonByName(scopedSchoolId, name)) {
        return res.status(409).json({ error: 'Season with this name already exists in the school' });
      }

      const season = await repo.createSeason({
        school_id: scopedSchoolId,
        name: name.trim(),
        start_date,
        end_date,
        is_current: Boolean(is_current),
      });
      return res.status(201).json({ season });
    })
  );

  router.patch(
    '/seasons/:id',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN),
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const existing = await repo.getSeasonById(req.params.id);
      if (!existing) {
        return res.status(404).json({ error: 'Season not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, existing.school_id)) return;

      const { name, is_current, active } = req.body ?? {};
      const season = await repo.updateSeason(existing.id, {
        name: isNonEmptyString(name) ? name.trim() : undefined,
        active: typeof active === 'boolean' ? active : undefined,
        is_current: typeof is_current === 'boolean' ? is_current : undefined,
      });
      return res.json({ season });
    })
  );

  // ---------------------------------------------------------------------------
  // 6. CATEGORIES
  // ---------------------------------------------------------------------------
  router.get(
    '/categories',
    auth,
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const caller = req.auth!.user;
      if (caller.role === UserRole.PARENT) {
        return res.status(403).json({ error: 'Forbidden: Parent portal is reserved for a future phase' });
      }

      const requestedSchoolId = typeof req.query.schoolId === 'string' ? req.query.schoolId : undefined;
      const scopedSchoolId = await resolveScopedSchoolId(req, res, repo, requestedSchoolId);
      if (!scopedSchoolId) return;

      const seasonId = typeof req.query.seasonId === 'string' ? req.query.seasonId : undefined;
      const isCoach = caller.role === UserRole.HEAD_COACH || caller.role === UserRole.ASSISTANT_COACH;
      const assignedCatIds = isCoach ? await repo.getAssignedCategoryIdsForCoach(caller.id, scopedSchoolId) : null;

      const categories = await repo.listCategories(scopedSchoolId, {
        seasonId,
        assignedCatIds,
      });

      return res.json({ categories });
    })
  );

  router.get(
    '/categories/:id',
    auth,
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const category = await repo.getCategoryById(req.params.id);
      if (!category) {
        return res.status(404).json({ error: 'Category not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, category.school_id)) return;
      if (!(await assertCoachCategoryAccess(repo, req, res, category.id))) return;

      const details = await repo.getCategoryDetailsById(category.id);
      return res.json({ category: details });
    })
  );

  router.post(
    '/categories',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN),
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const { name, age_group, season_id, active, head_coach_ids, head_coach_id, assistant_coach_ids, school_id } = req.body ?? {};
      const scopedSchoolId = await resolveScopedSchoolId(req, res, repo, school_id);
      if (!scopedSchoolId) return;

      if (!isNonEmptyString(name) || !isNonEmptyString(age_group) || !isNonEmptyString(season_id)) {
        return res.status(400).json({ error: 'Category name, age_group, and season_id are required' });
      }

      const season = await repo.getSeasonById(season_id);
      if (!season) {
        return res.status(404).json({ error: 'Season not found' });
      }
      if (season.school_id !== scopedSchoolId) {
        return res.status(403).json({ error: 'Forbidden: Season belongs to another school' });
      }

      const rawHeadIds = Array.isArray(head_coach_ids)
        ? head_coach_ids
        : head_coach_id
        ? [head_coach_id]
        : [];
      const headCoachIds = Array.from(new Set(rawHeadIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)));

      for (const hId of headCoachIds) {
        const hc = await repo.findUserById(hId);
        if (!hc || hc.school_id !== scopedSchoolId) {
          return res.status(403).json({ error: 'Forbidden: Head coach does not belong to this school' });
        }
      }

      const assistantIds: string[] = Array.isArray(assistant_coach_ids) ? assistant_coach_ids : [];
      for (const aId of assistantIds) {
        const ac = await repo.findUserById(aId);
        if (!ac || ac.school_id !== scopedSchoolId) {
          return res.status(403).json({ error: 'Forbidden: Assistant coach does not belong to this school' });
        }
      }

      const overlap = headCoachIds.filter((id) => assistantIds.includes(id));
      if (overlap.length > 0) {
        return res.status(400).json({
          error: 'A coach cannot be assigned as both head coach and assistant coach in the same category',
        });
      }

      const category = await repo.createCategory({
        school_id: scopedSchoolId,
        season_id: season.id,
        name: name.trim(),
        age_group: age_group.trim(),
        active: typeof active === 'boolean' ? active : true,
        head_coach_ids: headCoachIds,
        assistant_coach_ids: assistantIds,
      });

      return res.status(201).json({ category });
    })
  );

  router.patch(
    '/categories/:id',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN),
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const category = await repo.getCategoryById(req.params.id);
      if (!category) {
        return res.status(404).json({ error: 'Category not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, category.school_id)) return;

      const { name, age_group, season_id, active, head_coach_ids, head_coach_id, assistant_coach_ids } = req.body ?? {};

      let resolvedSeasonId: string | undefined;
      if (isNonEmptyString(season_id)) {
        const season = await repo.getSeasonById(season_id);
        if (!season || season.school_id !== category.school_id) {
          return res.status(403).json({ error: 'Forbidden: Season belongs to another school' });
        }
        resolvedSeasonId = season.id;
      }

      let resolvedHeads: string[] | undefined;
      let resolvedAssistants: string[] | undefined;
      if (head_coach_ids !== undefined || head_coach_id !== undefined || assistant_coach_ids !== undefined) {
        const rawHeadIds = head_coach_ids !== undefined
          ? (Array.isArray(head_coach_ids) ? head_coach_ids : [])
          : head_coach_id !== undefined
          ? (head_coach_id ? [head_coach_id] : [])
          : [];
        const headCoachIds = Array.from(new Set(rawHeadIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)));

        for (const hId of headCoachIds) {
          const hc = await repo.findUserById(hId);
          if (!hc || hc.school_id !== category.school_id) {
            return res.status(403).json({ error: 'Forbidden: Head coach does not belong to this school' });
          }
        }
        const assistantIds: string[] = Array.isArray(assistant_coach_ids) ? assistant_coach_ids : [];
        for (const aId of assistantIds) {
          const ac = await repo.findUserById(aId);
          if (!ac || ac.school_id !== category.school_id) {
            return res.status(403).json({ error: 'Forbidden: Assistant coach does not belong to this school' });
          }
        }
        const overlap = headCoachIds.filter((id) => assistantIds.includes(id));
        if (overlap.length > 0) {
          return res.status(400).json({
            error: 'A coach cannot be assigned as both head coach and assistant coach in the same category',
          });
        }
        resolvedHeads = headCoachIds;
        resolvedAssistants = assistantIds;
      }

      const updated = await repo.updateCategory(category.id, {
        name: isNonEmptyString(name) ? name.trim() : undefined,
        age_group: isNonEmptyString(age_group) ? age_group.trim() : undefined,
        active: typeof active === 'boolean' ? active : undefined,
        season_id: resolvedSeasonId,
        head_coach_ids: resolvedHeads,
        assistant_coach_ids: resolvedAssistants,
      });

      return res.json({ category: updated });
    })
  );

  // ---------------------------------------------------------------------------
  // 7. PLAYERS & CATEGORY HISTORY
  // ---------------------------------------------------------------------------
  router.get(
    '/players',
    auth,
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const caller = req.auth!.user;
      if (caller.role === UserRole.PARENT) {
        return res.status(403).json({ error: 'Forbidden: Parent portal is reserved for a future phase' });
      }

      const requestedSchoolId = typeof req.query.schoolId === 'string' ? req.query.schoolId : undefined;
      const scopedSchoolId = await resolveScopedSchoolId(req, res, repo, requestedSchoolId);
      if (!scopedSchoolId) return;

      const categoryIdFilter = typeof req.query.categoryId === 'string' ? req.query.categoryId : undefined;
      const seasonIdFilter = typeof req.query.seasonId === 'string' ? req.query.seasonId : undefined;
      const statusFilter = typeof req.query.status === 'string' ? req.query.status : undefined;

      const isCoach = caller.role === UserRole.HEAD_COACH || caller.role === UserRole.ASSISTANT_COACH;
      const assignedCatIds = isCoach ? await repo.getAssignedCategoryIdsForCoach(caller.id, scopedSchoolId) : null;

      if (categoryIdFilter) {
        const cat = await repo.getCategoryById(categoryIdFilter);
        if (!cat || cat.school_id !== scopedSchoolId) {
          return res.status(403).json({ error: 'Forbidden: Category belongs to another school or does not exist' });
        }
        if (assignedCatIds && !assignedCatIds.has(categoryIdFilter)) {
          return res.status(403).json({ error: 'Forbidden: Coach is not assigned to this category' });
        }
      }

      const players = await repo.listPlayers(scopedSchoolId, {
        assignedCatIds,
        categoryId: categoryIdFilter,
        seasonId: seasonIdFilter,
        status: statusFilter,
      });

      return res.json({ players });
    })
  );

  router.get(
    '/players/:id',
    auth,
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const player = await repo.getPlayerById(req.params.id);
      if (!player) {
        return res.status(404).json({ error: 'Player not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, player.school_id)) return;
      if (req.auth!.user.role === UserRole.PARENT) {
        if (!(await assertParentLinkedToPlayer(repo, req, res, player.id))) return;
        const detailed = (await repo.getPlayerDetailsById(player.id))!;
        return res.json({ player: { ...publicChildPlayer(detailed), notes: '' } });
      }
      if (!(await assertCoachCategoryAccess(repo, req, res, player.category_id))) return;

      const detailed = await repo.getPlayerDetailsById(player.id);
      return res.json({ player: detailed });
    })
  );

  router.post(
    '/players',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH),
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const {
        first_name,
        last_name,
        date_of_birth,
        gender,
        category_id,
        position,
        dominant_foot,
        joined_date,
        status,
        notes,
        school_id,
      } = req.body ?? {};

      const scopedSchoolId = await resolveScopedSchoolId(req, res, repo, school_id);
      if (!scopedSchoolId) return;

      if (
        !isNonEmptyString(first_name) ||
        !isNonEmptyString(last_name) ||
        !isValidDateString(date_of_birth) ||
        !isNonEmptyString(category_id) ||
        !isValidDateString(joined_date)
      ) {
        return res.status(400).json({
          error: 'first_name, last_name, date_of_birth, category_id, and joined_date are required',
        });
      }

      if (!VALID_POSITIONS.has(position) || !VALID_FEET.has(dominant_foot) || !VALID_STATUSES.has(status)) {
        return res.status(400).json({ error: 'Invalid position, dominant_foot, or status' });
      }

      const resolvedGender = VALID_GENDERS.has(gender) ? (gender as PlayerGender) : PlayerGender.M;

      const category = await repo.getCategoryById(category_id);
      if (!category) {
        return res.status(404).json({ error: 'Category not found' });
      }
      if (category.school_id !== scopedSchoolId) {
        return res.status(403).json({ error: 'Forbidden: Category belongs to another school' });
      }

      if (req.auth!.user.role === UserRole.HEAD_COACH) {
        if (!(await assertCoachCategoryAccess(repo, req, res, category.id))) return;
      }

      const player = await repo.createPlayer({
        school_id: scopedSchoolId,
        category_id: category.id,
        season_id: category.season_id,
        category_name: category.name,
        first_name: first_name.trim(),
        last_name: last_name.trim(),
        date_of_birth,
        gender: resolvedGender,
        position: position as PlayerPosition,
        dominant_foot: dominant_foot as DominantFoot,
        joined_date,
        status: status as PlayerStatus,
        notes: typeof notes === 'string' ? notes.trim() : '',
      });

      return res.status(201).json({ player });
    })
  );

  router.patch(
    '/players/:id',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH),
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const player = await repo.getPlayerById(req.params.id);
      if (!player) {
        return res.status(404).json({ error: 'Player not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, player.school_id)) return;
      if (!(await assertCoachCategoryAccess(repo, req, res, player.category_id))) return;

      const {
        first_name,
        last_name,
        date_of_birth,
        gender,
        position,
        dominant_foot,
        joined_date,
        status,
        notes,
      } = req.body ?? {};

      const updated = await repo.updatePlayer(player.id, {
        first_name: isNonEmptyString(first_name) ? first_name.trim() : undefined,
        last_name: isNonEmptyString(last_name) ? last_name.trim() : undefined,
        date_of_birth: isValidDateString(date_of_birth) ? date_of_birth : undefined,
        gender: VALID_GENDERS.has(gender) ? (gender as PlayerGender) : undefined,
        position: VALID_POSITIONS.has(position) ? (position as PlayerPosition) : undefined,
        dominant_foot: VALID_FEET.has(dominant_foot) ? (dominant_foot as DominantFoot) : undefined,
        joined_date: isValidDateString(joined_date) ? joined_date : undefined,
        status: VALID_STATUSES.has(status) ? (status as PlayerStatus) : undefined,
        notes: typeof notes === 'string' ? notes.trim() : undefined,
      });

      return res.json({ player: updated });
    })
  );

  router.post(
    '/players/:id/change-category',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH),
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const player = await repo.getPlayerById(req.params.id);
      if (!player) {
        return res.status(404).json({ error: 'Player not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, player.school_id)) return;
      if (!(await assertCoachCategoryAccess(repo, req, res, player.category_id))) return;

      const { new_category_id, effective_date, notes } = req.body ?? {};
      if (!isNonEmptyString(new_category_id)) {
        return res.status(400).json({ error: 'new_category_id is required' });
      }

      const targetCategory = await repo.getCategoryById(new_category_id);
      if (!targetCategory) {
        return res.status(404).json({ error: 'Target category not found' });
      }
      if (targetCategory.school_id !== player.school_id) {
        return res.status(403).json({ error: 'Forbidden: Target category belongs to another school' });
      }

      if (targetCategory.id === player.category_id) {
        return res.status(400).json({ error: 'Player is already assigned to this category' });
      }

      if (effective_date !== undefined && !isCalendarDate(effective_date)) {
        return res.status(400).json({ error: 'Invalid effective_date (expected YYYY-MM-DD)' });
      }
      const changeDate = effective_date ?? getTodayInZagreb();

      const updated = await repo.changePlayerCategory(player.id, {
        new_category_id: targetCategory.id,
        effective_date: changeDate,
        notes: isNonEmptyString(notes) ? notes.trim() : undefined,
      });

      return res.json({ player: updated });
    })
  );

  // ---------------------------------------------------------------------------
  // 8. TRAINING SESSIONS & ATTENDANCE (PHASE 2)
  // ---------------------------------------------------------------------------
  router.get(
    '/players/:id/attendance',
    auth,
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const player = await repo.getPlayerById(req.params.id);
      if (!player) {
        return res.status(404).json({ error: 'Player not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, player.school_id)) return;
      if (req.auth!.user.role === UserRole.PARENT) {
        if (!(await assertParentLinkedToPlayer(repo, req, res, player.id))) return;
      } else {
        if (!(await assertCoachCategoryAccess(repo, req, res, player.category_id))) return;
      }

      const seasonId = typeof req.query.seasonId === 'string' ? req.query.seasonId : undefined;
      const history = await repo.getPlayerAttendanceHistory(player.id, player.school_id, seasonId);

      const total = history.length;
      const present = history.filter((h) => h.status === AttendanceStatus.PRESENT).length;
      const late = history.filter((h) => h.status === AttendanceStatus.LATE).length;
      const absent = history.filter((h) => h.status === AttendanceStatus.ABSENT).length;
      const excused = history.filter((h) => h.status === AttendanceStatus.EXCUSED).length;
      const rate = percentage(present + late, total);
      const rated = history.filter((h) => h.training_rating !== null);
      const avg_training_rating =
        rated.length > 0
          ? Number((rated.reduce((s, h) => s + (h.training_rating ?? 0), 0) / rated.length).toFixed(2))
          : null;

      return res.json({
        history: req.auth!.user.role === UserRole.PARENT
          ? history.map(publicParentAttendance) : history,
        summary: { total, present, late, absent, excused, rate, avg_training_rating },
      });
    })
  );

  router.get(
    '/trainings',
    auth,
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const caller = req.auth!.user;
      if (caller.role === UserRole.PARENT) {
        return res.status(403).json({ error: 'Forbidden: Parent portal is reserved for a future phase' });
      }

      const requestedSchoolId = typeof req.query.schoolId === 'string' ? req.query.schoolId : undefined;
      const scopedSchoolId = await resolveScopedSchoolId(req, res, repo, requestedSchoolId);
      if (!scopedSchoolId) return;

      const categoryIdFilter =
        typeof req.query.categoryId === 'string' && req.query.categoryId.trim() && req.query.categoryId !== 'ALL'
          ? req.query.categoryId.trim()
          : undefined;
      const seasonIdFilter =
        typeof req.query.seasonId === 'string' && req.query.seasonId.trim() && req.query.seasonId !== 'ALL'
          ? req.query.seasonId.trim()
          : undefined;
      const statusFilter =
        typeof req.query.status === 'string' && req.query.status.trim() && req.query.status !== 'ALL'
          ? req.query.status.trim()
          : undefined;
      const focusAreaFilter =
        typeof req.query.focusArea === 'string' && req.query.focusArea.trim() && req.query.focusArea !== 'ALL'
          ? req.query.focusArea.trim()
          : undefined;
      const coachIdFilter =
        typeof req.query.coachId === 'string' && req.query.coachId.trim() && req.query.coachId !== 'ALL'
          ? req.query.coachId.trim()
          : undefined;
      const dateFromFilter =
        typeof req.query.dateFrom === 'string' && req.query.dateFrom.trim()
          ? req.query.dateFrom.trim()
          : undefined;
      const dateToFilter =
        typeof req.query.dateTo === 'string' && req.query.dateTo.trim()
          ? req.query.dateTo.trim()
          : undefined;
      const searchFilter =
        typeof req.query.search === 'string' && req.query.search.trim()
          ? req.query.search.trim().slice(0, 120)
          : undefined;
      const sortDirParam =
        typeof req.query.sortDir === 'string' && req.query.sortDir.trim()
          ? req.query.sortDir.trim().toLowerCase()
          : 'desc';

      if (sortDirParam !== 'asc' && sortDirParam !== 'desc') {
        return res.status(400).json({ error: 'Invalid sortDir (expected asc or desc)' });
      }
      if (statusFilter && !VALID_TRAINING_STATUSES.has(statusFilter)) {
        return res.status(400).json({ error: 'Invalid training status filter' });
      }
      if (focusAreaFilter && !VALID_TRAINING_FOCUSES.has(focusAreaFilter)) {
        return res.status(400).json({ error: 'Invalid focusArea filter' });
      }
      if (dateFromFilter && !isValidDateString(dateFromFilter)) {
        return res.status(400).json({ error: 'Invalid dateFrom format (expected YYYY-MM-DD)' });
      }
      if (dateToFilter && !isValidDateString(dateToFilter)) {
        return res.status(400).json({ error: 'Invalid dateTo format (expected YYYY-MM-DD)' });
      }

      const rawPage = typeof req.query.page === 'string' && req.query.page.trim() ? req.query.page.trim() : undefined;
      const rawPageSize =
        typeof req.query.pageSize === 'string' && req.query.pageSize.trim() ? req.query.pageSize.trim() : undefined;

      let page = 1;
      let pageSize: number | null = null;
      if (rawPage !== undefined) {
        const parsedPage = Number.parseInt(rawPage, 10);
        if (!Number.isFinite(parsedPage) || parsedPage < 1 || String(parsedPage) !== rawPage) {
          return res.status(400).json({ error: 'Invalid page parameter' });
        }
        page = parsedPage;
      }
      if (rawPageSize !== undefined) {
        const parsedSize = Number.parseInt(rawPageSize, 10);
        if (!Number.isFinite(parsedSize) || parsedSize < 1 || parsedSize > 100 || String(parsedSize) !== rawPageSize) {
          return res.status(400).json({ error: 'Invalid pageSize parameter (1-100)' });
        }
        pageSize = parsedSize;
      }

      const isCoach = caller.role === UserRole.HEAD_COACH || caller.role === UserRole.ASSISTANT_COACH;
      const assignedCatIds = isCoach ? await repo.getAssignedCategoryIdsForCoach(caller.id, scopedSchoolId) : null;

      if (categoryIdFilter) {
        const cat = await repo.getCategoryById(categoryIdFilter);
        if (!cat || cat.school_id !== scopedSchoolId) {
          return res.status(403).json({ error: 'Forbidden: Category belongs to another school or does not exist' });
        }
        if (assignedCatIds && !assignedCatIds.has(categoryIdFilter)) {
          return res.status(403).json({ error: 'Forbidden: Coach is not assigned to this category' });
        }
      }

      if (seasonIdFilter) {
        const season = await repo.getSeasonById(seasonIdFilter);
        if (season && season.school_id !== scopedSchoolId) {
          return res.status(403).json({ error: 'Forbidden: Season belongs to another school' });
        }
      }

      if (coachIdFilter) {
        const coach = await repo.findUserById(coachIdFilter);
        if (coach && coach.school_id !== scopedSchoolId) {
          return res.status(403).json({ error: 'Forbidden: Coach belongs to another school' });
        }
      }

      const [allMatchingTrainings, availableCoaches] = await Promise.all([
        repo.listTrainings(scopedSchoolId, {
          assignedCatIds,
          categoryId: categoryIdFilter,
          seasonId: seasonIdFilter,
          status: statusFilter,
          focusArea: focusAreaFilter,
          coachId: coachIdFilter,
          dateFrom: dateFromFilter,
          dateTo: dateToFilter,
          search: searchFilter,
          sortDir: sortDirParam,
        }),
        repo.listTrainingCoachOptions(scopedSchoolId, assignedCatIds),
      ]);

      const summary = computeTrainingsSummary(allMatchingTrainings);
      const total = allMatchingTrainings.length;

      let paginatedTrainings = allMatchingTrainings;
      let resolvedPageSize = total > 0 ? total : 20;
      let totalPages = total > 0 ? 1 : 0;

      if (pageSize !== null || rawPage !== undefined) {
        resolvedPageSize = pageSize ?? 20;
        totalPages = total === 0 ? 0 : Math.ceil(total / resolvedPageSize);
        const startIdx = (page - 1) * resolvedPageSize;
        paginatedTrainings = allMatchingTrainings.slice(startIdx, startIdx + resolvedPageSize);
      }

      return res.json({
        trainings: paginatedTrainings,
        total,
        page,
        page_size: resolvedPageSize,
        total_pages: totalPages,
        summary,
        available_coaches: availableCoaches,
      });
    })
  );

  router.get(
    '/trainings/:id',
    auth,
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const training = await repo.getTrainingById(req.params.id);
      if (!training) {
        return res.status(404).json({ error: 'Training session not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, training.school_id)) return;
      if (!(await assertCoachCategoryAccess(repo, req, res, training.category_id))) return;

      const details = await repo.getTrainingDetailsById(training.id);
      return res.json({ training: details });
    })
  );

  router.post(
    '/trainings',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH),
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const {
        category_id,
        title,
        session_date,
        start_time,
        end_time,
        location,
        focus_area,
        status,
        notes,
        school_id,
      } = req.body ?? {};

      const scopedSchoolId = await resolveScopedSchoolId(req, res, repo, school_id);
      if (!scopedSchoolId) return;

      if (!isNonEmptyString(category_id) || !isNonEmptyString(title) || !isCalendarDate(session_date)) {
        return res.status(400).json({ error: 'Invalid category, title or training date' });
      }

      const category = await repo.getCategoryById(category_id);
      if (!category) {
        return res.status(404).json({ error: 'Category not found' });
      }
      if (category.school_id !== scopedSchoolId) {
        return res.status(403).json({ error: 'Forbidden: Category belongs to another school' });
      }

      if (req.auth!.user.role === UserRole.HEAD_COACH) {
        if (!(await assertCoachCategoryAccess(repo, req, res, category.id))) return;
      }

      const resolvedStatus = status === undefined ? TrainingStatus.SCHEDULED : status;
      if (!VALID_TRAINING_STATUSES.has(resolvedStatus) ||
          !validTrainingMetadata({ session_date, status: resolvedStatus, start_time, end_time, focus_area })) {
        return res.status(400).json({ error: 'Invalid training status, times or focus' });
      }
      const training = await repo.createTraining({
        school_id: scopedSchoolId,
        category_id: category.id,
        season_id: category.season_id,
        coach_id: req.auth!.user.id,
        title: title.trim(),
        session_date,
        start_time,
        end_time,
        location: typeof location === 'string' ? location.trim() : '',
        focus_area,
        status: resolvedStatus,
        notes: typeof notes === 'string' ? notes.trim() : '',
      });

      return res.status(201).json({ training });
    })
  );

  router.patch(
    '/trainings/:id',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH),
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const training = await repo.getTrainingById(req.params.id);
      if (!training) {
        return res.status(404).json({ error: 'Training session not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, training.school_id)) return;
      if (!(await assertCoachCategoryAccess(repo, req, res, training.category_id))) return;

      const { title, session_date, start_time, end_time, location, focus_area, status, notes } = req.body ?? {};

      if ((status !== undefined && !VALID_TRAINING_STATUSES.has(status)) ||
          (session_date !== undefined && !isCalendarDate(session_date)) ||
          !validTrainingMetadata({ ...training, ...req.body })) {
        return res.status(400).json({ error: 'Invalid training date, status, times or focus' });
      }
      const updated = await repo.updateTraining(training.id, {
        title: isNonEmptyString(title) ? title.trim() : undefined,
        session_date: isValidDateString(session_date) ? session_date : undefined,
        start_time,
        end_time,
        location: typeof location === 'string' ? location.trim() : undefined,
        focus_area: VALID_TRAINING_FOCUSES.has(focus_area) ? (focus_area as TrainingFocus) : undefined,
        status: VALID_TRAINING_STATUSES.has(status) ? (status as TrainingStatus) : undefined,
        notes: typeof notes === 'string' ? notes.trim() : undefined,
      });

      return res.json({ training: updated });
    })
  );

  router.delete(
    '/trainings/:id',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH),
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const training = await repo.getTrainingById(req.params.id);
      if (!training) {
        return res.status(404).json({ error: 'Training session not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, training.school_id)) return;
      if (!(await assertCoachCategoryAccess(repo, req, res, training.category_id))) return;

      const evaluations = await repo.listEvaluations(training.school_id, {
        assignedCatIds: null, categoryId: training.category_id, seasonId: training.season_id,
      });
      if (evaluations.some((evaluation) => evaluation.training_id === training.id)) {
        return res.status(409).json({ error: 'A training with evaluations cannot be deleted' });
      }
      if ((await repo.listTrainingRosterRevisions(training)).length) return res.status(409).json({ error: 'A confirmed training cannot be deleted' });
      await repo.deleteTraining(training.id);
      return res.json({ success: true, id: training.id });
    })
  );

  const trainingRosterReaders = requireRole(UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH, UserRole.ASSISTANT_COACH);
  const trainingRosterWriters = requireRole(UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH);
  for (const [method, roles] of [['get', trainingRosterReaders], ['post', trainingRosterWriters]] as const) {
    router[method]('/trainings/:id/roster', auth, roles, asyncHandler<AuthenticatedRequest>(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const training = await repo.getTrainingById(req.params.id);
      if (!training) return res.sendStatus(404);
      if (!assertResourceBelongsToTenant(req, res, training.school_id)) return;
      if (!(await assertCoachCategoryAccess(repo, req, res, training.category_id))) return;
      const user = req.auth!.user;
      if (method === 'post') await confirmTrainingRoster(repo, training, user, req.body);
      return res.json(await trainingRosterDetails(repo, training, user));
    }));
  }

  async function attendanceCoverage(training: TrainingSession, roster: AttendanceRosterItem[]) {
    const [membership, discipline, revisions] = await Promise.all([
      repo.getTrainingAttendanceMembership(training),
      repo.listEventDiscipline(training.school_id, { eventId: training.id }),
      repo.listTrainingRosterRevisions(training),
    ]);
    return attendanceCoverageForRecords({ ...training, confirmed_roster: revisions[0]?.playerIds }, membership, roster.flatMap(({ record }) => record ? [record] : []), discipline);
  }

  router.get(
    '/trainings/:id/attendance',
    auth,
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const training = await repo.getTrainingById(req.params.id);
      if (!training) {
        return res.status(404).json({ error: 'Training session not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, training.school_id)) return;
      if (!(await assertCoachCategoryAccess(repo, req, res, training.category_id))) return;

      const data = await repo.getTrainingAttendance(training.id);
      if (!data) return res.sendStatus(404);
      const [suggestions, coverage] = await Promise.all([
        trainingRatingSuggestions(repo, training, data.roster.map((item) => item.player_id)),
        attendanceCoverage(training, data.roster),
      ]);
      return res.json({ ...data, ...suggestions, coverage });

    })
  );

  router.post(
    '/trainings/:id/attendance',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH, UserRole.ASSISTANT_COACH),
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const training = await repo.getTrainingById(req.params.id);
      if (!training) {
        return res.status(404).json({ error: 'Training session not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, training.school_id)) return;
      if (!(await assertCoachCategoryAccess(repo, req, res, training.category_id))) return;

      const { entries, mark_completed } = req.body ?? {};
      if (!Array.isArray(entries) || entries.length === 0) {
        return res.status(400).json({ error: 'entries array is required' });
      }

      const attendance = await repo.getTrainingAttendance(training.id);
      const roster = new Set(attendance?.roster.map((item) => item.player_id));
      if (new Set(entries.map((entry) => entry?.player_id)).size !== entries.length) {
        return res.status(400).json({ error: 'Duplicate attendance entries' });
      }
      const caller = req.auth!.user;
      const [disciplineRecords, scoringRules] = training.session_date <= scoringToday() && training.status !== TrainingStatus.CANCELLED
        ? await Promise.all([repo.listEventDiscipline(training.school_id, { eventId: training.id }), repo.listScoringRules(training.school_id)])
        : [[], []];
      const isClassifiable = training.session_date <= scoringToday() && training.status !== TrainingStatus.CANCELLED;
      const normalizedEntries: UpsertAttendanceEntry[] = [];
      for (const entry of entries) {
        if (!entry || !isNonEmptyString(entry.player_id) || !VALID_ATTENDANCE_STATUSES.has(entry.status)) {
          return res.status(400).json({ error: 'Each attendance entry requires valid player_id and status' });
        }
        const player = await repo.getPlayerById(entry.player_id);
        if (!player) {
          return res.status(404).json({ error: `Player ${entry.player_id} not found` });
        }
        if (player.school_id !== training.school_id) {
          return res.status(403).json({ error: 'Forbidden: Player belongs to another school' });
        }
        if (!roster.has(player.id)) return res.status(403).json({ error: 'Player does not belong to this training' });
        if (entry.absence_reason !== undefined && !VALID_ABSENCE_REASONS.has(entry.absence_reason)) {
          return res.status(400).json({ error: 'Invalid absence_reason value' });
        }
        if (entry.training_rating !== undefined && entry.training_rating !== null) {
          if (
            typeof entry.training_rating !== 'number' ||
            !Number.isInteger(entry.training_rating) ||
            entry.training_rating < 1 ||
            entry.training_rating > 10
          ) {
            return res.status(400).json({ error: 'training_rating must be an integer between 1 and 10' });
          }
        }

        const status = entry.status as AttendanceStatus;
        const isAbsentOrExcused = status === AttendanceStatus.ABSENT || status === AttendanceStatus.EXCUSED;
        const absenceReason: AbsenceReason = isAbsentOrExcused
          ? ((entry.absence_reason as AbsenceReason) ?? AbsenceReason.OTHER)
          : AbsenceReason.NONE;
        const trainingRating: number | null = isAbsentOrExcused
          ? null
          : typeof entry.training_rating === 'number'
            ? entry.training_rating
            : entry.training_rating === null ? null : undefined;
        const notes = typeof entry.notes === 'string' ? entry.notes.trim() : '';

        const previous = attendance?.roster.find((item) => item.player_id === player.id)?.record;
        const classified = disciplineRecords.find((record) => record.event_type === 'training' && record.player_id === player.id);
        const excused = status === AttendanceStatus.EXCUSED || absenceReason === AbsenceReason.ILLNESS || absenceReason === AbsenceReason.INJURY;
        if (caller.role === UserRole.ASSISTANT_COACH && classified?.status &&
          previous?.status !== status && (excused || classified.status.endsWith('_excused'))) {
          return res.sendStatus(403);
        }
        const updateClassification = isClassifiable &&
          (previous?.status !== status || (isAbsentOrExcused && previous?.absence_reason !== absenceReason));
        if (typeof trainingRating === 'number' && (training.status === TrainingStatus.CANCELLED ||
          (classified?.status?.startsWith('absent_') && !updateClassification))) {
          return res.status(400).json({ error: 'An absent player cannot receive a sports evaluation for this event' });
        }
        const classification = status === AttendanceStatus.PRESENT ? 'on_time'
          : excused ? 'absent_excused' : status === AttendanceStatus.ABSENT ? 'absent_unexcused' : null;
        const rule = updateClassification ? rulesForEvent(scoringRules, training.session_date, classified) : null;

        normalizedEntries.push({
          player_id: entry.player_id,
          status,
          absence_reason: absenceReason,
          training_rating: trainingRating,
          notes,
          discipline_previous_at: classified?.changed_at ?? null,
          discipline: updateClassification ? {
            school_id: training.school_id, category_id: training.category_id, season_id: training.season_id,
            event_id: training.id, event_type: 'training', event_date: training.session_date, player_id: player.id,
            expected: true, status: classification, late_minutes: null, reason: isAbsentOrExcused ? absenceReason : '',
            reason_code: classification === 'absent_excused'
              ? absenceReason === 'illness' || absenceReason === 'injury' ? absenceReason : 'approved' : null,
            changed_by: caller.id, changed_at: new Date().toISOString(),
            rule_id: rule && 'effective_on' in rule ? (rule as ScoringRuleVersion).id : null,
            rules_pinned: Boolean(classification || classified?.rules_pinned),
          } : undefined,

        });
      }

      const result = await repo.upsertTrainingAttendance(training.id, {
        recorded_by_user_id: req.auth!.user.id,
        entries: normalizedEntries,
        mark_completed: mark_completed === true,
      });

      if (!result) return res.sendStatus(404);
      const coverage = await attendanceCoverage(training, result.roster);
      return res.json({ ...result, coverage });
    })
  );

  // ---------------------------------------------------------------------------
  // 9. PLAYER PROFILE HISTORIES (PHASE 3)
  // ---------------------------------------------------------------------------
  router.get(
    '/players/:id/evaluations',
    auth,
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const player = await repo.getPlayerById(req.params.id);
      if (!player) {
        return res.status(404).json({ error: 'Player not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, player.school_id)) return;
      if (req.auth!.user.role === UserRole.PARENT) {
        if (!(await assertParentLinkedToPlayer(repo, req, res, player.id))) return;
      } else {
        if (!(await assertCoachCategoryAccess(repo, req, res, player.category_id))) return;
      }

      const evaluations = await repo.listPlayerEvaluations(player.id, player.school_id);
      const caller = req.auth!.user;
      const categories = caller.role === UserRole.HEAD_COACH || caller.role === UserRole.ASSISTANT_COACH
        ? await repo.getAssignedCategoryIdsForCoach(caller.id, player.school_id) : null;
      const scoped = categories ? evaluations.filter((evaluation) =>
        (!evaluation.match_id && !evaluation.tournament_id && !evaluation.training_id) || categories.has(evaluation.category_id)) : evaluations;
      return res.json({ evaluations: caller.role === UserRole.PARENT
        ? scoped.map(publicParentEvaluation) : scoped });

    })
  );

  router.get(
    '/players/:id/development-plans',
    auth,
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const player = await repo.getPlayerById(req.params.id);
      if (!player) {
        return res.status(404).json({ error: 'Player not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, player.school_id)) return;
      if (req.auth!.user.role === UserRole.PARENT) {
        if (!(await assertParentLinkedToPlayer(repo, req, res, player.id))) return;
      } else {
        if (!(await assertCoachCategoryAccess(repo, req, res, player.category_id))) return;
      }

      const caller = req.auth!.user;
      const plans = dashboardCoach(caller.role) ? await repo.listDevelopmentPlans(player.school_id, {
        assignedCatIds: await repo.getAssignedCategoryIdsForCoach(caller.id, player.school_id), playerId: player.id,
      }) : await repo.listPlayerDevelopmentPlans(player.id, player.school_id);
      return res.json({ plans: caller.role === UserRole.PARENT ? plans.map(publicParentPlan) : plans });
    })
  );

  registerEventHandlers(legacyEventRoute, 0);

  // ---------------------------------------------------------------------------
  // 10. PERFORMANCE EVALUATIONS (PHASE 3)
  // ---------------------------------------------------------------------------
  router.get(
    '/evaluations',
    auth,
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const caller = req.auth!.user;
      if (caller.role === UserRole.PARENT) {
        return res.status(403).json({ error: 'Forbidden: Parent portal is reserved for a future phase' });
      }

      const requestedSchoolId = typeof req.query.schoolId === 'string' ? req.query.schoolId : undefined;
      const scopedSchoolId = await resolveScopedSchoolId(req, res, repo, requestedSchoolId);
      if (!scopedSchoolId) return;

      const categoryIdFilter = typeof req.query.categoryId === 'string' ? req.query.categoryId : undefined;
      const seasonIdFilter = typeof req.query.seasonId === 'string' ? req.query.seasonId : undefined;
      const playerIdFilter = typeof req.query.playerId === 'string' ? req.query.playerId : undefined;

      const isCoach = caller.role === UserRole.HEAD_COACH || caller.role === UserRole.ASSISTANT_COACH;
      const assignedCatIds = isCoach ? await repo.getAssignedCategoryIdsForCoach(caller.id, scopedSchoolId) : null;

      if (categoryIdFilter) {
        const cat = await repo.getCategoryById(categoryIdFilter);
        if (!cat || cat.school_id !== scopedSchoolId) {
          return res.status(403).json({ error: 'Forbidden: Category belongs to another school or does not exist' });
        }
        if (assignedCatIds && !assignedCatIds.has(categoryIdFilter)) {
          return res.status(403).json({ error: 'Forbidden: Coach is not assigned to this category' });
        }
      }

      const evaluations = await repo.listEvaluations(scopedSchoolId, {
        assignedCatIds,
        categoryId: categoryIdFilter,
        seasonId: seasonIdFilter,
        playerId: playerIdFilter,
      });

      return res.json({ evaluations });
    })
  );

  router.post(
    '/evaluations',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH, UserRole.ASSISTANT_COACH),
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const {
        player_id,
        evaluation_date,
        period_label,
        technical_rating,
        tactical_rating,
        physical_rating,
        mental_rating,
        remark_tags,
        strengths,
        improvement_areas,
        notes,
        school_id,
      } = req.body ?? {};

      const scopedSchoolId = await resolveScopedSchoolId(req, res, repo, school_id);
      if (!scopedSchoolId) return;

      if (
        !isNonEmptyString(player_id) ||
        !isValidDateString(evaluation_date) ||
        !isNonEmptyString(period_label) ||
        !isValidRating(technical_rating) ||
        !isValidRating(tactical_rating) ||
        !isValidRating(physical_rating) ||
        !isValidRating(mental_rating)
      ) {
        return res.status(400).json({
          error:
            'player_id, evaluation_date, period_label, and integer ratings (1-10) for technical, tactical, physical, and mental are required',
        });
      }

      const parsedRemarkTags = parseRemarkTags(remark_tags);
      if (parsedRemarkTags === null) {
        return res.status(400).json({ error: 'remark_tags must be an array of valid remark codes' });
      }

      const player = await repo.getPlayerById(player_id);
      if (!player) {
        return res.status(404).json({ error: 'Player not found' });
      }
      if (player.school_id !== scopedSchoolId) {
        return res.status(403).json({ error: 'Forbidden: Player belongs to another school' });
      }
      const { match_id, tournament_id, training_id } = req.body;
      if ((match_id !== undefined && !isNonEmptyString(match_id)) ||
        (tournament_id !== undefined && !isNonEmptyString(tournament_id)) ||
        (training_id !== undefined && !isNonEmptyString(training_id)) || [match_id, tournament_id, training_id].filter(Boolean).length > 1) {
        return res.status(400).json({ error: 'Select one evaluation event' });
      }

      let categoryId = player.category_id;
      let eventSeasonId: string | undefined;
      let trainingDate: string | undefined;
      if (match_id || tournament_id || training_id) {
        const match = match_id ? await repo.getMatchById(match_id) : null;
        const tournament = tournament_id ? await repo.getTournament(tournament_id) : null;
        const training = training_id ? await repo.getTrainingById(training_id) : null;
        const event = match ?? tournament ?? training;
        if (!event || event.school_id !== scopedSchoolId) return res.sendStatus(403);
        if (!(await assertCoachCategoryAccess(repo, req, res, event.category_id))) return;
        if (tournament?.teams) return res.sendStatus(400);
        if (match?.tournament_id) return res.status(400).json({ error: 'Evaluate the tournament as a whole' });
        if (training) {
          const candidate = (await trainingPresence(repo, training)).find(({ item }) => item.player_id === player.id);
          if (!candidate) return res.sendStatus(403);
          if (!candidate.present) return res.status(400).json({ error: 'Training evaluation requires confirmed attendance' });
          trainingDate = training.session_date;
        } else {
          if (event.category_id !== player.category_id) {
            const roster = match && await repo.getMatchAppearances(match.id);
            const belongs = tournament?.player_ids.includes(player.id) ||
              roster?.roster.some((item) => item.player_id === player.id && item.appearance);
            if (!belongs) return res.sendStatus(403);
          }
          const presence = (await repo.listEventDiscipline(scopedSchoolId, { playerId: player.id, eventId: event.id }))
            .find((record) => record.event_type === (match ? 'match' : 'tournament'));
          if (presence?.status?.startsWith('absent_')) {
            return res.status(400).json({ error: 'An absent player cannot receive a sports evaluation for this event' });
          }
        }
        categoryId = event.category_id;
        eventSeasonId = event.season_id;
      } else if (!(await assertCoachCategoryAccess(repo, req, res, categoryId))) return;

      const category = await repo.getCategoryById(categoryId);
      if (!category || category.school_id !== scopedSchoolId ||
        (eventSeasonId && category.season_id !== eventSeasonId)) {
        return res.status(404).json({ error: 'Player category not found' });
      }

      const scores = computeEvaluationScores(
        technical_rating,
        tactical_rating,
        physical_rating,
        mental_rating,
        parsedRemarkTags
      );

      const evaluation = await repo.createEvaluation({
        training_id,
        match_id,
        tournament_id,
        school_id: scopedSchoolId,
        player_id: player.id,
        category_id: category.id,
        season_id: category.season_id,
        evaluator_user_id: req.auth!.user.id,
        evaluation_date: trainingDate ?? evaluation_date,
        period_label: period_label.trim(),
        technical_rating,
        tactical_rating,
        physical_rating,
        mental_rating,
        base_rating: scores.base_rating,
        comment_adjustment: scores.comment_adjustment,
        remark_tags: parsedRemarkTags,
        overall_rating: scores.overall_rating,
        strengths: typeof strengths === 'string' ? strengths.trim() : '',
        improvement_areas: typeof improvement_areas === 'string' ? improvement_areas.trim() : '',
        notes: typeof notes === 'string' ? notes.trim() : '',
      });

      return res.status(201).json({ evaluation });
    })
  );

  router.patch(
    '/evaluations/:id',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH, UserRole.ASSISTANT_COACH),
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const ev = await repo.getEvaluationById(req.params.id);
      if (!ev) {
        return res.status(404).json({ error: 'Evaluation not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, ev.school_id)) return;

      const player = await repo.getPlayerById(ev.player_id);
      const effectiveCategoryId = ev.match_id || ev.tournament_id || ev.training_id ? ev.category_id : player?.category_id ?? ev.category_id;
      if (!(await assertCoachCategoryAccess(repo, req, res, effectiveCategoryId))) return;

      if (
        req.auth!.user.role === UserRole.ASSISTANT_COACH &&
        ev.evaluator_user_id !== req.auth!.user.id
      ) {
        return res.status(403).json({
          error: 'Forbidden: Assistant coaches can only edit evaluations they created',
        });
      }

      const {
        evaluation_date,
        period_label,
        technical_rating,
        tactical_rating,
        physical_rating,
        mental_rating,
        remark_tags,
        strengths,
        improvement_areas,
        notes,
      } = req.body ?? {};

      if (abilityFields.some((field) => Object.hasOwn(req.body ?? {}, field) && !isValidRating(req.body[field]))) {
        return res.status(400).json({ error: 'Ratings must be integers between 1 and 10' });
      }

      let parsedTags: EvaluationRemarkCode[] | undefined;
      if (remark_tags !== undefined) {
        const result = parseRemarkTags(remark_tags);
        if (result === null) {
          return res.status(400).json({ error: 'remark_tags must be an array of valid remark codes' });
        }
        parsedTags = result;
      }

      if (ev.training_id) {
        const training = await repo.getTrainingById(ev.training_id);
        const candidate = training && (await trainingPresence(repo, training)).find(({ item }) => item.player_id === ev.player_id);
        if (!candidate?.present) return res.status(400).json({ error: 'Training evaluation requires confirmed attendance' });
      }

      const updated = await repo.updateEvaluation(ev.id, {
        remark_tags: parsedTags,
        evaluation_date: !ev.training_id && isValidDateString(evaluation_date) ? evaluation_date : undefined,
        period_label: isNonEmptyString(period_label) ? period_label.trim() : undefined,
        technical_rating: isValidRating(technical_rating) ? technical_rating : undefined,
        tactical_rating: isValidRating(tactical_rating) ? tactical_rating : undefined,
        physical_rating: isValidRating(physical_rating) ? physical_rating : undefined,
        mental_rating: isValidRating(mental_rating) ? mental_rating : undefined,
        strengths: typeof strengths === 'string' ? strengths.trim() : undefined,
        improvement_areas: typeof improvement_areas === 'string' ? improvement_areas.trim() : undefined,
        notes: typeof notes === 'string' ? notes.trim() : undefined,
        recomputeScores: computeEvaluationScores,
      });

      return res.json({ evaluation: updated });
    })
  );

  // ---------------------------------------------------------------------------
  // 11. PLAYER DEVELOPMENT PLANS (PHASE 3)
  // ---------------------------------------------------------------------------
  router.get(
    '/development-plans',
    auth,
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const caller = req.auth!.user;
      if (caller.role === UserRole.PARENT) {
        return res.status(403).json({ error: 'Forbidden: Parent portal is reserved for a future phase' });
      }

      const requestedSchoolId = typeof req.query.schoolId === 'string' ? req.query.schoolId : undefined;
      const scopedSchoolId = await resolveScopedSchoolId(req, res, repo, requestedSchoolId);
      if (!scopedSchoolId) return;

      const categoryIdFilter = typeof req.query.categoryId === 'string' ? req.query.categoryId : undefined;
      const seasonIdFilter = typeof req.query.seasonId === 'string' ? req.query.seasonId : undefined;
      const playerIdFilter = typeof req.query.playerId === 'string' ? req.query.playerId : undefined;
      const statusFilter = typeof req.query.status === 'string' ? req.query.status : undefined;

      const isCoach = caller.role === UserRole.HEAD_COACH || caller.role === UserRole.ASSISTANT_COACH;
      const assignedCatIds = isCoach ? await repo.getAssignedCategoryIdsForCoach(caller.id, scopedSchoolId) : null;

      if (seasonIdFilter && (await repo.getSeasonById(seasonIdFilter))?.school_id !== scopedSchoolId) {
        return res.status(403).json({ error: 'Forbidden: Season is not authorized' });
      }
      if (categoryIdFilter) {
        const cat = await repo.getCategoryById(categoryIdFilter);
        if (!cat || cat.school_id !== scopedSchoolId || (seasonIdFilter && cat.season_id !== seasonIdFilter)) {
          return res.status(403).json({ error: 'Forbidden: Category belongs to another school or does not exist' });
        }
        if (assignedCatIds && !assignedCatIds.has(categoryIdFilter)) {
          return res.status(403).json({ error: 'Forbidden: Coach is not assigned to this category' });
        }
      }

      const plans = await repo.listDevelopmentPlans(scopedSchoolId, {
        assignedCatIds,
        categoryId: categoryIdFilter,
        seasonId: seasonIdFilter,
        playerId: playerIdFilter,
        status: statusFilter,
      });

      return res.json({ plans });
    })
  );

  router.post(
    '/development-plans',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH),
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const {
        player_id,
        title,
        focus_area,
        target_date,
        status,
        progress_percent,
        goal_description,
        action_steps,
        coach_feedback,
        school_id,
      } = req.body ?? {};

      const scopedSchoolId = await resolveScopedSchoolId(req, res, repo, school_id);
      if (!scopedSchoolId) return;

      if (
        !isNonEmptyString(player_id) ||
        !isNonEmptyString(title) ||
        !isValidDateString(target_date)
      ) {
        return res.status(400).json({
          error: 'player_id, title, and target_date (YYYY-MM-DD) are required',
        });
      }

      const player = await repo.getPlayerById(player_id);
      if (!player) {
        return res.status(404).json({ error: 'Player not found' });
      }
      if (player.school_id !== scopedSchoolId) {
        return res.status(403).json({ error: 'Forbidden: Player belongs to another school' });
      }
      if (!(await assertCoachCategoryAccess(repo, req, res, player.category_id))) return;

      const category = await repo.getCategoryById(player.category_id);
      if (!category || category.school_id !== scopedSchoolId) {
        return res.status(404).json({ error: 'Player category not found' });
      }

      const resolvedFocus = VALID_DEV_FOCUSES.has(focus_area)
        ? (focus_area as DevelopmentFocus)
        : DevelopmentFocus.TECHNICAL;
      const resolvedStatus = VALID_DEV_STATUSES.has(status)
        ? (status as DevelopmentPlanStatus)
        : DevelopmentPlanStatus.ACTIVE;
      const resolvedProgress = isValidProgress(progress_percent) ? progress_percent : 0;

      const plan = await repo.createDevelopmentPlan({
        school_id: scopedSchoolId,
        player_id: player.id,
        category_id: category.id,
        season_id: category.season_id,
        created_by_user_id: req.auth!.user.id,
        title: title.trim(),
        focus_area: resolvedFocus,
        target_date,
        status: resolvedStatus,
        progress_percent: resolvedProgress,
        goal_description: typeof goal_description === 'string' ? goal_description.trim() : '',
        action_steps: typeof action_steps === 'string' ? action_steps.trim() : '',
        coach_feedback: typeof coach_feedback === 'string' ? coach_feedback.trim() : '',
      });

      return res.status(201).json({ plan });
    })
  );

  router.patch(
    '/development-plans/:id',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH),
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const plan = await repo.getDevelopmentPlanById(req.params.id);
      if (!plan) {
        return res.status(404).json({ error: 'Development plan not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, plan.school_id)) return;

      if (dashboardCoach(req.auth!.user.role)) {
        const assignments = await repo.getAssignedCategoryIdsForCoach(req.auth!.user.id, plan.school_id);
        const player = await repo.getPlayerById(plan.player_id);
        if (!assignments.has(plan.category_id) || (player && !assignments.has(player.category_id))) {
          return res.status(403).json({ error: 'Forbidden: Development plan is not editable in this scope' });
        }
      }

      const {
        title,
        focus_area,
        target_date,
        status,
        progress_percent,
        goal_description,
        action_steps,
        coach_feedback,
      } = req.body ?? {};

      const updated = await repo.updateDevelopmentPlan(plan.id, {
        title: isNonEmptyString(title) ? title.trim() : undefined,
        focus_area: VALID_DEV_FOCUSES.has(focus_area) ? (focus_area as DevelopmentFocus) : undefined,
        target_date: isValidDateString(target_date) ? target_date : undefined,
        status: VALID_DEV_STATUSES.has(status) ? (status as DevelopmentPlanStatus) : undefined,
        progress_percent: isValidProgress(progress_percent) ? progress_percent : undefined,
        goal_description: typeof goal_description === 'string' ? goal_description.trim() : undefined,
        action_steps: typeof action_steps === 'string' ? action_steps.trim() : undefined,
        coach_feedback: typeof coach_feedback === 'string' ? coach_feedback.trim() : undefined,
      });

      return res.json({ plan: updated });
    })
  );

  // ---------------------------------------------------------------------------
  // 12. MATCHES & MATCH APPEARANCES (PHASE 3)
  // ---------------------------------------------------------------------------
  registerEventHandlers(legacyEventRoute, 1);

  // ---------------------------------------------------------------------------
  // 13. ANALYTICS (PHASE 4)
  // ---------------------------------------------------------------------------
  const submitReport = asyncHandler<AuthenticatedRequest>((req, res) => submitReportingRequest(req, res, repo));
  registerReportingHandlers(legacyReportingRoute, 'reporting');
  const parentReportRole = requireRole(UserRole.PARENT);
  router.post(['/parent/reports/generate', '/parent/reports/generated-csv', '/parent/reports/generated-xlsx', '/parent/reports/validate-print'], auth, parentReportRole, submitReport);
  router.get('/parent/reports/options', auth, parentReportRole, asyncHandler<AuthenticatedRequest>(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const caller = req.auth!.user;
    const playerId = req.query.playerId;
    if (playerId !== undefined && (typeof playerId !== 'string' || !playerId.trim())) {
      return res.status(400).json({ error: 'Invalid child identifier' });
    }
    const children = await listReportChildren(repo, caller);
    const selected = typeof playerId === 'string' ? playerId : children.length === 1 ? children[0].id : undefined;
    if (!selected) return res.json({ children, seasons: [], semesters: [] });
    const scope = await parentReportScope(repo, caller.school_id, caller, selected);
    return res.json({ children, selected, seasons: scope.seasons, semesters: scope.semesters });
  }));

  // ---------------------------------------------------------------------------
  // 15. PARENT PORTAL (PHASE 4)
  // ---------------------------------------------------------------------------
  router.get(
    '/parent/children',
    auth,
    requireRole(UserRole.PARENT),
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const caller = req.auth!.user;
      const children = await repo.getParentChildrenProfiles(caller.id, caller.school_id);
      return res.json({ children: children.map(publicChildProfile) });
    })
  );

  router.get(
    '/parent/children/:playerId',
    auth,
    requireRole(UserRole.PARENT),
    asyncHandler<AuthenticatedRequest>(async (req, res: Response) => {
      const player = await repo.getPlayerById(req.params.playerId);
      if (!player) {
        return res.status(404).json({ error: 'Player not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, player.school_id)) return;
      if (!(await assertParentLinkedToPlayer(repo, req, res, player.id))) return;

      const child = await repo.getParentChildProfileByPlayerId(player.id);
      return res.json({ child: child && publicChildProfile(child) });
    })
  );

  const scoringAdministrators = requireRole(UserRole.SCHOOL_ADMIN);
  router.get('/scoring/rules', auth, scoringAdministrators, asyncHandler<AuthenticatedRequest>(async (req, res) => {
    return res.json({ rules: await repo.listScoringRules(req.auth!.user.school_id) });
  }));
  router.post('/scoring/rules', auth, scoringAdministrators, asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const { effective_on, late_cap, late_deduction, absence_score, late_discipline } = req.body ?? {};
    const today = scoringToday();
    const halfStep = (value: unknown, maximum: number) => typeof value === 'number' && value >= 0 &&
      value <= maximum && Number.isInteger(value * 2);
    if (!isCalendarDate(effective_on) || effective_on <= today || !isValidRating(late_cap) ||
      !halfStep(late_deduction, 3) || !halfStep(absence_score, 1) ||
      !isNonNegativeInt(late_discipline) || late_discipline > 100) {
      return res.status(400).json({ error: 'Invalid scoring rule or effective date; choose a future date' });
    }
    const caller = req.auth!.user;
    const rule: ScoringRuleVersion = { id: crypto.randomUUID(), school_id: caller.school_id, created_by: caller.id,
      effective_on, late_cap, late_deduction, absence_score, late_discipline };
    await repo.createScoringRules(rule);
    return res.status(201).json({ rule });
  }));

  registerEventHandlers(legacyEventRoute, 2);

  const semesterStaff = requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH, UserRole.ASSISTANT_COACH);
  const semesterAdministrators = requireRole(UserRole.SCHOOL_ADMIN);
  const baselineManagers = requireRole(UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH);

  router.get('/seasons/:id/semesters', auth, semesterStaff, asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const season = await repo.getSeasonById(req.params.id);
    if (!season) return res.sendStatus(404);
    if (!assertResourceBelongsToTenant(req, res, season.school_id)) return;
    return res.json({ semesters: await repo.listSemesters(season.school_id, season.id) });
  }));

  router.patch('/seasons/:id/semesters/:kind', auth, semesterAdministrators, asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const season = await repo.getSeasonById(req.params.id);
    if (!season) return res.sendStatus(404);
    if (!assertResourceBelongsToTenant(req, res, season.school_id)) return;
    const kind = semesterKinds.find((value) => value === req.params.kind);
    const { start_date, end_date } = req.body ?? {};
    if (!kind || !isCalendarDate(start_date) || !isCalendarDate(end_date) ||
      start_date > end_date || start_date < season.start_date || end_date > season.end_date) {
      return res.status(400).json({ error: 'Semester dates must be inside the season' });
    }
    const semester = await repo.saveSemester({ kind, school_id: season.school_id, season_id: season.id, start_date, end_date });
    return res.json({ semester });
  }));

  router.get('/trainings/:id/evaluation-editor', auth, semesterStaff, asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const training = await repo.getTrainingById(req.params.id);
    if (!training) return res.sendStatus(404);
    if (!assertResourceBelongsToTenant(req, res, training.school_id)) return;
    if (!(await assertCoachCategoryAccess(repo, req, res, training.category_id))) return;
    const role = req.auth!.user.role;
    return res.json(await trainingEvaluationEditor(repo, training, role === UserRole.HEAD_COACH || role === UserRole.SCHOOL_ADMIN));
  }));

  router.patch('/trainings/:id/evaluation-editor/:playerId/baseline', auth, baselineManagers,
    asyncHandler<AuthenticatedRequest>(async (req, res) => {
      const training = await repo.getTrainingById(req.params.id);
      if (!training) return res.sendStatus(404);
      if (!assertResourceBelongsToTenant(req, res, training.school_id)) return;
      if (!(await assertCoachCategoryAccess(repo, req, res, training.category_id))) return;

      const player = await repo.getPlayerById(req.params.playerId);
      if (!player || player.school_id !== training.school_id ||
        !(await trainingPresence(repo, training)).some(({ item }) => item.player_id === player.id)) return res.sendStatus(403);
      const ratings = readAbilityRatings(req.body?.ratings);
      const reason = req.body?.reason;
      if (!ratings || !isNonEmptyString(reason) || reason.length > 1000) {
        return res.status(400).json({ error: 'Four integer ratings from 1 to 10 and a correction reason are required' });
      }
      const semester = semesterOnDate(await repo.listSemesters(training.school_id, training.season_id), training.session_date);
      if (!semester) return res.sendStatus(404);
      const [baseline] = await repo.listSemesterBaselines(training.school_id, {
        playerId: player.id, seasonId: training.season_id, kind: semester.kind,
      });
      if (!baseline) return res.sendStatus(404);
      const overall = Math.max(1, Math.min(10,
        (ratings.technical_rating + ratings.tactical_rating + ratings.physical_rating + ratings.mental_rating) / 4 + baseline.sport_adjustment));
      const corrected = await repo.correctSemesterBaseline(baseline, {
        ratings, reason: reason.trim(), changed_by: req.auth!.user.id, changed_at: new Date().toISOString(),
      }, overall);
      return corrected ? res.json({ baseline: corrected }) : res.sendStatus(404);
    }),
  );

  router.get('/players/:id/semester-progress', auth, semesterStaff, asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const player = await repo.getPlayerById(req.params.id);
    if (!player) return res.sendStatus(404);
    if (!assertResourceBelongsToTenant(req, res, player.school_id)) return;
    if (!(await assertCoachCategoryAccess(repo, req, res, player.category_id))) return;
    const caller = req.auth!.user;
    const categoryIds = caller.role === UserRole.HEAD_COACH || caller.role === UserRole.ASSISTANT_COACH
      ? await repo.getAssignedCategoryIdsForCoach(caller.id, player.school_id) : undefined;
    const seasonId = typeof req.query.seasonId === 'string' ? req.query.seasonId : undefined;
    if (seasonId && (await repo.getSeasonById(seasonId))?.school_id !== player.school_id) return res.sendStatus(403);
    const [progress, evaluations] = await Promise.all([
      playerSemesterProgress(repo, player, seasonId, categoryIds),
      repo.listPeriodicAssessments(player.school_id, { seasonId, playerIds: [player.id] }),
    ]);
    const assessments = evaluations.filter((item) => !categoryIds || categoryIds.has(item.category_id))
      .map(({ notes, ...assessment }) => assessment);
    return res.json({ progress, assessments });
  }));

  router.get('/categories/:id/evaluation-frequency', auth, semesterStaff, asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const category = await repo.getCategoryById(req.params.id);
    if (!category) return res.sendStatus(404);
    if (!assertResourceBelongsToTenant(req, res, category.school_id)) return;
    if (!(await assertCoachCategoryAccess(repo, req, res, category.id))) return;
    return res.json({ frequency: await repo.getEvaluationFrequency(category.school_id, category.id) });
  }));

  router.patch('/categories/:id/evaluation-frequency', auth, semesterAdministrators, asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const category = await repo.getCategoryById(req.params.id);
    if (!category) return res.sendStatus(404);
    if (!assertResourceBelongsToTenant(req, res, category.school_id)) return;
    const frequency = evaluationFrequencies.find((item) => item === req.body?.frequency);
    if (!frequency) return res.status(400).json({ error: 'Invalid evaluation frequency' });
    await repo.saveEvaluationFrequency(category.school_id, category.id, category.season_id, frequency);
    return res.json({ frequency });
  }));

  function readAssessmentPeriod(body: Record<string, unknown> | undefined): AssessmentPeriod | null {
    if (!body) return null;
    const { period_start, period_end } = body;
    return isCalendarDate(period_start) && isCalendarDate(period_end) && period_start <= period_end
      ? { period_start, period_end } : null;
  }

  router.get('/categories/:id/periodic-evaluations', auth, semesterStaff, asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const category = await repo.getCategoryById(req.params.id);
    if (!category) return res.sendStatus(404);
    if (!assertResourceBelongsToTenant(req, res, category.school_id)) return;
    if (!(await assertCoachCategoryAccess(repo, req, res, category.id))) return;
    const kind = assessmentKinds.find((item) => item === (req.query.kind ?? 'periodic'));
    const semesterKind = semesterKinds.find((item) => item === req.query.semester_kind);
    const period = readAssessmentPeriod(req.query);
    if (!kind || (req.query.semester_kind && !semesterKind) || ((req.query.period_start || req.query.period_end) && !period)) {
      return res.status(400).json({ error: 'Invalid evaluation filters' });
    }
    const caller = req.auth!.user;
    const categoryIds = caller.role === UserRole.HEAD_COACH || caller.role === UserRole.ASSISTANT_COACH
      ? await repo.getAssignedCategoryIdsForCoach(caller.id, category.school_id) : undefined;
    return res.json(await assessmentWorkspace(repo, category, { kind, semesterKind, period: period ?? undefined, categoryIds }));
  }));

  router.post('/categories/:id/periodic-evaluations', auth, semesterStaff, asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const category = await repo.getCategoryById(req.params.id);
    if (!category) return res.sendStatus(404);
    if (!assertResourceBelongsToTenant(req, res, category.school_id)) return;
    if (!(await assertCoachCategoryAccess(repo, req, res, category.id))) return;
    const body = req.body ?? {};
    const kind = assessmentKinds.find((item) => item === body.kind);
    const semesterKind = semesterKinds.find((item) => item === body.semester_kind);
    const period = readAssessmentPeriod(body);
    const ratings = readAbilityRatings(body.ratings);
    const { player_id, evaluation_date, notes } = body;
    if (!kind || !semesterKind || !period || !ratings || !isNonEmptyString(player_id) ||
      !isCalendarDate(evaluation_date) || evaluation_date < period.period_start || evaluation_date > scoringToday() ||
      (notes !== undefined && (typeof notes !== 'string' || notes.length > 2000))) {
      return res.status(400).json({ error: 'Provide a valid period, evaluation date and four integer ratings from 1 to 10' });
    }
    const semester = (await repo.listSemesters(category.school_id, category.season_id)).find((item) => item.kind === semesterKind);
    if (!semester || period.period_start < semester.start_date || period.period_end > semester.end_date ||
      (kind === 'final' && (period.period_start !== semester.start_date || period.period_end !== semester.end_date))) {
      return res.status(400).json({ error: 'Evaluation period is outside the configured half-season' });
    }
    const player = await repo.getPlayerDetailsById(player_id);
    if (!player || player.school_id !== category.school_id || !playerInAssessmentPeriod(player, category.id, period)) return res.sendStatus(403);
    const assessment = await repo.createPeriodicAssessment({
      ...ratings, ...period, kind, semester_kind: semesterKind, evaluation_date,
      school_id: category.school_id, season_id: category.season_id, category_id: category.id, player_id,
      evaluator_user_id: req.auth!.user.id, id: crypto.randomUUID(), created_at: new Date().toISOString(),
      overall_rating: abilityMean(ratings), notes: typeof notes === 'string' ? notes.trim() : '',
    });
    return res.status(201).json({ assessment });
  }));

  return router;
}


type EventHandler = (req: AuthenticatedRequest, res: Response, repo: AcademyRepository, scoped?: boolean) => Promise<unknown>;
export type EventRegistrar = (method: 'get' | 'post' | 'patch', path: string, handler: EventHandler) => void;

export function eventStaffWrite(path: string) {
  return path.includes('/appearances') || path.startsWith('/scoring/events');
}

export function registerEventHandlers(register: EventRegistrar, group: number) {
  if (group === 0) {
  register('get', '/players/:id/matches', async (req, res: Response, repo, scoped) => {
      const school = req.auth!.user.school_id;
      const records = scoped ? await repo.getPlayerMatchHistory(req.params.id, school,
        typeof req.query.seasonId === 'string' ? req.query.seasonId : undefined) : undefined;
      const player = records?.length ? { id: req.params.id, school_id: school, category_id: '' }
        : await repo.getPlayerById(req.params.id);
      if (!player) {
        return res.status(404).json({ error: 'Player not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, player.school_id)) return;
      if (req.auth!.user.role === UserRole.PARENT) {
        if (!(await assertParentLinkedToPlayer(repo, req, res, player.id))) return;
      } else if (!records?.length) {
        if (!(await assertCoachCategoryAccess(repo, req, res, player.category_id))) return;
      }

      const seasonId = typeof req.query.seasonId === 'string' ? req.query.seasonId : undefined;
      const matches = records ?? await repo.getPlayerMatchHistory(player.id, player.school_id, seasonId);
      const caller = req.auth!.user;
      const categories = !scoped && (caller.role === UserRole.HEAD_COACH || caller.role === UserRole.ASSISTANT_COACH)
        ? await repo.getAssignedCategoryIdsForCoach(caller.id, player.school_id) : null;
      const history = categories ? matches.filter((item) => !item.tournament_id || categories.has(item.category_id)) : matches;

      const playedItems = history.filter((item) => item.played);
      const totalMinutes = playedItems.reduce((acc, item) => acc + item.minutes_played, 0);
      const totalGoals = playedItems.reduce((acc, item) => acc + item.goals, 0);
      const totalAssists = playedItems.reduce((acc, item) => acc + item.assists, 0);

      return res.json({
        history: caller.role === UserRole.PARENT ? history.map(publicParentMatch) : history,
        summary: {
          appearances: playedItems.length,
          minutes_played: totalMinutes,
          goals: totalGoals,
          assists: totalAssists,
        },
      });
    });




  }
  if (group === 1) {
  register('get', '/tournaments', async (req, res, repo) => {
    const caller = req.auth!.user;
    if (caller.role === UserRole.PARENT) return res.sendStatus(403);
    const schoolId = await resolveScopedSchoolId(req, res, repo,
      typeof req.query.schoolId === 'string' ? req.query.schoolId : undefined);
    if (!schoolId) return;
    const categories = caller.role === UserRole.HEAD_COACH || caller.role === UserRole.ASSISTANT_COACH
      ? await repo.getAssignedCategoryIdsForCoach(caller.id, schoolId) : null;
    return res.json({ tournaments: await repo.listTournaments(schoolId, categories) });
  });

  const saveTournament: EventHandler = async (req, res, repo) => {
    const body = { ...req.body };
    const existing = req.params.id ? await repo.getTournament(req.params.id) : null;
    if (req.params.id && !existing) return res.sendStatus(404);
    if (existing && !assertResourceBelongsToTenant(req, res, existing.school_id)) return;
    const schoolId = existing?.school_id ?? await resolveScopedSchoolId(req, res, repo, body.school_id);
    if (!schoolId) return;
    const categoryId = existing?.category_id ?? body.category_id;
    const category = isNonEmptyString(categoryId) ? await repo.getCategoryById(categoryId) : null;
    if (!category || category.school_id !== schoolId) return res.sendStatus(403);
    if (!(await assertCoachCategoryAccess(repo, req, res, category.id))) return;
    const { teams, members } = body;
    if (existing && Boolean(existing.teams) !== (teams != null)) return res.sendStatus(409);
    if (teams != null) {
      if (existing && body.revision !== existing.revision) return res.sendStatus(409);
      if (!validRoster(teams, members, existing ?? undefined) || !isNonEmptyString(body.location)) return res.sendStatus(400);
      body.player_ids = members.filter((m: TournamentMember) => m.invited).map((m: TournamentMember) => m.player_id);
      body.participant_count = null;
      body.duration_minutes = null;
      body.placement = null;
      body.status ??= 'scheduled';
    }
    const { name, start_date, end_date, participant_count, duration_minutes, placement, player_ids } = body;
    const status = tournamentStatuses.find((value) => value === body.status);
    if (!isNonEmptyString(name) || !isCalendarDate(start_date) || !isCalendarDate(end_date) ||
      start_date > end_date || (!teams && (!isNonNegativeInt(participant_count) || participant_count < 1 || participant_count > 32767 ||
      !isNonNegativeInt(duration_minutes) || duration_minutes < 1 || duration_minutes > 32767 ||
      (placement != null && (!isNonNegativeInt(placement) || placement < 1 || placement > participant_count)))) ||
      !status || !Array.isArray(player_ids) || !player_ids.every(isNonEmptyString)) {
      return res.status(400).json({ error: 'Invalid tournament details' });
    }
    if (existing && (existing.start_date !== start_date || existing.end_date !== end_date)) {
      const matches = await repo.listMatches(schoolId, { assignedCatIds: null, categoryId: category.id });
      if (matches.some((match) => match.tournament_id === existing.id &&
        (match.match_date < start_date || match.match_date > end_date))) {
        return res.status(400).json({ error: 'Tournament dates must include its matches' });
      }
    }
    const ids = [...new Set<string>(player_ids)];
    const roster = await repo.listPlayers(schoolId, { assignedCatIds: null, categoryId: category.id });
    const allowed = new Set([...roster.map((player) => player.id), ...(existing?.player_ids ?? []),
      ...(existing?.members ?? []).map(m => m.player_id)]);
    if (members && teams && members.some((m: TournamentMember) => !allowed.has(m.player_id))) return res.sendStatus(403);
    if (ids.some((id) => !allowed.has(id))) return res.status(403).json({ error: 'Player does not belong to the tournament category' });
    const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
    const tournament: Tournament = {
      id: existing?.id ?? crypto.randomUUID(), school_id: schoolId, category_id: category.id, season_id: category.season_id,
      name: name.trim(), organizer: text(body.organizer), location: text(body.location), notes: text(body.notes),
      start_date, end_date, participant_count, duration_minutes, placement: placement ?? null, status, player_ids: ids,
      ...(teams && {
        revision: (existing?.revision ?? 0) + 1,
        teams: teams.map(({ id, name, placement }: TournamentTeam) => ({ id, name: name.trim(), placement })),
        members: members.map(({ player_id, team_id, invited, played, rating }: TournamentMember) =>
          ({ player_id, team_id, invited, played, rating })),
      }),
    };
    return res.status(existing ? 200 : 201).json({ tournament: await repo.saveTournament(tournament) });
  };
  register('post', '/tournaments', saveTournament);
  register('patch', '/tournaments/:id', saveTournament);

  register('get', '/matches', async (req, res: Response, repo, scoped) => {
      const caller = req.auth!.user;
      if (caller.role === UserRole.PARENT) {
        return res.status(403).json({ error: 'Forbidden: Parent portal is reserved for a future phase' });
      }

      const requestedSchoolId = typeof req.query.schoolId === 'string' ? req.query.schoolId : undefined;
      const scopedSchoolId = await resolveScopedSchoolId(req, res, repo, requestedSchoolId);
      if (!scopedSchoolId) return;

      const categoryIdFilter = typeof req.query.categoryId === 'string' ? req.query.categoryId : undefined;
      const seasonIdFilter = typeof req.query.seasonId === 'string' ? req.query.seasonId : undefined;
      const statusFilter = typeof req.query.status === 'string' ? req.query.status : undefined;

      const isCoach = caller.role === UserRole.HEAD_COACH || caller.role === UserRole.ASSISTANT_COACH;
      const assignedCatIds = isCoach ? await repo.getAssignedCategoryIdsForCoach(caller.id, scopedSchoolId) : null;

      if (categoryIdFilter) {
        const cat = await repo.getCategoryById(categoryIdFilter);
        if (!cat || cat.school_id !== scopedSchoolId) {
          return res.status(403).json({ error: 'Forbidden: Category belongs to another school or does not exist' });
        }
        if (assignedCatIds && !assignedCatIds.has(categoryIdFilter)) {
          return res.status(403).json({ error: 'Forbidden: Coach is not assigned to this category' });
        }
      }

      const matches = await repo.listMatches(scopedSchoolId, {
        assignedCatIds,
        categoryId: categoryIdFilter,
        seasonId: seasonIdFilter,
        status: statusFilter,
      });

      return res.json({ matches });
    });

  register('get', '/matches/:id', async (req, res: Response, repo, scoped) => {
      const match = await repo.getMatchById(req.params.id);
      if (!match) {
        return res.status(404).json({ error: 'Match not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, match.school_id)) return;
      if (!(await assertCoachCategoryAccess(repo, req, res, match.category_id))) return;

      const details = await repo.getMatchDetailsById(match.id);
      return res.json({ match: details });
    });

  register('post', '/matches', async (req, res: Response, repo, scoped) => {
      const {
        category_id,
        opponent,
        competition,
        match_date,
        kickoff_time,
        location,
        is_home,
        status,
        goals_for,
        goals_against,
        notes,
        school_id,
      } = req.body ?? {};

      const scopedSchoolId = await resolveScopedSchoolId(req, res, repo, school_id);
      if (!scopedSchoolId) return;

      if (
        !isNonEmptyString(category_id) ||
        !isNonEmptyString(opponent) ||
        !isValidDateString(match_date) ||
        !isValidTimeString(kickoff_time)
      ) {
        return res.status(400).json({
          error: 'category_id, opponent, match_date (YYYY-MM-DD), and kickoff_time (HH:MM) are required',
        });
      }

      const category = await repo.getCategoryById(category_id);
      if (!category) {
        return res.status(404).json({ error: 'Category not found' });
      }
      if (category.school_id !== scopedSchoolId) {
        return res.status(403).json({ error: 'Forbidden: Category belongs to another school' });
      }
      if (req.auth!.user.role === UserRole.HEAD_COACH) {
        if (!(await assertCoachCategoryAccess(repo, req, res, category.id))) return;
      }

      const resolvedStatus = VALID_MATCH_STATUSES.has(status)
        ? (status as MatchStatus)
        : MatchStatus.SCHEDULED;

      const resolvedGoalsFor = isNonNegativeInt(goals_for) ? goals_for : null;
      const resolvedGoalsAgainst = isNonNegativeInt(goals_against) ? goals_against : null;

      const eventFields = matchEventFields(req.body ?? {});
      if (eventFields.tournament_id) {
        const tournament = await repo.getTournament(eventFields.tournament_id);
        if (!tournament || tournament.teams || tournament.school_id !== scopedSchoolId ||
          tournament.category_id !== category.id || tournament.season_id !== category.season_id) {
          return res.sendStatus(403);
        }
        if (!isCalendarDate(match_date) || match_date < tournament.start_date || match_date > tournament.end_date) {
          return res.status(400).json({ error: 'Match date is outside the tournament' });
        }
        eventFields.duration_minutes ??= tournament.duration_minutes;
      }

      const match = await repo.createMatch({
        ...eventFields,
        school_id: scopedSchoolId,
        category_id: category.id,
        season_id: category.season_id,
        coach_id: req.auth!.user.id,
        opponent: opponent.trim(),
        competition: typeof competition === 'string' ? competition.trim() : '',
        match_date,
        kickoff_time,
        location: typeof location === 'string' ? location.trim() : '',
        is_home: typeof is_home === 'boolean' ? is_home : true,
        status: resolvedStatus,
        goals_for: resolvedGoalsFor,
        goals_against: resolvedGoalsAgainst,
        notes: typeof notes === 'string' ? notes.trim() : '',
      });

      return res.status(201).json({ match });
    });

  register('patch', '/matches/:id', async (req, res: Response, repo, scoped) => {
      const match = await repo.getMatchById(req.params.id);
      if (!match) {
        return res.status(404).json({ error: 'Match not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, match.school_id)) return;
      if (!(await assertCoachCategoryAccess(repo, req, res, match.category_id))) return;

      const {
        opponent,
        competition,
        match_date,
        kickoff_time,
        location,
        is_home,
        status,
        goals_for,
        goals_against,
        notes,
      } = req.body ?? {};

      if (match.tournament_id && isValidDateString(match_date)) {
        const tournament = await repo.getTournament(match.tournament_id);
        if (!tournament || !isCalendarDate(match_date) || match_date < tournament.start_date || match_date > tournament.end_date) {
          return res.status(400).json({ error: 'Match date is outside the tournament' });
        }
      }
      const eventFields = matchEventFields(req.body ?? {}, match);
      if (match.penalties_for != null && eventFields.penalties_for === undefined &&
        ((goals_for !== undefined && goals_for !== match.goals_for) ||
         (goals_against !== undefined && goals_against !== match.goals_against))) {
        eventFields.penalties_for = eventFields.penalties_against = null;
      }

      const updated = await repo.updateMatch(match.id, {
        ...eventFields,
        opponent: isNonEmptyString(opponent) ? opponent.trim() : undefined,
        competition: typeof competition === 'string' ? competition.trim() : undefined,
        match_date: isValidDateString(match_date) ? match_date : undefined,
        kickoff_time: isValidTimeString(kickoff_time) ? kickoff_time : undefined,
        location: typeof location === 'string' ? location.trim() : undefined,
        is_home: typeof is_home === 'boolean' ? is_home : undefined,
        status: VALID_MATCH_STATUSES.has(status) ? (status as MatchStatus) : undefined,
        goals_for: goals_for === null || isNonNegativeInt(goals_for) ? goals_for : undefined,
        goals_against: goals_against === null || isNonNegativeInt(goals_against) ? goals_against : undefined,
        notes: typeof notes === 'string' ? notes.trim() : undefined,
      });

      return res.json({ match: updated });
    });

  register('get', '/matches/:id/appearances', async (req, res: Response, repo, scoped) => {
      const match = await repo.getMatchById(req.params.id);
      if (!match) {
        return res.status(404).json({ error: 'Match not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, match.school_id)) return;
      if (!(await assertCoachCategoryAccess(repo, req, res, match.category_id))) return;

      const data = await repo.getMatchAppearances(match.id);
      return res.json(data);
    });

  register('post', '/matches/:id/appearances', async (req, res: Response, repo, scoped) => {
      const match = await repo.getMatchById(req.params.id);
      if (!match) {
        return res.status(404).json({ error: 'Match not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, match.school_id)) return;
      if (!(await assertCoachCategoryAccess(repo, req, res, match.category_id))) return;

      const { entries, goals_for, goals_against, mark_completed } = req.body ?? {};
      if (!Array.isArray(entries) || entries.length === 0) {
        return res.status(400).json({ error: 'entries array is required' });
      }

      const eventRoster = await repo.getMatchAppearances(match.id);
      const allowedPlayers = eventRoster && new Set(eventRoster.roster.map((item) => item.player_id));
      const normalizedEntries: UpsertMatchAppearanceEntry[] = [];
      for (const entry of entries) {
        if (!entry || !isNonEmptyString(entry.player_id) || typeof entry.played !== 'boolean') {
          return res.status(400).json({ error: 'Each appearance entry requires player_id and played boolean' });
        }
        const player = scoped && allowedPlayers?.has(entry.player_id)
          ? { id: entry.player_id, school_id: match.school_id } : await repo.getPlayerById(entry.player_id);
        if (!player) {
          return res.status(404).json({ error: `Player ${entry.player_id} not found` });
        }
        if (player.school_id !== match.school_id) {
          return res.status(403).json({ error: 'Forbidden: Player belongs to another school' });
        }
        if (allowedPlayers && !allowedPlayers.has(player.id)) {
          return res.status(403).json({ error: 'Player does not belong to the match roster' });
        }
        if (match.duration_minutes && isNonNegativeInt(entry.minutes_played) &&
          entry.minutes_played > match.duration_minutes) {
          return res.status(400).json({ error: 'Minutes exceed match duration' });
        }
        if (
          (entry.minutes_played != null && !isNonNegativeInt(entry.minutes_played)) ||
          (entry.goals != null && !isNonNegativeInt(entry.goals)) ||
          (entry.assists != null && !isNonNegativeInt(entry.assists)) ||
          (entry.yellow_cards !== undefined && !isNonNegativeInt(entry.yellow_cards)) ||
          (entry.red_cards !== undefined && !isNonNegativeInt(entry.red_cards))
        ) {
          return res.status(400).json({ error: 'Match stat numbers must be non-negative integers' });
        }

        const played = Boolean(entry.played);
        normalizedEntries.push({
          player_id: entry.player_id,
          played,
          unknown_stats: played ? (['minutes_played', 'goals', 'assists'] as const).filter((field) => entry[field] == null) : [],
          started: played ? Boolean(entry.started) : false,
          minutes_played: played && isNonNegativeInt(entry.minutes_played) ? entry.minutes_played : 0,
          goals: played && isNonNegativeInt(entry.goals) ? entry.goals : 0,
          assists: played && isNonNegativeInt(entry.assists) ? entry.assists : 0,
          yellow_cards: played && isNonNegativeInt(entry.yellow_cards) ? entry.yellow_cards : 0,
          red_cards: played && isNonNegativeInt(entry.red_cards) ? entry.red_cards : 0,
          notes: typeof entry.notes === 'string' ? entry.notes.trim() : '',
        });
      }

      const result = await repo.upsertMatchAppearances(match.id, {
        recorded_by_user_id: req.auth!.user.id,
        entries: normalizedEntries,
        goals_for: isNonNegativeInt(goals_for) ? goals_for : undefined,
        goals_against: isNonNegativeInt(goals_against) ? goals_against : undefined,
        mark_completed: mark_completed === true,
      });

      return res.json(result);
    });



  }
  if (group === 2) {
  register('get', '/scoring/events/:type/:id', async (req, res, repo, scoped) => {
    const type = scoringEventTypes.find((value) => value === req.params.type);
    const event = type && await getScoringEvent(repo, type, req.params.id);
    if (!event || !type) return res.sendStatus(404);
    if (!assertResourceBelongsToTenant(req, res, event.school_id)) return;
    if (!(await assertCoachCategoryAccess(repo, req, res, event.category_id))) return;
    const [allRecords, players, training] = await Promise.all([
      repo.listEventDiscipline(event.school_id, { eventId: req.params.id }),
      repo.listPlayers(event.school_id, { assignedCatIds: null, categoryId: event.category_id }),
      type === 'training' ? repo.getTrainingAttendance(event.id) : null,
    ]);
    const records = allRecords.filter((row) => row.event_type === type && row.category_id === event.category_id);
    const candidates = new Map(players.map((player) => [player.id, {
      id: player.id, name: `${player.first_name} ${player.last_name}`, expected: type === 'training' ||
        ('player_ids' in event && event.player_ids.includes(player.id)), legacy_status: null as string | null,
    }]));
    for (const item of training?.roster ?? []) {
      candidates.set(item.player_id, { id: item.player_id, name: `${item.first_name} ${item.last_name}`,
        expected: true, legacy_status: item.record?.status ?? null });
    }
    const invited = 'player_ids' in event ? event.player_ids : [];
    for (const id of new Set([...invited, ...records.map((record) => record.player_id)])) {
      if (candidates.has(id)) continue;
      const player = scoped && type !== 'training'
        ? await repo.getCompetitionPlayer?.(type, event.id, id) : await repo.getPlayerById(id);
      if (player?.school_id === event.school_id) candidates.set(id, {
        id, name: `${player.first_name} ${player.last_name}`, expected: invited.includes(id), legacy_status: null,
      });
    }
    return res.json({ records, players: [...candidates.values()], cancelled: event.cancelled });
  });
  register('post', '/scoring/events/:type/:id', async (req, res, repo, scoped) => {
    const type = scoringEventTypes.find((value) => value === req.params.type);
    const event = type && await getScoringEvent(repo, type, req.params.id);
    if (!event || !type) return res.sendStatus(404);
    if (!assertResourceBelongsToTenant(req, res, event.school_id)) return;
    if (!(await assertCoachCategoryAccess(repo, req, res, event.category_id))) return;
    if ('teams' in event && event.teams) return res.sendStatus(400);
    if (event.cancelled) return res.status(400).json({ error: 'Cancelled events cannot be classified' });

    const { player_id, status, expected, late_minutes, reason, reason_code } = req.body ?? {};
    const excusedReason = excusedAbsenceReasons.find((value) => value === reason_code);
    const classified = excusedReason && (status === 'absent_excused' || status === 'absent_unexcused')
      ? 'absent_excused' : disciplineStatuses.find((value) => value === status);
    if (!isNonEmptyString(player_id) || (status !== null && !classified) || typeof expected !== 'boolean' ||
      (late_minutes != null && (!classified?.startsWith('late_') || !isNonNegativeInt(late_minutes) || late_minutes < 1 || late_minutes > 32767)) ||
      (reason !== undefined && (typeof reason !== 'string' || reason.length > 1000)) ||
      (reason_code != null && (!excusedReason || classified !== 'absent_excused'))) {
      return res.status(400).json({ error: 'Invalid attendance classification' });
    }
    const player = scoped && type !== 'training'
      ? await repo.getCompetitionPlayer?.(type, event.id, player_id) : await repo.getPlayerById(player_id);
    if (!player || player.school_id !== event.school_id) return res.sendStatus(403);
    const existing = (await repo.listEventDiscipline(event.school_id, { playerId: player_id, eventId: event.id }))
      .find((record) => record.event_type === type);
    const training = type === 'training' ? await repo.getTrainingAttendance(event.id) : null;
    const trainingMember = training?.roster.some((item) => item.player_id === player_id) ?? false;
    const invited = 'player_ids' in event && event.player_ids.includes(player_id);
    if (player.category_id !== event.category_id && !existing && !trainingMember && !invited) return res.sendStatus(403);
    const actualExpected = type === 'match' ? expected : type === 'tournament' ? invited : trainingMember;
    if (classified === 'absent_unexcused' && !actualExpected) {
      return res.status(400).json({ error: 'Only an expected player can be marked unexcused absent' });
    }
    const caller = req.auth!.user;
    const excuse = { status: classified ?? null, late_minutes: late_minutes ?? null,
      reason: typeof reason === 'string' ? reason.trim() : '', reason_code: excusedReason ?? null };
    if (caller.role === UserRole.ASSISTANT_COACH &&
        ((type === 'match' && actualExpected !== (existing?.expected ?? false)) || changesExcuse(existing, excuse))) {
      return res.status(403).json({ error: 'EXCUSED_CLASSIFICATION_FORBIDDEN' });
    }

    if (classified && event.date > scoringToday()) return res.status(400).json({ error: 'Attendance cannot be classified before the event' });
    const rules = await repo.listScoringRules(event.school_id);
    const activeRules = rulesForEvent(rules, event.date, existing);
    const record = await repo.saveEventDiscipline({
      event_id: event.id, event_type: type, event_date: event.date, school_id: event.school_id,
      category_id: event.category_id, season_id: event.season_id, player_id,
      expected: actualExpected, ...excuse, changed_by: caller.id, changed_at: new Date().toISOString(),
      rules_pinned: Boolean(classified || existing?.rules_pinned),
      rule_id: 'effective_on' in activeRules ? (activeRules as ScoringRuleVersion).id : null,
    }, existing?.changed_at ?? null);
    return res.json({ record });
  });

  register('get', '/players/:id/scoring', async (req, res, repo, scoped) => {
    const player = scoped ? { id: req.params.id, school_id: req.auth!.user.school_id, category_id: '' }
      : await repo.getPlayerById(req.params.id);
    if (!player) return res.sendStatus(404);
    if (!assertResourceBelongsToTenant(req, res, player.school_id)) return;
    const caller = req.auth!.user;
    const parent = caller.role === UserRole.PARENT;
    if (parent) {
      if (!(await assertParentLinkedToPlayer(repo, req, res, player.id))) return;
    } else if (!scoped && !(await assertCoachCategoryAccess(repo, req, res, player.category_id))) return;
    const { from, to, seasonId, categoryId } = req.query;
    if ((from !== undefined && !isCalendarDate(from)) || (to !== undefined && !isCalendarDate(to)) || (from && to && from > to)) {
      return res.status(400).json({ error: 'Invalid scoring date range' });
    }
    const categoryIds = caller.role === UserRole.HEAD_COACH || caller.role === UserRole.ASSISTANT_COACH
      ? await repo.getAssignedCategoryIdsForCoach(caller.id, player.school_id) : undefined;
    if (typeof categoryId === 'string' && categoryIds && !categoryIds.has(categoryId)) return res.sendStatus(403);
    const { events, summary } = await playerScoring(repo, player, {
      categoryIds: typeof categoryId === 'string' ? new Set([categoryId]) : categoryIds, from: isCalendarDate(from) ? from : undefined, to: isCalendarDate(to) ? to : undefined,
      seasonId: typeof seasonId === 'string' ? seasonId : undefined,
    });
    if (scoped && !events.length && !await repo.getPlayerById(player.id)) return res.sendStatus(404);
    return res.json({
      summary,
      events: parent ? events.map(({ reason, deduction, absence_contribution, ...event }) => event) : events,
    });
  });

  }
}


type ReportingHandler = (req: AuthenticatedRequest, res: Response, repo: AcademyRepository, scoped?: boolean) => Promise<unknown>;
export type ReportingRegistrar = (method: 'get' | 'post', path: string | string[], handler: ReportingHandler) => void;

export async function submitReportingRequest(req: AuthenticatedRequest, res: Response, repo: AcademyRepository) {
    res.setHeader('Cache-Control', 'no-store');
    const caller = req.auth!.user;
    if (caller.role === UserRole.PARENT && req.body?.configuration?.template !== 'parent') {
      return res.status(403).json({ error: 'Parent reports are restricted to linked children' });
    }
    const config = parseReportConfiguration(req.body?.configuration);
      if (caller.role === UserRole.SUPERADMIN && !config.schoolId?.trim()) {
      return res.status(400).json({ error: 'Select a school for the report' });
    }
    const target = await resolveScopedSchoolId(req, res, repo, config.schoolId);
    if (!target) return;
    const exporting = !req.path.endsWith('/generate');
    const revision = req.body?.revision;
    if (exporting && (typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision))) {
      return res.status(400).json({ error: 'Invalid report revision' });
    }
    const document = config.template === 'parent'
      ? await buildParentReport(repo, target, caller, config)
      : await buildGeneratedReport(repo, target, caller, config);
    if (!exporting) return res.json({ document });
    if (revision !== document.revision) return res.status(409).json({ error: 'Report data changed. Refresh the preview before exporting.' });
    if (req.path.endsWith('/validate-print')) return res.status(204).end();
    const section = req.body?.section;
    if (section !== undefined && (typeof section !== 'string' || !document.sections.some((item) => item.id === section && item.showTable))) {
      return res.status(400).json({ error: 'Select a visible table section' });
    }
    if (req.path.endsWith('/generated-xlsx')) {
      const { generatedReportXlsx } = await import('../report-xlsx.ts');
      try {
        const workbook = await generatedReportXlsx(document, section, config);
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        const suffix = section ? `-${section}` : '';
        res.setHeader('Content-Disposition', `attachment; filename="academy-${config.template}${suffix}-${scoringToday()}.xlsx"`);
        return res.send(workbook);
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'REPORT_XLSX_TOO_LARGE') {
          return res.status(413).json({ error: error.message });
        }
        throw error;
      }
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="academy-${config.template}-${scoringToday()}.csv"`);
    return res.send(generatedReportCsv(document, section));
  }

export function registerReportingHandlers(register: ReportingRegistrar, group: 'dashboard' | 'reporting') {
  if (group === 'dashboard') {
  register('get', '/dashboard', async (req, res, repo, scoped) => {
      const user = req.auth!.user;
      const { schoolId, seasonId, categoryId } = req.query;
      if (Object.keys(req.query).some((key) => !['schoolId', 'seasonId', 'categoryId'].includes(key)) ||
        [schoolId, seasonId, categoryId].some((value) => value !== undefined && !isNonEmptyString(value))) {
        return res.status(400).json({ error: 'Invalid dashboard scope' });
      }
      if ((seasonId !== undefined || categoryId !== undefined) &&
        (user.role === UserRole.PARENT || user.role === UserRole.SUPERADMIN)) {
        return res.status(403).json({ error: 'Dashboard scope is not authorized' });
      }
      const requestedSchoolId = typeof schoolId === 'string' ? schoolId : undefined;
      if (scoped && user.role === UserRole.SUPERADMIN) return res.json(await repo.getDashboardSummary(user, user.school_id));
      const scopedSchoolId = await resolveScopedSchoolId(req, res, repo, requestedSchoolId);
      if (!scopedSchoolId) return;

      if (seasonId !== undefined || categoryId !== undefined) {
        const category = isNonEmptyString(categoryId) ? await repo.getCategoryById(categoryId) : null;
        const selectedSeason = isNonEmptyString(seasonId) ? seasonId : category?.season_id;
        const season = selectedSeason ? await repo.getSeasonById(selectedSeason) : null;
        const assignments = category && dashboardCoach(user.role) ? await repo.getAssignedCategoryIdsForCoach(user.id, scopedSchoolId) : null;
        if ((categoryId && (!category || category.school_id !== scopedSchoolId || category.season_id !== selectedSeason ||
          (assignments && !assignments.has(category.id)))) || (selectedSeason && season?.school_id !== scopedSchoolId)) {
          return res.status(403).json({ error: 'Dashboard scope is not authorized' });
        }
        return res.json(await repo.getDashboardSummary(user, scopedSchoolId, { seasonId: selectedSeason, categoryId: category?.id }));
      }
      const summary = await repo.getDashboardSummary(user, scopedSchoolId);
      return res.json(summary);
    });

  for (const [suffix, mode] of [['', 'summary'], ['/calendar', 'calendar'], ['/obligations', 'obligations']] as const) {
    register('get', '/dashboard/advanced' + suffix, (req, res, repo) => advancedDashboard(repo, req, res, mode));
  }

    return;
  }
  register('get', '/analytics', async (req, res, repo) => {
      const caller = req.auth!.user;
      const requestedSchoolId = typeof req.query.schoolId === 'string' ? req.query.schoolId : undefined;
      const scopedSchoolId = await resolveScopedSchoolId(req, res, repo, requestedSchoolId);
      if (!scopedSchoolId) return;

      const seasonIdFilter =
        typeof req.query.seasonId === 'string' && req.query.seasonId !== 'ALL' ? req.query.seasonId : undefined;
      const categoryIdFilter =
        typeof req.query.categoryId === 'string' && req.query.categoryId !== 'ALL'
          ? req.query.categoryId
          : undefined;

      const isCoach = caller.role === UserRole.HEAD_COACH || caller.role === UserRole.ASSISTANT_COACH;
      const assignedCatIds = isCoach ? await repo.getAssignedCategoryIdsForCoach(caller.id, scopedSchoolId) : null;

      if (seasonIdFilter) {
        const season = await repo.getSeasonById(seasonIdFilter);
        if (!season || season.school_id !== scopedSchoolId) {
          return res.status(403).json({ error: 'Forbidden: Season belongs to another school or does not exist' });
        }
      }

      if (categoryIdFilter) {
        const cat = await repo.getCategoryById(categoryIdFilter);
        if (!cat || cat.school_id !== scopedSchoolId) {
          return res.status(403).json({ error: 'Forbidden: Category belongs to another school or does not exist' });
        }
        if (assignedCatIds && !assignedCatIds.has(categoryIdFilter)) {
          return res.status(403).json({ error: 'Forbidden: Coach is not assigned to this category' });
        }
      }

      const { dateFrom, dateTo, playerId, statSource, statSemester } = req.query;
      const statistical = statSource !== undefined || statSemester !== undefined;
      const statistics = (statSource === 'periodic' || statSource === 'final') && (statSemester === 'autumn' || statSemester === 'spring')
        ? { source: statSource, semester: statSemester } as const : undefined;
      if (statistical && (!statistics || !seasonIdFilter)) return res.status(400).json({ error: 'Select a season, half-season and confirmed evaluation source' });
      if (playerId !== undefined && !isNonEmptyString(playerId)) return res.status(400).json({ error: 'Invalid player filter' });
      if ((dateFrom !== undefined && !isCalendarDate(dateFrom)) || (dateTo !== undefined && !isCalendarDate(dateTo)) ||
        (typeof dateFrom === 'string' && typeof dateTo === 'string' && dateFrom > dateTo)) {
        return res.status(400).json({ error: 'Invalid analytics date range' });
      }

      const analytics = await repo.getAnalyticsOverview(scopedSchoolId, {
        assignedCatIds,
        statistics,
        seasonId: seasonIdFilter,
        categoryId: categoryIdFilter,
        playerId: typeof playerId === 'string' ? playerId : undefined,
        dateFrom: isCalendarDate(dateFrom) ? dateFrom : undefined,
        dateTo: isCalendarDate(dateTo) ? dateTo : undefined,
      });

      return statistics ? res.json({ statistics: analytics.details.statistics }) : res.json({ analytics });
    });

  // ---------------------------------------------------------------------------
  // 14. REPORTS & CSV EXPORTS (PHASE 4)
  // ---------------------------------------------------------------------------
  register('get', '/reports/metadata', async (req, res, repo) => {
    res.setHeader('Cache-Control', 'no-store');
    const caller = req.auth!.user;
    const { schoolId, seasonId, categoryId } = req.query;
    if ([schoolId, seasonId, categoryId].some((value) => value !== undefined && typeof value !== 'string')) {
      return res.status(400).json({ error: 'Invalid report filter' });
    }
    const schools = caller.role === UserRole.SUPERADMIN
      ? (await repo.listSchoolsWithCounts()).map(({ id, name }) => ({ id, name })) : [];
    if (caller.role === UserRole.SUPERADMIN && !schoolId) return res.json({ schools });
    const target = await resolveScopedSchoolId(req, res, repo, typeof schoolId === 'string' ? schoolId : undefined);
    if (!target) return;
    const season = typeof seasonId === 'string' ? seasonId : undefined;
    const category = typeof categoryId === 'string' ? categoryId : undefined;
    const meta = await reportMetadata(repo, target, caller, season, category);
    const overview = await repo.getAnalyticsOverview(target, { assignedCatIds: meta.assignedCatIds, seasonId: season, categoryId: category });
    return res.json({
      schools, school: { id: meta.school.id, name: meta.school.name }, seasons: meta.seasons, semesters: meta.semesters,
      categories: meta.categories.map(({ id, name, season_id }) => ({ id, name, season_id })),
      tournaments: meta.tournaments.map(({ id, name, category_id, season_id }) => ({ id, name, category_id, season_id })),
      players: overview.details.dashboard.players,
    });
  });

  for (const path of ['/reports/generate', '/reports/generated-csv', '/reports/generated-xlsx', '/reports/validate-print']) {
    register('post', path, submitReportingRequest);
  }
  register('get', ['/reports/preview', '/reports/csv'], async (req, res, repo) => {
      res.setHeader('Cache-Control', 'no-store');
      const caller = req.auth!.user;
      const { schoolId, type, lang, seasonId, categoryId, dateFrom, dateTo, periodLabel, revision } = req.query;
      if (caller.role === UserRole.SUPERADMIN && (typeof schoolId !== 'string' || !schoolId.trim())) {
        return res.status(400).json({ error: 'Select a school for the report' });
      }
      const scopedSchoolId = await resolveScopedSchoolId(req, res, repo, typeof schoolId === 'string' ? schoolId : undefined);
      if (!scopedSchoolId) return;

      const reportType = type ?? ReportType.ATTENDANCE;
      if (typeof reportType !== 'string' || !VALID_REPORT_TYPES.has(reportType)) {
        return res.status(400).json({ error: 'Invalid report type' });
      }
      const from = typeof dateFrom === 'string' ? dateFrom.trim() : dateFrom;
      const to = typeof dateTo === 'string' ? dateTo.trim() : dateTo;
      if ((from !== undefined && !isCalendarDate(from)) || (to !== undefined && !isCalendarDate(to)) ||
        (typeof from === 'string' && typeof to === 'string' && from > to)) {
        return res.status(400).json({ error: 'Invalid report date range' });
      }
      if (reportType === ReportType.ROSTER && (from || to)) {
        return res.status(400).json({ error: 'The current roster does not accept a date range' });
      }
      if (revision !== undefined && (typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision))) {
        return res.status(400).json({ error: 'Invalid report revision' });
      }

      const seasonFilter = typeof seasonId === 'string' && seasonId !== 'ALL' ? seasonId : undefined;
      const categoryFilter = typeof categoryId === 'string' && categoryId !== 'ALL' ? categoryId : undefined;
      const isCoach = caller.role === UserRole.HEAD_COACH || caller.role === UserRole.ASSISTANT_COACH;
      const assignedCatIds = isCoach ? await repo.getAssignedCategoryIdsForCoach(caller.id, scopedSchoolId) : null;

      if (seasonFilter) {
        const season = await repo.getSeasonById(seasonFilter);
        if (!season || season.school_id !== scopedSchoolId) {
          return res.status(403).json({ error: 'Forbidden: Season belongs to another school or does not exist' });
        }
      }
      if (categoryFilter) {
        const category = await repo.getCategoryById(categoryFilter);
        if (!category || category.school_id !== scopedSchoolId || (assignedCatIds && !assignedCatIds.has(categoryFilter))) {
          return res.status(403).json({ error: 'Forbidden: Report category is outside the authorized scope' });
        }
        if (seasonFilter && category.season_id !== seasonFilter) {
          return res.status(400).json({ error: 'Category is outside the selected season' });
        }
      }

      const report = await buildReportDocument(repo, scopedSchoolId, {
        type: reportType as ReportType, language: lang === 'en' ? 'en' : 'hr', assignedCatIds,
        seasonId: seasonFilter, categoryId: categoryFilter,
        dateFrom: isCalendarDate(from) ? from : undefined, dateTo: isCalendarDate(to) ? to : undefined,
        periodLabel: typeof periodLabel === 'string' ? periodLabel.trim().slice(0, 160) || undefined : undefined,
      });
      if (req.path === '/reports/preview') return res.json({ report });
      if (revision && revision !== report.revision) {
        return res.status(409).json({ error: 'Report data changed. Refresh the preview before exporting.' });
      }

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="academy-${reportType}-${scoringToday()}.csv"`);
      return res.status(200).send(reportCsv(report, Boolean(revision)));
    });

}
