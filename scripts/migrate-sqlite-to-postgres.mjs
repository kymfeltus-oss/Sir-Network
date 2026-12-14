import fs from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import postgres from 'postgres';

const databaseUrl = process.env.DATABASE_URL || process.env.DATABASE_URL_DATABASE_URL || process.env.DATABASE_URL_POSTGRES_URL || process.env.POSTGRES_URL;
const sqlitePath = process.env.SIR_DB || 'data/sir.sqlite3';
if (!databaseUrl) {
  console.error('BLOCKED: DATABASE_URL is not configured; SQLite data was not copied.');
  process.exitCode = 2;
} else {
  const source = new DatabaseSync(sqlitePath, { readOnly: true });
  const target = postgres(databaseUrl, { max: 1 });
  const schema = await fs.readFile(new URL('../db/schema.postgres.sql', import.meta.url), 'utf8');
  await target.unsafe(schema);
  const tables = ['users', 'channels', 'brands', 'follows', 'channel_follows', 'records', 'comments', 'actions', 'reports', 'audit', 'blocks', 'entitlements', 'ledger', 'network_settings', 'launch_rsvps'];
  for (const table of tables) {
    const rows = source.prepare(`SELECT * FROM ${table}`).all();
    console.log(`${table}: ${rows.length} rows available for migration`);
  }
  console.log('BLOCKED: This script inventories source rows but does not write them until an operator reviews the mapping and authorizes the data migration.');
  source.close();
  await target.end({ timeout: 5 });
  process.exitCode = 2;
}
