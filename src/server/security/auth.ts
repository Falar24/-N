import crypto from 'node:crypto';
import type { UserRole } from '../../shared/types.ts';

const TOKEN_TTL_SECONDS = 60 * 60 * 12; // 12 hours

// In-memory cryptographic key fallback when SESSION_SECRET env var is unset
const EPHEMERAL_SIGNING_SECRET = crypto.randomBytes(32).toString('hex');

function getSigningSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }
  const isProd = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  if (isProd) {
    throw new Error(
      'SESSION_SECRET environment variable is required in production and must be at least 16 characters long. Ephemeral secret fallback is disabled.'
    );
  }
  return EPHEMERAL_SIGNING_SECRET;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derivedKey}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  if (!salt || !originalHex) return false;

  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const original = Buffer.from(originalHex, 'hex');
    if (derived.length !== original.length) return false;
    return crypto.timingSafeEqual(derived, original);
  } catch {
    return false;
  }
}

export interface SessionTokenPayload {
  sub: string;
  school_id: string;
  role: UserRole;
  jti: string;
  iat: number;
  exp: number;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

export function signSessionToken(params: {
  userId: string;
  schoolId: string;
  role: UserRole;
}): { token: string; payload: SessionTokenPayload } {
  const now = Math.floor(Date.now() / 1000);
  const payload: SessionTokenPayload = {
    sub: params.userId,
    school_id: params.schoolId,
    role: params.role,
    jti: crypto.randomUUID(),
    iat: now,
    exp: now + TOKEN_TTL_SECONDS,
  };

  const encodedHeader = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const data = `${encodedHeader}.${encodedPayload}`;
  const signature = crypto
    .createHmac('sha256', getSigningSecret())
    .update(data)
    .digest('base64url');

  return { token: `${data}.${signature}`, payload };
}

export function verifySessionToken(token: string): SessionTokenPayload | null {
  const segments = token.split('.');
  if (segments.length !== 3) return null;
  const [encodedHeader, encodedPayload, signature] = segments;
  if (!encodedHeader || !encodedPayload || !signature) return null;

  const data = `${encodedHeader}.${encodedPayload}`;
  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(data)
    .digest('base64url');

  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(base64UrlDecode(encodedPayload)) as SessionTokenPayload;
    const now = Math.floor(Date.now() / 1000);
    if (!parsed.sub || !parsed.school_id || !parsed.role || !parsed.jti || parsed.exp < now) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
