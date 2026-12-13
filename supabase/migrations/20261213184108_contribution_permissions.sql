-- Preserve rejected claims without blocking a verified replacement. Install
-- the active-claim guard before retiring the original all-status key.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.contributions'::regclass
      AND conname = 'contributions_pool_id_user_id_draw_date_key'
      AND contype = 'u'
  ) THEN
    CREATE UNIQUE INDEX one_active_draw_payment
      ON public.contributions(pool_id, user_id, draw_date)
      WHERE status IN ('pending', 'confirmed');
    ALTER TABLE public.contributions
      DROP CONSTRAINT contributions_pool_id_user_id_draw_date_key;
  END IF;
END;
$$;

-- The original owner UPDATE policy and the later captain policy are permissive
-- and combine with OR. Add restrictions without replacing existing read access.
create policy "Members submit only their own pending contribution"
  on public.contributions as restrictive for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and missed_payment_status is null
    and status = 'pending'
    and paid is false and paid_at is null
    and confirmed_by is null and confirmed_at is null
    and amount > 0
    and exists (
      select 1 from public.pools p
      join public.pool_members m on m.pool_id = p.id
      where p.id = contributions.pool_id
        and m.user_id = (select auth.uid())
        and p.status = 'active'
        and p.contribution_amount = contributions.amount
    )
  );

create policy "Only captains decide pending contributions"
  on public.contributions as restrictive for update to authenticated
  using (
    status = 'pending' and exists (
      select 1 from public.pools p
      where p.id = contributions.pool_id and p.captain_id = (select auth.uid())
    )
  )
  with check (
    confirmed_by = (select auth.uid()) and confirmed_at is not null
    and (
      (status = 'confirmed' and paid is true and paid_at is not null)
      or (status = 'rejected' and paid is false and paid_at is null)
    )
  );

-- Payment happens outside the app. Only the server can timestamp a submission.
-- Serialize the cutoff check with settlement, including concurrent retries.
create function public.stamp_draw_contribution()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  p public.pools;
  submitted timestamptz;
begin
  select * into strict p from public.pools where id = new.pool_id for update;
  -- A correction can only originate from the audited RPC in this transaction.
  if new.missed_payment_status is not null then
    if not exists (
      select 1 from public.missed_payment_audit a where a.contribution_id = new.id
        and a.captain_id = auth.uid() and a.captain_id = p.captain_id
        and a.pool_id = new.pool_id and a.user_id = new.user_id and a.draw_date = new.draw_date
        and a.amount = new.amount and a.paid_at = new.paid_at
        and a.recorded_at = new.submitted_at and a.outcome = new.missed_payment_status
    ) then
      raise exception 'A missed payment needs a verified captain record' using errcode = '42501';
    end if;
    return new;
  end if;
  submitted := clock_timestamp();
  if p.status <> 'active' or new.draw_date is null or
     p.game_type::text not in ('powerball','mega_millions') or
     extract(dow from new.draw_date)::int <> all(case when p.game_type::text = 'powerball'
       then array[1,3,6] else array[2,5] end) or
     submitted >= public.draw_cutoff(p.game_type::text, new.draw_date) then
    raise exception 'The draw is closed or the draw date is invalid' using errcode = '22023';
  end if;
  if new.amount is distinct from p.contribution_amount or not (new.amount > 0) then
    raise exception 'Record the full contribution for this draw' using errcode = '22023';
  end if;
  if exists (select 1 from public.contributions
    where pool_id = p.id and user_id = new.user_id and draw_date = new.draw_date
      and status in ('pending','confirmed')) then
    raise exception 'A payment is already recorded for this draw' using errcode = '23505';
  end if;
  new.submitted_at := submitted;
  new.created_at := submitted;
  new.amount_due := p.contribution_amount;
  return new;
end;
$$;
revoke all on function public.stamp_draw_contribution() from public, anon, authenticated;
create trigger stamp_draw_contribution before insert on public.contributions
for each row execute function public.stamp_draw_contribution();

-- RLS checks the actor and the old/new states. Keep the submitted claim immutable.
-- The captain attests that payment was received by the recorded submission time.
create function public.preserve_contribution_claim()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  p public.pools;
  submitted timestamptz := coalesce(old.submitted_at, old.created_at);
