-- A review is a versioned proposal for one pool and draw. All ledger changes
-- and votes serialize on the pool row, as do new claims and ticket settlement.
-- Only explicitly scoped RPCs expose a proposal. Verification notes stay private.
create table public.split_reviews (
  id uuid primary key references public.missed_payment_audit(contribution_id),
  revision bigint generated always as identity,
  pool_id uuid not null,
  draw_date date not null,
  captain_id uuid not null,
  additions uuid[] not null,
  reviewers uuid[] not null,
  required_approvals int not null check (required_approvals between 0 and 2),
  status text not null check (status in ('pending','manual_review','approved','superseded')),
  reason text check (reason in ('no_reviewers','dispute','unverified','changed')),
  created_at timestamptz not null default clock_timestamp(),
  closed_at timestamptz,
  check (status <> 'pending' or required_approvals > 0)
);
create unique index one_pending_split on public.split_reviews(pool_id, draw_date) where status = 'pending';
create index draw_reviews on public.split_reviews(pool_id, draw_date, revision desc);

-- Preserve the exact amounts each voter saw, even after another correction.
create table public.split_review_lines (
  review_id uuid not null references public.split_reviews(id),
  winning_id uuid not null,
  ticket_id uuid not null,
  user_id uuid not null,
  original numeric(20,2),
  proposed numeric(20,2) not null check (proposed >= 0),
  primary key (review_id, winning_id, user_id)
);
create table public.split_review_votes (
  review_id uuid not null references public.split_reviews(id),
  voter_id uuid not null,
  approve boolean not null,
  voted_at timestamptz not null default clock_timestamp(),
  primary key (review_id, voter_id)
);
-- A payout is the net cash already received outside the app. It is never
-- inferred from the lottery's claimed flag. Keep every reported change.
create table public.split_payout_log (
  seq bigint generated always as identity primary key,
  review_id uuid not null references public.split_reviews(id),
  user_id uuid not null,
  recorded_by uuid not null,
  paid_amount numeric(20,2) not null check (paid_amount >= 0),
  recorded_at timestamptz not null default clock_timestamp()
);
create index latest_split_payment on public.split_payout_log(review_id,user_id,seq desc);
alter table public.split_reviews enable row level security;
alter table public.split_review_lines enable row level security;
alter table public.split_review_votes enable row level security;
alter table public.split_payout_log enable row level security;
revoke all on public.split_reviews, public.split_review_lines, public.split_review_votes,
  public.split_payout_log from public, anon, authenticated, service_role;
grant select on public.split_reviews, public.split_review_lines, public.split_review_votes,
  public.split_payout_log to service_role;

-- The caller already holds the settlement lock. A further correction replaces
-- the pending proposal (and its quorum) without transferring anyone's vote.
create function public.propose_split_revision() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  previous public.split_reviews;
  extras uuid[] := array[new.user_id];
  recipients uuid[];
  voters uuid[];
  hold_reason text;
  game text;
