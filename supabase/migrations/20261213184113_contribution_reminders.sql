-- Retain the delivery key even if the recipient dismisses the notification.
create table public.contribution_reminders (
  pool_id uuid not null references public.pools(id) on delete cascade,
  draw_date date not null,
  user_id uuid not null references public.users(id) on delete cascade,
  primary key (pool_id, draw_date, user_id)
);
alter table public.contribution_reminders enable row level security;
revoke all on public.contribution_reminders from public, anon, authenticated;

create function public.send_contribution_reminders(p_pool_id uuid, p_draw_date date)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  pool public.pools%rowtype;
  next_draw date;
  sent integer;
begin
  select * into pool from public.pools
    where id = p_pool_id and captain_id = auth.uid()
      and status = 'active' and contribution_amount > 0
      and game_type::text in ('powerball', 'mega_millions')
    for share;
  if not found then
    raise exception 'Only the active pool captain can send reminders' using errcode = '42501';
  end if;

  select min(day) into next_draw from (
    select (now() at time zone 'America/New_York')::date + n as day
    from generate_series(0, 7) n
  ) dates
  where extract(dow from day)::int = any(case when pool.game_type::text = 'powerball'
    then array[1,3,6] else array[2,5] end)
    and public.draw_cutoff(pool.game_type::text, day) > now();
  if next_draw is null or p_draw_date is distinct from next_draw then
    raise exception 'The upcoming draw has changed' using errcode = '22023';
  end if;

  -- Any submitted claim, including a rejected one, is outside the ledger's
  -- unpaid group. An unset reminder preference uses the existing app default.
  with recipients as (
    insert into public.contribution_reminders(pool_id, draw_date, user_id)
    select pool.id, next_draw, m.user_id
    from public.pool_members m join public.users u on u.id = m.user_id
    where m.pool_id = pool.id and m.user_id <> pool.captain_id
      and coalesce(u.notification_preferences ->> 'reminders', 'true') = 'true'
      and not exists (
        select 1 from public.contributions c
        where c.pool_id = pool.id and c.user_id = m.user_id and c.draw_date = next_draw
      )
    on conflict do nothing returning user_id
  )
  insert into public.notifications(user_id, type, title, message, data)
  select user_id, 'reminder', 'Pool contribution reminder',
    format('Your captain hasn’t received a contribution record for %s for the %s draw. If you already paid, record it in the pool ledger.',
           pool.name, to_char(next_draw, 'Mon FMDD')),
    jsonb_build_object('pool_id', pool.id, 'draw_date', next_draw)
  from recipients;
  get diagnostics sent = row_count;
  return sent;
end;
$$;

revoke all on function public.send_contribution_reminders(uuid, date) from public, anon, authenticated;
grant execute on function public.send_contribution_reminders(uuid, date) to authenticated;
