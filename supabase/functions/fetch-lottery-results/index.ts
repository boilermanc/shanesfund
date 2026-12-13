import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { lotteryRequest, pendingDates, type Game } from "../_shared/lotteryRequest.ts";
import { isDrawDay, isValidDraw, MULTIPLIERS, MEGA_CHANGE } from "../_shared/gameRules.ts";

const sources = {
  powerball: "https://data.ny.gov/resource/d6yy-54nr.json",
  mega_millions: "https://data.ny.gov/resource/5xaw-6ayf.json",
};

function integer(value: unknown): number {
  return typeof value === "number" || (typeof value === "string" && /^\d+$/.test(value))
    ? Number(value) : NaN;
}

export function parseDraw(game: Game, row: Record<string, unknown>) {
  const date = typeof row.draw_date === "string"
    ? row.draw_date.match(/^(\d{4}-\d\d-\d\d)(?:T00:00:00(?:\.0+)?Z?)?$/)?.[1] : null;
  if (!date || typeof row.winning_numbers !== "string") return null;
  const balls = row.winning_numbers.trim().split(/\s+/).map(integer);
  const bonus = game === "powerball" ? balls.pop() : integer(row.mega_ball);
  if (bonus == null || !isValidDraw(game, date, balls, bonus)) return null;

  // New Mega Millions multipliers are printed on individual plays.
  const multiplier = (game === "mega_millions" && date >= MEGA_CHANGE) ||
      row.multiplier == null || row.multiplier === "" ? null : integer(row.multiplier);
  if (multiplier !== null && !MULTIPLIERS.includes(multiplier)) return null;
  return { game_type: game, draw_date: date, winning_numbers: balls.sort((a, b) => a - b),
    bonus_number: bonus, multiplier };
}

async function readFeed(game: Game, dates?: string[]): Promise<Record<string, unknown>[]> {
  const url = new URL(sources[game]);
  url.searchParams.set("$order", "draw_date DESC");
  url.searchParams.set("$limit", String(dates?.length ?? 8));
  if (dates) {
    const terms = dates.map(date => "'" + date + "T00:00:00.000'");
    url.searchParams.set("$where", "draw_date in (" + terms.join(",") + ")");
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error("Feed unavailable");
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error("Invalid feed");
  return rows;
}

serve(lotteryRequest(async (db, games, date) => {
  const results: { game_type: Game; draw_date?: string; success: boolean; error?: string }[] = [];
  let offSchedule = 0;
  for (const game of games) {
    if (date && !isDrawDay(game, date)) continue;
    try {
      const missing = new Set(date ? [date] : await pendingDates(db, game, true));
      for (const day of missing) {
        if (!isDrawDay(game, day)) { missing.delete(day); offSchedule++; }
      }
      const save = async (row: Record<string, unknown>, requested?: string[]) => {
        const draw = row && parseDraw(game, row);
        if (!draw || (requested && !requested.includes(draw.draw_date))) {
          results.push({ game_type: game, success: false, error: "Invalid draw response" });
          return;
        }
        missing.delete(draw.draw_date);
        const { data, error } = await db.rpc("ingest_lottery_draw", { p_draw: draw });
        const issue = error ? "Draw ingestion failed" :
          data === "review" ? "Changed result requires review" : undefined;
        results.push({ game_type: game, draw_date: draw.draw_date, success: !issue, error: issue });
      };

      // Revisit recent results for corrections and explicitly fetch older
      // outstanding dates, even after newer draws have already arrived.
      if (!date) {
        const recent = await readFeed(game);
        if (!recent.length) throw new Error("Empty feed");
        for (const row of recent) await save(row);
      }
      const dates = [...missing];
      for (let i = 0; i < dates.length; i += 30) {
        const batch = dates.slice(i, i + 30);
        for (const row of await readFeed(game, batch)) await save(row, batch);
      }
      for (const draw_date of missing) {
        results.push({ game_type: game, draw_date, success: false, error: "Result still unavailable" });
      }
    } catch {
      results.push({ game_type: game, success: false, error: "Could not fetch results" });
    }
  }
  return {
    success: results.length > 0 && results.every(r => r.success),
    draws_processed: results.filter(r => r.success).length, off_schedule_dates: offSchedule, results,
  };
}));
