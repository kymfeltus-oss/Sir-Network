import fs from 'node:fs/promises';
import postgres from 'postgres';
import { seedOfficialSocialAccounts } from '../lib/official-social.mjs';

const url = process.env.DATABASE_URL || process.env.DATABASE_URL_DATABASE_URL || process.env.DATABASE_URL_POSTGRES_URL || process.env.POSTGRES_URL;
if (!url) {
  console.error('BLOCKED: DATABASE_URL is not configured; no production PostgreSQL migration was attempted.');
  process.exitCode = 2;
} else {
  const sql = postgres(url, {
    max: 1,
    // Same JSON and BIGINT handling as lib/db.ts: JSON parameters are passed already stringified, ids come back as numbers.
    types: {
      json: { to: 114, from: [114, 3802], serialize: value => typeof value === 'string' ? value : JSON.stringify(value), parse: value => JSON.parse(value) },
      bigint: { to: 20, from: [20], serialize: value => String(value), parse: value => Number(value) }
    }
  });
  try {
    const schema = await fs.readFile(new URL('../db/schema.postgres.sql', import.meta.url), 'utf8');
    await sql.unsafe(schema);
    console.log('PASS: PostgreSQL schema applied.');
    // Official and automated community accounts: created once, then a network_settings marker makes this a no-op.
    const summary = await sql.begin(async tx => {
      const placeholders = statement => { let index = 0; return statement.replace(/\?/g, () => `$${++index}`); };
      return seedOfficialSocialAccounts({
        get: async (statement, params = []) => (await tx.unsafe(placeholders(statement), params))[0] ?? null,
        all: (statement, params = []) => tx.unsafe(placeholders(statement), params),
        run: async (statement, params = []) => ({ changes: Number((await tx.unsafe(placeholders(statement), params)).count || 0) }),
        insert: async (statement, params = []) => {
          const id = Number((await tx.unsafe(`${placeholders(statement)} RETURNING id`, params))[0]?.id || 0);
          if (!id) throw new Error('Insert did not return an id.');
          return id;
        },
        bool: value => Boolean(value)
      });
    });
    console.log(summary.seeded
      ? `PASS: official social accounts provisioned (${summary.accounts} accounts, ${summary.posts} posts, ${summary.stories} Stories, ${summary.comments} comments, ${summary.circles} circles).`
      : 'PASS: official social accounts already provisioned; nothing changed.');
  } finally {
    await sql.end({ timeout: 5 });
  }
}
