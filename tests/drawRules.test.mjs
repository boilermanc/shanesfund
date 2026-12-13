import assert from 'node:assert/strict';
import test from 'node:test';
import { calculatePrize, isValidDraw } from '../supabase/functions/_shared/gameRules.ts';
import { validateTicketNumbers, validateDrawDate } from '../utils/ticketValidation.ts';
import { getDrawInstant, getNextDrawDateKey, getUpcomingDrawDates } from '../utils/drawSchedule.ts';
import { myShare, splitNote } from '../utils/shares.ts';

const mega = 'mega_millions';
const date = '2026-12-15';
const balls = [1, 2, 3, 4, 5];

test('Mega Millions applies the rules in effect on each draw day', () => {
  assert.ok(isValidDraw(mega, '2025-04-04', balls, 25));
  assert.ok(!isValidDraw(mega, '2025-04-08', balls, 25));
  assert.equal(validateTicketNumbers(mega, balls, 25).valid, false);
  assert.equal(validateTicketNumbers(mega, balls, 24).valid, true);
  assert.deepEqual([2, 5, 10].map(m => calculatePrize(mega, date, 'match_bonus', m, null, 'fixed')), [10, 25, 50]);
  assert.equal(calculatePrize(mega, date, 'match_1_bonus', 3, null, 'fixed'), 21);
  assert.equal(calculatePrize(mega, '2025-04-04', 'match_bonus', null, null, 'fixed'), 2);
});

test('unconfirmed prizes never fall back to the next jackpot or an assumed multiplier', () => {
  for (const place of ['CA', null, undefined]) {
    assert.equal(calculatePrize(mega, date, 'match_bonus', 5, null, place), null);
  }
  assert.equal(calculatePrize(mega, date, 'match_5', null, 3, 'fixed'), null);
  assert.equal(calculatePrize('powerball', date, 'jackpot', 1, 3, 'fixed'), null);
});

test('Power Play uses the draw factor except for Match 5', () => {
  const power = (tier, purchased, factor) => calculatePrize('powerball', '2026-12-14', tier, purchased, factor, 'fixed');
  assert.equal(power('match_5', 1, 3), 2_000_000);
  assert.equal(power('match_bonus', null, 3), 4);
  assert.equal(power('match_bonus', 1, 3), 12);
  assert.equal(power('match_bonus', 1, null), null);
});

test('dates require a valid calendar day on the correct schedule', () => {
  for (const bad of ['', '2099-02-30', '2099-02-3', '2099-12-16']) {
    assert.equal(validateDrawDate(mega, bad).valid, false);
  }
  assert.equal(validateDrawDate(mega, '2099-12-15').valid, true);
});

test('Eastern cutoffs survive DST, midnight UTC and international browser time zones', () => {
  assert.equal(getDrawInstant(mega, '2026-07-03').toISOString(), '2026-07-04T03:00:00.000Z');
  assert.equal(getDrawInstant(mega, date).toISOString(), '2026-12-16T04:00:00.000Z');
  const before = new Date('2026-12-13T03:58:59Z');
  const after = new Date('2026-12-13T03:59:00Z');
  assert.equal(getNextDrawDateKey('powerball', before), '2026-12-12');
  assert.equal(getNextDrawDateKey('powerball', after), '2026-12-14');
  const days = getUpcomingDrawDates('powerball', 3, new Date('2026-11-01T03:59:59Z'));
  assert.deepEqual(days.map(d => d.toISOString().slice(0, 10)), ['2026-11-02', '2026-11-04', '2026-11-07']);
});

test('only confirmed individual allocations produce a share, including leftover pennies', () => {
  const paid = { split_status: 'allocated', has_allocation: true, prize_amount: 10 };
  assert.equal(myShare({ ...paid, winning_shares: [{ amount: 3.34 }] }), 3.34);
  assert.equal(myShare({ ...paid, winning_shares: [{ amount: 0 }] }), 0);
  assert.equal(myShare({ ...paid, winning_shares: [] }), 0);
  assert.equal(myShare(paid), null);
  assert.equal(myShare({ ...paid, winning_shares: [{ amount: null }] }), null);
  assert.equal(myShare({ ...paid, prize_amount: null, winning_shares: [{ amount: 3.34 }] }), null);
});

test('held or legacy prizes never infer a payment from the member count or a pool average', () => {
  for (const split_status of ['legacy', 'awaiting_confirmation', 'no_eligible_payments']) {
    const win = { split_status, has_allocation: false, prize_amount: 10, contributing_members: 3, per_member_share: 3.33 };
    assert.equal(myShare(win), null);
    assert.equal(myShare({ ...win, winning_shares: [] }), null);
    assert.equal(myShare({ ...win, winning_shares: [{ amount: 3.33 }] }), null);
    assert.ok(splitNote(win));
  }
});
