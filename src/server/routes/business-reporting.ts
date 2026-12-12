import type { Response, Router } from 'express';
import { UserRole } from '../../shared/types.ts';
import { registerReportingHandlers, type ReportingRegistrar } from './api.ts';
import { repository, schoolFor, type Endpoint } from './business-master-data.ts';
import { actor } from './business-training.ts';
import type { AuthenticatedRequest } from '../middleware/security.ts';
import { WorkSessionError } from '../security/work-sessions.ts';

export class ReportingResponse {
  constructor(public status: number, public headers: Record<string, string>,
    public kind: 'json' | 'send' | 'end', public body?: object | string) {}

  send(res: Response) {
    res.status(this.status).set(this.headers);
    if (this.kind === 'end') return res.end();
    if (this.kind === 'json') return res.json(this.body);
    return res.send(this.body);
  }
}

export function registerReportingBusinessRoutes(router: Router, endpoint: Endpoint) {
  const register: ReportingRegistrar = (method, path, handler) => {
    const dashboard = typeof path === 'string' && path.startsWith('/dashboard');
    const run = endpoint(async (db, scope, req) => {
      const administrator = ['SYSTEM_GLOBAL', UserRole.SUPERADMIN].includes(scope.effective_role);
      if (administrator && !dashboard) throw new WorkSessionError(403, 'CONTEXT_NOT_AVAILABLE');
      if (administrator && Object.hasOwn(req.query, 'schoolId')) throw new WorkSessionError(403, 'CONTEXT_NOT_AVAILABLE');
      const operator = administrator ? { id: '', role: UserRole.SUPERADMIN, school_id: scope.school_id ?? '' }
        : await actor(db, scope);
      if (!administrator) schoolFor(scope, [UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH, UserRole.ASSISTANT_COACH]);
      const request = req as AuthenticatedRequest;
      request.auth = { user: operator } as AuthenticatedRequest['auth'];
      let status = 200;
      const headers = { 'Cache-Control': 'no-store' } as Record<string, string>;
      const response = {
        status(code: number) { status = code; return response; },
        set(name: string, value: string) { headers[name] = value; return response; },
        setHeader(name: string, value: string) { headers[name] = value; return response; },
        json(body: object) { return new ReportingResponse(status, headers, 'json', body); },
        send(body: string | Buffer) { return new ReportingResponse(status, headers, 'send', body); },
        end() { return new ReportingResponse(status, headers, 'end'); },
      };
      const result = await handler(request, response as unknown as Response, repository(db), true);
      if (!(result instanceof ReportingResponse)) throw new Error('Missing reporting response');
      return result;
    }, undefined, dashboard);
    router[method](path, run);
  };
  registerReportingHandlers(register, 'dashboard');
  registerReportingHandlers(register, 'reporting');
}
