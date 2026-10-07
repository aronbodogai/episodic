-- register_push_target(endpoint, p256dh, auth) couldn't run: its parameter names clash with the
-- push_targets columns, and "auth" with the auth schema. Same functions, with prefixed names.

drop function public.register_push_target(text, text, text);
drop function public.unregister_push_target(text);

create function public.register_push_target(target_endpoint text, target_p256dh text, target_auth text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not (select public.is_plus()) then
    raise exception 'Plus required' using errcode = '42501';
  end if;
  if target_endpoint !~ '^https://' or length(target_endpoint) > 1024 or length(target_p256dh) > 200 or length(target_auth) > 100 then
    raise exception 'Invalid push subscription';
  end if;
  insert into public.push_targets (user_id, endpoint, p256dh, auth)
  values ((select auth.uid()), target_endpoint, target_p256dh, target_auth)
  on conflict (user_id, endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, updated_at = now();
end;
$$;

create function public.unregister_push_target(target_endpoint text) returns void
language sql security definer set search_path = '' as $$
  delete from public.push_targets where user_id = (select auth.uid()) and endpoint = target_endpoint;
$$;

revoke execute on function public.register_push_target(text, text, text) from public, anon;
revoke execute on function public.unregister_push_target(text) from public, anon;
grant execute on function public.register_push_target(text, text, text) to authenticated;
grant execute on function public.unregister_push_target(text) to authenticated;
