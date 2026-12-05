import assert from 'node:assert/strict';
import test from 'node:test';
import { currentReportPreview, requestReportPreview, type ActiveReportPreview } from '../src/client/lib/report-preview.ts';
import type { ReportDocument } from '../src/shared/reports.ts';

test('a slower superseded response cannot replace the current report or re-enable export', async () => {
  let completeOld!: (document: ReportDocument) => void;
  let active: ActiveReportPreview | null = null;
  const old = { revision: 'old' } as ReportDocument;
  const current = { revision: 'current' } as ReportDocument;
  const cancel = requestReportPreview(
    () => new Promise<ReportDocument>((resolve) => { completeOld = resolve; }),
    (document) => { active = { query: 'old', session: 'staff', document }; },
    (error) => assert.fail(String(error)),
  );
  cancel();
  requestReportPreview(
    async () => current,
    (document) => { active = { query: 'new', session: 'staff', document }; },
    (error) => assert.fail(String(error)),
  );
  await Promise.resolve();
  completeOld(old);
  await Promise.resolve();
  assert.equal(currentReportPreview(active, 'old', 'staff'), null);
  assert.equal(currentReportPreview(active, 'new', 'different staff'), null);
  assert.equal(currentReportPreview(active, 'new', 'staff')?.document, current);
});
