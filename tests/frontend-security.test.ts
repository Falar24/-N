import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { analyticsPrintStyle, reportPageStyle } from '../src/client/lib/report-output.ts';
import { defaultReportLayout } from '../src/shared/reports.ts';

const config = JSON.parse(readFileSync('vercel.json', 'utf8'));
const headers = new Map<string,string>(config.headers[0].headers.map(({ key, value }: { key: string; value: string }) => [key, value]));

test('frontend security headers deny framing and allow only the known embedded print styles', () => {
  assert.equal(config.headers[0].source, '/(.*)');
  const policy = headers.get('Content-Security-Policy')!;
  assert.match(policy, /frame-ancestors 'none'/);
  assert.match(policy, /script-src 'self';/);
  assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval/);
  assert.equal(headers.get('X-Frame-Options'), 'DENY');
  const styles = policy.split(';').find(part => part.trim().startsWith('style-src '))!;
  for (const css of [analyticsPrintStyle, reportPageStyle(defaultReportLayout),
    reportPageStyle({ ...defaultReportLayout, orientation: 'landscape' })]) {
    assert.ok(styles.includes("'sha256-" + createHash('sha256').update(css).digest('base64') + "'"));
  }
});

test('manifest and PNG resources are real files and bypass the SPA rewrite', () => {
  const page = readFileSync('index.html', 'utf8');
  const href = page.match(/rel="manifest" href="([^"]+)"/)![1];
  const manifest = JSON.parse(readFileSync('public' + href, 'utf8'));
  const fallback = new RegExp('^' + config.rewrites[1].source + '$');
  assert.ok(fallback.test('/settings'));
  assert.equal(manifest.icons.length, 3);
  assert.equal(manifest.scope, '/');
  for (const path of [href, '/sw.js']) {
    assert.ok(!fallback.test(path));
    assert.ok(readFileSync('public' + path).length);
  }
  for (const icon of manifest.icons) {
    const path = new URL(icon.src, 'https://local.invalid' + href).pathname;
    assert.ok(!fallback.test(path));
    const data = readFileSync('public' + path);
    assert.equal(icon.type, 'image/png');
    assert.equal(data.subarray(0,8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(icon.sizes, data.readUInt32BE(16) + 'x' + data.readUInt32BE(20));
  }
});
