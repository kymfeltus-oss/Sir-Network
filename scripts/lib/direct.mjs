/* Runs the app's own server code straight in Node, on a throwaway database: no build, no server and no browser, so a
   test takes seconds. Import this before anything from the app, and load app files with `load('lib/...')`. */
import { registerHooks } from 'node:module';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dbNames = ['DATABASE_URL', 'DATABASE_URL_DATABASE_URL', 'DATABASE_URL_POSTGRES_URL', 'POSTGRES_URL'];
for (const name of dbNames) if (process.env[name]) throw new Error(`These tests refuse a configured database (${name}). Name a throwaway one with SIR_TEST_POSTGRES.`);
/** SQLite in a temporary file, or the throwaway PostgreSQL on this computer that SIR_TEST_POSTGRES names. */
const postgresUrl = process.env.SIR_TEST_POSTGRES;
if (postgresUrl && !['127.0.0.1', 'localhost'].includes(new URL(postgresUrl).hostname)) throw new Error('SIR_TEST_POSTGRES must be on this computer.');
export const engine = postgresUrl ? 'postgres' : 'sqlite';
export const dbPath = path.join(os.tmpdir(), `sir-direct-${process.pid}-${Date.now()}.sqlite3`);
if (postgresUrl) process.env.DATABASE_URL = postgresUrl; else process.env.SIR_DB = dbPath;

const candidates = (base) => [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')];
registerHooks({
  resolve(specifier, context, next) {
    // Packages find their own files. Only the app's leave out endings that its build normally fills in.
    if (context.parentURL?.includes('/node_modules/')) return next(specifier, context);
    if (specifier === 'server-only') return { url: 'data:text/javascript,', shortCircuit: true };
    const base = specifier.startsWith('@/') ? path.join(root, specifier.slice(2))
      : specifier.startsWith('.') && context.parentURL?.startsWith('file:') ? path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier) : null;
    const file = base && candidates(base).find((name) => fs.existsSync(name) && fs.statSync(name).isFile());
    if (file) return next(pathToFileURL(file).href, context);
    return next(specifier.startsWith('next/') && !path.extname(specifier) ? `${specifier}.js` : specifier, context);
  },
});

export const load = (file) => import(pathToFileURL(path.join(root, file)).href);
/** Straight to the tables, through the app's own database layer so both databases work. */
export const rows = async (sql, ...params) => (await load('lib/db.ts')).dbAll(sql, params);
export const run = async (sql, ...params) => { await (await load('lib/db.ts')).dbRun(sql, params); };
export const cleanUp = () => { for (const end of ['', '-wal', '-shm']) try { fs.rmSync(dbPath + end, { force: true }); } catch { /* Still open: it is in the temporary folder. */ } };
export const request = (route, { method = 'GET', cookie = '', body, headers = {} } = {}) => new Request(`http://localhost${route}`, {
  method, headers: { ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body),
});
export const token = () => crypto.randomBytes(32).toString('base64url');
