import type { Request, Response } from 'express';

const cookieName = (req: Request) => req.secure ? '__Host-academy-work' : 'academy-work-local';

export function browserWorkTransport(req: Request) {
  return req.get('X-Work-Session-Transport') === 'cookie';
}

export function acceptsBrowserWorkSession(req: Request) {
  if (req.get('X-Work-Session-Protocol') !== '1') return false;
  const host = req.get('host');
  if (!host) return false;
  const origin = req.get('origin');
  if (origin && origin !== `${req.protocol}://${host}`) return false;
  const site = req.get('Sec-Fetch-Site');
  if (site && site !== 'same-origin' && site !== 'none') return false;
  return req.secure || /^(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$/i.test(host);
}

const options = (req: Request) => ({ httpOnly: true, secure: req.secure, sameSite: 'strict' as const, path: '/' });

export function setWorkCookie(req: Request, res: Response, sessionId: string, accessToken: string, expiry: number) {
  res.cookie(cookieName(req), sessionId + ':' + accessToken, {
    ...options(req), maxAge: Math.min(3_600_000, Math.max(0, expiry * 1000 - Date.now())),
  });
}

export function clearWorkCookie(req: Request, res: Response) {
  res.clearCookie(cookieName(req), options(req));
}

export function readWorkCookie(req: Request) {
  const name = cookieName(req) + '=';
  const values = (req.get('cookie') ?? '').split(';').map((part) => part.trim()).filter((part) => part.startsWith(name));
  if (values.length !== 1) return;
  try {
    const [sessionId, token, extra] = decodeURIComponent(values[0].slice(name.length)).split(':');
    if (!extra && /^[a-f0-9-]{36}$/i.test(sessionId) && /^[A-Za-z0-9_.-]+$/.test(token ?? '')) {
      return { sessionId, token };
    }
  } catch {
    // Invalid browser state is treated as an absent session.
  }
}
