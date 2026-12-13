import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

// Exercise the deployed entry points with no network, browser or live auth.
function edge(name, db, fetch, env = {}) {
  let handler;
  const context = {
    URL, AbortSignal, Request, Response, fetch,
    Deno: { env: { get: key => key === "CRON_SECRET" ? "test" : env[key] } },
    setTimeout: resolve => resolve(),
  };
  function load(file) {
    const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    });
    const exports = {};
    const require = spec => {
      if (spec.startsWith(".")) return load(new URL(spec, file));
      if (spec.endsWith("http/server.ts")) return { serve: fn => { handler = fn; } };
      if (spec.endsWith("supabase-js@2")) return { createClient: () => db };
      throw new Error("Unexpected dependency " + spec);
    };
    runInNewContext(outputText, { ...context, require, exports });
    return exports;
  }
  const api = load(new URL("../supabase/functions/" + name + "/index.ts", import.meta.url));
  return {
    ...api,
    run: async (params = {}, headers = { "x-cron-secret": "test" }) => {
      const response = await handler(new Request("https://example.invalid", {
        method: "POST", headers, body: JSON.stringify(params),
      }));
      return response.json();
    },
  };
}

const game = "mega_millions";
const date = "2026-12-08";
const raw = { draw_date: date, winning_numbers: "01 02 03 04 05", mega_ball: "06" };
const draw = { id: "draw", game_type: game, draw_date: date, winning_numbers: [1,2,3,4,5], bonus_number: 6 };
const ticket = {
  id: "play", pool_id: "pool", numbers: [11,12,13,14,15], bonus_number: 6,
  jurisdiction: "fixed", multiplier: 3,
};

test("missing credentials and inactive administrators cannot invoke a job", async () => {
  const checks = [];
  const { run } = edge("check-wins", {
    rpc(name) { checks.push(name); return { data: false }; },
  });
  assert.equal((await run({}, {})).success, false);
  assert.equal((await run({}, { authorization: "Bearer test-user" })).success, false);
  assert.deepEqual(checks, ["is_admin"]);
});

test("legacy off-schedule tickets stay unchecked without poisoning retries", async () => {
  const offSchedule = "2026-12-09"; // Wednesday, no Mega Millions drawing.
  const writes = [];
  const db = {
    rpc(name, args) {
      if (name === "pending_draw_dates") return { data: [offSchedule] };
      writes.push(name);
      return { data: "unchanged" };
    },
    from() { throw new Error("Must not settle an off-schedule ticket"); },
  };
  const feed = edge("fetch-lottery-results", db, async () => Response.json([raw]));
  const checker = edge("check-wins", db);
  for (const worker of [feed, checker]) {
    const report = await worker.run({ game_type: game });
    assert.equal(report.success, true);
    assert.equal(report.off_schedule_dates, 1);
  }
  assert.deepEqual(writes, ["ingest_lottery_draw"]);
});

test("a delayed drawing is fetched by exact date and never masked by a newer result", async () => {
  const dates = [];
  let delayed = true;
  const db = {
    rpc(name, args) {
      if (name === "pending_draw_dates") return { data: [date] };
      assert.equal(name, "ingest_lottery_draw");
      dates.push(args.p_draw.draw_date);
      return { data: "inserted" };
    },
  };
  const feed = url => {
    if (!url.searchParams.has("$where")) return Response.json([{ ...raw, draw_date: "2026-12-11" }]);
    assert.match(url.searchParams.get("$where"), /2026-12-08/);
    return Response.json(delayed ? [] : [raw]);
  };
  const { run } = edge("fetch-lottery-results", db, feed);
  assert.equal((await run({ game_type: game })).success, false);
  delayed = false;
  assert.equal((await run({ game_type: game })).success, true);
  assert.deepEqual(dates, ["2026-12-11", "2026-12-11", date]);
});

test("invalid draws never reach settlement and a corrected draw is reported for review", async () => {
  const db = { rpc: () => ({ data: "review" }) };
  const { parseDraw, run } = edge("fetch-lottery-results", db, () => Response.json([raw]));
  for (const changed of [
    { winning_numbers: "1 1 3 4 5" }, { winning_numbers: "1 2 3 4 5 6" },
    { winning_numbers: "1 2 A 4 5" }, { mega_ball: "6x" }, { mega_ball: 25 },
    { draw_date: "2026-12-09" }, { draw_date: "2026-02-31" },
  ]) assert.equal(parseDraw(game, { ...raw, ...changed }), null);
  const result = await run({ game_type: game, draw_date: date });
  assert.equal(result.success, false);
  assert.match(result.results[0].error, /review/);
});

