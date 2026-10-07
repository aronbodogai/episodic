-- sync_push() keeps whichever version changed last, by the device's clock. A time more than a day
-- ahead of the server's now counts as now, the same rule as parseBackup() in src/core/backup.ts,
-- so a broken clock or a crafted backup can't beat every later edit on every device.
-- Replacing the function keeps its grants.

create or replace function public.sync_push(titles jsonb default '[]', episodes jsonb default '[]') returns void
language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.tracked as t (
    user_id, type, tmdb_id, imdb_id, name, poster_path, year, state, remind, rating, watched_at, added_at, updated_at, deleted
  )
  select (select auth.uid()), r.type, r.tmdb_id, r.imdb_id, r.name, r.poster_path, r.year, r.state, r.remind, r.rating,
    r.watched_at, r.added_at, case when r.updated_at > now() + interval '1 day' then now() else r.updated_at end, r.deleted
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
  select (select auth.uid()), r.show_id, r.season, r.episode, r.watched_at,
    case when r.updated_at > now() + interval '1 day' then now() else r.updated_at end, r.deleted
  from jsonb_to_recordset(episodes) as r(
    show_id integer, season integer, episode integer, watched_at timestamptz, updated_at timestamptz, deleted boolean
  )
  on conflict (user_id, show_id, season, episode) do update set
    watched_at = excluded.watched_at, updated_at = excluded.updated_at, deleted = excluded.deleted
  where excluded.updated_at >= w.updated_at;
end;
$$;
