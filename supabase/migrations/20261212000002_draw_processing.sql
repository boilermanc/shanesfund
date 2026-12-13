-- Edge functions are the only writers. This migration does not recalculate
-- old results or assume that historical advertised jackpots were payouts.
-- Settlement uses ON CONFLICT (ticket_id). Fail on duplicate history instead
-- of silently discarding any existing winnings.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_index i
    JOIN pg_catalog.pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
    WHERE i.indrelid = 'public.winnings'::regclass AND a.attname = 'ticket_id'
      AND i.indisunique AND i.indisvalid AND i.indimmediate
      AND i.indnkeyatts = 1 AND i.indpred IS NULL
  ) THEN
    CREATE UNIQUE INDEX winnings_ticket_id_key ON public.winnings(ticket_id);
  END IF;
END;
$$;

ALTER TABLE public.tickets ADD COLUMN jurisdiction text
  CHECK (jurisdiction IN ('CA', 'fixed'));
ALTER TABLE public.lottery_draws
  ADD COLUMN needs_review boolean NOT NULL DEFAULT false,
  ADD COLUMN proposed_result jsonb;
ALTER TABLE public.winnings
  ADD COLUMN has_allocation boolean NOT NULL DEFAULT false,
  ADD COLUMN split_status text NOT NULL DEFAULT 'legacy'
    CHECK (split_status IN ('legacy','awaiting_confirmation','no_eligible_payments','allocated')),
  ADD CONSTRAINT consistent_split CHECK (has_allocation = (split_status = 'allocated'));
ALTER TABLE public.contributions
  ADD COLUMN submitted_at timestamptz,
  ADD COLUMN amount_due numeric CHECK (amount_due > 0),
  ADD COLUMN missed_payment_status text CHECK (
    missed_payment_status IN ('confirmed','review_required') AND
    status = 'confirmed' AND paid IS TRUE AND paid_at IS NOT NULL
    AND confirmed_at IS NOT NULL AND confirmed_by IS NOT NULL
    OR missed_payment_status IS NULL
  );
CREATE INDEX draw_payments ON public.contributions(pool_id, draw_date, user_id);
CREATE INDEX held_draw_splits ON public.winnings(pool_id, draw_date)
  WHERE split_status = 'awaiting_confirmation';

-- Keep verification details out of the member-readable contributions table.
-- The audit must survive deletion of operational rows and dismissed notices.
CREATE TABLE public.missed_payment_audit (
  contribution_id uuid PRIMARY KEY,
  pool_id uuid NOT NULL,
  draw_date date NOT NULL,
  user_id uuid NOT NULL,
  captain_id uuid NOT NULL,
  amount numeric NOT NULL CHECK (amount > 0),
  paid_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL CHECK (recorded_at >= paid_at),
  method text NOT NULL CHECK (method IN ('cash','payment_app','bank_transfer','other')),
  verification text NOT NULL CHECK (length(verification) BETWEEN 1 AND 500),
  outcome text NOT NULL CHECK (outcome IN ('confirmed','review_required')),
  UNIQUE (pool_id, draw_date, user_id)
);
ALTER TABLE public.missed_payment_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.missed_payment_audit FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.missed_payment_audit TO service_role;