test("upcoming estimates are isolated and never credited as winnings", async () => {
  const writes = [];
  const { run } = edge("update-jackpots", {
    from: table => ({ upsert: row => { writes.push([table, row.amount]); return {}; } }),
  }, () => Response.json({ Jackpot: { NextPrizePool: 20_000_000, CurrentPrizePool: 90_000_000 } }));
  assert.equal((await run({ game_type: game })).success, true);
  assert.deepEqual(writes, [["jackpot_estimates", 20_000_000]]);
  const { matchTicket } = edge("check-wins");
  const jackpot = matchTicket({ ...draw, jackpot_amount: 20_000_000 }, { ...ticket, numbers: draw.winning_numbers });
  assert.equal(jackpot.prize_tier, "jackpot");
  assert.equal(jackpot.prize_amount, null);
  assert.equal(matchTicket(draw, ticket).prize_amount, 15);
  assert.equal(matchTicket(draw, { ...ticket, jurisdiction: null }).prize_amount, null);
  assert.equal(matchTicket(draw, { ...ticket, numbers: [1, 1, 1, 1, 1] }), null);
  const powerball = { ...draw, game_type: "powerball", draw_date: "2026-12-07", multiplier: 4 };
  assert.equal(matchTicket(powerball, { ...ticket, multiplier: 1 }).prize_amount, 16);
});

test("one failed pool can retry without reopening settled tickets in another pool", async () => {
  const active = new Set(["first", "second"]);
  const calls = [];
  const db = {
    from(table) {
      const query = {
        select: () => query, eq: () => query, order: () => query,
        single: () => ({ data: draw }),
        limit: () => ({ data: [...active].map(id => ({ ...ticket, id, pool_id: id })) }),
      };
      assert.ok(["lottery_draws", "tickets"].includes(table));
      return query;
    },
    rpc(name, args) {
      if (name === "pending_draw_dates") return { data: [date] };
      assert.equal(name, "settle_pool_draw");
      assert.equal(args.p_results[0].prize_amount, 15);
      calls.push(args.p_pool_id);
      if (calls.length === 1) return { error: { message: "temporary" } };
      active.delete(args.p_pool_id);
      return { data: { checked_count: 1, tiers: ["match_bonus"] } };
    },
  };
  const { run } = edge("check-wins", db);
  const first = await run({ game_type: game });
  assert.equal(first.success, false);
  assert.equal(first.wins_found, 1);
  assert.equal((await run({ game_type: game })).success, true);
  assert.deepEqual(calls, ["first", "second", "first"]);
});

test("outbox retry uses one reservation and the verified captain even without new tickets", async () => {
  const job = {
    id: "job", pool_id: "pool", captain_id: "captain", pool_name: "Pool", game, draw_date: date,
    eligible: true, preferences: { marketing: true }, pending: false, attempts: 1,
  };
  let next = job;
  let reservation;
  const states = [];
  const deliveries = [];
  const db = {
    auth: { admin: { getUserById(id) {
      assert.equal(id, "captain");
      return { data: { user: { email: "captain@example.invalid", email_confirmed_at: date } } };
    } } },
    rpc(name) {
      if (name === "pending_draw_dates") return { data: [] };
      assert.equal(name, "claim_captain_win");
      const data = next;
      next = null;
      return { data };
    },
    from(table) {
      const query = {
        eq: () => query, select: () => query,
        single: () => ({ data: table === "email_templates"
          ? { subject: "Congratulations", html_body: "{{support_note}}", is_active: true } : reservation }),
        maybeSingle: () => ({ data: reservation }),
        insert(row) {
          assert.equal(table, "email_logs");
          assert.equal(reservation, undefined);
          reservation = { ...row, id: "reservation", created_at: new Date().toISOString() };
          return query;
        },
        update(row) {
          if (table === "email_logs") Object.assign(reservation, row);
          else states.push(row.status);
          return query;
        },
      };
      return query;
    },
  };
  const send = (_, options) => {
    deliveries.push(options);
    return deliveries.length <= 3 ? new Response(null, { status: 500 }) : Response.json({ id: "accepted" });
  };
  const { run } = edge("check-wins", db, send, { RESEND_API_KEY: "stub", SUPPORT_PAGE_URL: "https://example.invalid/donate" });
  assert.equal((await run()).success, false);
  assert.equal(reservation.status, "failed");
  next = { ...job, attempts: 2 };
  assert.equal((await run()).captain_emails.sent, 1);
  assert.equal(reservation.status, "sent");
  assert.equal(deliveries.length, 4);
  for (const request of deliveries) {
    assert.deepEqual(JSON.parse(request.body).to, ["captain@example.invalid"]);
    assert.equal(request.headers["Idempotency-Key"], "captain-win/pool/mega_millions/" + date);
  }
  next = { ...job, attempts: 3, preferences: { jackpot: false } };
  assert.equal((await run()).captain_emails.skipped, 1);
  assert.equal(deliveries.length, 4);
  assert.deepEqual(states, ["queued", "sent", "skipped"]);
});
