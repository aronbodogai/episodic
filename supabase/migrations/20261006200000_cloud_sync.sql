-- Cloud sync for Plus.
--
-- Devices push their unsynced records with sync_push(), which keeps whichever version changed
-- last (updated_at, the device's clock), the same rule as src/core/merge.ts. Ties go to the
-- incoming record; devices settle ties on content when they pull, and push the winner again.
-- synced_at is the server's own clock: devices pull everything changed since their last pull.

alter table public.tracked add column synced_at timestamptz not null default now();
alter table public.watched_episodes add column synced_at timestamptz not null default now();

drop index public.tracked_updated;
drop index public.watched_episodes_updated;
create index tracked_synced on public.tracked (user_id, synced_at);
create index watched_episodes_synced on public.watched_episodes (user_id, synced_at);

create function public.stamp_synced_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.synced_at := clock_timestamp();
  return new;
end;
$$;

create trigger stamp_synced_at before insert or update on public.tracked
  for each row execute function public.stamp_synced_at();
create trigger stamp_synced_at before insert or update on public.watched_episodes
  for each row execute function public.stamp_synced_at();

-- Runs as the caller, so row level security applies: only your own rows, and only with Plus.
create function public.sync_push(titles jsonb default '[]', episodes jsonb default '[]') returns void
language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.tracked as t (
    user_id, type, tmdb_id, imdb_id, name, poster_path, year, state, remind, rating, watched_at, added_at, updated_at, deleted
  )
  select (select auth.uid()), r.type, r.tmdb_id, r.imdb_id, r.name, r.poster_path, r.year, r.state, r.remind, r.rating,
    r.watched_at, r.added_at, r.updated_at, r.deleted
  from jsonb_to_recordset(titles) as r(
    type text, tmdb_id integer, imdb_id text, name text, poster_path text, year integer, state text, remind boolean,
    rating numeric, watched_at date, added_at timestamptz, updated_at timestamptz, deleted boolean
  )
  on conflict (user_id, type, tmdb_id) do update set
    imdb_id = excluded.imdb_id, name = excluded.name, poster_path = excluded.poster_path, year = excluded.year,
    state = excluded.state, remind = excluded.remind, rating = excluded.rating, watched_at = excluded.watched_at,
    added_at = excluded.added_at, updated_at = excluded.updated_at, deleted = excluded.deleted
  where excluded.updated_at >= t.updated_at;

  insert into public.watched_episodes as w (user_id, show_id, season, episode, watched_at, updated_at, deleted)
  select (select auth.uid()), r.show_id, r.season, r.episode, r.watched_at, r.updated_at, r.deleted
  from jsonb_to_recordset(episodes) as r(
    show_id integer, season integer, episode integer, watched_at timestamptz, updated_at timestamptz, deleted boolean
  )
  on conflict (user_id, show_id, season, episode) do update set
    watched_at = excluded.watched_at, updated_at = excluded.updated_at, deleted = excluded.deleted
  where excluded.updated_at >= w.updated_at;
end;
$$;

revoke execute on function public.sync_push(jsonb, jsonb) from public, anon;
grant execute on function public.sync_push(jsonb, jsonb) to authenticated;

-- Manual Plus while there's no payment: insert into public.entitlements (user_id, plan, expires_at, source)
-- values ('<user id>', 'plus', '2100-01-01', 'manual');
