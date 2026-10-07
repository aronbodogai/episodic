-- Plus alerts: the push server (worker/src/alerts.ts) checks the shows Plus members track on TMDB
-- and sends web push alerts for new seasons and endings to the browsers linked to their account.

-- Which alerts a member wants. No row means both are on.
create table public.alert_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  new_seasons boolean not null default true,
  endings boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.alert_settings enable row level security;

create policy "Plus members manage their alert settings" on public.alert_settings
  for all to authenticated
  using (user_id = (select auth.uid()) and (select public.is_plus()))
  with check (user_id = (select auth.uid()) and (select public.is_plus()));

-- Browsers that receive alerts: the push address and the keys to encrypt messages for it.
-- Reachable only through the functions below.
create table public.push_targets (
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, endpoint)
);

alter table public.push_targets enable row level security;

create function public.register_push_target(endpoint text, p256dh text, auth text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not (select public.is_plus()) then
    raise exception 'Plus required' using errcode = '42501';
  end if;
  if endpoint !~ '^https://' or length(endpoint) > 1024 or length(p256dh) > 200 or length(auth) > 100 then
    raise exception 'Invalid push subscription';
  end if;
  insert into public.push_targets (user_id, endpoint, p256dh, auth)
  values ((select auth.uid()), register_push_target.endpoint, register_push_target.p256dh, register_push_target.auth)
  on conflict (user_id, endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, updated_at = now();
end;
$$;

create function public.unregister_push_target(endpoint text) returns void
language sql security definer set search_path = '' as $$
  delete from public.push_targets where user_id = (select auth.uid()) and push_targets.endpoint = unregister_push_target.endpoint;
$$;

revoke execute on function public.register_push_target(text, text, text) from public, anon;
revoke execute on function public.unregister_push_target(text) from public, anon;
grant execute on function public.register_push_target(text, text, text) to authenticated;
grant execute on function public.unregister_push_target(text) to authenticated;

-- Keys for servers that call the functions below with the public API key. Only hashes are stored;
-- the key itself is a secret of the push Worker (ALERT_JOB_KEY).
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table private.server_keys (
  name text primary key,
  key_hash text not null
);

create function private.valid_key(name text, key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from private.server_keys k
    where k.name = valid_key.name and k.key_hash = encode(sha256(convert_to(valid_key.key, 'UTF8')), 'hex')
  );
$$;

-- Shows to check: tracked (and not dropped) by a Plus member who wants alerts and has a browser linked.
create function public.alert_shows(job_key text) returns table (tmdb_id integer, name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.valid_key('alerts', job_key) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return query
    select distinct on (t.tmdb_id) t.tmdb_id, t.name
    from public.tracked t
    join public.entitlements e on e.user_id = t.user_id and e.expires_at > now()
    left join public.alert_settings a on a.user_id = t.user_id
    where t.type = 'tv' and not t.deleted and t.state <> 'dropped'
      and (coalesce(a.new_seasons, true) or coalesce(a.endings, true))
      and exists (select 1 from public.push_targets p where p.user_id = t.user_id)
    order by t.tmdb_id;
end;
$$;

-- Who to tell about changes to these shows, and where.
create function public.alert_recipients(job_key text, show_ids integer[])
returns table (tmdb_id integer, name text, new_seasons boolean, endings boolean, endpoint text, p256dh text, auth text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.valid_key('alerts', job_key) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return query
    select t.tmdb_id, t.name, coalesce(a.new_seasons, true), coalesce(a.endings, true), p.endpoint, p.p256dh, p.auth
    from public.tracked t
    join public.entitlements e on e.user_id = t.user_id and e.expires_at > now()
    join public.push_targets p on p.user_id = t.user_id
    left join public.alert_settings a on a.user_id = t.user_id
    where t.type = 'tv' and not t.deleted and t.state <> 'dropped' and t.tmdb_id = any(show_ids);
end;
$$;

-- A push service said this browser stopped accepting pushes.
create function public.forget_push_target(job_key text, target_endpoint text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.valid_key('alerts', job_key) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  delete from public.push_targets where endpoint = target_endpoint;
end;
$$;

revoke execute on function public.alert_shows(text) from public;
revoke execute on function public.alert_recipients(text, integer[]) from public;
revoke execute on function public.forget_push_target(text, text) from public;
grant execute on function public.alert_shows(text) to anon;
grant execute on function public.alert_recipients(text, integer[]) to anon;
grant execute on function public.forget_push_target(text, text) to anon;
