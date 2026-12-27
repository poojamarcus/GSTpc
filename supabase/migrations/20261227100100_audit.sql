-- Append-only audit log. Each entry includes the hash of the one before it, so
-- an entry altered or removed behind the app's back is detectable.
create table public.audit_log (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid,
  actor_email text not null,
  session_id uuid,
  ip text,
  action text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  table_name text not null,
  row_id text not null,
  changed_fields text[] not null default '{}',
  old_values jsonb,
  new_values jsonb,
  prev_hash text not null,
  hash text not null
);
create index on public.audit_log (table_name, row_id, id desc);
create index on public.audit_log (created_by, id desc);

create function app.audit_hash(r public.audit_log) returns text
language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(jsonb_build_array(
    r.prev_hash, r.id, extract(epoch from r.created_at), r.created_by, r.actor_email, r.session_id, r.ip,
    r.action, r.table_name, r.row_id, r.changed_fields, r.old_values, r.new_values)::text, 'UTF8')), 'hex')
$$;

create function app.audit_before_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select hash into new.prev_hash from public.audit_log order by id desc limit 1;
  new.prev_hash := coalesce(new.prev_hash, repeat('0', 64));
  new.hash := app.audit_hash(new);
  return new;
end $$;
create trigger chain before insert on public.audit_log
  for each row execute function app.audit_before_insert();

create function app.refuse_change() returns trigger language plpgsql as $$
begin
  raise exception '% is append-only: entries cannot be changed or deleted', tg_table_name using errcode = '42501';
end $$;
create trigger append_only before update or delete on public.audit_log for each row execute function app.refuse_change();
create trigger append_only_truncate before truncate on public.audit_log for each statement execute function app.refuse_change();
create trigger append_only before update or delete on public.sign_in_events for each row execute function app.refuse_change();
create trigger append_only_truncate before truncate on public.sign_in_events for each statement execute function app.refuse_change();
-- Fire even when session_replication_role is changed.
alter table public.audit_log enable always trigger chain;
alter table public.audit_log enable always trigger append_only;
alter table public.audit_log enable always trigger append_only_truncate;
alter table public.sign_in_events enable always trigger append_only;
alter table public.sign_in_events enable always trigger append_only_truncate;

create function app.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_changed text[] := '{}';
begin
  if tg_op = 'UPDATE' then
    select coalesce(array_agg(n.key order by n.key), '{}') into v_changed
      from jsonb_each(v_new) n
     where n.value is distinct from v_old -> n.key and n.key not in ('updated_at', 'updated_by');
    if v_changed = '{}' then return null; end if;
  end if;
  -- One writer at a time, so ids and hashes stay in the same order.
  perform pg_advisory_xact_lock(hashtext('audit_chain'));
  insert into public.audit_log (created_by, actor_email, session_id, ip, action, table_name, row_id,
                                changed_fields, old_values, new_values, prev_hash, hash)
  values (app.uid(),
          coalesce((select email from public.profiles where id = app.uid()), 'system'),
          app.session_id(), nullif(current_setting('app.ip', true), ''),
          tg_op, tg_table_name, coalesce(v_row ->> 'id', v_row ->> 'code', v_row ->> 'key'),
          v_changed, v_old, v_new, '', '');
  return null;
end $$;

create function app.stamp_row() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := now(); new.created_by := app.uid();
  else
    new.created_at := old.created_at; new.created_by := old.created_by;
  end if;
  new.updated_at := now(); new.updated_by := app.uid();
  return new;
end $$;

-- Every business table must be passed through this once, in its migration.
create function app.protect_table(p_table regclass, p_audit boolean default true) returns void
language plpgsql set search_path = '' as $$
begin
  execute format('alter table %s enable row level security', p_table);
  execute format('alter table %s force row level security', p_table);
  execute format('revoke all on %s from public, anon, authenticated, service_role', p_table);
  execute format('create trigger a_stamp_row before insert or update on %s for each row execute function app.stamp_row()', p_table);
  if p_audit then
    execute format('create trigger z_audit_row after insert or update or delete on %s for each row execute function app.audit_row()', p_table);
    execute format('alter table %s enable always trigger z_audit_row', p_table);
  end if;
end $$;

select app.protect_table('public.roles');
select app.protect_table('public.profiles');
select app.protect_table('public.settings');
select app.protect_table('public.notifications', false);

alter table public.audit_log enable row level security;
alter table public.audit_log force row level security;
alter table public.sign_in_events enable row level security;
alter table public.sign_in_events force row level security;
revoke all on public.audit_log, public.sign_in_events from public, anon, authenticated, service_role;

-- Returns the id of the first damaged entry, or NULL when the chain is intact.
create function app.audit_chain_break() returns bigint
language plpgsql stable security definer set search_path = '' as $$
declare v_bad bigint;
begin
  if not app.has_role('founder', 'ca') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select id into v_bad from (
    select l.id, l.hash = app.audit_hash(l) as hash_ok,
           l.prev_hash = coalesce(lag(l.hash) over (order by l.id), repeat('0', 64)) as link_ok
      from public.audit_log l) c
   where not (hash_ok and link_ok) order by id limit 1;
  return v_bad;
end $$;
grant execute on function app.audit_chain_break() to app_user;
