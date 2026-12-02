import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from '../src/server/app.ts';

let cachedApp: ((req: IncomingMessage, res: ServerResponse) => void) | null = null;

export default function handler(req: IncomingMessage, res: ServerResponse) {
  if (!cachedApp) {
    const { app } = createApp();
    cachedApp = app as unknown as (req: IncomingMessage, res: ServerResponse) => void;
  }
  return cachedApp(req, res);
}
