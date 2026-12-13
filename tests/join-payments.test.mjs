import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { getNextDrawDateKey } from '../utils/drawSchedule.ts';
import { buildLedger, verifyReceiptTime } from '../utils/contributionLedger.ts';

const source = readFileSync(new URL('../services/pools.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
});

// Run the client against a local fixture. The database owns all timestamps.
function paymentService(instant, rpc) {
  const writes = [];
  const notifications = [];
  const supabase = {
    rpc,
    from(table) {
      if (table === 'pools') return {
        select() { return this; }, eq() { return this; },
        single: async () => ({ data: { name: 'Friends' } }),
      };
      if (table === 'activity_log') return { insert: async () => ({ error: null }) };
      assert.equal(table, 'contributions');
      const claim = { id: 'claim', user_id: 'member', amount: 10, pool_id: 'pool', draw_date: '2026-12-14' };
      return {
        insert(row) { writes.push(row); return this; },
        update(row) { writes.push(row); return this; },
        eq() { return this; },
        select() { return this; },
        single: async () => ({ data: { ...claim, ...writes.at(-1) } }),
      };
    },
  };
  const modules = {
    '../utils/drawSchedule': { getNextDrawDateKey: game => getNextDrawDateKey(game, new Date(instant)) },
    '../lib/supabase': { supabase },
    './notifications': { sendNotification: async message => notifications.push(message) },
  };
  const service = {};
  runInNewContext(outputText, { exports: service, require: name => modules[name] });
  return { ...service, writes, notifications };
}

test('new payment records stop at the cutoff, including a captain’s own payment', async () => {
  const args = ['pool', 'captain', 10, '2026-12-14', 'powerball'];
  const before = paymentService('2026-12-15T03:58:59Z');
  const result = await before.createContribution(...args);
  assert.equal(result.error, null);
  assert.equal(before.writes[0].status, 'pending');
  assert.equal(before.writes[0].user_id, 'captain');
  assert.equal('submitted_at' in before.writes[0], false);
  const after = paymentService('2026-12-15T03:59:00Z');
  assert.ok((await after.createContribution(...args)).error);
  assert.equal(after.writes.length, 0);
});

test('captain decisions remain possible after draw and never backdate receipt or confirmation', async () => {
  const client = paymentService('2026-12-16T20:00:00Z');
  await client.confirmContribution('claim', 'captain');
  await client.rejectContribution('other-claim', 'captain');
  assert.deepEqual(client.writes.map(row => ({ ...row })), [
    { status: 'confirmed', paid: true, confirmed_by: 'captain' },
    { status: 'rejected', paid: false, confirmed_by: 'captain' },
  ]);
  assert.equal(client.notifications.length, 2);
  for (const message of client.notifications) assert.equal(message.data.draw_date, '2026-12-14');
});

test('a missed receipt must be real, strictly before cutoff and not in the future', () => {
  const verify = (date, time, now = '2026-12-16T00:00:00Z') =>
    verifyReceiptTime('powerball', '2026-12-14', date, time, '', new Date(now));
  assert.equal(verify('2026-12-14', '22:58:59').paidAt, '2026-12-15T03:58:59.000Z');
  assert.equal(verify('2026-12-14', '22:59').paidAt, null);
  assert.equal(verify('2026-12-14', '06:01', '2026-12-14T11:00:00Z').paidAt, null);
  assert.equal(verify('2026-11-31', '12:00').paidAt, null);
  assert.equal(verify('2026-12-14', '').paidAt, null);
});

test('Eastern receipt entry rejects the spring gap and asks which repeated fall hour was used', () => {
  const verify = (date, time, occurrence = '') => verifyReceiptTime(
    'powerball', '2026-11-02', date, time, occurrence, new Date('2026-11-03T00:00:00Z'),
  );
  assert.equal(verify('2026-03-08', '02:30').paidAt, null);
  assert.equal(verify('2026-11-01', '01:15').repeated, true);
  assert.equal(verify('2026-11-01', '01:15').paidAt, null);
  assert.equal(verify('2026-11-01', '01:15', 'EDT').paidAt, '2026-11-01T05:15:00.000Z');
  assert.equal(verify('2026-11-01', '01:15', 'EST').paidAt, '2026-11-01T06:15:00.000Z');
});

test('the captain verifies the amount returned for the selected drawing', async () => {
  const roster = [{ user_id: 'former', display_name: 'Lee', amount_due: 14, joined_at: '2026-01-01T00:00:00Z' }];
  const calls = [];
  const client = paymentService(null, async (name, args) => {
    calls.push([name, { ...args }]);
    return { data: name === 'get_draw_payment_members' ? roster : 'review_required' };
  });
  const result = await client.getDrawPaymentMembers('pool', '2026-12-14');
  assert.equal(result.data[0].amount_due, 14);
  const args = {
    p_pool_id: 'pool', p_user_id: 'former', p_draw_date: '2026-12-14',
    p_paid_at: '2026-12-14T20:00:00.000Z', p_method: 'cash', p_verification: 'Checked receipt',
    p_expected_amount: result.data[0].amount_due,
  };
  assert.equal((await client.recordMissedPayment(args)).data, 'review_required');
  assert.deepEqual(calls, [
    ['get_draw_payment_members', { p_pool_id: 'pool', p_draw_date: '2026-12-14' }],
    ['record_missed_payment', args],
  ]);
  assert.equal(client.writes.length, 0);
  assert.equal(client.notifications.length, 0);
});

test('missed payment reports errors without revealing private verification notes', async () => {
  for (const [code, expected] of [['23505', /already/], ['42501', /captain/], ['22023', /Check/], ['other', /retrying/]]) {
    const client = paymentService(null, async () => ({ error: { code, message: 'private note' } }));
    const result = await client.recordMissedPayment({});
    assert.equal(result.data, null);
    assert.match(result.error, expected);
    assert.doesNotMatch(result.error, /private note/);
  }
});

test('missed payments distinguish actual receipt from later recording and preserve the review flag', () => {
  const claim = {
    user_id: 'member', amount: 14, status: 'confirmed', missed_payment_status: 'review_required',
    paid_at: '2026-12-15T01:15:00Z', submitted_at: '2026-12-16T15:30:00Z', draw_date: '2026-12-14',
  };
  const result = buildLedger([], [claim], 10, 'powerball', false);
  const { submission } = result.rows[0];
  assert.equal(submission.correction, 'review_required');
  assert.match(submission.received, /Dec 14, 2026.*8:15:00 PM ET/);
  assert.match(submission.label, /Dec 16, 2026.*10:30:00 AM ET/);
  assert.equal(result.pendingCount, 0);
});
