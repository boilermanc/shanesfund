import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { lotteryRequest, type Game } from "../_shared/lotteryRequest.ts";

async function estimate(game: Game): Promise<number> {
  const signal = AbortSignal.timeout(10_000);
  if (game === "mega_millions") {
    const response = await fetch("https://www.megamillions.com/cmspages/utilservice.asmx/GetLatestDrawData", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{}", signal,
    });
    if (!response.ok) throw new Error("Jackpot feed unavailable");
    const raw = await response.json();
    const data = typeof raw?.d === "string" ? JSON.parse(raw.d) : raw?.d ?? raw;
    const amount = Number(data?.Jackpot?.NextPrizePool ?? data?.NextPrizePool
      ?? data?.Jackpot?.CurrentPrizePool ?? data?.CurrentPrizePool);
    if (Number.isSafeInteger(amount) && amount >= 20_000_000) return amount;
  } else {
    const response = await fetch("https://www.powerball.com/", { signal });
    if (!response.ok) throw new Error("Jackpot feed unavailable");
    const match = (await response.text()).match(/Estimated\s+Jackpot[^$]*?\$([\d.,]+)\s*(Million|Billion)/i);
    if (match) {
      const amount = Number(match[1].replace(/,/g, "")) *
        (match[2].toLowerCase() === "billion" ? 1_000_000_000 : 1_000_000);
      if (Number.isSafeInteger(amount) && amount > 0) return amount;
    }
  }
  throw new Error("Invalid estimate");
}

// Estimates describe an upcoming jackpot. They must never change completed draws.
serve(lotteryRequest(async (db, games) => {
  const updated: Game[] = [];
  for (const game of games) {
    try {
      const amount = await estimate(game);
      const { error } = await db.from("jackpot_estimates").upsert({
        game_type: game, amount, updated_at: new Date().toISOString(),
      }, { onConflict: "game_type" });
      if (error) throw error;
      updated.push(game);
    } catch {
      console.error("Estimate could not be refreshed", game);
    }
  }
  return { success: updated.length === games.length, updated };
}));
