import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as shares from '../utils/shares.ts';

function service(name, dependencies) {
  const source = readFileSync(new URL('../services/' + name + '.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const exports = {};
  runInNewContext(outputText, { exports, require: id => dependencies[id] });
  return exports;
}

function insights(tables) {
  const supabase = {
    from: table => {
      let rows = tables[table];
      const query = {
        select: () => query,
        order: () => query,
        eq: (field, value) => { rows = rows.filter(row => row[field] === value); return query; },
        in: (field, values) => { rows = rows.filter(row => values.includes(row[field])); return query; },
        limit: () => query,
        then: resolve => resolve({ data: rows, error: null }),
      };
      return query;
    },
  };
  const dependencies = { '../lib/supabase': { supabase }, '../utils/shares': shares };
  dependencies['./allocations'] = service('allocations', dependencies);
  return service('insights', dependencies).getUserInsights('member');
}

test('pool wins and historical averages never credit an unpaid or unverified member', async () => {
  const date = new Date().toISOString().slice(0, 10);
  const win = { pool_id: 'pool', draw_date: date, prize_amount: 20, per_member_share: 10, contributing_members: 2 };
  const tables = {
    pools: [{ id: 'pool', name: 'Team', game_type: 'powerball' }],
    pool_members: [{ pool_id: 'pool', user_id: 'member', joined_at: '2000-01-01' }],
    tickets: [{ pool_id: 'pool' }],
    contributions: [{ user_id: 'member', status: 'pending', amount: 10 }],
    winnings: [
      { ...win, split_status: 'legacy', has_allocation: false },
      { ...win, split_status: 'awaiting_confirmation', has_allocation: false },
      { ...win, split_status: 'no_eligible_payments', has_allocation: false },
      { ...win, split_status: 'allocated', has_allocation: true },
    ],
    winning_shares: [{ user_id: 'other', amount: 20 }],
  };
  const { data, error } = await insights(tables);
  assert.equal(error, null);
  assert.equal(data.personalShare, 0);
  assert.equal(data.totalContributed, 0);
  assert.equal(data.totalWinnings, 80);
  assert.equal(data.unsettledShares, true);
  assert.equal(data.poolStats[0].winCount, 4);
});

test('former members keep recorded cents and unpriced awards stay pending', async () => {
  const { data, error } = await insights({
    pool_members: [],
    contributions: [
      { user_id: 'member', status: 'confirmed', amount: 4 },
      { user_id: 'member', status: 'rejected', amount: 5 },
    ],
    winning_shares: [
      { user_id: 'member', amount: 3.34 },
      { user_id: 'member', amount: 3.33 },
      { user_id: 'member', amount: null },
      { user_id: 'other', amount: 20 },
    ],
  });
  assert.equal(error, null);
  assert.equal(data.personalShare, 6.67);
  assert.equal(data.totalContributed, 4);
  assert.equal(data.unsettledShares, true);
});

test('an unpriced pool win counts as a win while the amount and individual credit stay pending', async () => {
  const now = new Date();
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  const { data, error } = await insights({
    pools: [{ id: 'pool', name: 'Team', game_type: 'powerball' }],
    pool_members: [{ pool_id: 'pool', user_id: 'member' }],
    tickets: [{ pool_id: 'pool' }],
    contributions: [{ user_id: 'member', status: 'confirmed', amount: 10 }],
    winnings: [{
      pool_id: 'pool', draw_date: date, prize_amount: null, split_status: 'allocated', has_allocation: true,
      tickets: { numbers: [1, 2, 3, 4, 5], game_type: 'powerball', bonus_number: 6 },
    }],
    winning_shares: [{ user_id: 'member', amount: null }],
  });
  assert.equal(error, null);
  assert.equal(data.personalShare, 0);
  assert.equal(data.unsettledShares, true);
  assert.equal(data.pendingPrizes, true);
  assert.equal(data.poolStats[0].pending, true);
  assert.equal(data.poolStats[0].winCount, 1);
  const month = data.monthlyWinnings.at(-1);
  assert.equal(month.pending, true);
  assert.equal(data.winningTickets[month.label][0].prize, 'Prize pending');
});
