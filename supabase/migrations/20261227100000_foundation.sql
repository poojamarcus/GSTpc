-- Foundation: private "app" schema, database roles, users, sessions, settings.
--
-- Access model
--   app_server : login role used by the Next.js server. Cannot bypass RLS and
--                can read no table by itself.
--   app_user   : role the server switches to inside each transaction, after
--                setting the verified user's claims. All RLS policies target it.
--   anon / authenticated / service_role (Supabase API keys): no access to any
--                business table, so the auto-generated REST API exposes nothing.

create schema app;
revoke all on schema app from public;

do $$ begin
  if not exists (select from pg_roles where rolname = 'app_user') then
    create role app_user nologin noinherit nobypassrls;
  end if;
  if not exists (select from pg_roles where rolname = 'app_server') then
    -- No password here: it is set outside version control (see README).
    create role app_server login noinherit nobypassrls;
  end if;
end $$;
grant app_user to app_server;
grant usage on schema app to app_user, app_server;
grant usage on schema public to app_user;

alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges in schema public revoke all on functions from anon, authenticated, service_role;
alter default privileges revoke execute on functions from public;

-- ---------------------------------------------------------------- identity
create function app.claims() returns jsonb language sql stable as
$$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;

create function app.uid() returns uuid language sql stable as
$$ select nullif(app.claims() ->> 'sub', '')::uuid $$;

create function app.session_id() returns uuid language sql stable as
$$ select nullif(app.claims() ->> 'session_id', '')::uuid $$;

create function app.aal() returns text language sql stable as
$$ select coalesce(app.claims() ->> 'aal', 'aal1') $$;

grant execute on function app.claims(), app.uid(), app.session_id(), app.aal() to app_user;