begin
  select game_type::text into strict game from public.pools where id = new.pool_id for update;
  select * into previous from public.split_reviews
    where pool_id = new.pool_id and draw_date = new.draw_date order by revision desc limit 1;
  if previous.status in ('pending','manual_review') then
    extras := previous.additions || extras;
    if previous.status = 'manual_review' then
      -- A disputed or otherwise blocked split cannot be reopened by adding a payer.
      hold_reason := previous.reason;
    else
      update public.split_reviews set status = 'superseded', closed_at = clock_timestamp()
        where id = previous.id;
    end if;
  end if;

  select coalesce(array_agg(distinct s.user_id order by s.user_id), '{}') into recipients
    from public.winnings w join public.winning_shares s on s.winning_id = w.id
    where w.pool_id = new.pool_id and w.draw_date = new.draw_date;
  -- Count recipients of the original draw, never proposed additions, the
  -- captain, or previously added recipients approving a later correction.
  select coalesce(array_agg(u order by u), '{}') into voters from unnest(recipients) u
    where u <> new.confirmed_by and not (u = any(extras))
      and not exists (select 1 from public.split_reviews r where r.pool_id = new.pool_id
        and r.draw_date = new.draw_date and r.status = 'approved' and u = any(r.additions));

  -- Do not guess payouts on historical or quarantined draws. Every winning
  -- ticket must have the same complete roster and reconcile to its face value.
  if cardinality(recipients) = 0 or recipients && extras or not exists (
       select 1 from public.lottery_draws d where d.game_type::text = game
         and d.draw_date = new.draw_date and not d.needs_review
     ) or exists (
       select 1 from public.winnings w
       left join public.winning_shares s on s.winning_id = w.id
       where w.pool_id = new.pool_id and w.draw_date = new.draw_date
       group by w.id having w.split_status <> 'allocated' or w.prize_amount is null
         or count(s.amount) <> cardinality(recipients)
         or w.contributing_members is distinct from cardinality(recipients)
         or sum(s.amount) is distinct from w.prize_amount
     ) then
    hold_reason := 'unverified';
  elsif cardinality(voters) = 0 then
    hold_reason := coalesce(hold_reason, 'no_reviewers');
  end if;

  insert into public.split_reviews(id,pool_id,draw_date,captain_id,additions,reviewers,
      required_approvals,status,reason)
    values (new.id,new.pool_id,new.draw_date,new.confirmed_by,extras,voters,
      least(2,cardinality(voters)),case when hold_reason is null then 'pending' else 'manual_review' end,
      hold_reason);
  if hold_reason is distinct from 'unverified' then
    insert into public.split_review_lines(review_id,winning_id,ticket_id,user_id,original,proposed)
      select new.id,w.id,w.ticket_id,c.member_id,s.amount,c.amount
      from public.winnings w
      cross join lateral public.ticket_split(w.ticket_id,w.prize_amount,recipients || extras) c
      left join public.winning_shares s on s.winning_id = w.id and s.user_id = c.member_id
      where w.pool_id = new.pool_id and w.draw_date = new.draw_date;
    -- Cash already recorded before a subsequent proposal is still real.
    insert into public.split_payout_log(review_id,user_id,recorded_by,paid_amount,recorded_at)
      select distinct on (a.user_id) new.id,a.user_id,a.recorded_by,a.paid_amount,a.recorded_at
      from public.split_payout_log a join public.split_reviews prior on prior.id = a.review_id
      where prior.pool_id = new.pool_id and prior.draw_date = new.draw_date and prior.status = 'approved'
      order by a.user_id, prior.revision desc,a.seq desc;
  end if;
  return new;
end;
$$;
revoke all on function public.propose_split_revision() from public, anon, authenticated;
create trigger propose_split_revision after insert on public.contributions
  for each row when (new.missed_payment_status = 'review_required')
  execute function public.propose_split_revision();

-- Return only this drawing's review and payout history. A former recipient
-- still has standing in that draw without regaining access to the pool ledger.
create function public.get_split_reviews(p_pool_id uuid, p_draw_date date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  captain uuid;
  result jsonb;
begin
  select captain_id into captain from public.pools where id = p_pool_id;
  if actor is null or captain is null or not (
    actor = captain or exists (select 1 from public.pool_members
      where pool_id = p_pool_id and user_id = actor)
    or exists (select 1 from public.split_reviews r
      where r.pool_id = p_pool_id and r.draw_date = p_draw_date
        and (actor = any(r.additions) or actor = any(r.reviewers)))
    or exists (select 1 from public.winnings w join public.winning_shares s on s.winning_id = w.id
      where w.pool_id = p_pool_id and w.draw_date = p_draw_date and s.user_id = actor)
  ) then
    raise exception 'Review access denied' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',r.id,'status',r.status,'reason',r.reason,'created_at',r.created_at,
    'required_approvals',r.required_approvals,
    'approvals',(select count(*) from public.split_review_votes v where v.review_id = r.id and v.approve),
    'can_vote',r.status = 'pending' and actor <> captain and actor = any(r.reviewers)
      and not exists (select 1 from public.split_review_votes v where v.review_id = r.id and v.voter_id = actor),
    'rows',(
      select coalesce(jsonb_agg(jsonb_build_object(
        'user_id',m.id, 'display_name',coalesce(nullif(btrim(u.display_name),''),'Member ' || right(m.id::text,6)),
        'added',m.id = any(r.additions),'original',m.original,'proposed',m.proposed,
        'receipt',case when m.id = any(r.additions) then
          jsonb_build_object('amount',a.amount,'received_at',a.paid_at,'recorded_at',a.recorded_at) end,
        'paid',(select a.paid_amount from public.split_payout_log a
          where a.review_id = r.id and a.user_id = m.id order by a.seq desc limit 1)
      ) order by (m.id = any(r.additions)) desc,u.display_name,m.id),'[]'::jsonb)
      from (
        select l.user_id as id, coalesce(sum(l.original),0) as original, sum(l.proposed) as proposed
          from public.split_review_lines l where l.review_id = r.id group by l.user_id
        union all
        select x,null,null from unnest(r.additions) as x where r.reason = 'unverified'
      ) m left join public.users u on u.id = m.id
        left join public.missed_payment_audit a on a.pool_id = r.pool_id
          and a.draw_date = r.draw_date and a.user_id = m.id and a.outcome = 'review_required'
    )
  ) order by r.revision desc),'[]'::jsonb) into result
  from public.split_reviews r where r.pool_id = p_pool_id and r.draw_date = p_draw_date;
  return result;