begin
  if row(new.id, new.pool_id, new.user_id, new.ticket_id, new.draw_date, new.amount,
         new.created_at, new.submitted_at, new.amount_due, new.missed_payment_status)
    is distinct from
     row(old.id, old.pool_id, old.user_id, old.ticket_id, old.draw_date, old.amount,
         old.created_at, old.submitted_at, old.amount_due, old.missed_payment_status)
  then
    raise exception 'A contribution decision cannot change the original claim' using errcode = '42501';
  end if;
  select * into strict p from public.pools where id = old.pool_id for update;
  if old.status <> 'pending' or new.status not in ('confirmed','rejected') or
     new.confirmed_by is distinct from p.captain_id then
    raise exception 'Only the captain may decide a pending payment' using errcode = '42501';
  end if;
  if new.status = 'confirmed' and (
    submitted is null or old.draw_date is null or
    submitted >= public.draw_cutoff(p.game_type::text, old.draw_date) or
    old.amount is null or old.amount <= 0 or
    old.amount is distinct from coalesce(old.amount_due, p.contribution_amount)
  ) then
    raise exception 'Only full payments recorded before cutoff may be confirmed' using errcode = '22023';
  end if;
  -- paid_at records the latest attested time of receipt. confirmed_at is the
  -- actual decision time and can be after the cutoff. Ignore supplied clocks.
  new.paid_at := case when new.status = 'confirmed' then submitted else null end;
  new.confirmed_at := clock_timestamp();
  return new;
end;
$$;
revoke all on function public.preserve_contribution_claim() from public, anon, authenticated;
create trigger preserve_contribution_claim before update on public.contributions
for each row execute function public.preserve_contribution_claim();

-- Resolve all held winnings in the same transaction as the final decision.
-- A failure leaves the claim pending and the split intact for a safe retry.
create function public.resolve_draw_after_decision()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.winnings where pool_id = new.pool_id
             and draw_date = new.draw_date and split_status = 'awaiting_confirmation') then
    perform public.finalize_paid_split(new.pool_id, new.draw_date, false);
  end if;
  return new;
end;
$$;
revoke all on function public.resolve_draw_after_decision() from public, anon, authenticated;
create trigger resolve_draw_after_decision after update of status on public.contributions
for each row when (old.status = 'pending' and new.status in ('confirmed','rejected'))
execute function public.resolve_draw_after_decision();

-- Only the captain can see the roster available for a correction. Include
-- members who left after this draw, but never make a later join retroactive.
create function public.get_draw_payment_members(p_pool_id uuid, p_draw_date date)
returns table(user_id uuid, display_name text, joined_at timestamptz, amount_due numeric)
language plpgsql security definer set search_path = '' as $$
declare
  p public.pools;
  cutoff timestamptz;
  due numeric;
begin
  select * into p from public.pools
    where id = p_pool_id and captain_id = auth.uid() and status = 'active';
  if not found then
    raise exception 'Only the active pool captain may review missed payments' using errcode = '42501';
  end if;
  if p_draw_date is null or not isfinite(p_draw_date) or
     p.game_type::text not in ('powerball','mega_millions') or
     extract(dow from p_draw_date)::int <> all(case when p.game_type::text = 'powerball'
       then array[1,3,6] else array[2,5] end) then
    raise exception 'Choose a valid drawing date' using errcode = '22023';
  end if;
  cutoff := public.draw_cutoff(p.game_type::text, p_draw_date);

  -- Reuse a recorded amount for this draw when a pool changes its rate.
  select c.amount_due into due from public.contributions c
    where c.pool_id = p.id and c.draw_date = p_draw_date and c.amount_due > 0
    order by c.submitted_at, c.id limit 1;
  due := coalesce(due, p.contribution_amount);
  if due is null or due <= 0 then
    raise exception 'No contribution amount for this draw' using errcode = '22023';
  end if;

  return query
    with roster as (
      select m.user_id, m.joined_at from public.pool_members m
        where m.pool_id = p.id and m.joined_at < cutoff
      union all
      select h.user_id, h.joined_at from public.pool_membership_history h
        where h.pool_id = p.id and h.joined_at < cutoff and h.left_at > cutoff
    )
    select u.id, u.display_name::text, max(r.joined_at), due
      from roster r join public.users u on u.id = r.user_id
      where not exists (
        select 1 from public.contributions c
          where c.pool_id = p.id and c.user_id = r.user_id and c.draw_date = p_draw_date
            and c.status in ('pending','confirmed')
      )
      group by u.id, u.display_name order by u.display_name, u.id;
end;
$$;
revoke all on function public.get_draw_payment_members(uuid,date) from public, anon, authenticated;
grant execute on function public.get_draw_payment_members(uuid,date) to authenticated;

-- Neither a client clock nor a member's submission is rewritten. The captain
-- separately attests to receipt and the server timestamps the correction.
create function public.record_missed_payment(
  p_pool_id uuid, p_user_id uuid, p_draw_date date, p_paid_at timestamptz,
  p_method text, p_verification text, p_expected_amount numeric
) returns text language plpgsql security definer set search_path = '' as $$
declare
  p public.pools;
  payer record;
  recorded timestamptz;
  claim_id uuid := gen_random_uuid();
  result text := 'confirmed';
  payer_name text;
  notice text;
