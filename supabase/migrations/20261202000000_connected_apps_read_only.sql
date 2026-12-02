-- AI agents and other connected apps sign in through Supabase Auth's OAuth 2.1 server (the MCP
-- server in worker/src/mcp.ts relies on it). Their access tokens act as the person who approved
-- them, and carry the app's client_id. The app's own sessions have no client_id.
--
-- A connected app may read what its person can read, and change nothing. Every Data API request
-- runs public.check_request() first, which turns away anything but GET and HEAD from a token with
-- a client_id. PostgREST runs GET and HEAD in read-only transactions, so no table write and no
-- function that changes something (sync_push, publish_calendar, delete_my_account, and any added
-- later) can run with such a token. Row level security still decides which rows it reads.
--
-- This covers the Data API only, not Storage or Realtime. These migrations create no Storage
-- buckets and publish no tables to Realtime; anything added there later needs its own policy
-- check on (select auth.jwt()) ->> 'client_id'.

create function public.check_request() returns void
language plpgsql stable set search_path = '' as $$
begin
  if ((select auth.jwt()) ->> 'client_id') is not null
     and current_setting('request.method', true) not in ('GET', 'HEAD') then
    raise sqlstate 'PGRST' using
      message = json_build_object('code', 'connected_app_read_only', 'message', 'Connected apps can only read.')::text,
      detail = json_build_object('status', 403)::text;
  end if;
end;
$$;

-- Every role the Data API switches to runs it, so every one of them needs it: without the grant,
-- all of that role's requests would fail.
revoke execute on function public.check_request() from public;
grant execute on function public.check_request() to anon, authenticated, service_role;

alter role authenticator set pgrst.db_pre_request = 'public.check_request';
notify pgrst, 'reload config';