CREATE TABLE public.jackpot_estimates (
  game_type text PRIMARY KEY CHECK (game_type IN ('powerball', 'mega_millions')),
  amount numeric NOT NULL CHECK (amount > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.jackpot_estimates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.jackpot_estimates FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.jackpot_estimates TO anon, authenticated;
CREATE POLICY read_estimates ON public.jackpot_estimates FOR SELECT USING (true);

CREATE TABLE public.winning_shares (
  winning_id uuid NOT NULL REFERENCES public.winnings(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  amount numeric(20,2) CHECK (amount >= 0),
  PRIMARY KEY (winning_id, user_id)
);
ALTER TABLE public.winning_shares ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.winning_shares FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.winning_shares TO authenticated;
CREATE POLICY read_own_allocation ON public.winning_shares FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- pool_members uses physical deletes. Preserve a former member's draw-time
-- eligibility when results arrive after they leave. Prior exits cannot be inferred.
CREATE TABLE public.pool_membership_history (
  pool_id uuid NOT NULL REFERENCES public.pools(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  joined_at timestamptz NOT NULL,
  left_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX membership_periods ON public.pool_membership_history(pool_id, left_at);
ALTER TABLE public.pool_membership_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pool_membership_history FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.keep_membership_period() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.pool_membership_history(pool_id, user_id, joined_at)
  SELECT OLD.pool_id, OLD.user_id, OLD.joined_at
  WHERE EXISTS (SELECT 1 FROM public.pools WHERE id = OLD.pool_id)
    AND EXISTS (SELECT 1 FROM public.users WHERE id = OLD.user_id);
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.keep_membership_period() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER capture_membership_exit AFTER DELETE ON public.pool_members
FOR EACH ROW EXECUTE FUNCTION public.keep_membership_period();

CREATE TABLE public.captain_win_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pool_id uuid NOT NULL REFERENCES public.pools(id) ON DELETE CASCADE,
  draw_id uuid NOT NULL REFERENCES public.lottery_draws(id) ON DELETE CASCADE,
  captain_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','sending','sent','skipped','review')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  first_attempt_at timestamptz,
  last_error text,
  UNIQUE (pool_id, draw_id)
);
CREATE INDEX captain_retry_dates ON public.captain_win_outbox(next_attempt_at)
  WHERE status IN ('queued', 'sending');
ALTER TABLE public.captain_win_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.captain_win_outbox FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.captain_win_outbox, public.jackpot_estimates,
  public.winning_shares TO service_role;
GRANT SELECT ON public.pool_membership_history TO service_role;

CREATE INDEX IF NOT EXISTS pending_lottery_tickets ON public.tickets(game_type, draw_date, id)
  WHERE NOT checked;

CREATE FUNCTION public.draw_cutoff(p_game text, p_date date) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT (p_date + CASE p_game WHEN 'powerball' THEN time '22:59' ELSE time '23:00' END)
    AT TIME ZONE 'America/New_York'
$$;

-- Return a scalar JSON array, so the API's default row limit cannot silently
-- skip older dates. Fetch also checks for a stale feed even without tickets.
CREATE FUNCTION public.pending_draw_dates(p_game text, p_missing_only boolean)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH recent AS (
    SELECT (now() AT TIME ZONE 'America/New_York')::date - n AS day
    FROM generate_series(0, 7) n
  ), due AS (
    SELECT DISTINCT draw_date AS day FROM public.tickets
    WHERE NOT checked AND game_type::text = p_game
      AND public.draw_cutoff(p_game, draw_date) <= now()
    UNION
    SELECT max(day) FROM recent WHERE p_missing_only
      AND extract(dow FROM day)::int = ANY(CASE WHEN p_game = 'powerball'
        THEN ARRAY[1,3,6] ELSE ARRAY[2,5] END)
      AND public.draw_cutoff(p_game, day) <= now()
  )
  SELECT coalesce(jsonb_agg(day ORDER BY day), '[]'::jsonb) FROM due
  WHERE day IS NOT NULL AND (NOT p_missing_only OR NOT EXISTS (
    SELECT 1 FROM public.lottery_draws d WHERE d.game_type::text = p_game AND d.draw_date = day
  ))
$$;

-- The same draw row is locked when settling a pool. Never change a settled
-- result under existing winnings or trigger a second round of congratulations.
CREATE FUNCTION public.ingest_lottery_draw(p_draw jsonb) RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  incoming public.lottery_draws := jsonb_populate_record(NULL::public.lottery_draws, p_draw);
  existing public.lottery_draws;
BEGIN
  IF public.draw_cutoff(incoming.game_type::text, incoming.draw_date) > now() THEN
    RAISE EXCEPTION 'Draw not closed';
  END IF;
  INSERT INTO public.lottery_draws(game_type, draw_date, winning_numbers, bonus_number, multiplier)
    VALUES (incoming.game_type, incoming.draw_date, incoming.winning_numbers, incoming.bonus_number, incoming.multiplier)
    ON CONFLICT (game_type, draw_date) DO NOTHING;
  IF FOUND THEN RETURN 'inserted'; END IF;

  SELECT * INTO STRICT existing FROM public.lottery_draws
    WHERE game_type = incoming.game_type AND draw_date = incoming.draw_date FOR UPDATE;
  IF existing.needs_review THEN RETURN 'review'; END IF;
  IF existing.winning_numbers = incoming.winning_numbers AND existing.bonus_number = incoming.bonus_number
    AND existing.multiplier IS NOT DISTINCT FROM incoming.multiplier THEN RETURN 'unchanged'; END IF;

  IF EXISTS (SELECT 1 FROM public.tickets t WHERE t.game_type::text = existing.game_type::text
        AND t.draw_date = existing.draw_date AND t.checked) THEN
    UPDATE public.lottery_draws SET needs_review = true, proposed_result = p_draw WHERE id = existing.id;
    RETURN 'review';
  END IF;
  UPDATE public.lottery_draws SET winning_numbers = incoming.winning_numbers,
    bonus_number = incoming.bonus_number, multiplier = incoming.multiplier WHERE id = existing.id;
  RETURN 'updated';
END;
$$;

-- Both initial settlement and reviewed corrections split each ticket in
-- integer cents, assigning the remainder in the same deterministic order.
CREATE FUNCTION public.ticket_split(p_ticket uuid, p_prize numeric, p_users uuid[])
RETURNS TABLE(member_id uuid, amount numeric)
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT u, CASE WHEN p_prize IS NOT NULL THEN
    (floor(p_prize * 100 / cardinality(p_users)) +
      CASE WHEN row_number() OVER (ORDER BY md5(p_ticket::text || u::text), u)
             <= mod(p_prize * 100, cardinality(p_users)) THEN 1 ELSE 0 END) / 100
    END
  FROM unnest(p_users) AS u
$$;
REVOKE ALL ON FUNCTION public.ticket_split(uuid,numeric,uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ticket_split(uuid,numeric,uuid[]) TO service_role;

-- Serialize decisions and settlement on the same pool row. Process every held
-- ticket together, even when the last decision is made after draw processing.
CREATE FUNCTION public.finalize_paid_split(p_pool_id uuid, p_draw_date date, p_new_wins boolean)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  p public.pools;
  d public.lottery_draws;
  cutoff timestamptz;
  eligible uuid[];
  awaiting boolean;
  member_count integer;
  winning_ids uuid[];
  total numeric;
  pending_prize boolean;
  tiers text[];
BEGIN
  SELECT * INTO STRICT p FROM public.pools WHERE id = p_pool_id FOR UPDATE;
  SELECT * INTO d FROM public.lottery_draws
    WHERE game_type::text = p.game_type::text AND draw_date = p_draw_date AND NOT needs_review
    FOR SHARE;
  IF NOT FOUND THEN RETURN; END IF;
  cutoff := public.draw_cutoff(p.game_type::text, p_draw_date);
  IF cutoff > clock_timestamp() THEN RETURN; END IF;

  SELECT array_agg(id), sum(prize_amount), bool_or(prize_amount IS NULL), array_agg(prize_tier::text)
    INTO winning_ids, total, pending_prize, tiers
    FROM public.winnings WHERE pool_id = p.id AND draw_date = p_draw_date
      AND split_status = 'awaiting_confirmation';
  IF winning_ids IS NULL THEN RETURN; END IF;

  -- Only a documented captain correction can be recorded after cutoff.
  -- A correction awaiting separate review never changes an existing split.
  -- Legacy rows have no server snapshot. Require evidence of timely payment
  -- as well as a verifiable decision before including one of those rows.
  WITH roster AS (
    SELECT user_id FROM public.pool_members WHERE pool_id = p.id AND joined_at < cutoff
    UNION
    SELECT user_id FROM public.pool_membership_history
      WHERE pool_id = p.id AND joined_at < cutoff AND left_at > cutoff
  )
  SELECT bool_or(c.status = 'pending' AND c.amount > 0
                 AND c.amount = coalesce(c.amount_due, p.contribution_amount)),
    array_agg(DISTINCT c.user_id ORDER BY c.user_id) FILTER (
      WHERE c.status = 'confirmed' AND c.paid IS TRUE
        AND c.paid_at < cutoff AND c.confirmed_by = p.captain_id AND c.confirmed_at IS NOT NULL
        AND c.amount > 0 AND c.amount = coalesce(c.amount_due, p.contribution_amount)
    )
    INTO awaiting, eligible
    FROM public.contributions c JOIN roster r ON r.user_id = c.user_id
    WHERE c.pool_id = p.id AND c.draw_date = p_draw_date
      AND ((c.missed_payment_status IS NULL AND coalesce(c.submitted_at, c.created_at) < cutoff)
           OR c.missed_payment_status = 'confirmed'
           -- A later ticket may be checked after an approved revision.
           OR (c.missed_payment_status = 'review_required' AND EXISTS (
             SELECT 1 FROM public.winnings w JOIN public.winning_shares s ON s.winning_id = w.id
             WHERE w.pool_id = p.id AND w.draw_date = p_draw_date
               AND w.has_allocation AND s.user_id = c.user_id
           )));

  IF awaiting THEN
    IF p_new_wins THEN
      INSERT INTO public.notifications(user_id, type, title, message, data)
      VALUES (p.captain_id, 'payment', 'Review payments to split winnings',
        p.name || ' has a winning ticket. Review pending payments for the ' ||
        to_char(p_draw_date, 'Mon FMDD, YYYY') || ' draw before anyone receives a share.',
        jsonb_build_object('kind','split_review','pool_id',p.id,'draw_date',p_draw_date));
    END IF;
    RETURN;
  END IF;

  member_count := coalesce(cardinality(eligible), 0);
  IF member_count = 0 THEN
    UPDATE public.winnings SET split_status = 'no_eligible_payments'
      WHERE id = ANY(winning_ids);
    INSERT INTO public.notifications(user_id, type, title, message, data)
    VALUES (p.captain_id, 'payment', 'No eligible payments',
      p.name || ' has a winning ticket for ' || to_char(p_draw_date, 'Mon FMDD, YYYY') ||
      ' but no confirmed on-time payments. No shares were assigned.',
      jsonb_build_object('kind','no_eligible_payments','pool_id',p.id,'draw_date',p_draw_date));
    RETURN;
  END IF;

  -- A distinct paid user receives one share regardless of duplicate claims.
  -- Split whole cents and rotate the rounding remainder by ticket.
  UPDATE public.winnings SET has_allocation = true, split_status = 'allocated',
    contributing_members = member_count, per_member_share = prize_amount / member_count
    WHERE id = ANY(winning_ids);
  INSERT INTO public.winning_shares(winning_id, user_id, amount)
  SELECT w.id, s.member_id, s.amount FROM public.winnings w
    CROSS JOIN LATERAL public.ticket_split(w.ticket_id, w.prize_amount, eligible) s
    WHERE w.id = ANY(winning_ids);

  INSERT INTO public.notifications(user_id, type, title, message, data)
  SELECT s.user_id, 'win', 'Winner!',
    p.name || CASE WHEN pending_prize THEN ' has a winning match pending review!'
      ELSE ' won $' || total::text || '!' END,
    jsonb_build_object('pool_id', p.id, 'pool_name', p.name, 'draw_date', d.draw_date,
      'prize_amount', CASE WHEN NOT pending_prize THEN total END,
      'allocated_share', CASE WHEN NOT pending_prize THEN sum(s.amount) END,
      'prize_tiers', tiers, 'needs_review', pending_prize)
  FROM public.winning_shares s JOIN public.users u ON u.id = s.user_id
  WHERE s.winning_id = ANY(winning_ids)
    AND (u.notification_preferences->>'jackpot') IS DISTINCT FROM 'false'
  GROUP BY s.user_id;

  -- The captain is the pool contact. Only a paid captain receives a share.
  IF EXISTS (SELECT 1 FROM public.pool_members
      WHERE pool_id = p.id AND user_id = p.captain_id AND joined_at < cutoff) THEN
    INSERT INTO public.captain_win_outbox(pool_id, draw_id, captain_id)
      VALUES (p.id, d.id, p.captain_id) ON CONFLICT (pool_id, draw_id) DO NOTHING;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.finalize_paid_split(uuid,date,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_paid_split(uuid,date,boolean) TO service_role;

-- One transaction per pool and draw. The caller supplies computed tiers with a
-- ticket snapshot. Abort if any input changed before the locks were acquired.
CREATE FUNCTION public.settle_pool_draw(p_pool_id uuid, p_draw jsonb, p_results jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  d public.lottery_draws;
  p public.pools;
  t public.tickets;
  w public.winnings;
  item jsonb;
  cutoff timestamptz;
  checked_count integer := 0;
  total numeric := 0;
  tiers text[] := '{}';
BEGIN
  SELECT * INTO STRICT d FROM public.lottery_draws
    WHERE id = (p_draw->>'id')::uuid AND NOT needs_review FOR SHARE;
  cutoff := public.draw_cutoff(d.game_type::text, d.draw_date);
  IF cutoff > now() OR NOT (to_jsonb(d) @> p_draw) THEN
    RAISE EXCEPTION 'Draw changed or not closed';
  END IF;
  SELECT * INTO STRICT p FROM public.pools
    WHERE id = p_pool_id AND game_type::text = d.game_type::text FOR UPDATE;

  FOR item IN SELECT value FROM jsonb_array_elements(p_results) LOOP
    SELECT * INTO STRICT t FROM public.tickets
      WHERE id = (item->'ticket'->>'id')::uuid AND pool_id = p.id
        AND draw_date = d.draw_date AND game_type::text = d.game_type::text FOR UPDATE;
    IF t.checked THEN CONTINUE; END IF;
    IF NOT (to_jsonb(t) @> (item->'ticket')) THEN RAISE EXCEPTION 'Ticket changed'; END IF;

    IF item->>'prize_tier' IS NOT NULL THEN
      w := jsonb_populate_record(NULL::public.winnings, item);
      IF w.prize_tier::text = 'jackpot' OR t.jurisdiction IS DISTINCT FROM 'fixed' THEN
        w.prize_amount := NULL;
      END IF;
      INSERT INTO public.winnings(ticket_id, pool_id, prize_amount, prize_tier, numbers_matched,
        bonus_matched, draw_date, per_member_share, contributing_members, split_status)
      VALUES (t.id, p.id, w.prize_amount, w.prize_tier, w.numbers_matched, w.bonus_matched,
        d.draw_date, NULL, NULL, 'awaiting_confirmation')
      ON CONFLICT (ticket_id) DO NOTHING RETURNING id INTO w.id;
      IF FOUND THEN
        total := total + coalesce(w.prize_amount, 0);
        tiers := array_append(tiers, w.prize_tier::text);
        INSERT INTO public.activity_log(user_id, pool_id, action, details)
        VALUES (t.entered_by, p.id, 'win_detected', jsonb_build_object('amount', w.prize_amount,
          'prize_tier', w.prize_tier, 'needs_review', w.prize_amount IS NULL));
      END IF;
    END IF;
    UPDATE public.tickets SET checked = true, is_winner = (item->>'prize_tier' IS NOT NULL)
      WHERE id = t.id;
    checked_count := checked_count + 1;
  END LOOP;

  IF cardinality(tiers) > 0 THEN
    UPDATE public.pools SET total_winnings = coalesce(total_winnings, 0) + total WHERE id = p.id;
    PERFORM public.finalize_paid_split(p.id, d.draw_date, true);
  END IF;
  RETURN jsonb_build_object('checked_count', checked_count, 'tiers', tiers);
END;
$$;

-- Claim one message at a time. A lost worker's lease expires automatically.
-- Stop ambiguous retries before the provider's one-day idempotency window ends.
CREATE FUNCTION public.claim_captain_win(p_games text[], p_date date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  job public.captain_win_outbox;
  context jsonb;
BEGIN
  UPDATE public.captain_win_outbox
    SET status = 'review', last_error = 'Retry window exhausted'
    WHERE status IN ('queued','sending') AND next_attempt_at <= now()
      AND (attempts >= 6 OR first_attempt_at <= now() - interval '23 hours');

  SELECT q.* INTO job FROM public.captain_win_outbox q
    JOIN public.lottery_draws d ON d.id = q.draw_id
    WHERE q.status IN ('queued','sending') AND q.next_attempt_at <= now()
      AND NOT d.needs_review AND d.game_type::text = ANY(p_games)
      AND (p_date IS NULL OR d.draw_date = p_date)
    ORDER BY q.next_attempt_at, q.id LIMIT 1 FOR UPDATE OF q SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE public.captain_win_outbox SET status = 'sending', attempts = attempts + 1,
    first_attempt_at = coalesce(first_attempt_at, now()), next_attempt_at = now() + interval '10 minutes'
    WHERE id = job.id RETURNING * INTO job;

  SELECT jsonb_build_object('game', d.game_type, 'draw_date', d.draw_date, 'pool_name', p.name,
    'eligible', p.captain_id = job.captain_id AND EXISTS (
       SELECT 1 FROM public.pool_members WHERE pool_id = p.id AND user_id = job.captain_id),
    'preferences', u.notification_preferences, 'pending', bool_or(w.prize_amount IS NULL))
  INTO context
  FROM public.pools p JOIN public.lottery_draws d ON d.id = job.draw_id
    JOIN public.users u ON u.id = job.captain_id
    JOIN public.winnings w ON w.pool_id = p.id AND w.draw_date = d.draw_date
  WHERE p.id = job.pool_id
  GROUP BY p.id, d.id, u.id;
  RETURN to_jsonb(job) || coalesce(context, '{"eligible":false}'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.draw_cutoff(text, date),
  public.pending_draw_dates(text, boolean), public.ingest_lottery_draw(jsonb),
  public.settle_pool_draw(uuid, jsonb, jsonb), public.claim_captain_win(text[], date)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.draw_cutoff(text, date),
  public.pending_draw_dates(text, boolean), public.ingest_lottery_draw(jsonb),
  public.settle_pool_draw(uuid, jsonb, jsonb), public.claim_captain_win(text[], date)
  TO service_role;

-- Keep the existing authenticated commands. Only extend the original
-- schedules. Installations with custom schedules are managed separately.
DO $$
DECLARE
  job record;
BEGIN
  IF to_regprocedure('cron.alter_job(bigint,text,text,text,text,boolean)') IS NOT NULL THEN
    FOR job IN
      SELECT j.jobid, timing.replacement FROM cron.job j
      JOIN (VALUES
        ('fetch-powerball-results','0 6 * * 0,2,4','0 6,8,11,16 * * 0,2,4'),
        ('fetch-mega-millions-results','0 6 * * 3,6','0 6,8,11,16 * * 3,6'),
        ('check-lottery-wins','15 6 * * 0,2,3,4,6','15 6,8,11,16 * * *')
      ) AS timing(name, original, replacement)
      ON j.jobname = timing.name AND j.schedule = timing.original
    LOOP
      PERFORM cron.alter_job(job.jobid, schedule := job.replacement);
    END LOOP;
  END IF;
END;
$$;
