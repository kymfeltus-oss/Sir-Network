import fs from 'node:fs/promises';
import postgres from 'postgres';

const url = process.env.DATABASE_URL || process.env.DATABASE_URL_DATABASE_URL || process.env.DATABASE_URL_POSTGRES_URL || process.env.POSTGRES_URL;
if (!url) {
  console.error('BLOCKED: DATABASE_URL is not configured; no Society migration was attempted.');
  process.exitCode = 2;
} else {
  const sql = postgres(url, { max: 1, types: { bigint: { to: 20, from: [20], serialize: value => String(value), parse: value => Number(value) } } });
  try {
    const schema = await fs.readFile(new URL('../db/schema.society.postgres.sql', import.meta.url), 'utf8');
    await sql.unsafe(schema);
    console.log('PASS: SIR Society PostgreSQL schema applied.');
  } finally { await sql.end({ timeout: 5 }); }
}
