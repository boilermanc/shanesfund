-- Reserve a single delivery per pool, game and draw before contacting Resend.
-- The index applies only to this workflow, leaving existing email history intact.
CREATE UNIQUE INDEX IF NOT EXISTS email_logs_captain_win_event
  ON public.email_logs ((variables ->> 'event_key'))
  WHERE template_name = 'captain_win' AND triggered_by = 'check_wins_cron';

-- Keep any existing pause on the old win template in effect at cutover.
INSERT INTO public.email_templates (name, subject, html_body, variables, description, is_active)
VALUES (
  'captain_win',
  'Congratulations, Captain! Your pool has a winning match',
  $email$<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Your pool has a winning match</title></head>
<body style="margin:0;background:#EDF6F9;color:#22484B;font-family:Arial,sans-serif">
  <div style="max-width:540px;margin:24px auto;padding:32px;background:white;border-radius:20px">
    <p style="margin:0;color:#006D77;font-weight:bold">Shane’s Retirement Fund</p>
    <h1 style="font-size:26px;color:#004B53">Congratulations, Captain!</h1>
    <p style="font-size:17px;line-height:1.6">A ticket in <strong>{{pool_name}}</strong> matched a winning combination in the {{game}} drawing on {{draw_date}}.</p>
    <p style="font-size:16px;line-height:1.6">Thanks for bringing your crew together and using Shane’s Retirement Fund. Please check the original ticket against the official lottery results to confirm the prize.</p>
    <p style="font-size:16px;line-height:1.6">You never need to pay us to claim a prize or use the app.</p>
    {{support_note}}
    <p style="border-top:1px solid #D6E5E6;padding-top:18px;margin-top:28px;font-size:13px;line-height:1.6;color:#456567">You’re receiving this because you captain this pool. You can change win alerts and optional support links in your profile’s notification settings.</p>
  </div>
</body>
</html>$email$,
  ARRAY['pool_name', 'game', 'draw_date', 'support_note'],
  'One congratulations email per winning pool and draw. The server adds the optional support link only for opted-in captains.',
  COALESCE((SELECT is_active FROM public.email_templates WHERE name = 'win_notification'), true)
) ON CONFLICT (name) DO NOTHING;
