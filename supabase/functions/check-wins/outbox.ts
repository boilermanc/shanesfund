import { captainMessage, deliverCaptainEmail } from "./captainEmail.ts";
import type { Game, LotteryClient } from "../_shared/lotteryRequest.ts";

interface Job {
  id: string;
  attempts: number;
  captain_id: string;
  pool_id: string;
  pool_name: string;
  draw_date: string;
  game: Game;
  eligible: boolean;
  preferences?: { jackpot?: boolean; marketing?: boolean } | null;
  pending: boolean;
}

async function sendJob(db: LotteryClient, job: Job, apiKey: string) {
  if (!job.eligible || job.preferences?.jackpot === false) return "skipped";
  const { data: template, error } = await db.from("email_templates")
    .select("id,subject,html_body,is_active").eq("name", "captain_win").single();
  if (error || !template) throw new Error("Template unavailable");
  if (!template.is_active) return "skipped";

  const message = captainMessage({
    poolId: job.pool_id, captainId: job.captain_id, poolName: job.pool_name,
    game: job.game, drawDate: job.draw_date, pending: job.pending,
  }, [{ user_id: job.captain_id, users: { notification_preferences: job.preferences } }],
  template, Deno.env.get("SUPPORT_PAGE_URL"));
  if (!message) return "skipped";

  const { data: auth, error: authError } = await db.auth.admin.getUserById(job.captain_id);
  if (authError) throw new Error("Captain lookup failed");
  if (!auth.user?.email || !auth.user.email_confirmed_at) return "skipped";
  const to = auth.user.email;
  const from = Deno.env.get("FROM_EMAIL") || "Shane's Fund <noreply@shanesfund.com>";

  // Reuse one reservation and one provider idempotency key across worker
  // crashes. Never replay a changed recipient or a stale support preference.
  const { data: previous, error: lookupError } = await db.from("email_logs")
    .select("id,status,to_email,from_email,html_body,subject,created_at")
    .eq("template_name", "captain_win").eq("triggered_by", "check_wins_cron")
    .eq("variables->>event_key", message.variables.event_key).maybeSingle();
  if (lookupError) throw new Error("Reservation lookup failed");
  if (previous?.status === "sent") return "sent";
  if (previous && (previous.to_email !== to || previous.from_email !== from ||
      previous.subject !== message.subject || previous.html_body !== message.html ||
      Date.now() - Date.parse(previous.created_at) >= 23 * 3600_000)) return "review";

  let logId = previous?.id;
  if (!logId) {
    const { data, error } = await db.from("email_logs").insert({
      template_id: template.id, template_name: "captain_win", to_email: to, from_email: from,
      subject: message.subject, html_body: message.html, variables: message.variables,
      status: "pending", triggered_by: "check_wins_cron",
    }).select("id").single();
    if (error || !data) throw new Error("Reservation failed");
    logId = data.id;
  }

  const result = await deliverCaptainEmail(message, { apiKey, from, to });
  const { error: logError } = await db.from("email_logs").update({
    status: result.id ? "sent" : "failed", resend_message_id: result.id, error_message: result.error,
  }).eq("id", logId);
  if (logError || !result.id) throw new Error("Delivery incomplete");
  return "sent";
}

export async function drainEmails(db: LotteryClient, games: Game[], date?: string) {
  const counts = { sent: 0, skipped: 0, failed: 0 };
  const apiKey = Deno.env.get("RESEND_API_KEY");
  if (!apiKey) return counts; // Keep queued until configured.
  const started = Date.now();
  while (Date.now() - started < 45_000) {
    const { data, error } = await db.rpc("claim_captain_win", { p_games: games, p_date: date ?? null });
    if (error) { counts.failed++; break; }
    if (!data) break;
    const job = data as Job;
    const status = await sendJob(db, job, apiKey).catch(() => "queued" as const);
    const failed = status === "queued" || status === "review";
    const { error: updateError } = await db.from("captain_win_outbox").update({
      status, last_error: failed ? "Delivery incomplete or reservation changed" : null,
    }).eq("id", job.id).eq("attempts", job.attempts).eq("status", "sending");
    if (updateError || failed) counts.failed++;
    else if (status === "sent") counts.sent++;
    else counts.skipped++;
  }
  return counts;
}
