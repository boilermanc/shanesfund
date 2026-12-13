import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { calculatePrize, determinePrizeTier, isDrawDay, isValidDraw } from "../_shared/gameRules.ts";
import { lotteryRequest, pendingDates, type Game, type LotteryClient } from "../_shared/lotteryRequest.ts";
import { drainEmails } from "./outbox.ts";

interface Draw {
  id: string;
  game_type: Game;
  draw_date: string;
  winning_numbers: number[];
  bonus_number: number;
  multiplier: number | null;
}
interface Ticket {
  id: string;
  pool_id: string;
  numbers: number[];
  bonus_number: number;
  multiplier: number | null;
  jurisdiction: string | null;
}

export function matchTicket(draw: Draw, ticket: Ticket) {
  const { game_type: game, draw_date: date } = draw;
  if (!isValidDraw(game, date, ticket.numbers, ticket.bonus_number)) return null;
  const matches = ticket.numbers.filter(n => draw.winning_numbers.includes(n)).length;
  const bonus = ticket.bonus_number === draw.bonus_number;
  const tier = determinePrizeTier(matches, bonus);
  return {
    ticket,
    numbers_matched: matches,
    bonus_matched: bonus,
    prize_tier: tier,
    prize_amount: tier ? calculatePrize(game, date, tier, ticket.multiplier,
      draw.multiplier, ticket.jurisdiction ?? null) : null,
  };
}

async function loadPools(db: LotteryClient, game: Game, date: string) {
  const groups = new Map<string, Ticket[]>();
  let cursor: string | undefined;
  while (true) {
    let query = db.from("tickets").select("id,pool_id,numbers,bonus_number,multiplier,jurisdiction")
      .eq("game_type", game).eq("draw_date", date).eq("checked", false).order("id").limit(500);
    if (cursor) query = query.gt("id", cursor);
    const { data, error } = await query;
    if (error || !data) throw new Error("Ticket lookup failed");
    for (const ticket of data as Ticket[]) {
      const pool = groups.get(ticket.pool_id) ?? [];
      pool.push(ticket);
      groups.set(ticket.pool_id, pool);
    }
    if (data.length < 500) return groups;
    cursor = data[data.length - 1].id;
  }
}

async function processDraw(db: LotteryClient, game: Game, date: string) {
  const result = {
    game_type: game, draw_date: date, tickets_checked: 0, wins_found: 0,
    prize_tiers: {} as Record<string, number>, success: true, processing_errors: 0,
  };
  const { data: draw, error } = await db.from("lottery_draws")
    .select("id,game_type,draw_date,winning_numbers,bonus_number,multiplier")
    .eq("game_type", game).eq("draw_date", date).eq("needs_review", false).single();
  if (error || !draw || !isValidDraw(game, date, draw.winning_numbers, draw.bonus_number)) {
    throw new Error("Draw unavailable or held for review");
  }
  const groups = await loadPools(db, game, date);
  for (const [poolId, tickets] of groups) {
    try {
      const matches = [];
      for (const ticket of tickets) {
        const match = matchTicket(draw, ticket);
        if (match) matches.push(match);
        else {
          // Isolate malformed legacy plays. They remain unchecked for review.
          result.processing_errors++;
          result.success = false;
          console.error("Ticket requires review", ticket.id, game, date);
        }
      }
      if (!matches.length) continue;
      // The database checks the snapshots under lock. A conflict or failed
      // write rolls back the entire pool, leaving the next run free to retry.
      const { data, error } = await db.rpc("settle_pool_draw", {
        p_pool_id: poolId, p_draw: draw, p_results: matches,
      });
      if (error || !data) throw new Error("Could not settle pool");
      result.tickets_checked += data.checked_count;
      result.wins_found += data.tiers.length;
      for (const tier of data.tiers) {
        result.prize_tiers[tier] = (result.prize_tiers[tier] ?? 0) + 1;
      }
    } catch {
      console.error("Pool requires retry or review", poolId, game, date);
      result.processing_errors++;
      result.success = false;
    }
  }
  return result;
}

serve(lotteryRequest(async (db, games, date) => {
  const results = [];
  let checked = 0, wins = 0, errors = 0, offSchedule = 0;
  for (const game of games) {
    if (date && !isDrawDay(game, date)) continue;
    try {
      const dates = date ? [date] : await pendingDates(db, game, false);
      for (const drawDate of dates) {
        // Legacy tickets can have a date when this game was never drawn.
        // Keep them unchecked for manual review without failing every run.
        if (!isDrawDay(game, drawDate)) { offSchedule++; continue; }
        try {
          const result = await processDraw(db, game, drawDate);
          checked += result.tickets_checked;
          wins += result.wins_found;
          errors += result.processing_errors;
          results.push(result);
        } catch {
          errors++;
          results.push({ game_type: game, draw_date: drawDate, success: false, error: "Draw unavailable or invalid" });
        }
      }
    } catch {
      errors++;
      results.push({ game_type: game, success: false, error: "Could not load outstanding draws" });
    }
  }

  // The outbox also runs on days with no new tickets. No repeated settlement
  // or ticket edits are needed to recover from an email provider outage.
  const emails = await drainEmails(db, games, date);
  return {
    success: !errors && !emails.failed && (!date || results.length > 0),
    checked_count: checked, wins_found: wins, processing_errors: errors, off_schedule_dates: offSchedule,
    captain_emails: emails, results,
  };
}));
