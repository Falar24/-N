import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { UserRole } from '../../shared/types.ts';

export type InvitationDelivery = 'manual' | 'sent' | 'rejected' | 'unavailable';

function deliveryFailure(status?: number): InvitationDelivery {
  return status && status >= 400 && status < 500 ? 'rejected' : 'unavailable';
}

export interface VerifiedSupabaseToken {
  authUserId: string;
  email: string | null;
  tokenJti: string;
  emailConfirmed?: boolean;
  invited?: boolean;
  workSession?: { id: string; passwordAuthenticatedAt: number; expiresAt: number };
}

export interface CreateSupabaseUserParams {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  schoolId: string;
  role: UserRole;
  emailConfirmed?: boolean;
  active: boolean;
}

export interface UpdateSupabaseUserParams {
  email?: string;
  password?: string;
  firstName?: string;
  lastName?: string;
  schoolId?: string;
  role?: UserRole;
  active?: boolean;
}

interface SupabasePasswordSignIn {
  accessToken: string;
  refreshToken?: string;
  authUserId: string;
  email: string | null;
}

export interface SupabaseAuthProvider {
  isEnabled(): boolean;
  canProvisionUsers(): boolean;
  verifyAccessToken(token: string): Promise<VerifiedSupabaseToken | null>;
  signInWithPassword(
    email: string,
    password: string
  ): Promise<SupabasePasswordSignIn | null>;
  createAuthUser(params: CreateSupabaseUserParams): Promise<{ authUserId: string }>;
  updateAuthUser(authUserId: string, params: UpdateSupabaseUserParams): Promise<void>;
  deleteAuthUser(authUserId: string): Promise<void>;
  sendAccountConfirmation?(email: string): Promise<void>;
  sendAccountInvitation?(email: string): Promise<InvitationDelivery>;
}

function extractJwtRevocationId(token: string): string {
  try {
    const segments = token.split('.');
    if (segments.length === 3 && segments[1]) {
      const payload = JSON.parse(Buffer.from(segments[1], 'base64url').toString('utf8')) as {
        jti?: unknown;
        session_id?: unknown;
      };
      if (typeof payload.jti === 'string' && payload.jti.trim()) {
        return payload.jti.trim();
      }
      if (typeof payload.session_id === 'string' && payload.session_id.trim()) {
        return `sb-sess:${payload.session_id.trim()}`;
      }
    }
  } catch {
    // Fall back to deterministic token digest
  }
  return `sb-tok:${crypto.createHash('sha256').update(token).digest('hex')}`;
}

// Called only after Supabase has verified this exact token and returned its user.
function verifiedWorkSession(token: string, authUserId: string): VerifiedSupabaseToken['workSession'] {
  const segments = token.split('.');
  if (segments.length !== 3 || !segments[1]) return;
  try {
    const claims = JSON.parse(Buffer.from(segments[1], 'base64url').toString('utf8'));
    if (claims.sub !== authUserId || claims.role !== 'authenticated' ||
      typeof claims.session_id !== 'string' ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(claims.session_id) ||
      !Number.isSafeInteger(claims.iat) || !Number.isSafeInteger(claims.exp) ||
      claims.exp <= Math.floor(Date.now() / 1000) || !Array.isArray(claims.amr)) return;

    const passwordTimes = claims.amr
      .filter((entry: { method?: string; timestamp?: number } | null) =>
        entry?.method === 'password' && typeof entry.timestamp === 'number' &&
        Number.isSafeInteger(entry.timestamp) && entry.timestamp > 0 && entry.timestamp <= claims.iat)
      .map((entry: { timestamp: number }) => entry.timestamp);
    if (!passwordTimes.length) return;
    return {
      id: claims.session_id,
      passwordAuthenticatedAt: Math.min(...passwordTimes),
      expiresAt: claims.exp,
    };
  } catch {
    return;
  }
}

export class EnvSupabaseAuthProvider implements SupabaseAuthProvider {
  private readonly url: string;
  private readonly anonKey: string;
  private readonly serviceRoleKey: string;
  private readonly invitationRedirect: string;
  private verifierClient: SupabaseClient | null = null;
  private adminClient: SupabaseClient | null = null;

  constructor(env: NodeJS.ProcessEnv = process.env) {
    this.url = env.SUPABASE_URL?.trim() ?? '';
    this.anonKey = env.SUPABASE_ANON_KEY?.trim() ?? '';
    this.serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '';
    this.invitationRedirect = env.SUPABASE_INVITATION_REDIRECT_URL?.trim() ?? '';
  }

  public isEnabled(): boolean {
    return Boolean(this.url && (this.anonKey || this.serviceRoleKey));
  }

  public canProvisionUsers(): boolean {
    return Boolean(this.url && this.serviceRoleKey);
  }

