import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { accounts, makeManifest, schoolId as legacySchoolId, seed, type DemoRow } from './demo-school-data.ts';
import { order } from './demo-school-db.ts';

type Account = { id: string; authId: string; email: string; role: string };
export type EditorIdentity = {
  version: 1;
  projectRef: string;
  date: string;
  schoolId: string;
  schoolFingerprint: string;
  initialSeasonId: string;
  seasonFingerprint: string;
  accounts: Account[];
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fingerprint = /^[0-9a-f]{32}$/;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const matches = (value: unknown, pattern: RegExp): value is string =>
  typeof value === 'string' && pattern.test(value);

export function readIdentity(input: unknown): EditorIdentity {
  if (!isRecord(input) || input.version !== 1 || !matches(input.projectRef, /^[a-z0-9]{20}$/) ||
      !matches(input.date, /^\d{4}-\d{2}-\d{2}$/) || !matches(input.schoolId, uuid) ||
      input.schoolId === legacySchoolId || !matches(input.initialSeasonId, uuid) ||
      !matches(input.schoolFingerprint, fingerprint) || !matches(input.seasonFingerprint, fingerprint) ||
      !Array.isArray(input.accounts) || input.accounts.length !== accounts.length) {
    throw new Error('Nevaljan manifest iz SQL Editora.');
  }

  const suppliedAccounts: unknown[] = input.accounts;
  const verified = accounts.map(expected => {
    const found = suppliedAccounts.find((value: unknown) => isRecord(value) && value.email === expected.email);
    if (!isRecord(found) || found.role !== expected.role || !matches(found.id, uuid) || !matches(found.authId, uuid)) {
      throw new Error(`Nedostaje potvrđen Auth identitet za ${expected.email}.`);
    }
    return { email: expected.email, role: expected.role, id: found.id, authId: found.authId };
  });
  const identifiers = [input.schoolId, input.initialSeasonId, ...verified.flatMap(row => [row.id, row.authId])];
  if (new Set(identifiers).size !== identifiers.length) throw new Error('UUID-ovi manifesta moraju biti različiti.');
  return {
    version: 1, projectRef: input.projectRef, date: input.date,
    schoolId: input.schoolId, schoolFingerprint: input.schoolFingerprint,
    initialSeasonId: input.initialSeasonId, seasonFingerprint: input.seasonFingerprint, accounts: verified,
  };
}

export function packTables(tables: Record<string, DemoRow[]>) {
  const strings: string[] = [];
  const indexes = new Map<string, number>();
  const packed = Object.fromEntries(Object.entries(tables).map(([table, rows]) => {
    const columns = [...new Set(rows.flatMap(row => Object.keys(row)))].sort();
    const values = rows.map((row, rowIndex) => columns.map(column => {
      // The SQL package inserts the same columns for every row. An omitted key
      // would become SQL NULL instead of letting the column default apply.
      const value = row[column];
      if (!Object.hasOwn(row, column) || value === undefined) {
        throw new Error(`Nedostaje svojstvo ${table}.${column} u retku ${rowIndex + 1}.`);
      }
      if (typeof value !== 'string') return value;
      let index = indexes.get(value);
      if (index === undefined) {
        index = strings.length;
        strings.push(value);
        indexes.set(value, index);
      }
      return { string: index };
    }));
    return [table, { columns, rows: values }];
  }));
  return { strings, tables: packed };
}

async function triggerFingerprints() {
  const directory = new URL('../supabase/migrations/', import.meta.url);
  const files = (await readdir(directory)).filter(filename => /^\d{4}_.+\.sql$/.test(filename)).sort();
  const functions: Record<string, string> = {};
  for (const filename of files) {
    const source = await readFile(new URL(filename, directory), 'utf8');
    for (const [, name, body] of source.matchAll(/CREATE (?:OR REPLACE )?FUNCTION public\.(\w+)\(\)\s*RETURNS trigger[^$]*\$\$([\s\S]*?)\$\$/gi)) {
      functions[name] = createHash('md5').update(body.replace(/\r\n/g, '\n').trim()).digest('hex');
    }
  }
  return functions;
}

export async function makePackages(input: unknown) {
  const identity = readIdentity(input);
  const authIds = Object.fromEntries(identity.accounts.map(row => [row.email, row.authId]));
  const userIds = Object.fromEntries(identity.accounts.map(row => [row.email, row.id]));
  const { schools, users, ...tables } = makeManifest(identity.date, authIds, { schoolId: identity.schoolId, userIds });
  const orderedTables = order.filter(table => table !== 'schools' && table !== 'users');
  if (tables.seasons[0].id === identity.initialSeasonId) throw new Error('Kolizija početne i generirane sezone.');
  const payload = { ...identity, seed, orderedTables, tables };
  const encoded = Buffer.from(JSON.stringify({ ...payload, ...packTables(tables) }))
    .toString('base64').match(/.{1,120}/g)!.join('\n');
  const template = await readFile(new URL('./demo-school-editor.sql', import.meta.url), 'utf8');
  const fingerprints = JSON.stringify(await triggerFingerprints());
  function sql(action: 'SEED' | 'REMOVE', transactionTest = false) {
    return template.replaceAll('__ACTION__', action).replace('__MANIFEST_B64__', encoded)
      .replaceAll('__PROJECT_REF__', identity.projectRef).replaceAll('__SCHOOL_UUID__', identity.schoolId)
      .replace('__TRIGGER_FINGERPRINTS__', fingerprints)
      .replace('__PACKAGE_MODE__', transactionTest ? 'TRANSACTION_TEST' : 'STANDARD')
      .replace('__END_TRANSACTION__', transactionTest ? 'ROLLBACK' : 'COMMIT');
  }
  return {
    manifest: payload, seed: sql('SEED'), remove: sql('REMOVE'),
    seedTransactionTest: sql('SEED', true), removeTransactionTest: sql('REMOVE', true),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [, , manifestPath, outputPath, ...extra] = process.argv;
    if (!manifestPath || !outputPath || extra.length) {
      throw new Error('Upotreba: tsx scripts/generate-demo-school-sql.ts manifest.json nova-mapa');
    }
    const files = await makePackages(JSON.parse(await readFile(manifestPath, 'utf8')));
    await mkdir(outputPath, { mode: 0o700 });
    for (const [filename, body] of [
      ['manifest.json', JSON.stringify(files.manifest, null, 2) + '\n'],
      ['seed.sql', files.seed],
      ['remove.sql', files.remove],
      ['seed-transaction-test.sql', files.seedTransactionTest],
      ['remove-transaction-test.sql', files.removeTransactionTest],
    ]) {
      await writeFile(join(outputPath, filename), body, { flag: 'wx', mode: 0o600 });
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Izvoz paketa nije dovršen.');
    process.exitCode = 1;
  }
}