-- ------------------------------------------------------------------ tables
create table public.roles (
  code text primary key,
  name text not null,
  description text not null,
  requires_mfa boolean not null,
  sort_order int not null,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

insert into public.roles (code, name, description, requires_mfa, sort_order) values
  ('founder',    'Founder',    'Everything, including users and settings',            true,  1),
  ('accountant', 'Accountant', 'Documents and GST, but not user management',          true,  2),
  ('sales',      'Sales',      'Quotations, invoices and customers',                  false, 3),
  ('store',      'Store',      'Stock, goods receipts and delivery challans',         false, 4),
  ('ca',         'CA',         'Read-only, plus exports and GST filing status',       true,  5);

create table public.profiles (
  id uuid primary key references auth.users (id) on delete restrict,
  email text not null check (email = lower(email)),
  full_name text not null check (length(trim(full_name)) between 1 and 120),
  role_code text not null references public.roles (code),
  is_active boolean not null default true,
  password_set_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  unique (email)
);
create index on public.profiles (role_code);

create table public.settings (
  key text primary key,
  value jsonb not null,
  description text not null,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into public.settings (key, value, description) values
  ('session_idle_minutes', '30', 'Sign out after this many minutes without activity'),
  ('session_max_hours',    '12', 'Sign in again after this many hours'),
  ('lockout_attempts',     '5',  'Wrong attempts before an account is locked'),
  ('lockout_minutes',      '15', 'How long a locked account stays locked');

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id),
  kind text not null,
  title text not null,
  body text not null default '',
  href text check (href is null or href ~ '^/[^/\\]'),
  read_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create index on public.notifications (user_id, created_at desc);

-- Append-only history of sign-in activity.
create table public.sign_in_events (
  id bigint generated always as identity primary key,
  user_id uuid,
  email text not null,
  kind text not null check (kind in
    ('password_ok', 'password_failed', 'mfa_ok', 'mfa_failed', 'locked', 'new_device', 'signed_out', 'signed_out_all')),
  ip text,
  user_agent text,
  created_at timestamptz not null default now(),
  created_by uuid
);
create index on public.sign_in_events (email, created_at desc);
create index on public.sign_in_events (ip, created_at desc);

create table app.session_activity (
  session_id uuid primary key,
  user_id uuid not null,
  last_seen_at timestamptz not null default now(),
  ended_at timestamptz
);
create table app.known_devices (
  user_id uuid not null,
  device_hash text not null,
  first_seen_at timestamptz not null default now(),
  primary key (user_id, device_hash)
);
alter table app.session_activity enable row level security;
alter table app.known_devices enable row level security;

create function app.setting_int(p_key text) returns int
language sql stable security definer set search_path = '' as
$$ select (value #>> '{}')::int from public.settings where key = p_key $$;

-- -------------------------------------------------------------- who am I?
-- Returns the caller's role, or NULL when they must not see business data:
-- signed out, timed out, deactivated, password not set, or second factor
-- missing. Every RLS policy depends on this, so 2FA is enforced by the database.
create function app.current_role_code() returns text
language sql stable security definer set search_path = '' as $$
  select p.role_code
  from public.profiles p
  join public.roles r on r.code = p.role_code
  join auth.sessions s on s.id = app.session_id() and s.user_id = p.id
  join app.session_activity a on a.session_id = s.id
  where p.id = app.uid()
    and p.is_active
    and p.password_set_at is not null
    and a.ended_at is null
    and a.last_seen_at > now() - make_interval(mins => app.setting_int('session_idle_minutes'))
    and s.created_at   > now() - make_interval(hours => app.setting_int('session_max_hours'))
    and (app.aal() = 'aal2' or not (
          r.requires_mfa
          or exists (select from auth.mfa_factors f where f.user_id = p.id and f.status = 'verified')))
$$;

create function app.has_role(variadic p_roles text[]) returns boolean
language sql stable set search_path = '' as
$$ select coalesce(app.current_role_code() = any (p_roles), false) $$;

grant execute on function app.current_role_code(), app.has_role(text[]) to app_user;

-- Called once per request. Applies the timeouts, records activity and tells the
-- server which step of sign-in the person is at.
create function app.touch_session() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_profile public.profiles;
  v_role public.roles;
  v_created timestamptz;
  v_seen app.session_activity;
  v_has_factor boolean;
begin
  select created_at into v_created from auth.sessions
   where id = app.session_id() and user_id = app.uid();
  if v_created is null then return '{"status":"ended"}'; end if;

  select * into v_profile from public.profiles where id = app.uid();
  if v_profile.id is null or not v_profile.is_active then return '{"status":"inactive"}'; end if;
  select * into v_role from public.roles where code = v_profile.role_code;

  insert into app.session_activity (session_id, user_id) values (app.session_id(), app.uid())
    on conflict do nothing;
  select * into v_seen from app.session_activity where session_id = app.session_id() for update;

  if v_seen.ended_at is not null then return '{"status":"ended"}'; end if;
  if v_seen.last_seen_at <= now() - make_interval(mins => app.setting_int('session_idle_minutes'))
     or v_created <= now() - make_interval(hours => app.setting_int('session_max_hours')) then
    update app.session_activity set ended_at = now() where session_id = app.session_id();
    return '{"status":"timed_out"}';
  end if;
  if v_seen.last_seen_at < now() - interval '30 seconds' then
    update app.session_activity set last_seen_at = now() where session_id = app.session_id();
  end if;

  select exists (select from auth.mfa_factors where user_id = app.uid() and status = 'verified')
    into v_has_factor;

  return jsonb_build_object(
    'status', case
      when v_has_factor and app.aal() <> 'aal2' then 'needs_code'
      when v_profile.password_set_at is null then 'needs_password'
      when v_role.requires_mfa and not v_has_factor then 'needs_enrolment'
      else 'ready' end,
    'id', v_profile.id, 'email', v_profile.email, 'fullName', v_profile.full_name,
    'role', v_role.code, 'roleName', v_role.name);
end $$;

create function app.end_session(p_all boolean) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  update app.session_activity set ended_at = now()
   where user_id = app.uid() and ended_at is null and (p_all or session_id = app.session_id());
end $$;

create function app.mark_password_set() returns void
language sql volatile security definer set search_path = '' as
$$ update public.profiles set password_set_at = now() where id = app.uid() and is_active $$;

grant execute on function app.touch_session(), app.end_session(boolean), app.mark_password_set() to app_user;

-- ------------------------------------------- before sign-in (server only)
create function app.sign_in_blocked(p_email text, p_ip text, p_kind text) returns boolean
language sql stable security definer set search_path = '' as $$
  select
    (select count(*) from public.sign_in_events e
      where e.email = lower(p_email) and e.kind = p_kind || '_failed'
        and e.created_at > now() - make_interval(mins => app.setting_int('lockout_minutes'))
        and e.created_at > coalesce((select max(o.created_at) from public.sign_in_events o
                                      where o.email = lower(p_email) and o.kind = p_kind || '_ok'), '-infinity')
    ) >= app.setting_int('lockout_attempts')
    or (p_ip is not null and
        (select count(*) from public.sign_in_events e
          where e.ip = p_ip and e.kind = p_kind || '_failed'
            and e.created_at > now() - make_interval(mins => app.setting_int('lockout_minutes')))
        >= 6 * app.setting_int('lockout_attempts'))
$$;

create function app.record_sign_in(p_email text, p_kind text, p_ip text, p_user_agent text) returns void
language sql volatile security definer set search_path = '' as $$
  insert into public.sign_in_events (user_id, email, kind, ip, user_agent, created_by)
  select (select id from public.profiles where email = lower(p_email)),
         left(lower(p_email), 254), p_kind, left(p_ip, 64), left(p_user_agent, 300),
         (select id from public.profiles where email = lower(p_email))
$$;
grant execute on function app.sign_in_blocked(text, text, text),
                          app.record_sign_in(text, text, text, text) to app_server;

-- ------------------------------------------------------------ alerts
create function app.notify_founders(p_kind text, p_title text, p_body text, p_href text) returns void
language sql volatile security definer set search_path = '' as $$
  insert into public.notifications (user_id, kind, title, body, href)
  select id, p_kind, p_title, p_body, p_href from public.profiles
   where role_code = 'founder' and is_active
$$;

create function app.register_device(p_device_hash text, p_ip text, p_user_agent text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare v_name text; v_email text;
begin
  insert into app.known_devices (user_id, device_hash) values (app.uid(), p_device_hash)
    on conflict do nothing;
  if not found then return false; end if;
  select full_name, email into v_name, v_email from public.profiles where id = app.uid();
  perform app.record_sign_in(v_email, 'new_device', p_ip, p_user_agent);
  perform app.notify_founders('new_device', v_name || ' signed in from a new device',
    'If this was not expected, deactivate the user on the Users screen.', '/users');
  return true;
end $$;
grant execute on function app.register_device(text, text, text) to app_user;

-- ------------------------------------------------------- user safeguards
create function app.guard_profiles() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.id <> old.id or new.email <> old.email then
      raise exception 'A user''s email cannot be changed. Deactivate the user and invite the new address.' using errcode = 'P0001';
    end if;
    if old.id = app.uid() and (new.role_code <> old.role_code or new.is_active <> old.is_active) then
      raise exception 'You cannot change your own role or deactivate yourself.' using errcode = 'P0001';
    end if;
    if old.role_code = 'founder' and old.is_active and (new.role_code <> 'founder' or not new.is_active) then
      perform pg_advisory_xact_lock(hashtext('last_founder'));
      if not exists (select from public.profiles where role_code = 'founder' and is_active and id <> old.id) then
        raise exception 'There must always be at least one active founder.' using errcode = 'P0001';
      end if;
    end if;
    -- Deactivation, or a new password link, ends every open session.
    if (not new.is_active and old.is_active) or (new.password_set_at is null and old.password_set_at is not null) then
      update app.session_activity set ended_at = now() where user_id = old.id and ended_at is null;
    end if;
  end if;
  return new;
end $$;
create trigger guard_profiles before insert or update on public.profiles
  for each row execute function app.guard_profiles();

create function app.alert_profile_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform app.notify_founders('user_added', new.full_name || ' was added as ' || new.role_code, new.email, '/users');
  elsif new.role_code <> old.role_code then
    perform app.notify_founders('role_changed', new.full_name || ' changed from ' || old.role_code || ' to ' || new.role_code, new.email, '/users');
  elsif new.is_active <> old.is_active then
    perform app.notify_founders('user_status', new.full_name || case when new.is_active then ' was reactivated' else ' was deactivated' end, new.email, '/users');
  end if;
  return null;
end $$;
create trigger alert_profile_change after insert or update on public.profiles
  for each row execute function app.alert_profile_change();
