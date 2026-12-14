import fs from 'node:fs/promises';
import postgres from 'postgres';

const url = process.env.DATABASE_URL || process.env.DATABASE_URL_DATABASE_URL || process.env.DATABASE_URL_POSTGRES_URL || process.env.POSTGRES_URL;
if (!url) {
  console.error('BLOCKED: DATABASE_URL is not configured; no production PostgreSQL migration was attempted.');
  process.exitCode = 2;
} else {
  const sql = postgres(url, { max: 1 });
  const schema = await fs.readFile(new URL('../db/schema.postgres.sql', import.meta.url), 'utf8');
  await sql.unsafe(schema);
  await sql.end({ timeout: 5 });
  console.log('PASS: PostgreSQL schema applied without seed data.');
}
