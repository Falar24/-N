import { parentSharedResponse } from './business-parent.ts';
import type { Response, Router } from 'express';
import { UserRole } from '../../shared/types.ts';
import { eventStaffWrite, registerEventHandlers, type EventRegistrar } from './api.ts';
import { actor } from './business-training.ts';
import { repository, schoolFor, uuid, type Endpoint } from './business-master-data.ts';
import type { AuthenticatedRequest } from '../middleware/security.ts';
import { WorkSessionError } from '../security/work-sessions.ts';

export class EventResponse {
  constructor(public status: number, public body?: object) {}
}

const managers = [UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH];
const staff = [...managers, UserRole.ASSISTANT_COACH];

export function registerMatchBusinessRoutes(router: Router, endpoint: Endpoint) {
  const register: EventRegistrar = (method, path, handler) => {
    const scoring = path.startsWith('/scoring/events');
    const run = endpoint(async (db, scope, req) => {
      if (scope.effective_role === UserRole.PARENT && method === 'get') {
        if (path === '/players/:id/matches') return parentSharedResponse(db, scope, req, 'matches');
        if (path === '/players/:id/scoring') return parentSharedResponse(db, scope, req, 'scoring');
      }
      schoolFor(scope, method === 'get' || eventStaffWrite(path) ? staff : managers);
      const operator = await actor(db, scope);
      if (scoring && req.params.type !== 'match' && req.params.type !== 'tournament') {
        throw new WorkSessionError(403, 'WORK_CONTEXT_MODULE_UNAVAILABLE');
      }
      if (req.params.id) uuid(req.params.id);
      if (method !== 'get' && req.params.id) {
        const kind = scoring ? req.params.type : path.startsWith('/tournaments') ? 'tournament' : 'match';
        const result = await db.query('SELECT public.academy_lock_competition($1,$2,$3) AS locked',
          [kind, req.params.id, !eventStaffWrite(path)]);
        if (!result.rows[0]?.locked) throw new WorkSessionError(404, 'EVENT_NOT_FOUND');
      }
      const scoped = req as AuthenticatedRequest;
      scoped.auth = { user: operator } as AuthenticatedRequest['auth'];
      let status = 200;
      const response = {
        status(code: number) { status = code; return response; },
        json(body: object) {
          const result = new EventResponse(status, body);
          if (status >= 400) throw result;
          return result;
        },
        sendStatus(code: number) {
          const result = new EventResponse(code, { error: code === 404 ? 'EVENT_NOT_FOUND' : 'CONTEXT_NOT_AVAILABLE' });
          if (code >= 400) throw result;
          return result;
        },
      };
      const result = await handler(scoped, response as unknown as Response, repository(db), true);
      if (!(result instanceof EventResponse)) throw new Error('Missing event response');
      return result;
    }, method === 'get' ? undefined : 'competition_write');
    router[method](path, (req, res, next) => {
      if (scoring && req.params.type === 'training') return next();
      return run(req, res);
    });
  };
  for (const group of [0, 1, 2]) registerEventHandlers(register, group);
}
