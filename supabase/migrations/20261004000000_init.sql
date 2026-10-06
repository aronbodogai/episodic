-- Episodic schema.
--
-- Free accounts use nothing here except their row in auth.users.
-- Everything below exists for Plus (cloud sync) and stays empty until someone buys it.
-- The library tables mirror the on-device SQLite tables and the backup file format.

-- Plus purchases. Written only by a server function after an App Store purchase
-- (App Store Server Notifications or RevenueCat webhook), never by the app.
create table public.entitlements (
  user_id uuid primary key references auth.users (id) on delete cascade,
  plan text not null check (plan in ('plus')),
  expires_at timestamptz not null,
  source text not null default 'app_store',
  updated_at timestamptz not null default now()
);

alter table public.entitlements enable row level security;

create policy "Read own entitlement" on public.entitlements
  for select to authenticated
  using (user_id = (select auth.uid()));

-- True while the signed-in user has an active Plus entitlement.
create function public.is_plus() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.entitlements
    where user_id = (select auth.uid()) and expires_at > now()
  );
$$;

revoke execute on function public.is_plus() from public, anon;
grant execute on function public.is_plus() to authenticated;

-- Cloud copy of the library (Plus only). Same fields and merge rules as the device:
-- newest updated_at wins, removals are tombstones (deleted = true).
create table public.tracked (
  user_id uuid not null references auth.users (id) on delete cascade,
  type text not null check (type in ('tv', 'movie')),
  tmdb_id integer not null,
  imdb_id text,
  name text not null,
  poster_path text,
  year integer,
  state text not null check (state in ('watching', 'planned', 'completed', 'dropped')),
  remind boolean not null default true,
  rating numeric(2, 1) check (rating between 0.5 and 5),
  watched_at date,
  added_at timestamptz not null,
  updated_at timestamptz not null,
  deleted boolean not null default false,
  primary key (user_id, type, tmdb_id)
);

create table public.watched_episodes (
  user_id uuid not null references auth.users (id) on delete cascade,
  show_id integer not null,
  season integer not null,
  episode integer not null,
  watched_at timestamptz not null,
  updated_at timestamptz not null,
  deleted boolean not null default false,
  primary key (user_id, show_id, season, episode)
);

create index watched_episodes_updated on public.watched_episodes (user_id, updated_at);
create index tracked_updated on public.tracked (user_id, updated_at);

alter table public.tracked enable row level security;
alter table public.watched_episodes enable row level security;

-- Writes and reads only for your own rows, and only while Plus is active.
create policy "Plus members manage their library" on public.tracked
  for all to authenticated
  using (user_id = (select auth.uid()) and (select public.is_plus()))
  with check (user_id = (select auth.uid()) and (select public.is_plus()));

create policy "Plus members manage their watch history" on public.watched_episodes
  for all to authenticated
  using (user_id = (select auth.uid()) and (select public.is_plus()))
  with check (user_id = (select auth.uid()) and (select public.is_plus()));

-- In-app account deletion (App Store guideline 5.1.1(v)). Cascades to every table above.
-- Alternative: an Edge Function calling auth.admin.deleteUser with the service role key.
create function public.delete_my_account() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Not signed in';
  end if;
  delete from auth.users where id = (select auth.uid());
end;
$$;

revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
