import crypto from 'node:crypto';
import { Router, type Response } from 'express';
import {
  AbsenceReason,
  AttendanceStatus,
  CoachAssignmentRole,
  DominantFoot,
  PlayerGender,
  PlayerPosition,
  PlayerStatus,
  TrainingFocus,
  TrainingStatus,
  UserRole,
  type AttendanceRecord,
  type DashboardSummary,
  type Player,
  type TrainingSession,
} from '../../shared/types.ts';
import type { AcademyDataStore } from '../db/store.ts';
import {
  assertCoachCategoryAccess,
  assertResourceBelongsToTenant,
  requireAuth,
  requireRole,
  resolveScopedSchoolId,
  type AuthenticatedRequest,
} from '../middleware/security.ts';
import { hashPassword, signSessionToken, verifyPassword } from '../security/auth.ts';

const VALID_ROLES = new Set<string>(Object.values(UserRole));
const VALID_STATUSES = new Set<string>(Object.values(PlayerStatus));
const VALID_FEET = new Set<string>(Object.values(DominantFoot));
const VALID_POSITIONS = new Set<string>(Object.values(PlayerPosition));
const VALID_GENDERS = new Set<string>(Object.values(PlayerGender));
const VALID_TRAINING_STATUSES = new Set<string>(Object.values(TrainingStatus));
const VALID_TRAINING_FOCUSES = new Set<string>(Object.values(TrainingFocus));
const VALID_ATTENDANCE_STATUSES = new Set<string>(Object.values(AttendanceStatus));
const VALID_ABSENCE_REASONS = new Set<string>(Object.values(AbsenceReason));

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

