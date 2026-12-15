import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import postgres from 'postgres';

const url = process.env.SOCIAL_TEST_DATABASE_URL || process.env.DATABASE_URL;
if (!url) throw new Error('Set SOCIAL_TEST_DATABASE_URL to a disposable local PostgreSQL database.');
const parsed = new URL(url);
if (!['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)) throw new Error('Social PostgreSQL tests refuse non-local database hosts.');

const sql = postgres(url, { max: 1, prepare: false });
const schema = fs.readFileSync(path.join(process.cwd(), 'db', 'schema.postgres.sql'), 'utf8');
const runId = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
const emailA = `social-pg-a-${runId}@example.test`;
const emailB = `social-pg-b-${runId}@example.test`;
const handleA = `social_pg_a_${runId}`.slice(0, 30);
const handleB = `social_pg_b_${runId}`.slice(0, 30);
let userA;
let userB;
let circle;
let record;
let message;

try {
  await sql.unsafe(schema);
  await sql.unsafe(schema);
  const required = ['users', 'records', 'social_details', 'social_media', 'social_circles', 'social_circle_members', 'social_votes', 'message_preferences', 'direct_messages', 'message_reports', 'social_notices', 'social_story_views', 'social_highlights', 'social_highlight_items', 'social_schedule', 'social_follow_requests'];
  const tables = await sql`SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name = ANY(${sql.array(required)})`;
  assert.equal(tables.length, required.length, 'all Social tables must exist');
  const columns = await sql`SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public' AND ((table_name='users' AND column_name='is_private') OR (table_name='social_circles' AND column_name='visibility') OR (table_name='social_circle_members' AND column_name='role') OR (table_name='direct_messages' AND column_name IN ('kind','media','shared_record_id'))) ORDER BY table_name,column_name`;
  assert.equal(columns.length, 6, 'additive Social columns must exist');

  [userA] = await sql`INSERT INTO users(email,handle,name,password,created) VALUES (${emailA},${handleA},'Social PG A','test-only',extract(epoch from now())::bigint) RETURNING id`;
  [userB] = await sql`INSERT INTO users(email,handle,name,password,created,is_private) VALUES (${emailB},${handleB},'Social PG B','test-only',extract(epoch from now())::bigint,true) RETURNING id`;
  await sql`INSERT INTO social_follow_requests(requester,target,created) VALUES (${userA.id},${userB.id},extract(epoch from now())::bigint)`;
  await sql`INSERT INTO social_circles(owner,name,description,visibility,created) VALUES (${userA.id},'PG Circle','Persistent','public',extract(epoch from now())::bigint) RETURNING id`;
  [circle] = await sql`SELECT id FROM social_circles WHERE owner=${userA.id} AND name='PG Circle'`;
  await sql`INSERT INTO social_circle_members(circle_id,user_id,role,created) VALUES (${circle.id},${userA.id},'owner',extract(epoch from now())::bigint),(${circle.id},${userB.id},'member',extract(epoch from now())::bigint)`;
  const [media] = await sql`INSERT INTO social_media(id,owner,name,mime,bytes,data,created) VALUES (${`pg-media-${runId}`},${userA.id},'test.png','image/png',4,decode('89504e47','hex'),extract(epoch from now())::bigint) RETURNING id,bytes,octet_length(data) AS stored_bytes`;
  assert.equal(Number(media.bytes), 4, 'media byte count');
  assert.equal(Number(media.stored_bytes), 4, 'media bytes persisted');
  [record] = await sql`INSERT INTO records(kind,owner,title,body,extra,visibility,state,created,updated) VALUES ('post',${userA.id},'PG Poll','Choose','{"format":"poll","options":["A","B"]}'::jsonb,'public','published',extract(epoch from now())::bigint,extract(epoch from now())::bigint) RETURNING id`;
  await sql`INSERT INTO social_details(record_id,format,options,circle_id) VALUES (${record.id},'poll','["A","B"]'::jsonb,${circle.id})`;
  await sql`INSERT INTO social_votes(record_id,user_id,choice,created) VALUES (${record.id},${userB.id},1,extract(epoch from now())::bigint) ON CONFLICT(record_id,user_id) DO UPDATE SET choice=excluded.choice`;
  const [votes] = await sql`SELECT count(*)::int AS count FROM social_votes WHERE record_id=${record.id} AND choice=1`;
  assert.equal(votes.count, 1, 'poll vote persisted');
  await sql`INSERT INTO message_preferences(user_id,mode) VALUES (${userB.id},'all') ON CONFLICT(user_id) DO UPDATE SET mode='all'`;
  [message] = await sql`INSERT INTO direct_messages(sender,recipient,body,created,kind,media,shared_record_id) VALUES (${userA.id},${userB.id},'PG message',extract(epoch from now())::bigint,'share',${media.id},${record.id}) RETURNING id`;
  await sql`INSERT INTO message_reports(message_id,reporter,reason,created) VALUES (${message.id},${userB.id},'PG test report',extract(epoch from now())::bigint)`;
  await sql`INSERT INTO social_notices(recipient,actor,kind,object_id,created) VALUES (${userB.id},${userA.id},'mention',${record.id},extract(epoch from now())::bigint)`;
  await sql`INSERT INTO social_story_views(story_id,user_id,created) VALUES (${record.id},${userB.id},extract(epoch from now())::bigint)`;
  await sql`INSERT INTO social_schedule(record_id,due,status,created) VALUES (${record.id},extract(epoch from now())::bigint+120,'pending',extract(epoch from now())::bigint)`;
  const [counts] = await sql`SELECT (SELECT count(*) FROM message_reports WHERE message_id=${message.id})::int AS reports,(SELECT count(*) FROM social_notices WHERE recipient=${userB.id})::int AS notices,(SELECT count(*) FROM social_story_views WHERE story_id=${record.id})::int AS views,(SELECT count(*) FROM social_schedule WHERE record_id=${record.id})::int AS schedules`;
  assert.deepEqual(counts, { reports: 1, notices: 1, views: 1, schedules: 1 }, 'Social PostgreSQL persistence counts');
  console.log(JSON.stringify({ status: 'PASS', mode: 'postgres', schemaIdempotent: true, tables: required.length, additiveColumns: columns.length, persistence: ['privacy', 'follow_requests', 'circles', 'media', 'polls', 'messages', 'reports', 'notices', 'story_views', 'scheduling'], productionTouched: false }));
} finally {
  if (userA?.id && userB?.id) {
    if (message?.id) await sql`DELETE FROM message_reports WHERE message_id=${message.id}`;
    await sql`DELETE FROM direct_messages WHERE sender IN (${userA.id},${userB.id}) OR recipient IN (${userA.id},${userB.id})`;
    await sql`DELETE FROM social_notices WHERE actor IN (${userA.id},${userB.id}) OR recipient IN (${userA.id},${userB.id})`;
    await sql`DELETE FROM message_preferences WHERE user_id IN (${userA.id},${userB.id})`;
    await sql`DELETE FROM social_follow_requests WHERE requester IN (${userA.id},${userB.id}) OR target IN (${userA.id},${userB.id})`;
    if (circle?.id) {
      await sql`DELETE FROM social_circle_members WHERE circle_id=${circle.id} OR user_id IN (${userA.id},${userB.id})`;
      await sql`DELETE FROM social_circles WHERE id=${circle.id}`;
    }
    await sql`DELETE FROM social_media WHERE owner IN (${userA.id},${userB.id})`;
    if (record?.id) {
      await sql`DELETE FROM social_story_views WHERE story_id=${record.id} OR user_id IN (${userA.id},${userB.id})`;
      await sql`DELETE FROM social_schedule WHERE record_id=${record.id}`;
      await sql`DELETE FROM social_votes WHERE record_id=${record.id} OR user_id IN (${userA.id},${userB.id})`;
      await sql`DELETE FROM social_details WHERE record_id=${record.id}`;
      await sql`DELETE FROM records WHERE id=${record.id}`;
    }
    await sql`DELETE FROM users WHERE id IN (${userA.id},${userB.id})`;
  }
  await sql.end({ timeout: 5 });
}
