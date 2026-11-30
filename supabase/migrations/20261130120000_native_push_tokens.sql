-- Push notifications for the iPhone and Android app.
--
-- The app (mobile/) shows the web app in a WebView. A WebView cannot use
-- web push, so the app asks Apple or Google for a push token through Expo
-- and hands it to the page, which registers it here. The server
-- (netlify/functions/lib/push.js) reads a member's tokens with the service
-- role and sends through Expo's push service, next to web push.
--
-- One row per phone. The token is the key: when a second person signs in
-- on the same phone, registering moves the token to them, so the phone
-- never keeps getting the first person's alerts. Signing out releases the
-- token (user_id becomes null) and nothing is sent to a released token.
--
-- user_id has no reference to auth.users on purpose: the account deletion
-- function in netlify/functions removes a person's tokens by user id once
-- the account itself is gone.
--
-- Signed in people may read their own tokens. They register and release
-- only through the two functions below, never by writing the table, so one
-- person can never take or reuse another person's token row directly.
-- Release also works without a session (a session that ran out still has
-- to stop the phone getting that account's alerts); it needs the token,
-- which only that phone knows.
--
-- Additive and safe to run twice. Reverse: stop calling the functions;
-- the server only sends to tokens it finds.

create table if not exists public.fh_native_push_tokens (
  token        text primary key,
  user_id      uuid,
  platform     text not null check (platform in ('ios', 'android')),
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create index if not exists fh_native_push_tokens_user_idx
  on public.fh_native_push_tokens(user_id)
  where user_id is not null;

alter table public.fh_native_push_tokens enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'fh_native_push_tokens' and policyname = 'fh_native_push_tokens_own_read'
  ) then
    create policy fh_native_push_tokens_own_read on public.fh_native_push_tokens
      for select to authenticated
      using (user_id = (select auth.uid()));
  end if;
end $$;

revoke all on public.fh_native_push_tokens from public, anon, authenticated;
grant select on public.fh_native_push_tokens to authenticated;

-- Registers this phone's token for the signed in person, taking it over
-- from whoever had it before on this phone.
create or replace function public.fh_claim_native_push_token(p_token text, p_platform text)
returns void
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'Sign in to turn on notifications.' using errcode = '42501';
  end if;
  if p_token is null or length(p_token) > 200 or p_token !~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]+\]$' then
    raise exception 'That is not a push token.' using errcode = '22023';
  end if;
  if p_platform is null or p_platform not in ('ios', 'android') then
    raise exception 'Unknown phone platform.' using errcode = '22023';
  end if;

  insert into public.fh_native_push_tokens as t (token, user_id, platform, created_at, last_seen_at)
  values (p_token, v_user, p_platform, now(), now())
  on conflict (token) do update
    set user_id = excluded.user_id,
        platform = excluded.platform,
        last_seen_at = now();
end;
$$;

-- Stops this phone getting alerts for whoever it is registered to.
create or replace function public.fh_release_native_push_token(p_token text)
returns void
language sql
volatile
security definer
set search_path = pg_catalog, public
as $$
  update public.fh_native_push_tokens
     set user_id = null,
         last_seen_at = now()
   where token = p_token
     and user_id is not null;
$$;

revoke all on function public.fh_claim_native_push_token(text, text) from public, anon;
revoke all on function public.fh_release_native_push_token(text) from public;
grant execute on function public.fh_claim_native_push_token(text, text) to authenticated;
grant execute on function public.fh_release_native_push_token(text) to authenticated, anon;