export function createApiRouter(store: AcademyDataStore): Router {
  const router = Router();
  const auth = requireAuth(store);

  // ---------------------------------------------------------------------------
  // 1. AUTHENTICATION
  // ---------------------------------------------------------------------------
  router.post('/auth/login', (req, res: Response) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const user = store.findUserByEmail(email);
    if (!user || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    if (!user.active) {
      return res.status(403).json({ error: 'User account is deactivated' });
    }

    const school = store.schools.get(user.school_id);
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
      user: store.toPublicUser(user),
      school,
    });
  });

  router.post('/auth/logout', auth, (req: AuthenticatedRequest, res: Response) => {
    if (req.auth?.tokenJti) {
      store.revokedTokenIds.add(req.auth.tokenJti);
    }
    return res.json({ success: true });
  });

  router.get('/auth/me', auth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.auth!.user;
    const school = store.schools.get(user.school_id) ?? null;
    return res.json({
      user: store.toPublicUser(user),
      school,
    });
  });

  // ---------------------------------------------------------------------------
  // 2. DASHBOARD SUMMARY (ROLE-BASED)
  // ---------------------------------------------------------------------------
  router.get('/dashboard', auth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.auth!.user;
    const requestedSchoolId = typeof req.query.schoolId === 'string' ? req.query.schoolId : undefined;
    const scopedSchoolId = resolveScopedSchoolId(req, res, store, requestedSchoolId);
    if (!scopedSchoolId) return;

    if (user.role === UserRole.SUPERADMIN) {
      const allSchools = Array.from(store.schools.values());
      const activeSchools = allSchools.filter((s) => s.active);
      const summary: DashboardSummary = {
        role: user.role,
        total_schools: allSchools.length,
        active_schools: activeSchools.length,
        total_users: store.users.size,
      };
      return res.json(summary);
    }

    const school = store.schools.get(scopedSchoolId)!;
    const schoolSeasons = Array.from(store.seasons.values()).filter((s) => s.school_id === scopedSchoolId);
    const activeSeason = schoolSeasons.find((s) => s.is_current) ?? schoolSeasons[0] ?? null;

    if (user.role === UserRole.SCHOOL_ADMIN) {
      const coaches = Array.from(store.users.values()).filter(
        (u) =>
          u.school_id === scopedSchoolId &&
          (u.role === UserRole.HEAD_COACH || u.role === UserRole.ASSISTANT_COACH)
      );
      const categories = Array.from(store.categories.values()).filter(
        (c) => c.school_id === scopedSchoolId && (!activeSeason || c.season_id === activeSeason.id)
      );
      const players = Array.from(store.players.values()).filter((p) => p.school_id === scopedSchoolId);
      const trainings = Array.from(store.trainingSessions.values()).filter(
        (tr) => tr.school_id === scopedSchoolId && (!activeSeason || tr.season_id === activeSeason.id)
      );
      const completedTrainings = trainings.filter((tr) => tr.status === TrainingStatus.COMPLETED);
      const attendanceRecords = Array.from(store.attendanceRecords.values()).filter(
        (a) => a.school_id === scopedSchoolId && (!activeSeason || a.season_id === activeSeason.id)
      );
      const presentCount = attendanceRecords.filter(
        (a) => a.status === AttendanceStatus.PRESENT || a.status === AttendanceStatus.LATE
      ).length;
      const attendanceRate =
        attendanceRecords.length > 0 ? Math.round((presentCount / attendanceRecords.length) * 100) : null;

      const summary: DashboardSummary = {
        role: user.role,
        school_name: school.name,
        school_short_name: school.short_name,
        school_logo: school.logo,
        coach_count: coaches.length,
        category_count: categories.length,
        player_count: players.length,
        training_count: trainings.length,
        completed_training_count: completedTrainings.length,
        attendance_rate: attendanceRate,
        active_season_name: activeSeason?.name ?? null,
      };
      return res.json(summary);
    }

    // HEAD_COACH & ASSISTANT_COACH
    const assignedCatIds = store.getAssignedCategoryIdsForCoach(user.id, scopedSchoolId);
    const assignedCategories = Array.from(store.categories.values())
      .filter((c) => c.school_id === scopedSchoolId && assignedCatIds.has(c.id))
      .map((c) => store.getCategoryWithDetails(c));

    const playerCount = Array.from(store.players.values()).filter(
      (p) => p.school_id === scopedSchoolId && assignedCatIds.has(p.category_id)
    ).length;

    const trainings = Array.from(store.trainingSessions.values()).filter(
      (tr) => tr.school_id === scopedSchoolId && assignedCatIds.has(tr.category_id)
    );
    const completedTrainings = trainings.filter((tr) => tr.status === TrainingStatus.COMPLETED);
    const attendanceRecords = Array.from(store.attendanceRecords.values()).filter(
      (a) => a.school_id === scopedSchoolId && assignedCatIds.has(a.category_id)
    );
    const presentCount = attendanceRecords.filter(
      (a) => a.status === AttendanceStatus.PRESENT || a.status === AttendanceStatus.LATE
    ).length;
    const attendanceRate =
      attendanceRecords.length > 0 ? Math.round((presentCount / attendanceRecords.length) * 100) : null;

    const summary: DashboardSummary = {
      role: user.role,
      school_name: school.name,
      school_short_name: school.short_name,
      school_logo: school.logo,
      category_count: assignedCategories.length,
      player_count: playerCount,
      training_count: trainings.length,
      completed_training_count: completedTrainings.length,
      attendance_rate: attendanceRate,
      active_season_name: activeSeason?.name ?? null,
      assigned_categories: assignedCategories,
    };
    return res.json(summary);
  });

  // ---------------------------------------------------------------------------
  // 3. SCHOOLS (SUPERADMIN PLATFORM + SCHOOL_ADMIN OWN SCHOOL)
  // ---------------------------------------------------------------------------
  router.get('/schools', auth, requireRole(UserRole.SUPERADMIN), (_req: AuthenticatedRequest, res: Response) => {
    const schools = Array.from(store.schools.values()).map((school) => {
      const userCount = Array.from(store.users.values()).filter((u) => u.school_id === school.id).length;
      const playerCount = Array.from(store.players.values()).filter((p) => p.school_id === school.id).length;
      const categoryCount = Array.from(store.categories.values()).filter((c) => c.school_id === school.id).length;
      return {
        ...school,
        user_count: userCount,
        player_count: playerCount,
        category_count: categoryCount,
      };
    });
    return res.json({ schools });
  });

  router.post('/schools', auth, requireRole(UserRole.SUPERADMIN), (req: AuthenticatedRequest, res: Response) => {
    const { name, short_name, address, city, country, contact_email, phone, initial_admin } = req.body ?? {};
    if (!isNonEmptyString(name) || !isNonEmptyString(short_name)) {
      return res.status(400).json({ error: 'School name and short_name are required' });
    }

    const now = new Date().toISOString();
    const schoolId = crypto.randomUUID();
    const school = {
      id: schoolId,
      name: name.trim(),
      short_name: short_name.trim(),
      logo: null,
      address: typeof address === 'string' ? address.trim() : '',
      city: typeof city === 'string' ? city.trim() : '',
      country: typeof country === 'string' ? country.trim() : '',
      contact_email: typeof contact_email === 'string' ? contact_email.trim() : '',
      phone: typeof phone === 'string' ? phone.trim() : '',
      active: true,
      is_demo: false,
      created_at: now,
      updated_at: now,
    };
    store.schools.set(schoolId, school);

    // Seed default season 2026/27 for the new school
    const seasonId = crypto.randomUUID();
    store.seasons.set(seasonId, {
      id: seasonId,
      school_id: schoolId,
      name: '2026/27',
      start_date: '2026-08-01',
      end_date: '2027-06-30',
      is_current: true,
      active: true,
      created_at: now,
      updated_at: now,
    });

    let createdAdmin = null;
    if (
      initial_admin &&
      isNonEmptyString(initial_admin.email) &&
      isNonEmptyString(initial_admin.password) &&
      isNonEmptyString(initial_admin.first_name) &&
      isNonEmptyString(initial_admin.last_name)
    ) {
      const emailNormalized = initial_admin.email.trim().toLowerCase();
      if (store.findUserByEmail(emailNormalized)) {
        return res.status(409).json({ error: 'Admin email already exists' });
      }
      const adminId = crypto.randomUUID();
      const adminUser = {
        id: adminId,
        school_id: schoolId,
        first_name: initial_admin.first_name.trim(),
        last_name: initial_admin.last_name.trim(),
        email: emailNormalized,
        password_hash: hashPassword(initial_admin.password),
        role: UserRole.SCHOOL_ADMIN,
        active: true,
        is_demo: false,
        created_at: now,
        updated_at: now,
      };
      store.users.set(adminId, adminUser);
      createdAdmin = store.toPublicUser(adminUser);
    }

    return res.status(201).json({ school, initial_admin: createdAdmin });
  });

  router.patch(
    '/schools/:id/status',
    auth,
    requireRole(UserRole.SUPERADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const school = store.schools.get(req.params.id);
      if (!school) {
        return res.status(404).json({ error: 'School not found' });
      }
      if (typeof req.body?.active !== 'boolean') {
        return res.status(400).json({ error: 'active boolean is required' });
      }
      school.active = req.body.active;
      school.updated_at = new Date().toISOString();
      return res.json({ school });
    }
  );

  router.get('/schools/current', auth, (req: AuthenticatedRequest, res: Response) => {
    const requestedSchoolId = typeof req.query.schoolId === 'string' ? req.query.schoolId : undefined;
    const scopedSchoolId = resolveScopedSchoolId(req, res, store, requestedSchoolId);
    if (!scopedSchoolId) return;

    const school = store.schools.get(scopedSchoolId);
    if (!school) {
      return res.status(404).json({ error: 'School not found' });
    }
    return res.json({ school });
  });

  router.get('/schools/:id', auth, (req: AuthenticatedRequest, res: Response) => {
    const school = store.schools.get(req.params.id);
    if (!school) {
      return res.status(404).json({ error: 'School not found' });
    }
    if (!assertResourceBelongsToTenant(req, res, school.id)) return;
    return res.json({ school });
  });

  router.patch(
    '/schools/:id',
    auth,
    requireRole(UserRole.SCHOOL_ADMIN, UserRole.SUPERADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const school = store.schools.get(req.params.id);
      if (!school) {
        return res.status(404).json({ error: 'School not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, school.id)) return;

      const { name, short_name, address, city, country, contact_email, phone } = req.body ?? {};
      if (name !== undefined && !isNonEmptyString(name)) {
        return res.status(400).json({ error: 'School name cannot be empty' });
      }
      if (short_name !== undefined && !isNonEmptyString(short_name)) {
        return res.status(400).json({ error: 'Short name cannot be empty' });
      }

      if (isNonEmptyString(name)) school.name = name.trim();
      if (isNonEmptyString(short_name)) school.short_name = short_name.trim();
      if (typeof address === 'string') school.address = address.trim();
      if (typeof city === 'string') school.city = city.trim();
      if (typeof country === 'string') school.country = country.trim();
      if (typeof contact_email === 'string') school.contact_email = contact_email.trim();
      if (typeof phone === 'string') school.phone = phone.trim();
      school.updated_at = new Date().toISOString();

      return res.json({ school });
    }
  );

  router.post(
    '/schools/:id/logo',
    auth,
    requireRole(UserRole.SCHOOL_ADMIN, UserRole.SUPERADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const school = store.schools.get(req.params.id);
      if (!school) {
        return res.status(404).json({ error: 'School not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, school.id)) return;

      const { logo } = req.body ?? {};
      if (logo === null) {
        school.logo = null;
        school.updated_at = new Date().toISOString();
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

      school.logo = logo;
      school.updated_at = new Date().toISOString();
      return res.json({ school });
    }
  );

  // ---------------------------------------------------------------------------
  // 4. USERS & MULTI-CATEGORY COACH ASSIGNMENTS
  // ---------------------------------------------------------------------------
  router.get(
    '/users',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const caller = req.auth!.user;
      const requestedSchoolId = typeof req.query.schoolId === 'string' ? req.query.schoolId : undefined;

      if (caller.role === UserRole.SUPERADMIN && !requestedSchoolId) {
        const users = Array.from(store.users.values()).map((u) => store.toPublicUser(u));
        return res.json({ users });
      }

      const scopedSchoolId = resolveScopedSchoolId(req, res, store, requestedSchoolId);
      if (!scopedSchoolId) return;

      const users = Array.from(store.users.values())
        .filter((u) => u.school_id === scopedSchoolId)
        .map((u) => store.toPublicUser(u));

      return res.json({ users });
    }
  );

  router.post(
    '/users',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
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

      const targetSchoolId = resolveScopedSchoolId(req, res, store, school_id);
      if (!targetSchoolId) return;

      const normalizedEmail = email.trim().toLowerCase();
      if (store.findUserByEmail(normalizedEmail)) {
        return res.status(409).json({ error: 'A user with this email already exists' });
      }

      const now = new Date().toISOString();
      const userId = crypto.randomUUID();
      const newUser = {
        id: userId,
        school_id: targetSchoolId,
        first_name: first_name.trim(),
        last_name: last_name.trim(),
        email: normalizedEmail,
        password_hash: hashPassword(password),
        role: role as UserRole,
        active: typeof active === 'boolean' ? active : true,
        is_demo: false,
        created_at: now,
        updated_at: now,
      };

      store.users.set(userId, newUser);

      if (
        Array.isArray(category_assignments) &&
        (role === UserRole.HEAD_COACH || role === UserRole.ASSISTANT_COACH)
      ) {
        const validAssignments: Array<{ category_id: string; assignment_role: CoachAssignmentRole }> = [];
        for (const item of category_assignments) {
          if (!item || typeof item.category_id !== 'string') continue;
          const cat = store.categories.get(item.category_id);
          if (!cat || cat.school_id !== targetSchoolId) {
            return res.status(403).json({ error: 'Forbidden: Category does not belong to target school' });
          }
          const assignmentRole =
            item.assignment_role === CoachAssignmentRole.HEAD_COACH
              ? CoachAssignmentRole.HEAD_COACH
              : CoachAssignmentRole.ASSISTANT_COACH;
          validAssignments.push({ category_id: cat.id, assignment_role: assignmentRole });
        }
        store.setCoachCategoryAssignments(targetSchoolId, userId, validAssignments);
      }

      return res.status(201).json({ user: store.toPublicUser(newUser) });
    }
  );

  router.patch(
    '/users/:id',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const targetUser = store.users.get(req.params.id);
      if (!targetUser) {
        return res.status(404).json({ error: 'User not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, targetUser.school_id)) return;

      const caller = req.auth!.user;
      const { first_name, last_name, email, role, active, password, category_assignments } = req.body ?? {};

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

      if (isNonEmptyString(email)) {
        const normalized = email.trim().toLowerCase();
        const existing = store.findUserByEmail(normalized);
        if (existing && existing.id !== targetUser.id) {
          return res.status(409).json({ error: 'Email is already in use by another account' });
        }
        targetUser.email = normalized;
      }

      if (isNonEmptyString(first_name)) targetUser.first_name = first_name.trim();
      if (isNonEmptyString(last_name)) targetUser.last_name = last_name.trim();
      if (role !== undefined) targetUser.role = role as UserRole;
      if (typeof active === 'boolean') targetUser.active = active;
      if (typeof password === 'string' && password.length > 0) {
        if (password.length < 8) {
          return res.status(400).json({ error: 'Password must be at least 8 characters long' });
        }
        targetUser.password_hash = hashPassword(password);
      }
      targetUser.updated_at = new Date().toISOString();

      if (Array.isArray(category_assignments)) {
        const validAssignments: Array<{ category_id: string; assignment_role: CoachAssignmentRole }> = [];
        for (const item of category_assignments) {
          if (!item || typeof item.category_id !== 'string') continue;
          const cat = store.categories.get(item.category_id);
          if (!cat || cat.school_id !== targetUser.school_id) {
            return res.status(403).json({ error: 'Forbidden: Category does not belong to user school' });
          }
          const assignmentRole =
            item.assignment_role === CoachAssignmentRole.HEAD_COACH
              ? CoachAssignmentRole.HEAD_COACH
              : CoachAssignmentRole.ASSISTANT_COACH;
          validAssignments.push({ category_id: cat.id, assignment_role: assignmentRole });
        }
        store.setCoachCategoryAssignments(targetUser.school_id, targetUser.id, validAssignments);
      }

      return res.json({ user: store.toPublicUser(targetUser) });
    }
  );

  // ---------------------------------------------------------------------------
  // 5. SEASONS
  // ---------------------------------------------------------------------------
  router.get('/seasons', auth, (req: AuthenticatedRequest, res: Response) => {
    const requestedSchoolId = typeof req.query.schoolId === 'string' ? req.query.schoolId : undefined;
    const scopedSchoolId = resolveScopedSchoolId(req, res, store, requestedSchoolId);
    if (!scopedSchoolId) return;

    const seasons = Array.from(store.seasons.values())
      .filter((s) => s.school_id === scopedSchoolId)
      .sort((a, b) => b.name.localeCompare(a.name));

    return res.json({ seasons });
  });

  router.post(
    '/seasons',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const { name, start_date, end_date, is_current, school_id } = req.body ?? {};
      const scopedSchoolId = resolveScopedSchoolId(req, res, store, school_id);
      if (!scopedSchoolId) return;

      if (!isNonEmptyString(name) || !isValidDateString(start_date) || !isValidDateString(end_date)) {
        return res.status(400).json({ error: 'Season name, start_date (YYYY-MM-DD), and end_date are required' });
      }

      for (const existing of store.seasons.values()) {
        if (existing.school_id === scopedSchoolId && existing.name.toLowerCase() === name.trim().toLowerCase()) {
          return res.status(409).json({ error: 'Season with this name already exists in the school' });
        }
      }

      const makeCurrent = Boolean(is_current);
      if (makeCurrent) {
        for (const existing of store.seasons.values()) {
          if (existing.school_id === scopedSchoolId) {
            existing.is_current = false;
          }
        }
      }

      const now = new Date().toISOString();
      const id = crypto.randomUUID();
      const season = {
        id,
        school_id: scopedSchoolId,
        name: name.trim(),
        start_date,
        end_date,
        is_current: makeCurrent,
        active: true,
        created_at: now,
        updated_at: now,
      };
      store.seasons.set(id, season);
      return res.status(201).json({ season });
    }
  );

  router.patch(
    '/seasons/:id',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const season = store.seasons.get(req.params.id);
      if (!season) {
        return res.status(404).json({ error: 'Season not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, season.school_id)) return;

      const { name, is_current, active } = req.body ?? {};
      if (isNonEmptyString(name)) season.name = name.trim();
      if (typeof active === 'boolean') season.active = active;
      if (is_current === true) {
        for (const existing of store.seasons.values()) {
          if (existing.school_id === season.school_id) {
            existing.is_current = existing.id === season.id;
          }
        }
      } else if (is_current === false) {
        season.is_current = false;
      }
      season.updated_at = new Date().toISOString();
      return res.json({ season });
    }
  );

  // ---------------------------------------------------------------------------
  // 6. CATEGORIES
  // ---------------------------------------------------------------------------
  router.get('/categories', auth, (req: AuthenticatedRequest, res: Response) => {
    const caller = req.auth!.user;
    if (caller.role === UserRole.PARENT) {
      return res.status(403).json({ error: 'Forbidden: Parent portal is reserved for a future phase' });
    }

    const requestedSchoolId = typeof req.query.schoolId === 'string' ? req.query.schoolId : undefined;
    const scopedSchoolId = resolveScopedSchoolId(req, res, store, requestedSchoolId);
    if (!scopedSchoolId) return;

    const seasonId = typeof req.query.seasonId === 'string' ? req.query.seasonId : undefined;
    const isCoach = caller.role === UserRole.HEAD_COACH || caller.role === UserRole.ASSISTANT_COACH;
    const assignedCatIds = isCoach ? store.getAssignedCategoryIdsForCoach(caller.id, scopedSchoolId) : null;

    const categories = Array.from(store.categories.values())
      .filter((cat) => {
        if (cat.school_id !== scopedSchoolId) return false;
        if (seasonId && cat.season_id !== seasonId) return false;
        if (assignedCatIds && !assignedCatIds.has(cat.id)) return false;
        return true;
      })
      .map((cat) => store.getCategoryWithDetails(cat));

    return res.json({ categories });
  });

  router.get('/categories/:id', auth, (req: AuthenticatedRequest, res: Response) => {
    const category = store.categories.get(req.params.id);
    if (!category) {
      return res.status(404).json({ error: 'Category not found' });
    }
    if (!assertResourceBelongsToTenant(req, res, category.school_id)) return;
    if (!assertCoachCategoryAccess(store, req, res, category.id)) return;

    return res.json({ category: store.getCategoryWithDetails(category) });
  });

  router.post(
    '/categories',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const { name, age_group, season_id, active, head_coach_id, assistant_coach_ids, school_id } = req.body ?? {};
      const scopedSchoolId = resolveScopedSchoolId(req, res, store, school_id);
      if (!scopedSchoolId) return;

      if (!isNonEmptyString(name) || !isNonEmptyString(age_group) || !isNonEmptyString(season_id)) {
        return res.status(400).json({ error: 'Category name, age_group, and season_id are required' });
      }

      const season = store.seasons.get(season_id);
      if (!season) {
        return res.status(404).json({ error: 'Season not found' });
      }
      if (season.school_id !== scopedSchoolId) {
        return res.status(403).json({ error: 'Forbidden: Season belongs to another school' });
      }

      if (head_coach_id) {
        const hc = store.users.get(head_coach_id);
        if (!hc || hc.school_id !== scopedSchoolId) {
          return res.status(403).json({ error: 'Forbidden: Head coach does not belong to this school' });
        }
      }

      const assistantIds: string[] = Array.isArray(assistant_coach_ids) ? assistant_coach_ids : [];
      for (const aId of assistantIds) {
        const ac = store.users.get(aId);
        if (!ac || ac.school_id !== scopedSchoolId) {
          return res.status(403).json({ error: 'Forbidden: Assistant coach does not belong to this school' });
        }
      }

      const now = new Date().toISOString();
      const id = crypto.randomUUID();
      const category = {
        id,
        school_id: scopedSchoolId,
        season_id: season.id,
        name: name.trim(),
        age_group: age_group.trim(),
        active: typeof active === 'boolean' ? active : true,
        created_at: now,
        updated_at: now,
      };
      store.categories.set(id, category);
      store.setCategoryCoaches(scopedSchoolId, id, head_coach_id || null, assistantIds);

      return res.status(201).json({ category: store.getCategoryWithDetails(category) });
    }
  );

  router.patch(
    '/categories/:id',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const category = store.categories.get(req.params.id);
      if (!category) {
        return res.status(404).json({ error: 'Category not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, category.school_id)) return;

      const { name, age_group, season_id, active, head_coach_id, assistant_coach_ids } = req.body ?? {};
      if (isNonEmptyString(name)) category.name = name.trim();
      if (isNonEmptyString(age_group)) category.age_group = age_group.trim();
      if (typeof active === 'boolean') category.active = active;

      if (isNonEmptyString(season_id)) {
        const season = store.seasons.get(season_id);
        if (!season || season.school_id !== category.school_id) {
          return res.status(403).json({ error: 'Forbidden: Season belongs to another school' });
        }
        category.season_id = season.id;
      }

      if (head_coach_id !== undefined || assistant_coach_ids !== undefined) {
        const resolvedHead = head_coach_id === null ? null : head_coach_id;
        if (resolvedHead) {
          const hc = store.users.get(resolvedHead);
          if (!hc || hc.school_id !== category.school_id) {
            return res.status(403).json({ error: 'Forbidden: Head coach does not belong to this school' });
          }
        }
        const assistantIds: string[] = Array.isArray(assistant_coach_ids) ? assistant_coach_ids : [];
        for (const aId of assistantIds) {
          const ac = store.users.get(aId);
          if (!ac || ac.school_id !== category.school_id) {
            return res.status(403).json({ error: 'Forbidden: Assistant coach does not belong to this school' });
          }
        }
        store.setCategoryCoaches(category.school_id, category.id, resolvedHead || null, assistantIds);
      }

      category.updated_at = new Date().toISOString();
      return res.json({ category: store.getCategoryWithDetails(category) });
    }
  );

  // ---------------------------------------------------------------------------
  // 7. PLAYERS & CATEGORY HISTORY
  // ---------------------------------------------------------------------------
  router.get('/players', auth, (req: AuthenticatedRequest, res: Response) => {
    const caller = req.auth!.user;
    if (caller.role === UserRole.PARENT) {
      return res.status(403).json({ error: 'Forbidden: Parent portal is reserved for a future phase' });
    }

    const requestedSchoolId = typeof req.query.schoolId === 'string' ? req.query.schoolId : undefined;
    const scopedSchoolId = resolveScopedSchoolId(req, res, store, requestedSchoolId);
    if (!scopedSchoolId) return;

    const categoryIdFilter = typeof req.query.categoryId === 'string' ? req.query.categoryId : undefined;
    const seasonIdFilter = typeof req.query.seasonId === 'string' ? req.query.seasonId : undefined;
    const statusFilter = typeof req.query.status === 'string' ? req.query.status : undefined;

    const isCoach = caller.role === UserRole.HEAD_COACH || caller.role === UserRole.ASSISTANT_COACH;
    const assignedCatIds = isCoach ? store.getAssignedCategoryIdsForCoach(caller.id, scopedSchoolId) : null;

    if (categoryIdFilter) {
      const cat = store.categories.get(categoryIdFilter);
      if (!cat || cat.school_id !== scopedSchoolId) {
        return res.status(403).json({ error: 'Forbidden: Category belongs to another school or does not exist' });
      }
      if (assignedCatIds && !assignedCatIds.has(categoryIdFilter)) {
        return res.status(403).json({ error: 'Forbidden: Coach is not assigned to this category' });
      }
    }

    const players = Array.from(store.players.values())
      .filter((player) => {
        if (player.school_id !== scopedSchoolId) return false;
        if (assignedCatIds && !assignedCatIds.has(player.category_id)) return false;
        if (categoryIdFilter && player.category_id !== categoryIdFilter) return false;
        if (statusFilter && player.status !== statusFilter) return false;
        if (seasonIdFilter) {
          const cat = store.categories.get(player.category_id);
          const hasSeasonInHistory = Array.from(store.playerHistory.values()).some(
            (h) => h.player_id === player.id && h.school_id === scopedSchoolId && h.season_id === seasonIdFilter
          );
          if (cat?.season_id !== seasonIdFilter && !hasSeasonInHistory) return false;
        }
        return true;
      })
      .map((player) => store.getPlayerWithDetails(player));

    return res.json({ players });
  });

  router.get('/players/:id', auth, (req: AuthenticatedRequest, res: Response) => {
    const player = store.players.get(req.params.id);
    if (!player) {
      return res.status(404).json({ error: 'Player not found' });
    }
    if (!assertResourceBelongsToTenant(req, res, player.school_id)) return;
    if (!assertCoachCategoryAccess(store, req, res, player.category_id)) return;

    return res.json({ player: store.getPlayerWithDetails(player) });
  });

  router.post(
    '/players',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH),
    (req: AuthenticatedRequest, res: Response) => {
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

      const scopedSchoolId = resolveScopedSchoolId(req, res, store, school_id);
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

      const category = store.categories.get(category_id);
      if (!category) {
        return res.status(404).json({ error: 'Category not found' });
      }
      if (category.school_id !== scopedSchoolId) {
        return res.status(403).json({ error: 'Forbidden: Category belongs to another school' });
      }

      if (req.auth!.user.role === UserRole.HEAD_COACH) {
        if (!assertCoachCategoryAccess(store, req, res, category.id)) return;
      }

      const now = new Date().toISOString();
      const playerId = crypto.randomUUID();
      const player: Player = {
        id: playerId,
        school_id: scopedSchoolId,
        category_id: category.id,
        first_name: first_name.trim(),
        last_name: last_name.trim(),
        date_of_birth,
        gender: resolvedGender,
        position: position as PlayerPosition,
        dominant_foot: dominant_foot as DominantFoot,
        joined_date,
        status: status as PlayerStatus,
        notes: typeof notes === 'string' ? notes.trim() : '',
        is_demo: false,
        created_at: now,
        updated_at: now,
      };
      store.players.set(playerId, player);

      const historyId = crypto.randomUUID();
      store.playerHistory.set(historyId, {
        id: historyId,
        school_id: scopedSchoolId,
        player_id: playerId,
        category_id: category.id,
        season_id: category.season_id,
        valid_from: joined_date,
        valid_to: null,
        notes: `Početna registracija u ${category.name}`,
        created_at: now,
      });

      return res.status(201).json({ player: store.getPlayerWithDetails(player) });
    }
  );

  router.patch(
    '/players/:id',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH),
    (req: AuthenticatedRequest, res: Response) => {
      const player = store.players.get(req.params.id);
      if (!player) {
        return res.status(404).json({ error: 'Player not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, player.school_id)) return;
      if (!assertCoachCategoryAccess(store, req, res, player.category_id)) return;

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

      if (isNonEmptyString(first_name)) player.first_name = first_name.trim();
      if (isNonEmptyString(last_name)) player.last_name = last_name.trim();
      if (isValidDateString(date_of_birth)) player.date_of_birth = date_of_birth;
      if (VALID_GENDERS.has(gender)) player.gender = gender as PlayerGender;
      if (VALID_POSITIONS.has(position)) player.position = position as PlayerPosition;
      if (VALID_FEET.has(dominant_foot)) player.dominant_foot = dominant_foot as DominantFoot;
      if (isValidDateString(joined_date)) player.joined_date = joined_date;
      if (VALID_STATUSES.has(status)) player.status = status as PlayerStatus;
      if (typeof notes === 'string') player.notes = notes.trim();
      player.updated_at = new Date().toISOString();

      return res.json({ player: store.getPlayerWithDetails(player) });
    }
  );

  router.post(
    '/players/:id/change-category',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH),
    (req: AuthenticatedRequest, res: Response) => {
      const player = store.players.get(req.params.id);
      if (!player) {
        return res.status(404).json({ error: 'Player not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, player.school_id)) return;
      if (!assertCoachCategoryAccess(store, req, res, player.category_id)) return;

      const { new_category_id, effective_date, notes } = req.body ?? {};
      if (!isNonEmptyString(new_category_id)) {
        return res.status(400).json({ error: 'new_category_id is required' });
      }

      const targetCategory = store.categories.get(new_category_id);
      if (!targetCategory) {
        return res.status(404).json({ error: 'Target category not found' });
      }
      if (targetCategory.school_id !== player.school_id) {
        return res.status(403).json({ error: 'Forbidden: Target category belongs to another school' });
      }

      if (targetCategory.id === player.category_id) {
        return res.status(400).json({ error: 'Player is already assigned to this category' });
      }

      const changeDate = isValidDateString(effective_date)
        ? effective_date
        : new Date().toISOString().slice(0, 10);

      // Close active history record without deleting any historical data
      for (const entry of store.playerHistory.values()) {
        if (entry.player_id === player.id && entry.school_id === player.school_id && entry.valid_to === null) {
          entry.valid_to = changeDate;
        }
      }

      const now = new Date().toISOString();
      const newHistId = crypto.randomUUID();
      store.playerHistory.set(newHistId, {
        id: newHistId,
        school_id: player.school_id,
        player_id: player.id,
        category_id: targetCategory.id,
        season_id: targetCategory.season_id,
        valid_from: changeDate,
        valid_to: null,
        notes: isNonEmptyString(notes) ? notes.trim() : `Prijelaz u ${targetCategory.name}`,
        created_at: now,
      });

      player.category_id = targetCategory.id;
      player.updated_at = now;

      return res.json({ player: store.getPlayerWithDetails(player) });
    }
  );

  // ---------------------------------------------------------------------------
  // 8. TRAINING SESSIONS & ATTENDANCE (PHASE 2)
  // ---------------------------------------------------------------------------
  router.get('/players/:id/attendance', auth, (req: AuthenticatedRequest, res: Response) => {
    const player = store.players.get(req.params.id);
    if (!player) {
      return res.status(404).json({ error: 'Player not found' });
    }
    if (!assertResourceBelongsToTenant(req, res, player.school_id)) return;
    if (!assertCoachCategoryAccess(store, req, res, player.category_id)) return;

    const seasonId = typeof req.query.seasonId === 'string' ? req.query.seasonId : undefined;
    const history = store.getPlayerAttendanceHistory(player.id, player.school_id, seasonId);

    const total = history.length;
    const present = history.filter((h) => h.status === AttendanceStatus.PRESENT).length;
    const late = history.filter((h) => h.status === AttendanceStatus.LATE).length;
    const absent = history.filter((h) => h.status === AttendanceStatus.ABSENT).length;
    const excused = history.filter((h) => h.status === AttendanceStatus.EXCUSED).length;
    const rate = total > 0 ? Math.round(((present + late) / total) * 100) : null;

    return res.json({
      history,
      summary: { total, present, late, absent, excused, rate },
    });
  });

  router.get('/trainings', auth, (req: AuthenticatedRequest, res: Response) => {
    const caller = req.auth!.user;
    if (caller.role === UserRole.PARENT) {
      return res.status(403).json({ error: 'Forbidden: Parent portal is reserved for a future phase' });
    }

    const requestedSchoolId = typeof req.query.schoolId === 'string' ? req.query.schoolId : undefined;
    const scopedSchoolId = resolveScopedSchoolId(req, res, store, requestedSchoolId);
    if (!scopedSchoolId) return;

    const categoryIdFilter = typeof req.query.categoryId === 'string' ? req.query.categoryId : undefined;
    const seasonIdFilter = typeof req.query.seasonId === 'string' ? req.query.seasonId : undefined;
    const statusFilter = typeof req.query.status === 'string' ? req.query.status : undefined;

    const isCoach = caller.role === UserRole.HEAD_COACH || caller.role === UserRole.ASSISTANT_COACH;
    const assignedCatIds = isCoach ? store.getAssignedCategoryIdsForCoach(caller.id, scopedSchoolId) : null;

    if (categoryIdFilter) {
      const cat = store.categories.get(categoryIdFilter);
      if (!cat || cat.school_id !== scopedSchoolId) {
        return res.status(403).json({ error: 'Forbidden: Category belongs to another school or does not exist' });
      }
      if (assignedCatIds && !assignedCatIds.has(categoryIdFilter)) {
        return res.status(403).json({ error: 'Forbidden: Coach is not assigned to this category' });
      }
    }

    const trainings = Array.from(store.trainingSessions.values())
      .filter((tr) => {
        if (tr.school_id !== scopedSchoolId) return false;
        if (assignedCatIds && !assignedCatIds.has(tr.category_id)) return false;
        if (categoryIdFilter && tr.category_id !== categoryIdFilter) return false;
        if (seasonIdFilter && tr.season_id !== seasonIdFilter) return false;
        if (statusFilter && tr.status !== statusFilter) return false;
        return true;
      })
      .sort((a, b) => b.session_date.localeCompare(a.session_date) || b.start_time.localeCompare(a.start_time))
      .map((tr) => store.getTrainingWithDetails(tr));

    return res.json({ trainings });
  });

  router.get('/trainings/:id', auth, (req: AuthenticatedRequest, res: Response) => {
    const training = store.trainingSessions.get(req.params.id);
    if (!training) {
      return res.status(404).json({ error: 'Training session not found' });
    }
    if (!assertResourceBelongsToTenant(req, res, training.school_id)) return;
    if (!assertCoachCategoryAccess(store, req, res, training.category_id)) return;

    return res.json({ training: store.getTrainingWithDetails(training) });
  });

  router.post(
    '/trainings',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH),
    (req: AuthenticatedRequest, res: Response) => {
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

      const scopedSchoolId = resolveScopedSchoolId(req, res, store, school_id);
      if (!scopedSchoolId) return;

      if (
        !isNonEmptyString(category_id) ||
        !isNonEmptyString(title) ||
        !isValidDateString(session_date) ||
        !isValidTimeString(start_time) ||
        !isValidTimeString(end_time)
      ) {
        return res.status(400).json({
          error: 'category_id, title, session_date (YYYY-MM-DD), start_time (HH:MM), and end_time (HH:MM) are required',
        });
      }

      const resolvedFocus = VALID_TRAINING_FOCUSES.has(focus_area)
        ? (focus_area as TrainingFocus)
        : TrainingFocus.TECHNICAL;
      const resolvedStatus = VALID_TRAINING_STATUSES.has(status)
        ? (status as TrainingStatus)
        : TrainingStatus.SCHEDULED;

      const category = store.categories.get(category_id);
      if (!category) {
        return res.status(404).json({ error: 'Category not found' });
      }
      if (category.school_id !== scopedSchoolId) {
        return res.status(403).json({ error: 'Forbidden: Category belongs to another school' });
      }

      if (req.auth!.user.role === UserRole.HEAD_COACH) {
        if (!assertCoachCategoryAccess(store, req, res, category.id)) return;
      }

      const now = new Date().toISOString();
      const id = crypto.randomUUID();
      const training: TrainingSession = {
        id,
        school_id: scopedSchoolId,
        category_id: category.id,
        season_id: category.season_id,
        coach_id: req.auth!.user.id,
        title: title.trim(),
        session_date,
        start_time,
        end_time,
        location: typeof location === 'string' ? location.trim() : '',
        focus_area: resolvedFocus,
        status: resolvedStatus,
        notes: typeof notes === 'string' ? notes.trim() : '',
        is_demo: false,
        created_at: now,
        updated_at: now,
      };
      store.trainingSessions.set(id, training);

      return res.status(201).json({ training: store.getTrainingWithDetails(training) });
    }
  );

  router.patch(
    '/trainings/:id',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH),
    (req: AuthenticatedRequest, res: Response) => {
      const training = store.trainingSessions.get(req.params.id);
      if (!training) {
        return res.status(404).json({ error: 'Training session not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, training.school_id)) return;
      if (!assertCoachCategoryAccess(store, req, res, training.category_id)) return;

      const { title, session_date, start_time, end_time, location, focus_area, status, notes } = req.body ?? {};

      if (isNonEmptyString(title)) training.title = title.trim();
      if (isValidDateString(session_date)) training.session_date = session_date;
      if (isValidTimeString(start_time)) training.start_time = start_time;
      if (isValidTimeString(end_time)) training.end_time = end_time;
      if (typeof location === 'string') training.location = location.trim();
      if (VALID_TRAINING_FOCUSES.has(focus_area)) training.focus_area = focus_area as TrainingFocus;
      if (VALID_TRAINING_STATUSES.has(status)) training.status = status as TrainingStatus;
      if (typeof notes === 'string') training.notes = notes.trim();
      training.updated_at = new Date().toISOString();

      return res.json({ training: store.getTrainingWithDetails(training) });
    }
  );

  router.get('/trainings/:id/attendance', auth, (req: AuthenticatedRequest, res: Response) => {
    const training = store.trainingSessions.get(req.params.id);
    if (!training) {
      return res.status(404).json({ error: 'Training session not found' });
    }
    if (!assertResourceBelongsToTenant(req, res, training.school_id)) return;
    if (!assertCoachCategoryAccess(store, req, res, training.category_id)) return;

    return res.json({
      training: store.getTrainingWithDetails(training),
      roster: store.getTrainingAttendanceRoster(training),
    });
  });

  router.post(
    '/trainings/:id/attendance',
    auth,
    requireRole(UserRole.SUPERADMIN, UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH, UserRole.ASSISTANT_COACH),
    (req: AuthenticatedRequest, res: Response) => {
      const training = store.trainingSessions.get(req.params.id);
      if (!training) {
        return res.status(404).json({ error: 'Training session not found' });
      }
      if (!assertResourceBelongsToTenant(req, res, training.school_id)) return;
      if (!assertCoachCategoryAccess(store, req, res, training.category_id)) return;

      const { entries, mark_completed } = req.body ?? {};
      if (!Array.isArray(entries) || entries.length === 0) {
        return res.status(400).json({ error: 'entries array is required' });
      }

      // Validate all entries upfront before mutating
      for (const entry of entries) {
        if (!entry || !isNonEmptyString(entry.player_id) || !VALID_ATTENDANCE_STATUSES.has(entry.status)) {
          return res.status(400).json({ error: 'Each attendance entry requires valid player_id and status' });
        }
        const player = store.players.get(entry.player_id);
        if (!player) {
          return res.status(404).json({ error: `Player ${entry.player_id} not found` });
        }
        if (player.school_id !== training.school_id) {
          return res.status(403).json({ error: 'Forbidden: Player belongs to another school' });
        }
        if (entry.absence_reason !== undefined && !VALID_ABSENCE_REASONS.has(entry.absence_reason)) {
          return res.status(400).json({ error: 'Invalid absence_reason value' });
        }
      }

      const now = new Date().toISOString();
      const callerId = req.auth!.user.id;

      for (const entry of entries) {
        const status = entry.status as AttendanceStatus;
        const isAbsentOrExcused = status === AttendanceStatus.ABSENT || status === AttendanceStatus.EXCUSED;
        const absenceReason: AbsenceReason = isAbsentOrExcused
          ? ((entry.absence_reason as AbsenceReason) ?? AbsenceReason.OTHER)
          : AbsenceReason.NONE;
        const notes = typeof entry.notes === 'string' ? entry.notes.trim() : '';

        let existingRecord: AttendanceRecord | undefined;
        for (const rec of store.attendanceRecords.values()) {
          if (
            rec.training_session_id === training.id &&
            rec.player_id === entry.player_id &&
            rec.school_id === training.school_id
          ) {
            existingRecord = rec;
            break;
          }
        }

        if (existingRecord) {
          existingRecord.status = status;
          existingRecord.absence_reason = absenceReason;
          existingRecord.notes = notes;
          existingRecord.recorded_by_user_id = callerId;
          existingRecord.updated_at = now;
        } else {
          const recId = crypto.randomUUID();
          store.attendanceRecords.set(recId, {
            id: recId,
            school_id: training.school_id,
            training_session_id: training.id,
            player_id: entry.player_id,
            category_id: training.category_id,
            season_id: training.season_id,
            status,
            absence_reason: absenceReason,
            notes,
            recorded_by_user_id: callerId,
            created_at: now,
            updated_at: now,
          });
        }
      }

      if (mark_completed === true && training.status !== TrainingStatus.CANCELLED) {
        training.status = TrainingStatus.COMPLETED;
        training.updated_at = now;
      }

      return res.json({
        training: store.getTrainingWithDetails(training),
        roster: store.getTrainingAttendanceRoster(training),
      });
    }
  );

  return router;
}
