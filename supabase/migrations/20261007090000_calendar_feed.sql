-- Calendar feed for Plus: a private link calendar apps subscribe to.
--
-- Devices build the calendar from their upcoming episodes and releases (the same data the
-- Upcoming screen shows) and save it with publish_calendar(). The episodic-calendar Worker serves
-- it to whoever has the token, because calendar apps can't sign in.

create table public.calendar_feeds (
  user_id uuid primary key references auth.users (id) on delete cascade,
  token uuid not null unique default gen_random_uuid(),
  ics text not null,
  updated_at timestamptz not null default now()
);

-- No policies: the table is only reachable through the functions below.
alter table public.calendar_feeds enable row level security;

-- Saves the signed-in Plus member's calendar and returns its token. Without `start`, it only
-- updates a feed that already exists, so devices keep it current without creating one nobody asked for.
create function public.publish_calendar(ics text, start boolean default false) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  result uuid;
begin
  if not (select public.is_plus()) then
    raise exception 'Plus required' using errcode = '42501';
  end if;
  if length(ics) > 2000000 then
    raise exception 'Calendar too large';
  end if;
  if start then
    insert into public.calendar_feeds (user_id, ics) values ((select auth.uid()), ics)
    on conflict (user_id) do update set ics = excluded.ics, updated_at = now()
    returning token into result;
  else
    update public.calendar_feeds set ics = publish_calendar.ics, updated_at = now()
    where user_id = (select auth.uid())
    returning token into result;
  end if;
  return result;
end;
$$;

revoke execute on function public.publish_calendar(text, boolean) from public, anon;
grant execute on function public.publish_calendar(text, boolean) to authenticated;

-- A new link: calendars subscribed with the old one stop updating.
create function public.reset_calendar_token() returns uuid
language sql security definer set search_path = '' as $$
  update public.calendar_feeds set token = gen_random_uuid()
  where user_id = (select auth.uid())
  returning token;
$$;

revoke execute on function public.reset_calendar_token() from public, anon;
grant execute on function public.reset_calendar_token() to authenticated;

-- The calendar behind a token, while its owner has Plus. Called by the calendar Worker.
create function public.calendar_feed(feed_token uuid) returns text
language sql stable security definer set search_path = '' as $$
  select f.ics
  from public.calendar_feeds f
  join public.entitlements e on e.user_id = f.user_id and e.expires_at > now()
  where f.token = feed_token;
$$;

revoke execute on function public.calendar_feed(uuid) from public;
grant execute on function public.calendar_feed(uuid) to anon, authenticated;
