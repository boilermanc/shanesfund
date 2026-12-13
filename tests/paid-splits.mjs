// Standalone offline regression suite. No project credentials or database required.
// node tests/paid-splits.mjs [absolute path to PGlite's index.cjs]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { PGlite } = createRequire(import.meta.url)(process.argv[2] || '@electric-sql/pglite');
const db = new PGlite('memory://');
const migrate = name => db.exec(readFileSync(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8'));
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
const one = async (...args) => (await rows(...args))[0];

const date = '2025-12-06';
const before = '2025-12-07T03:58:59Z'; // One second before Powerball closes in Eastern time.
const atCutoff = '2025-12-07T03:59:00Z';
const after = '2025-12-07T03:59:01Z';
const draw = { id: id(90), game_type: 'powerball', draw_date: date,
  winning_numbers: [1, 2, 3, 4, 5], bonus_number: 6, multiplier: 2 };

async function as(role, user, run) {
  await db.exec(`set role ${role}; set fixture.uid='${id(user)}'`);
  try { return await run(); }
  finally { await db.exec('reset role'); }
}

async function prepare() {
  await db.exec(`
    create role authenticated;
    create role anon;
    create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select current_setting('fixture.uid')::uuid $$;
    grant usage on schema auth to authenticated;
    create table users(id uuid primary key, display_name text, notification_preferences jsonb default '{}');
    create table pools(id uuid primary key, captain_id uuid, name text, game_type text,
      total_winnings numeric default 0, status text default 'active', contribution_amount numeric default 10);
    create table pool_members(user_id uuid, pool_id uuid, joined_at timestamptz, primary key(pool_id, user_id));
    create table contributions(id uuid primary key default gen_random_uuid(), pool_id uuid, user_id uuid,
      ticket_id uuid, amount numeric, draw_date date, paid boolean default false, paid_at timestamptz,
      created_at timestamptz default now(),
      constraint contributions_pool_id_user_id_draw_date_key unique(pool_id, user_id, draw_date));
    alter table contributions enable row level security;
    create table tickets(id uuid primary key, pool_id uuid, game_type text, draw_date date,
      checked boolean default false, is_winner boolean default false, numbers int[], bonus_number int,
      multiplier int, entered_by uuid);
    create table winnings(id uuid primary key default gen_random_uuid(), ticket_id uuid,
      pool_id uuid, prize_tier text, prize_amount numeric, numbers_matched int, bonus_matched boolean,
      draw_date date, per_member_share numeric, contributing_members int);
    create table lottery_draws(id uuid primary key, draw_date date, game_type text, winning_numbers int[],
      bonus_number int, multiplier int, unique(game_type, draw_date));
    create table notifications(user_id uuid, type text, title text, message text, data jsonb);
    create table activity_log(user_id uuid, pool_id uuid, action text, details jsonb);
    grant all on all tables in schema public to service_role;
    grant select on pools, pool_members, users to authenticated;
    grant select, insert, update on contributions to authenticated;
  `);
  await migrate('20260218000003_contributions_rls_policies');
  await migrate('20260219000001_add_contribution_status');
  await migrate('20261212000002_draw_processing');

  // Seed historical claims before installing the submission timestamp trigger.
  await db.exec(`
    insert into users(id,display_name) select ('00000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid, 'Member ' || n
      from generate_series(1,20) n;
    insert into pools(id, captain_id, name, game_type)
      select ('00000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,
        '${id(1)}', 'Pool ' || n, 'powerball' from generate_series(50,68) n;
    insert into pool_members select u.id,p.id, '2025-12-01' from users u cross join pools p;
    insert into lottery_draws values ('${draw.id}', '${date}', 'powerball', '{1,2,3,4,5}', 6, 2);
    insert into tickets(id, pool_id, game_type, draw_date, numbers, bonus_number, jurisdiction, entered_by)
      select id,id,game_type,'${date}','{1,2,3,4,7}',6,'fixed',captain_id from pools;
    insert into tickets(id, pool_id, game_type, draw_date, numbers, bonus_number, jurisdiction, entered_by)
      values ('${id(92)}','${id(62)}','powerball','${date}','{1,2,3,4,8}',6,'fixed','${id(2)}');
    update pool_members set joined_at='2025-12-07T03:54:00Z' where pool_id='${id(57)}' and user_id='${id(18)}';
    delete from pool_members where pool_id='${id(58)}' and user_id in ('${id(4)}','${id(5)}');
    update tickets set checked=true, is_winner=true where pool_id='${id(61)}';
    insert into winnings(ticket_id,pool_id,prize_tier,prize_amount,draw_date)
      values ('${id(61)}','${id(61)}','match_4_bonus',1200,'${date}');
  `);
}

// The fixture owner can represent pre-migration rows with unverified history.
async function claim(pool, member, options = {}) {
  const {
    amount = 10, status = 'confirmed', paid = status === 'confirmed',
    submitted = before, paidAt = paid ? submitted : null, verifier = status === 'pending' ? null : 1,
    legacy = false, drawDate = date,
  } = options;
  await db.query(`insert into contributions(pool_id,user_id,draw_date,amount,status,paid,paid_at,confirmed_by,
    confirmed_at,created_at,submitted_at,amount_due)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
  [id(pool), id(member), drawDate, amount, status, paid, paidAt, verifier && id(verifier),
    status === 'pending' ? null : after, submitted, legacy ? null : submitted, legacy ? null : 10]);
}

async function settle(pool, prize = 1200, additional = []) {
  const result = [[pool, prize], ...additional].map(([ticket, amount]) => ({
    ticket: { id: id(ticket), pool_id: id(pool), bonus_number: 6 },
    numbers_matched: 4, bonus_matched: true, prize_tier: 'match_4_bonus', prize_amount: amount,
  }));
  return as('service_role', 1, async () =>
    (await one('select settle_pool_draw($1,$2,$3) as result',
      [id(pool), JSON.stringify(draw), JSON.stringify(result)])).result);
}

async function decide(pool, member, approve, actor = 1) {
  return as('authenticated', actor, () => rows(`update contributions set status=$1, paid=$2,
    confirmed_by=auth.uid(), confirmed_at=now(), paid_at=case when $2 then now() end
    where pool_id=$3 and user_id=$4 and status='pending'
    returning paid_at=submitted_at as correct_payment_time, confirmed_at>submitted_at as later_decision`,
  [approve ? 'confirmed' : 'rejected', approve, id(pool), id(member)]));
}

async function status(pool) {
  return (await one('select split_status from winnings where pool_id=$1', [id(pool)]))?.split_status;
}
async function shares(pool) {
  return rows(`select s.user_id, s.amount::float8 as amount from winning_shares s
    join winnings w on w.id=s.winning_id where w.pool_id=$1 order by s.user_id`, [id(pool)]);
}
async function alerts(pool, type, kind = null) {
  const recipients = await rows(`select user_id from notifications where data->>'pool_id'=$1
    and type=$2 and ($3::text is null or data->>'kind'=$3) order by user_id`, [id(pool), type, kind]);
  return recipients.map(r => r.user_id);
}
async function emails(pool) {
  return (await rows('select captain_id from captain_win_outbox where pool_id=$1', [id(pool)])).map(r => r.captain_id);
}

const verification = 'Captain checked receipt ALPINE-71';

async function recordMissed(pool, user, {
  captain = 1, paidAt = before, drawDate = date, method = 'bank_transfer', note = verification, expectedAmount = 10,
} = {}) {
  return as('authenticated', captain, async () => (await one(
    'select record_missed_payment($1,$2,$3,$4,$5,$6,$7) as outcome',
    [id(pool), id(user), drawDate, paidAt, method, note, expectedAmount],
  )).outcome);
}

async function candidates(pool, actor = 1) {
  return as('authenticated', actor, () => rows(`select user_id, display_name, joined_at, amount_due::float8 as due
    from get_draw_payment_members($1,$2) order by user_id`, [id(pool), date]));
}

async function verifyMissedPayment(pool, member, outcome, {
  paidAt = before, method = 'bank_transfer', excluded = [],
} = {}) {
  const args = [id(pool), id(member), date, paidAt, id(1)];
  const payment = await rows(`select c.amount::float8 as amount, c.status, c.paid, c.missed_payment_status,
      c.confirmed_by=$5 and c.paid_at=$4 and c.submitted_at>c.paid_at as attested,
      a.verification, a.method, a.outcome, a.captain_id=$5 and a.paid_at=$4
        and a.amount=c.amount and a.recorded_at>c.paid_at as audited
    from contributions c left join missed_payment_audit a on a.contribution_id=c.id
    where c.pool_id=$1 and c.user_id=$2 and c.draw_date=$3 and c.status <> 'rejected'`, args);
  assert.deepEqual(payment, [{
    amount: 10, status: 'confirmed', paid: true, missed_payment_status: outcome,
    attested: true, verification, method, outcome, audited: true,
  }]);
  const notices = await rows(`select user_id, title, message, data from notifications
    where type='payment' and data->>'kind'='missed_payment' and data->>'pool_id'=$1 order by user_id`, [id(pool)]);
  const expected = Array.from({ length: 20 }, (_, i) => i + 1).filter(n => !excluded.includes(n));
  assert.deepEqual(notices.map(n => n.user_id), expected.map(id));
  assert.doesNotMatch(JSON.stringify(notices), /ALPINE-71|"verification"|bank_transfer|\bcash\b/i);
  for (const { data } of notices) {
    assert.equal(data.user_id, id(member));
    assert.equal(data.draw_date, date);
    assert.equal(data.outcome, outcome);
  }
}

async function testMissedPayments(nextSaturday) {
  const forbidden = { code: '42501' }, invalid = { code: '22023' }, duplicate = { code: '23505' };
  await assert.rejects(candidates(57, 3), forbidden);
  await assert.rejects(recordMissed(57, 3, { captain: 3 }), forbidden);
  await assert.rejects(recordMissed(57, 2), duplicate);
  await assert.rejects(recordMissed(58, 2), duplicate);
  await assert.rejects(recordMissed(57, 20), invalid); // Joined after cutoff.
  await assert.rejects(recordMissed(57, 88), invalid); // Never a member.
  const { later } = await one("select (now()+interval '1 hour')::text as later");
  for (const options of [
    { paidAt: atCutoff }, { paidAt: after }, { paidAt: null },
    { drawDate: nextSaturday, paidAt: later }, { drawDate: '2025-12-05' },
    { method: 'unlisted' }, { note: '   ' }, { note: 'X'.repeat(501) },
  ]) await assert.rejects(recordMissed(57, 3, options), invalid);
  await db.query("update pools set status='archived' where id=$1", [id(57)]);
  await assert.rejects(recordMissed(57, 3), forbidden);
  await db.query("update pools set status='active' where id=$1", [id(57)]);

  // Ordinary contributions cannot be disguised as captain attestations.
  await assert.rejects(as('authenticated', 3, () => db.query(`insert into contributions(
    pool_id,user_id,draw_date,amount,status,missed_payment_status)
    values ($1,auth.uid(),$2,10,'pending','confirmed')`, [id(57), nextSaturday])), forbidden);
  await assert.rejects(as('authenticated', 1, () => db.query(`update contributions
    set status='confirmed', paid=true, confirmed_by=auth.uid(), missed_payment_status='confirmed'
    where pool_id=$1 and user_id=$2`, [id(58), id(2)])), forbidden);

  // A rate change after the draw must not override its original recorded amount.
  await db.query('update pools set contribution_amount=25 where id=$1', [id(57)]);
  const eligible = await candidates(57);
  assert.ok(!eligible.some(r => [id(2), id(20)].includes(r.user_id)));
  // The captain accepted cash at invitation, four minutes before the payer joined.
  const receipt = { method: 'cash', paidAt: '2025-12-07T03:50:00Z' };
  const payer = eligible.find(r => r.user_id === id(18));
  assert.equal(payer.display_name, 'Member 18');
  assert.equal(payer.due, 10);
  await assert.rejects(recordMissed(57, 3, { expectedAmount: 25 }), { code: 'P0001' });
  assert.ok(new Date(payer.joined_at) > new Date(receipt.paidAt));
  assert.ok(new Date(payer.joined_at) < new Date(atCutoff));
  const pastRoster = await candidates(58);
  assert.ok(pastRoster.some(r => r.user_id === id(4)), 'Left the pool after the draw');
  assert.ok(!pastRoster.some(r => r.user_id === id(2)), 'Already pending');

  // Notices go to the full current pool, including the captain and members
  // who disabled optional reminders. The attestation stays in the private audit.
  await db.query(`update users set notification_preferences='{"reminders":false,"jackpot":false,"marketing":false}'
    where id=$1`, [id(19)]);
  // A rejected claim stays in the ledger when the captain later verifies a receipt.
  const history = () => rows(`select id, status, paid from contributions
    where pool_id=$1 and user_id=$2 and draw_date=$3 order by status`, [id(57), id(18), date]);
  const [rejected] = await history();
  assert.equal(rejected.status, 'rejected');
  assert.equal(await recordMissed(57, 18, { ...receipt, note: '  ' + verification + '  ' }), 'confirmed');
  await assert.rejects(recordMissed(57, 18, receipt), duplicate);
  const corrected = await history();
  assert.equal(corrected.length, 2);
  assert.deepEqual(corrected[1], rejected);
  await verifyMissedPayment(57, 18, 'confirmed', receipt);
  assert.ok(!(await candidates(57)).some(r => r.user_id === id(18)));
  for (const sql of [
    'select * from missed_payment_audit',
    'insert into missed_payment_audit default values',
    "update missed_payment_audit set verification='tampered'",
  ]) await assert.rejects(as('authenticated', 1, () => db.query(sql)), forbidden);
  await settle(57);
  assert.deepEqual(await shares(57), [2, 18].map(n => ({ user_id: id(n), amount: 600 })));

  // A missed payment from a former member cannot override another pending claim.
  await settle(58);
  assert.equal(await status(58), 'awaiting_confirmation');
  assert.equal(await recordMissed(58, 4), 'confirmed');
  // Former payer 4 is affected. Former member 5 never paid and gets no notice.
  await verifyMissedPayment(58, 4, 'confirmed', { excluded: [5] });
  assert.equal(await status(58), 'awaiting_confirmation');
  assert.deepEqual(await shares(58), []);
  assert.deepEqual(await emails(58), []);
  await decide(58, 2, true);
  assert.deepEqual(await shares(58), [2, 4].map(n => ({ user_id: id(n), amount: 600 })));

  // Finalized outcomes and their existing recipients must remain unchanged.
  await settle(59);
  // The original recipient left after allocation and still needs the correction notice.
  await db.query('delete from pool_members where pool_id=$1 and user_id=$2', [id(59), id(2)]);
  for (const [pool, expected] of [[59, 'allocated'], [52, 'no_eligible_payments'], [61, 'legacy']]) {
    const snapshot = async () => [await status(pool), await shares(pool), await alerts(pool, 'win'), await emails(pool)];
    assert.equal(await status(pool), expected);
    const original = await snapshot();
    assert.equal(await recordMissed(pool, 3), 'review_required');
    await verifyMissedPayment(pool, 3, 'review_required');
    await assert.rejects(recordMissed(pool, 3), duplicate);
    assert.deepEqual(await snapshot(), original);
  }

  // A failed delivery must roll back the whole correction, including its audit.
  await db.exec(`alter table notifications add constraint missed_notice_failure check
    (user_id <> '${id(19)}' or data->>'pool_id' <> '${id(60)}' or data->>'kind' <> 'missed_payment')`);
  await assert.rejects(recordMissed(60, 3), { code: '23514' });
  for (const table of ['contributions', 'missed_payment_audit']) {
    assert.deepEqual(await rows(`select 1 from ${table} where pool_id=$1`, [id(60)]), []);
  }
  assert.deepEqual(await alerts(60, 'payment', 'missed_payment'), []);
  await db.exec('alter table notifications drop constraint missed_notice_failure');
  assert.equal(await recordMissed(60, 3), 'confirmed');
  await verifyMissedPayment(60, 3, 'confirmed');
}

const reviewList = (pool, actor = 1) => as('authenticated', actor, async () =>
  (await one('select get_split_reviews($1,$2) as result', [id(pool), date])).result);
const latestReview = async (pool, actor) => (await reviewList(pool, actor))[0];
const vote = (review, actor, approve = true) => as('authenticated', actor, async () =>
  (await one('select vote_split_review($1,$2) as result', [review.id, approve])).result);
const initializePaid = (review, originalPaid, actor = 1) => as('authenticated', actor, async () =>
  (await one('select initialize_split_payouts($1,$2) as result', [review.id, originalPaid])).result);
const recordPaid = (review, member, paid, expected, actor = 1) => as('authenticated', actor, async () =>
  (await one('select record_split_payout($1,$2,$3,$4) as result', [review.id, id(member), paid, expected])).result);

function reviewRow(review, user) {
  return review.rows.find(row => row.user_id === id(user));
}

async function allocation(pool) {
  return rows(`select w.ticket_id, s.user_id, (s.amount*100)::int as cents from winnings w
    join winning_shares s on s.winning_id=w.id where w.pool_id=$1 order by w.ticket_id, s.user_id`, [id(pool)]);
}

function amountFor(split, userId) {
  return split.filter(s => s.user_id === userId).reduce((sum, s) => sum + s.cents, 0) / 100;
}

async function testSplitReviews() {
  const forbidden = { code: '42501' }, stale = { code: '40001' }, invalid = { code: '22023' };
  for (const table of ['split_reviews', 'split_review_lines', 'split_review_votes', 'split_payout_log']) {
    await assert.rejects(as('authenticated', 1, () => db.query('select * from ' + table)), forbidden);
  }

  // Two independent voters must agree on the same correction. Keep both
  // ticket amounts deliberately indivisible so a rounding error is observable.
  await settle(62, 10.03, [[92, 20.04]]);
  const original = await allocation(62);
  assert.equal(original.length, 8);
  assert.equal(await recordMissed(62, 5), 'review_required');
  const proposal = await latestReview(62);
  assert.equal(proposal.status, 'pending');
  assert.equal(proposal.required_approvals, 2);
  assert.equal(proposal.approvals, 0);
  assert.equal(proposal.rows.length, 5);
  assert.equal(reviewRow(proposal, 5).added, true);
  assert.equal(reviewRow(proposal, 5).receipt.amount, 10);
  assert.equal(Date.parse(reviewRow(proposal, 5).receipt.received_at), Date.parse(before));
  assert.doesNotMatch(JSON.stringify(proposal), /ALPINE-71|verification|bank_transfer/i);
  assert.equal((await one(`select count(*)::int as n from notifications where type='payment'
    and data->>'kind'='missed_payment' and data->>'review_id'=$1`, [proposal.id])).n, 20);
  assert.equal(proposal.rows.reduce((sum, row) => sum + Math.round(row.proposed * 100), 0), 3007);
  await assert.rejects(initializePaid(proposal, false), stale);
  for (const member of [1, 5, 8]) {
    assert.equal((await latestReview(62, member)).can_vote, false);
    await assert.rejects(vote(proposal, member), forbidden);
  }
  assert.equal((await latestReview(62, 2)).can_vote, true);
  assert.equal(await vote(proposal, 2), 'pending');
  assert.equal((await latestReview(62, 2)).can_vote, false);
  await assert.rejects(vote(proposal, 2), { code: '23505' });
  assert.equal((await latestReview(62)).approvals, 1);
  assert.deepEqual(await allocation(62), original);

  // The deciding vote and share revision must roll back together.
  await db.exec(`alter table notifications add constraint revision_failure
    check (data->>'kind' is distinct from 'split_revised')`);
  await assert.rejects(vote(proposal, 3), { code: '23514' });
  await db.exec('alter table notifications drop constraint revision_failure');
  assert.equal((await latestReview(62)).approvals, 1);
  assert.deepEqual(await allocation(62), original);
  assert.equal(await vote(proposal, 3), 'approved');
  await assert.rejects(vote(proposal, 4), stale);
  const approved = await latestReview(62);
  assert.equal(approved.status, 'approved');
  assert.equal(approved.approvals, 2);
  assert.deepEqual(approved.rows, proposal.rows);
  const revised = await allocation(62);
  assert.equal(revised.length, 10);
  for (const [ticket, prize] of [[62, 1003], [92, 2004]]) {
    const amounts = revised.filter(s => s.ticket_id === id(ticket)).map(s => s.cents);
    assert.equal(amounts.length, 5);
    assert.equal(amounts.reduce((sum, amount) => sum + amount, 0), prize);
    assert.ok(Math.max(...amounts) - Math.min(...amounts) <= 1);
  }
  for (const row of approved.rows) {
    assert.equal(row.original ?? 0, amountFor(original, row.user_id));
    assert.equal(row.proposed, amountFor(revised, row.user_id));
    assert.equal(row.paid, null);
  }
  const everyone = Array.from({ length: 20 }, (_, i) => id(i + 1));
  assert.deepEqual(await alerts(62, 'payment', 'split_revised'), everyone);
  assert.deepEqual(await alerts(62, 'win'), [1, 2, 3, 4].map(id));
  assert.deepEqual(await emails(62), [id(1)]);
  assert.equal((await one('select total_winnings::float8 as n from pools where id=$1', [id(62)])).n, 30.07);

  // A net payout tracks what changed hands outside the app. A stale view
  // must not overwrite later entries or change the calculated entitlements.
  await assert.rejects(initializePaid(approved, true, 2), forbidden);
  assert.equal(await initializePaid(approved, true), true);
  await assert.rejects(initializePaid(approved, false), stale);
  const paid = await latestReview(62);
  for (const row of paid.rows) assert.equal(row.paid, row.original ?? 0);
  const added = reviewRow(paid, 5);
  assert.equal(added.paid, 0);
  await assert.rejects(recordPaid(paid, 5, 1, 0, 5), forbidden);
  await assert.rejects(recordPaid(paid, 5, -1, 0), invalid);
  await assert.rejects(recordPaid(paid, 5, 0.001, 0), invalid);
  await assert.rejects(recordPaid(paid, 5, 30.08, 0), invalid);
  await assert.rejects(recordPaid(paid, 8, 1, null), invalid);
  assert.equal(await recordPaid(paid, 5, 1.25, 0), true);
  await assert.rejects(recordPaid(paid, 5, 2, 0), stale);
  assert.equal(reviewRow(await latestReview(62), 5).paid, 1.25);
  assert.equal(await recordPaid(paid, 5, added.proposed, 1.25), true);
  const prior = reviewRow(paid, 2);
  assert.ok(prior.paid > prior.proposed);
  assert.equal(await recordPaid(paid, 2, prior.proposed, prior.paid), true);
  const adjusted = await latestReview(62);
  assert.equal(reviewRow(adjusted, 5).paid, added.proposed);
  assert.equal(reviewRow(adjusted, 2).paid, prior.proposed);
  assert.deepEqual(await allocation(62), revised);
  assert.deepEqual(await emails(62), [id(1)]);

  // A subsequent correction starts from the revised split. Preserve the
  // last reported cash amounts and the complete first approval for comparison.
  await recordMissed(62, 6);
  const next = await latestReview(62);
  assert.equal(next.status, 'pending');
  for (const row of adjusted.rows) {
    assert.equal(next.rows.find(r => r.user_id === row.user_id).paid, row.paid);
  }
  assert.equal((await latestReview(62, 5)).can_vote, false);
  await assert.rejects(vote(next, 5), forbidden);
  await assert.rejects(recordPaid(adjusted, 5, 0, added.proposed), stale);
  assert.equal(await vote(next, 2), 'pending');
  assert.equal(await vote(next, 3), 'approved');
  const [second, history] = await reviewList(62);
  assert.deepEqual(history, adjusted);
  assert.equal(second.rows.length, 6);
  for (const previous of adjusted.rows) {
    const row = second.rows.find(r => r.user_id === previous.user_id);
    assert.equal(row.original, previous.proposed);
    assert.equal(row.paid, previous.paid);
  }
  assert.equal(reviewRow(second, 6).paid, null);
  await assert.rejects(initializePaid(second, true), stale);
  assert.equal(await recordPaid(second, 6, reviewRow(second, 6).proposed, null), true);
  assert.deepEqual(await emails(62), [id(1)]);
  assert.deepEqual(await alerts(62, 'win'), [1, 2, 3, 4].map(id));

  // The only independent original recipient is still eligible after leaving.
  await settle(63);
  await db.query('delete from pool_members where pool_id=$1 and user_id in ($2,$3)', [id(63), id(2), id(9)]);
  await recordMissed(63, 5);
  const solo = await latestReview(63, 2);
  assert.equal(solo.required_approvals, 1);
  assert.equal(solo.can_vote, true);
  await assert.rejects(reviewList(63, 9), forbidden);
  assert.equal(await vote(solo, 2), 'approved');
  assert.deepEqual(await alerts(63, 'payment', 'split_revised'), everyone.filter(user => user !== id(9)));
  assert.equal(await initializePaid(solo, false), true);
  assert.ok((await latestReview(63)).rows.every(row => row.paid === 0));

  // The captain cannot resolve a correction alone. Historical, unallocated
  // and unknown prizes also need a human decision.
  await settle(64);
  await recordMissed(64, 5);
  await settle(67, null);
  await recordMissed(67, 5);
  for (const pool of [64, 52, 61, 67]) {
    const manual = await latestReview(pool);
    assert.equal(manual.status, 'manual_review');
    assert.equal(manual.reason, pool === 64 ? 'no_reviewers' : 'unverified');
    if (pool === 64) assert.equal(manual.required_approvals, 0);
    assert.equal(manual.can_vote, false);
    await assert.rejects(vote(manual, 2), stale);
    assert.deepEqual(await alerts(pool, 'payment', 'split_revised'), []);
  }

  // A dispute freezes all changes even if a different member already approved.
  await settle(65);
  const disputedShares = await allocation(65);
  await recordMissed(65, 5);
  const dispute = await latestReview(65);
  assert.equal(await vote(dispute, 2), 'pending');
  assert.equal(await vote(dispute, 3, false), 'manual_review');
  assert.equal((await latestReview(65)).reason, 'dispute');
  await assert.rejects(vote(dispute, 4), stale);
  assert.deepEqual(await allocation(65), disputedShares);
  assert.deepEqual(await alerts(65, 'payment', 'split_disputed'), everyone);
  assert.deepEqual(await alerts(65, 'payment', 'split_revised'), []);
  assert.deepEqual(await emails(65), [id(1)]);
  await recordMissed(65, 6);
  const blocked = await latestReview(65);
  assert.equal(blocked.status, 'manual_review');
  assert.equal(blocked.reason, 'dispute');
  await assert.rejects(vote(blocked, 4), stale);
  assert.deepEqual(await allocation(65), disputedShares);

  // A second missed payer changes the proposal. Votes on the first proposal
  // cannot authorize the larger change, even when both recipients agree.
  await settle(66);
  await recordMissed(66, 5);
  const superseded = await latestReview(66);
  assert.equal(await vote(superseded, 2), 'pending');
  await db.query('delete from pool_members where pool_id=$1 and user_id=$2', [id(66), id(5)]);
  await recordMissed(66, 6);
  const [current, old] = await reviewList(66);
  assert.equal((await latestReview(66, 5)).id, current.id);
  assert.deepEqual(await alerts(66, 'payment', 'missed_payment'), [...everyone, ...everyone].sort());
  assert.equal(old.id, superseded.id);
  assert.equal(old.status, 'superseded');
  assert.equal(current.approvals, 0);
  assert.deepEqual(current.rows.filter(row => row.added).map(row => row.user_id).sort(), [id(5), id(6)]);
  await assert.rejects(vote(old, 3), stale);
  assert.equal(await vote(current, 3), 'pending');
  assert.equal(await vote(current, 2), 'approved');
  assert.deepEqual(await alerts(66, 'payment', 'split_revised'), everyone);
  assert.deepEqual(await shares(66), [2, 3, 5, 6].map(n => ({ user_id: id(n), amount: 300 })));
  assert.equal(await recordPaid(current, 5, 10, null), true);
  await assert.rejects(initializePaid(current, true), stale);
  assert.equal(reviewRow(await latestReview(66), 5).paid, 10);

  // Simulate an independent historical correction between the two votes.
  // Do not overwrite even a one-cent mismatch with an obsolete proposal.
  await settle(68);
  await recordMissed(68, 5);
  const changed = await latestReview(68);
  assert.equal(await vote(changed, 2), 'pending');
  await db.query(`update winning_shares s set amount = s.amount + 0.01
    from winnings w where w.id=s.winning_id and w.pool_id=$1 and s.user_id=$2`, [id(68), id(2)]);
  const altered = await allocation(68);
  assert.equal(await vote(changed, 3), 'manual_review');
  assert.equal((await latestReview(68)).reason, 'changed');
  assert.deepEqual(await allocation(68), altered);
  assert.deepEqual(await alerts(68, 'payment', 'split_revised'), []);
}

try {
  await prepare();
  await assert.rejects(db.query('insert into winnings(ticket_id, pool_id, draw_date) values ($1,$1,$2)',
    [id(61), date]), { code: '23505' });

  // Twenty members. Exactly twelve paid on time, including one verified legacy claim.
  const payers = Array.from({ length: 12 }, (_, i) => i + 2);
  for (const user of payers) await claim(50, user, { legacy: user === 13 });
  // Simulate a legacy import without the current constraint. A second paid
  // record must never buy a second share. Restore the live baseline afterwards.
  await db.exec('begin; alter table contributions drop constraint contributions_pool_id_user_id_draw_date_key');
  await claim(50, 3, { legacy: true });
  await settle(50);
  assert.deepEqual(await shares(50), payers.map(n => ({ user_id: id(n), amount: 100 })));
  await db.exec('rollback');
  await claim(50, 14, { verifier: 2 });
  await claim(50, 15, { amount: 9 });
  await claim(50, 16, { drawDate: '2025-12-03' });
  await claim(56, 17);
  await claim(56, 8);
  await claim(50, 18, { legacy: true, paidAt: after });
  await claim(50, 19, { status: 'pending', submitted: after });
  await claim(50, 20, { paid: false });

  for (const user of [2, 3, 6]) await claim(51, user);
  for (const user of [4, 5]) await claim(51, user, { status: 'pending' });
  await db.query('update pool_members set joined_at=$1 where pool_id=$2 and user_id=$3',
    [after, id(51), id(6)]);

  await claim(52, 2, { status: 'pending' });
  await claim(53, 2, { legacy: true, paidAt: null });
  await claim(53, 3, { legacy: true, verifier: null });
  await claim(53, 4, { submitted: after });
  await claim(53, 5, { amount: 0 });
  await claim(53, 6, { status: 'rejected' });
  await claim(53, 7, { status: 'pending', amount: 1 });
  await claim(53, 8, { submitted: atCutoff });
  await claim(53, 9, { status: 'pending', submitted: atCutoff });
  await claim(53, 10, { legacy: true, paidAt: atCutoff });
  await claim(54, 2, { status: 'pending' });
  for (const user of [1, 2, 3]) await claim(55, user);
  await claim(57, 2);
  await claim(57, 18, { status: 'rejected', legacy: true });
  await claim(58, 2, { status: 'pending' });
  await claim(59, 2);
  // For independent reviews, member 1 captains every pool. Member 5 is the late correction.
  for (const [pool, members] of [
    [62, [1, 2, 3, 4]], [63, [1, 2]], [64, [1]], [65, [2, 3, 4]],
    [66, [2, 3]], [67, [2, 3]], [68, [2, 3]],
  ]) {
    for (const member of members) await claim(pool, member);
  }
  await db.query('update pool_members set joined_at=$1 where pool_id=$2 and user_id=$3',
    [after, id(57), id(20)]);
  await migrate('20261212000003_contribution_permissions');
  await migrate('20261212000005_split_reviews');

  // Even a bulk import bypassing the normal submission trigger cannot pair
  // a pending claim with a confirmed payment for the same person and draw.
  for (const [member, status] of [[2, 'pending'], [4, 'confirmed']]) {
    await db.exec('begin; alter table contributions disable trigger stamp_draw_contribution');
    await assert.rejects(claim(51, member, { status }), { code: '23505' });
    await db.exec('rollback');
  }

  // Attempting to backdate either timestamp must not bypass the server's draw cutoff.
  const submit = drawDay => as('authenticated', 7, () => one(`
    insert into contributions(pool_id,user_id,amount,draw_date,status,created_at,submitted_at,amount_due)
    values ($1,auth.uid(),10,$2,'pending',$3,$3,1)
    returning amount_due::float8 as due,
      abs(extract(epoch from submitted_at-now())) < 2 as stamped`, [id(56), drawDay, before]));
  await assert.rejects(submit(date), { code: '22023' });
  const nextSaturday = (await one("select (date_trunc('week',current_date)+interval '12 days')::date::text as day")).day;
  assert.deepEqual(await submit(nextSaturday), { due: 10, stamped: true });
  await assert.rejects(submit(nextSaturday), { code: '23505' });

  assert.equal((await settle(50)).checked_count, 1);
  assert.equal((await settle(50)).checked_count, 0);
  assert.equal(await status(50), 'allocated');
  assert.deepEqual(await shares(50), payers.map(n => ({ user_id: id(n), amount: 100 })));
  assert.deepEqual(await alerts(50, 'win'), payers.map(id));
  assert.equal((await one(`select count(*)::int as correct from notifications
    where type='win' and data->>'pool_id'=$1 and (data->>'allocated_share')::numeric=100`, [id(50)])).correct, 12);
  assert.deepEqual(await emails(50), [id(1)]);
  assert.equal((await one('select total_winnings::float8 as total from pools where id=$1', [id(50)])).total, 1200);
  const visible = user => as('authenticated', user, () => rows('select amount::float8 as amount from winning_shares'));
  assert.deepEqual(await visible(1), []);
  assert.deepEqual(await visible(2), [{ amount: 100 }]);

  // No split or congratulations until the last eligible pending claim is decided.
  await settle(51);
  await settle(51);
  assert.equal(await status(51), 'awaiting_confirmation');
  assert.deepEqual(await alerts(51, 'payment', 'split_review'), [id(1)]);
  assert.deepEqual(await alerts(51, 'win'), []);
  assert.deepEqual(await emails(51), []);
  assert.deepEqual(await shares(51), []);
  assert.deepEqual(await decide(51, 4, true, 4), []);
  await assert.rejects(
    as('authenticated', 1, () => db.query(`
      update contributions set status='confirmed', paid=true, confirmed_by=auth.uid(),
        submitted_at=now()-interval '30 days' where pool_id=$1 and user_id=$2`, [id(51), id(4)])),
    { code: '42501' },
  );
  await db.query('delete from pool_members where pool_id=$1 and user_id=$2', [id(51), id(2)]);
  await db.query('update pools set contribution_amount=20 where id=$1', [id(51)]);
  assert.deepEqual(await decide(51, 4, true), [{ correct_payment_time: true, later_decision: true }]);
  assert.equal(await status(51), 'awaiting_confirmation');
  assert.deepEqual(await shares(51), []);
  assert.deepEqual(await emails(51), []);
  assert.equal((await decide(51, 5, false)).length, 1);
  assert.equal(await status(51), 'allocated');
  assert.deepEqual(await shares(51), [2, 3, 4].map(n => ({ user_id: id(n), amount: 400 })));
  assert.deepEqual(await alerts(51, 'win'), [2, 3, 4].map(id));
  assert.deepEqual(await emails(51), [id(1)]);
  assert.deepEqual(await decide(51, 5, true), []);

  await settle(52);
  assert.equal(await status(52), 'awaiting_confirmation');
  assert.equal((await decide(52, 2, false)).length, 1);
  await settle(53);
  for (const pool of [52, 53]) {
    assert.equal(await status(pool), 'no_eligible_payments', 'Incorrect split status for pool ' + pool);
    assert.deepEqual(await shares(pool), []);
    assert.deepEqual(await emails(pool), []);
    assert.deepEqual(await alerts(pool, 'win'), []);
    assert.deepEqual(await alerts(pool, 'payment', 'no_eligible_payments'), [id(1)]);
  }

  // A failure while creating alerts must roll back the captain's decision and the allocation.
  await settle(54);
  await db.exec(`alter table notifications add constraint simulated_failure
    check (type <> 'win' or data->>'pool_id' <> '${id(54)}')`);
  await assert.rejects(decide(54, 2, true), { code: '23514' });
  assert.equal(await status(54), 'awaiting_confirmation');
  assert.deepEqual(await shares(54), []);
  assert.deepEqual(await emails(54), []);
  assert.equal((await one('select status from contributions where pool_id=$1', [id(54)])).status, 'pending');
  await db.exec('alter table notifications drop constraint simulated_failure');
  await decide(54, 2, true);
  assert.equal(await status(54), 'allocated');
  assert.deepEqual(await shares(54), [{ user_id: id(2), amount: 1200 }]);
  assert.deepEqual(await emails(54), [id(1)]);

  // A paying captain gets a normal member share. The remainder cent is assigned exactly once.
  await settle(55, 10);
  const split = await shares(55);
  assert.deepEqual(split.map(r => r.user_id), [1, 2, 3].map(id));
  assert.deepEqual(split.map(r => r.amount).sort(), [3.33, 3.33, 3.34]);
  assert.deepEqual(await alerts(55, 'win'), [1, 2, 3].map(id));
  assert.deepEqual(await emails(55), [id(1)]);

  // Losing a ticket mid-check rolls back its entire pool. Retrying two wins
  // allocates both amounts but delivers a single summary to each recipient.
  await assert.rejects(settle(56, 80, [[89, 20]]), { code: 'P0002' });
  assert.equal(await status(56), undefined);
  assert.deepEqual(await shares(56), []);
  await db.query(`insert into tickets(id, pool_id, game_type, draw_date, numbers, bonus_number, jurisdiction, entered_by)
    select $1, pool_id, game_type, draw_date, numbers, bonus_number, jurisdiction, entered_by
      from tickets where id=$2`, [id(89), id(56)]);
  assert.equal((await settle(56, 80, [[89, 20]])).checked_count, 2);
  assert.equal((await settle(56, 80, [[89, 20]])).checked_count, 0);
  const payments = await shares(56);
  for (const payer of [8, 17]) {
    assert.deepEqual(payments.filter(s => s.user_id === id(payer)).map(s => s.amount).sort(), [10, 40]);
  }
  assert.deepEqual(await alerts(56, 'win'), [8, 17].map(id));
  assert.deepEqual(await emails(56), [id(1)]);
  assert.equal((await one('select total_winnings::float8 as total from pools where id=$1', [id(56)])).total, 100);
  await testMissedPayments(nextSaturday);
  await testSplitReviews();
  console.log('Passed paid-only allocation, privacy, cutoffs, independent reviews, payout adjustments, retries and rollback.');
} finally {
  await db.close();
}