  private getVerifierClient(): SupabaseClient {
    if (!this.verifierClient) {
      const key = this.anonKey || this.serviceRoleKey;
      this.verifierClient = createClient(this.url, key, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      });
    }
    return this.verifierClient;
  }

  private getAdminClient(): SupabaseClient {
    if (!this.canProvisionUsers()) {
      throw new Error('SUPABASE_SERVICE_ROLE_KEY is required for server-side Supabase user management');
    }
    if (!this.adminClient) {
      this.adminClient = createClient(this.url, this.serviceRoleKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      });
    }
    return this.adminClient;
  }

  public async verifyAccessToken(token: string): Promise<VerifiedSupabaseToken | null> {
    if (!this.isEnabled() || !token) return null;
    try {
      const { data, error } = await this.getVerifierClient().auth.getUser(token);
      if (error || !data?.user?.id) {
        return null;
      }
      return {
        authUserId: data.user.id,
        email: data.user.email ? data.user.email.trim().toLowerCase() : null,
        tokenJti: extractJwtRevocationId(token),
        emailConfirmed: Boolean(data.user.email_confirmed_at),
        invited: Boolean(data.user.invited_at),
        workSession: verifiedWorkSession(token, data.user.id),
      };
    } catch {
      return null;
    }
  }

  public async signInWithPassword(
    email: string,
    password: string
  ): Promise<SupabasePasswordSignIn | null> {
    if (!this.isEnabled()) return null;
    // Create a short-lived stateless client per password sign-in so auth state never leaks across requests
    const key = this.anonKey || this.serviceRoleKey;
    const client = createClient(this.url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
    const { data, error } = await client.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password,
    });
    if (error || !data.session?.access_token || !data.user?.id) {
      return null;
    }
    return {
      accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token,
      authUserId: data.user.id,
      email: data.user.email ? data.user.email.trim().toLowerCase() : null,
    };
  }

  public async sendAccountInvitation(email: string): Promise<InvitationDelivery> {
    if (!this.invitationRedirect) return 'manual';
    if (!this.canProvisionUsers() || new URL(this.invitationRedirect).protocol !== 'https:') return 'unavailable';
    const admin = this.getAdminClient().auth.admin;
    const address = email.trim().toLowerCase();
    const sendLink = async (): Promise<InvitationDelivery> => {
      const { error } = await this.getVerifierClient().auth.signInWithOtp({
        email: address, options: { shouldCreateUser: false, emailRedirectTo: this.invitationRedirect },
      });
      return error ? deliveryFailure(error.status) : 'sent';
    };

    // The Admin SDK has no getUserByEmail. Keep the directory server-side
    // and fail closed if a page cannot be read.
    const perPage = 200;
    for (let page = 1; ; page++) {
      const { data, error } = await admin.listUsers({ page, perPage });
      if (error) return 'unavailable';
      if (data.users.some(user => user.email?.trim().toLowerCase() === address)) return sendLink();
      if (!data.users.length || (!data.nextPage && data.users.length < perPage)) break;
    }
    const { error } = await admin.inviteUserByEmail(address, { redirectTo: this.invitationRedirect });
    if (!error) return 'sent';
    // Registration can race the directory read. Other 422s are not duplicates.
    if (error.status === 422 && (error.code === 'email_exists' || error.code === 'user_already_exists')) {
      return sendLink();
    }
    return deliveryFailure(error.status);
  }

  public async sendAccountConfirmation(email: string): Promise<void> {
    const { error } = await this.getVerifierClient().auth.resend({ type: 'signup', email });
    if (error) throw new Error('Account confirmation unavailable');
  }

  public async createAuthUser(params: CreateSupabaseUserParams): Promise<{ authUserId: string }> {
    const admin = this.getAdminClient();
    const { data, error } = await admin.auth.admin.createUser({
      email: params.email.trim().toLowerCase(),
      password: params.password,
      email_confirm: params.emailConfirmed ?? true,
      ban_duration: params.active ? 'none' : '876000h',
      user_metadata: {
        first_name: params.firstName,
        last_name: params.lastName,
      },
      ...(params.emailConfirmed === false ? {} : { app_metadata: { school_id: params.schoolId, role: params.role } }),
    });

    if (error || !data.user?.id) {
      throw new Error(error?.message || 'Failed to provision user in Supabase Auth');
    }

    return { authUserId: data.user.id };
  }

  public async updateAuthUser(authUserId: string, params: UpdateSupabaseUserParams): Promise<void> {
    if (!this.canProvisionUsers() || !authUserId) return;
    const admin = this.getAdminClient();

    const updatePayload: {
      email?: string;
      password?: string;
      email_confirm?: boolean;
      ban_duration?: string;
      user_metadata?: Record<string, unknown>;
      app_metadata?: Record<string, unknown>;
    } = {};

    if (params.email !== undefined) {
      updatePayload.email = params.email.trim().toLowerCase();
      updatePayload.email_confirm = true;
    }
    if (params.password !== undefined) {
      updatePayload.password = params.password;
    }
    if (params.active !== undefined) {
      updatePayload.ban_duration = params.active ? 'none' : '876000h';
    }
    if (params.firstName !== undefined || params.lastName !== undefined) {
      updatePayload.user_metadata = {
        ...(params.firstName !== undefined ? { first_name: params.firstName } : {}),
        ...(params.lastName !== undefined ? { last_name: params.lastName } : {}),
      };
    }
    if (params.role !== undefined || params.schoolId !== undefined) {
      updatePayload.app_metadata = {
        ...(params.role !== undefined ? { role: params.role } : {}),
        ...(params.schoolId !== undefined ? { school_id: params.schoolId } : {}),
      };
    }

    if (Object.keys(updatePayload).length === 0) return;

    const { error } = await admin.auth.admin.updateUserById(authUserId, updatePayload);
    if (error) {
      throw new Error(error.message || 'Failed to update user in Supabase Auth');
    }
  }

  public async deleteAuthUser(authUserId: string): Promise<void> {
    if (!this.canProvisionUsers() || !authUserId) return;
    const admin = this.getAdminClient();
    const { error } = await admin.auth.admin.deleteUser(authUserId);
    if (error) throw new Error('Auth identity cleanup unavailable');
  }
}

export function createSupabaseAuthProviderFromEnv(): SupabaseAuthProvider {
  return new EnvSupabaseAuthProvider(process.env);
}
