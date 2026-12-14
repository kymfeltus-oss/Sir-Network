import fs from 'node:fs/promises';
import postgres from 'postgres';

const url = process.env.DATABASE_URL;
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
