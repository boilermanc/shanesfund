import * as rules from '../supabase/functions/_shared/gameRules.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

// Run the real preview code with the project's compiler and no live Supabase client.
const source = readFileSync(new URL('../services/pools.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
});

const pools = [{ id: 'pool', game_type: 'powerball', status: 'active' }];
const draw = {
  game_type: 'powerball', draw_date: '2026-12-07',
  winning_numbers: [1, 2, 3, 4, 5], bonus_number: 6, jackpot_amount: 100_000,
};
const ticket = (id, numbers, bonus, date = draw.draw_date) => Object.freeze({
  id, pool_id: 'pool', game_type: draw.game_type, draw_date: date,
  numbers, bonus_number: bonus, checked: false,
});

function previews(tickets, draws, ticketError = null) {
  const writes = [];
  const modules = {
    '../supabase/functions/_shared/gameRules.ts': rules,
    './tickets': {
      getUncheckedTickets: async () => ({ data: tickets, error: ticketError }),
      markTicketChecked: async id => writes.push(id),
    },
    './lottery': { getDrawsByDates: async () => draws },
    './notifications': { sendNotification: async () => writes.push('notification') },
    '../lib/supabase': { supabase: { from: table => writes.push(table) } },
  };
  const service = {};
  runInNewContext(outputText, { exports: service, require: name => modules[name] });
  return { ...service, writes };
}

test('repeated dashboard and manual checks leave all tickets for the server', async () => {
  const service = previews([
    ticket('jackpot', draw.winning_numbers, 6),
    ticket('bonus', [11, 12, 13, 14, 15], 6),
    ticket('loss', [11, 12, 13, 14, 15], 7),
    ticket('pending', draw.winning_numbers, 6, '2026-12-09'),
  ], [draw]);

  for (let pass = 0; pass < 2; pass++) {
    const dashboard = await service.checkTicketsForDraw('powerball', draw, pools);
    const manual = await service.checkAllUncheckedTickets('powerball', pools, draw);
    for (const result of [dashboard, manual]) {
      assert.equal(result.error, null);
      assert.equal(result.checkedCount, 3);
      assert.deepEqual(Array.from(result.wins, win => win.ticketId), ['jackpot', 'bonus']);
    }
  }
  assert.deepEqual(service.writes, []);
});

test('missing results leave the draw pending without declaring a loss', async () => {
  const service = previews([ticket('pending', draw.winning_numbers, 6)], []);
  const dashboard = await service.checkTicketsForDraw('powerball', null, pools);
  const manual = await service.checkAllUncheckedTickets('powerball', pools);
  for (const result of [dashboard, manual]) {
    assert.equal(result.checkedCount, 0);
    assert.equal(result.wins.length, 0);
  }
  assert.deepEqual(service.writes, []);
});

test('previews respect conflicting results and failed ticket lookups', async () => {
  const tickets = [ticket('pending', draw.winning_numbers, 6)];
  const held = previews(tickets, [{ ...draw, needs_review: true }]);
  const result = await held.checkAllUncheckedTickets('powerball', pools, draw);
  assert.equal(result.pendingCount, 1);
  assert.equal(result.checkedCount, 0);
  assert.equal(result.wins.length, 0);
  const failed = previews([], [draw], 'service unavailable');
  assert.ok((await failed.checkAllUncheckedTickets('powerball', pools, draw)).error);
  assert.ok((await failed.checkTicketsForDraw('powerball', draw, pools)).error);
});

test('dashboard and Board honor per-play multipliers and withhold unverified prizes', async () => {
  const game = 'mega_millions';
  const mega = { ...draw, game_type: game, draw_date: '2026-12-08' };
  const groups = [{ ...pools[0], game_type: game }];
  const plays = [2, 5, 10, null].map((multiplier, i) => ({
    ...ticket(String(i), [10 + i, 14, 15, 16, 17], 6, mega.draw_date),
    game_type: game, jurisdiction: 'fixed', multiplier,
  }));
  const service = previews([...plays, { ...plays[0], id: 'ca', jurisdiction: 'CA' },
    { ...plays[0], id: 'jackpot', numbers: mega.winning_numbers }], [mega]);
  for (const result of [
    await service.checkTicketsForDraw(game, mega, groups),
    await service.checkAllUncheckedTickets(game, groups, mega),
  ]) {
    assert.deepEqual(Array.from(result.wins, w => w.prizeAmount), [10, 25, 50, null, null, null]);
  }
});
