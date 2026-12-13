type Game = "powerball" | "mega_millions";

export interface CaptainWin {
  poolId: string;
  poolName: string;
  captainId: string;
  game: Game;
  drawDate: string;
  pending: boolean;
}

export interface Member {
  user_id: string;
  users: { notification_preferences?: { jackpot?: boolean; marketing?: boolean } | null } | null;
}

export function wantsWin(member: Member) {
  return member.users?.notification_preferences?.jackpot !== false;
}

function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function supportLink(value?: string): string {
  if (!value) return "";
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.pathname !== "/donate" ||
        url.username || url.password || url.search || url.hash) return "";
    return `<p style="margin:24px 0 0;font-size:15px;line-height:1.6">If Shane helped your crew, you can <a style="color:#006D77" href="${escapeHtml(url.href)}">leave a one-time tip</a> to help keep the app free. It’s entirely optional. Your pool keeps its winnings either way.</p>`;
  } catch {
    return "";
  }
}

export function captainMessage(
  win: CaptainWin,
  members: Member[],
  template: { subject: string; html_body: string },
  supportPage?: string,
) {
  const captain = members.find(m => m.user_id === win.captainId);
  if (!captain?.users || !wantsWin(captain)) return null;

  const variables = {
    event_key: `captain-win/${win.poolId}/${win.game}/${win.drawDate}`,
    pool_name: win.poolName,
    game: win.game === "powerball" ? "Powerball" : "Mega Millions",
    draw_date: win.drawDate,
  };
  const support = !win.pending && captain.users.notification_preferences?.marketing === true
    ? supportLink(supportPage) : "";
  // Single-pass interpolation keeps user-provided names from becoming template tags.
  const render = (source: string, html: boolean) =>
    source.replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
      if (key === "support_note") return html ? support : "";
      if (!Object.hasOwn(variables, key)) return "";
      const value = variables[key as keyof typeof variables];
      return html ? escapeHtml(value) : value.replace(/[\r\n]/g, " ");
    });
  return {
    subject: render(template.subject, false),
    html: render(template.html_body, true),
    variables,
  };
}

export async function deliverCaptainEmail(
  message: NonNullable<ReturnType<typeof captainMessage>>,
  config: { apiKey: string; from: string; to: string },
  send = fetch,
  pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms)),
): Promise<{ id: string | null; error: string | null }> {
  const body = JSON.stringify({ from: config.from, to: [config.to], subject: message.subject, html: message.html });
  let error = "Email provider unavailable";
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await pause(500 * 2 ** (attempt - 1));
    try {
      const res = await send("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.apiKey}`,
          "Idempotency-Key": message.variables.event_key,
        },
        body,
        signal: AbortSignal.timeout(8000),
      });
      const result = await res.json().catch(() => null);
      if (res.ok && result?.id) return { id: result.id, error: null };
      error = `Email provider HTTP ${res.status}`;
      if (res.status < 500 && res.status !== 429) break;
    } catch {
      error = "Email provider connection failed";
    }
  }
  return { id: null, error };
}
