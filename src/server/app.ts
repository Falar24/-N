import express from 'express';
import type { AcademyDataStore } from './db/store.ts';
import { createSeededStore } from './db/store.ts';
import { createApiRouter } from './routes/api.ts';

export function createApp(customStore?: AcademyDataStore) {
  const store = customStore ?? createSeededStore();
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.use('/api', createApiRouter(store));

  return { app, store };
}
