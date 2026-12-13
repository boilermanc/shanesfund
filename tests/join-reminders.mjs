// Standalone in-memory integration test, independent of Supabase or any local server.
// node --experimental-strip-types tests/join-reminders.mjs [absolute path to PGlite's index.cjs]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { getNextDrawDateKey } from '../utils/drawSchedule.ts';

const { PGlite } = createRequire(import.meta.url)(process.argv[2] || '@electric-sql/pglite');
const db = new PGlite('memory://');
const migration = name => readFileSync(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8');
const id = n => `'00000000-0000-4000-8000-${String(n).padStart(12, '0')}'`;
const draw = getNextDrawDateKey('powerball');
const send = async (date = draw) => {
  const result = await db.query('select public.send_contribution_reminders($1,$2) as sent', [id(50).slice(1, -1), date]);
  return result.rows[0].sent;
};
try {
  await db.exec(`
    create role authenticated;
    create role anon;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select current_setting('fixture.uid')::uuid $$;
    create table users(id uuid primary key, notification_preferences jsonb);
    create table pools(id uuid primary key, name text, game_type text, captain_id uuid, status text, contribution_amount numeric);
    create table pool_members(pool_id uuid, user_id uuid);
    create table contributions(pool_id uuid, draw_date date, user_id uuid, status text);
    create table notifications(user_id uuid check(user_id <> ${id(9)}), type text, title text, message text, data jsonb);
    insert into pools values (${id(50)},'Friends','powerball',${id(1)},'active',10);
    insert into users values ${Array.from({ length: 9 }, (_, i) => '(' + id(i + 1) + ',null)').join(',')};
    update users set notification_preferences = '{"reminders":false}' where id=${id(3)};
    insert into pool_members select ${id(50)}, id from users where id not in (${id(8)},${id(9)});
    insert into contributions values
      (${id(50)},'${draw}',${id(4)},'pending'), (${id(50)},'${draw}',${id(5)},'confirmed'),
      (${id(50)},'${draw}',${id(6)},'rejected'), (${id(50)},'2020-01-01',${id(7)},'confirmed');
  `);
  await db.exec(migration('20261212000002_draw_processing').match(/CREATE FUNCTION public\.draw_cutoff[\s\S]*?\$\$;/)[0]);
  await db.exec(migration('20261212000004_contribution_reminders'));
  await db.exec(`set role anon; set fixture.uid=${id(1)}`);
  await assert.rejects(send(), { code: '42501' });
  await db.exec(`set role authenticated; set fixture.uid=${id(2)}`);
  await assert.rejects(send(), { code: '42501' });
  await db.exec(`set fixture.uid=${id(1)}`);
  await assert.rejects(send('2099-01-01'), { code: '22023' });
  await assert.rejects(send(null), { code: '22023' });
  assert.equal(await send(), 2);
  assert.equal(await send(), 0);
  await db.exec('reset role');
  const { rows } = await db.query("select user_id from notifications where type='reminder' order by user_id");
  assert.deepEqual(rows.map(row => row.user_id), [2, 7].map(n => id(n).slice(1, -1)));
  await db.exec(`delete from notifications; set role authenticated`);
  assert.equal(await send(), 0);
  await db.exec(`reset role; insert into pool_members values (${id(50)},${id(9)}); set role authenticated`);
  await assert.rejects(send(), { code: '23514' });
  await db.exec('reset role');
  assert.equal((await db.query('select count(*)::int as n from contribution_reminders')).rows[0].n, 2);
  await db.exec("update pools set status='archived'; set role authenticated");
  await assert.rejects(send(), { code: '42501' });
  console.log('Passed reminder permissions, eligibility, draw checks, deduplication and rollback.');
} finally {
  await db.close();
}