begin
  -- Use the same lock as member submissions, captain decisions and settlement.
  select * into p from public.pools
    where id = p_pool_id and captain_id = auth.uid() and status = 'active' for update;
  if not found then
    raise exception 'Only the active pool captain may record a missed payment' using errcode = '42501';
  end if;
  recorded := clock_timestamp();
  if p_paid_at is null or not isfinite(p_paid_at) or p_paid_at > recorded
    or p_paid_at >= public.draw_cutoff(p.game_type::text, p_draw_date)
    or p_method is null or p_method not in ('cash','payment_app','bank_transfer','other')
    or p_verification is null or p_verification !~ '[^[:space:]]'
    or length(btrim(p_verification)) > 500 then
    raise exception 'Verify the payment time, method and supporting details' using errcode = '22023';
  end if;
  if exists (select 1 from public.contributions where pool_id = p.id and user_id = p_user_id
              and draw_date = p_draw_date and status in ('pending','confirmed')) then
    raise exception 'A payment is already recorded for this draw' using errcode = '23505';
  end if;
  select * into payer from public.get_draw_payment_members(p.id, p_draw_date)
    where user_id = p_user_id;
  if not found then
    raise exception 'Verify membership for this draw' using errcode = '22023';
  end if;
  -- Never apply a different amount from the one the captain verified on screen.
  if payer.amount_due is distinct from p_expected_amount then
    raise exception 'The draw amount changed. Check the full payment again.' using errcode = 'P0001';
  end if;

  -- Already decided draws are reconciled separately. A confirmed receipt
  -- records money received without rewriting any personal prize allocation.
  if exists (select 1 from public.winnings
    where pool_id = p.id and draw_date = p_draw_date and split_status <> 'awaiting_confirmation') then
    result := 'review_required';
  end if;

  insert into public.missed_payment_audit(contribution_id, pool_id, user_id, captain_id,
    draw_date, amount, paid_at, recorded_at, method, verification, outcome)
  values (claim_id, p.id, p_user_id, p.captain_id, p_draw_date, payer.amount_due,
    p_paid_at, recorded, p_method, btrim(p_verification), result);

  insert into public.contributions(id, pool_id, user_id, draw_date, amount, amount_due,
    status, paid, paid_at, confirmed_by, confirmed_at, submitted_at, created_at, missed_payment_status)
  values (claim_id, p.id, p_user_id, p_draw_date, payer.amount_due, payer.amount_due,
    'confirmed', true, p_paid_at, p.captain_id, recorded, recorded, recorded, result);

  payer_name := coalesce(nullif(btrim(payer.display_name), ''), 'member ' || left(p_user_id::text, 8));
  notice := format('The captain of %s verified a $%s payment from %s for the %s draw. Received %s ET.',
      p.name, round(payer.amount_due, 2), payer_name, to_char(p_draw_date, 'Mon FMDD, YYYY'),
      to_char(p_paid_at at time zone 'America/New_York', 'Mon FMDD, YYYY "at" FMHH12:MI AM'));
  if result = 'review_required' then
    notice := notice || ' The split has not changed. Open the review to see who can approve it.';
  end if;

  -- Pool accounting notices go to every member, even with reminder or win
  -- alerts disabled. Former members only receive notices about their own
  -- correction or an existing share in that draw. Notify each user once.
  with recipients as (
    select user_id from public.pool_members where pool_id = p.id
    union select p.captain_id
    union select p_user_id
    union select user_id from public.contributions
      where pool_id = p.id and draw_date = p_draw_date and missed_payment_status = 'review_required'
    union select s.user_id from public.winning_shares s
      join public.winnings w on w.id = s.winning_id
      where w.pool_id = p.id and w.draw_date = p_draw_date
  )
  insert into public.notifications(user_id, type, title, message, data)
    select r.user_id, 'payment', 'Missed payment recorded', notice,
      jsonb_build_object('kind','missed_payment','pool_id',p.id,'user_id',p_user_id,
        'draw_date',p_draw_date,'contribution_id',claim_id,'outcome',result,
        'review_id',case when result = 'review_required' then claim_id end)
      from recipients r;
  return result;
end;
$$;
revoke all on function public.record_missed_payment(uuid,uuid,date,timestamptz,text,text,numeric)
  from public, anon, authenticated;
grant execute on function public.record_missed_payment(uuid,uuid,date,timestamptz,text,text,numeric)
  to authenticated;