end;
$$;

-- Lock the pool first so a late correction, last vote and payout update
-- cannot commit against different versions. Never lower a quorum on retry.
create function public.lock_current_split_review(p_id uuid) returns public.split_reviews
language plpgsql set search_path = '' as $$
declare
  review public.split_reviews;
begin
  perform 1 from public.pools p where p.id = (select pool_id from public.split_reviews where id = p_id)
    for update;
  select * into review from public.split_reviews where id = p_id for update;
  if not found or exists (select 1 from public.split_reviews r where r.pool_id = review.pool_id
        and r.draw_date = review.draw_date and r.revision > review.revision) then
    raise exception 'Reload the latest review' using errcode = '40001';
  end if;
  return review;
end;
$$;
revoke all on function public.lock_current_split_review(uuid) from public, anon, authenticated, service_role;

create function public.vote_split_review(p_review_id uuid, p_approve boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  r public.split_reviews;
  p public.pools;
  hold_reason text;
  decision text;
  approvals int;
  verified_draw boolean;
begin
  r := public.lock_current_split_review(p_review_id);
  if r.status <> 'pending' then
    raise exception 'This review is closed' using errcode = '40001';
  end if;
  select * into strict p from public.pools where id = r.pool_id;
  if actor is null or actor = p.captain_id or actor = r.captain_id
     or actor = any(r.additions) or not actor = any(r.reviewers) then
    raise exception 'Only independent share recipients can vote' using errcode = '42501';
  end if;
  if p_approve is null then raise exception 'Choose a decision' using errcode = '22023'; end if;

  insert into public.split_review_votes(review_id,voter_id,approve) values (r.id,actor,p_approve);
  select count(*) into approvals from public.split_review_votes where review_id = r.id and approve;
  select not needs_review into verified_draw from public.lottery_draws
    where game_type::text = p.game_type::text and draw_date = r.draw_date for share;
  -- Compare every original amount, recipient and ticket, not just totals.
  if not p_approve then
    hold_reason := 'dispute';
  elsif verified_draw is not true or p.captain_id <> r.captain_id or p.status <> 'active'
    or exists (
      with expected as (
        select l.winning_id,l.ticket_id,sum(l.proposed) as prize,count(l.original) as members
        from public.split_review_lines l where l.review_id = r.id group by l.winning_id,l.ticket_id
      ), actual as (
        select id,ticket_id,prize_amount,contributing_members,split_status from public.winnings
        where pool_id = r.pool_id and draw_date = r.draw_date
      )
      select 1 from expected e full join actual a on a.id = e.winning_id
      where e.winning_id is null or a.id is null or a.split_status <> 'allocated'
        or e.prize is distinct from a.prize_amount or e.ticket_id is distinct from a.ticket_id
        or e.members is distinct from a.contributing_members
    ) or exists (
      with expected as (
        select winning_id,user_id,original from public.split_review_lines
          where review_id = r.id and original is not null
      ), actual as (
        select s.winning_id,s.user_id,s.amount from public.winning_shares s
        join public.winnings w on w.id = s.winning_id
        where w.pool_id = r.pool_id and w.draw_date = r.draw_date
      )
      select 1 from expected e full join actual a using (winning_id,user_id)
        where e.original is distinct from a.amount or e.user_id is null or a.user_id is null
    ) then
    hold_reason := 'changed';
  elsif approvals < r.required_approvals then
    return 'pending';
  end if;

  if hold_reason is null then
    -- Apply precisely the amounts shown to reviewers, never a fresh division
    -- based on today's pool membership. No change to the prize or email queue.
    insert into public.winning_shares(winning_id,user_id,amount)
      select winning_id,user_id,proposed from public.split_review_lines where review_id = r.id
      on conflict (winning_id,user_id) do update set amount = excluded.amount;
    update public.winnings w set contributing_members = totals.members,
      per_member_share = w.prize_amount / totals.members
      from (select winning_id,count(*)::int as members from public.split_review_lines
        where review_id = r.id group by winning_id) totals
      where w.id = totals.winning_id;
    decision := 'approved';
  else
    decision := 'manual_review';
  end if;
  update public.split_reviews set status = decision, reason = hold_reason, closed_at = clock_timestamp()
    where id = r.id;
  with recipients as (
    select user_id from public.pool_members where pool_id = r.pool_id
    union select p.captain_id
    union select user_id from public.split_review_lines where review_id = r.id
  )
  insert into public.notifications(user_id,type,title,message,data)
    select u.user_id,'payment',
      case when decision = 'approved' then 'Winnings split updated' else 'Split needs manual review' end,
      p.name || ' · ' || to_char(r.draw_date,'Mon FMDD, YYYY') ||
        case when decision = 'approved' then ' · Independent reviewers approved the correction. Open the updated breakdown.'
             else ' · Shares are unchanged. The pool needs to resolve this correction separately.' end,
      jsonb_build_object('kind',case when decision = 'approved' then 'split_revised' else 'split_disputed' end,
        'pool_id',r.pool_id,'draw_date',r.draw_date,'review_id',r.id)
    from recipients u;
  return decision;
end;
$$;

-- A captain records outside payments only after a reviewed split is final.
-- An explicit starting point prevents an unclaimed prize being treated as paid.
create function public.lock_split_payout(p_review_id uuid) returns void
language plpgsql set search_path = '' as $$
declare
  r public.split_reviews;
begin
  r := public.lock_current_split_review(p_review_id);
  if not exists (select 1 from public.pools where id = r.pool_id and captain_id = auth.uid()
        and status = 'active') then
    raise exception 'Only the current captain can log payments' using errcode = '42501';
  end if;
  if r.status <> 'approved' then
    raise exception 'Payouts require an approved split' using errcode = '40001';
  end if;
end;
$$;
revoke all on function public.lock_split_payout(uuid) from public, anon, authenticated, service_role;

create function public.initialize_split_payouts(p_review_id uuid, p_original_paid boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform public.lock_split_payout(p_review_id);
  if p_original_paid is null then raise exception 'Specify payout status' using errcode = '22023'; end if;
  if exists (select 1 from public.split_payout_log where review_id = p_review_id) then
    raise exception 'Payouts already recorded' using errcode = '40001';
  end if;
  insert into public.split_payout_log(review_id,user_id,recorded_by,paid_amount)
    select p_review_id,user_id,auth.uid(),case when p_original_paid then coalesce(sum(original),0) else 0 end
    from public.split_review_lines where review_id = p_review_id group by user_id;
  return true;
end;
$$;

create function public.record_split_payout(p_review_id uuid,p_user_id uuid,p_paid_amount numeric,p_expected_paid numeric)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  prior numeric;
begin
  perform public.lock_split_payout(p_review_id);
  if p_paid_amount is null or p_paid_amount < 0 or round(p_paid_amount,2) <> p_paid_amount
    or p_paid_amount > (select sum(proposed) from public.split_review_lines where review_id = p_review_id)
    or not exists (select 1 from public.split_review_lines where review_id = p_review_id and user_id = p_user_id)
  then raise exception 'Invalid recipient or payout amount' using errcode = '22023'; end if;
  select paid_amount into prior from public.split_payout_log where review_id = p_review_id
    and user_id = p_user_id order by seq desc limit 1;
  if prior is distinct from p_expected_paid then
    raise exception 'Payout changed, refresh first' using errcode = '40001';
  end if;
  insert into public.split_payout_log(review_id,user_id,recorded_by,paid_amount)
    values(p_review_id,p_user_id,auth.uid(),p_paid_amount);
  return true;
end;
$$;
revoke all on function public.get_split_reviews(uuid,date), public.vote_split_review(uuid,boolean),
  public.initialize_split_payouts(uuid,boolean), public.record_split_payout(uuid,uuid,numeric,numeric)
  from public, anon, authenticated;
grant execute on function public.get_split_reviews(uuid,date), public.vote_split_review(uuid,boolean),
  public.initialize_split_payouts(uuid,boolean), public.record_split_payout(uuid,uuid,numeric,numeric)
  to authenticated;
