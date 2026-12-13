import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

export type Game = "powerball" | "mega_millions";
export type LotteryClient = SupabaseClient;
export const games: Game[] = ["powerball", "mega_millions"];
const headers = {
  "Access-Control-Allow-Origin": "https://shanesfund.vercel.app",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
};

type RequestHandler = (db: LotteryClient, games: Game[], date?: string) =>
  Promise<{ success: boolean; [key: string]: unknown }>;

// These functions bypass gateway JWT verification to support pg_cron. Validate
// the caller before handing a privileged client to any lottery operation.
export function lotteryRequest(run: RequestHandler) {
  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response("ok", { headers });
    const fail = (error: string, status: number) =>
      Response.json({ success: false, error }, { status, headers });
    if (req.method !== "POST") return fail("POST required", 405);
    try {
      const url = Deno.env.get("SUPABASE_URL") ?? "";
      const secret = Deno.env.get("CRON_SECRET");
      const auth = req.headers.get("authorization") ?? "";
      if (!secret || (req.headers.get("x-cron-secret") !== secret && auth !== "Bearer " + secret)) {
        if (!auth) return fail("Authorization required", 401);
        const caller = createClient(url, Deno.env.get("SUPABASE_ANON_KEY") ?? "", {
          global: { headers: { Authorization: auth } },
        });
        const { data, error } = await caller.rpc("is_admin");
        if (error || data !== true) return fail("Active admin required", 403);
      }

      const body = req.body ? await req.json().catch(() => null) : {};
      if (!body || typeof body !== "object" || Array.isArray(body)) return fail("Invalid request", 400);
      if (body.game_type !== undefined && !games.includes(body.game_type)) return fail("Unsupported game", 400);
      const date = body.draw_date;
      if (date !== undefined && (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
          !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)) {
        return fail("Invalid draw date", 400);
      }

      const client = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
      const started = Date.now();
      const result = await run(client, body.game_type ? [body.game_type] : games, date);
      return Response.json({ ...result, duration_ms: Date.now() - started }, {
        status: result.success ? 200 : 500, headers,
      });
    } catch {
      return fail("Lottery processing failed", 500);
    }
  };
}

export async function pendingDates(db: LotteryClient, game: Game, missingOnly: boolean): Promise<string[]> {
  const { data, error } = await db.rpc("pending_draw_dates", { p_game: game, p_missing_only: missingOnly });
  if (error || !Array.isArray(data)) throw new Error("Could not load outstanding draws");
  return data;
}
