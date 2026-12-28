-- Phase 7: projects with billing stages, stock value, alerts, and the views behind the reports.

-- ---------------------------------------------------------------- projects
create table public.projects (
  id uuid primary key default gen_random_uuid(),
  name text not null check (trim(name) <> ''),
  customer_id uuid not null references public.customers (id),
  site_address_id uuid references public.addresses (id), -- one of the customer's addresses
  status text not null default 'open' check (status in ('open', 'closed')),
  starts_on date, ends_on date, notes text not null default '',
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  check (ends_on is null or starts_on is null or ends_on >= starts_on)
);
create unique index projects_name on public.projects (lower(trim(name)));
create index on public.projects (customer_id);

-- The stages of the contract, before GST. Together they are the contract value.
create table public.project_milestones (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id),
  position int not null check (position > 0),
  name text not null check (trim(name) <> ''),
  amount numeric(14,2) not null check (amount > 0),
  due_on date,
  invoice_id uuid unique references public.invoices (id) on delete set null,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid
);
create index on public.project_milestones (project_id);

-- An internal label, not part of the legal document. Notes follow their invoice or bill.
do $$ declare t text; begin
  foreach t in array array['quotations', 'invoices', 'delivery_challans', 'purchase_orders', 'purchase_bills', 'expenses'] loop
    execute format('alter table public.%I add column project_id uuid references public.projects (id)', t);
    execute format('create index on public.%I (project_id) where project_id is not null', t);
    if t <> 'expenses' then execute format('grant insert (project_id), update (project_id) on public.%I to app_user', t); end if;
  end loop;
end $$;

select app.protect_table('public.projects'), app.protect_table('public.project_milestones');
select app.allow('projects', '{founder,accountant,sales,store,ca}', '{founder,accountant,sales}');
select app.allow('project_milestones', '{founder,accountant,sales,ca}', '{founder,accountant,sales}');
grant delete on public.project_milestones to app_user;
create policy d on public.project_milestones for delete to app_user using ((select app.has_role('founder', 'accountant', 'sales')));

create function app.guard_project() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.site_address_id is not null and not exists (select from public.addresses where id = new.site_address_id and customer_id = new.customer_id) then
    raise exception 'Choose one of this customer''s addresses as the site.' using errcode = 'P0001'; end if;
  if tg_op = 'UPDATE' and new.customer_id <> old.customer_id and exists (select from public.quotations where project_id = new.id union all select from public.invoices where project_id = new.id union all select from public.delivery_challans where project_id = new.id) then
    raise exception 'The customer cannot change once the project has documents.' using errcode = 'P0001'; end if;
  return new;
end $$;
create trigger guard_project before insert or update on public.projects for each row execute function app.guard_project();

create function app.guard_milestone() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' and exists (select from public.invoices where id = old.invoice_id and status <> 'cancelled')
     and (tg_op = 'DELETE' or (new.project_id, new.name, new.amount, new.invoice_id) is distinct from (old.project_id, old.name, old.amount, old.invoice_id)) then
    raise exception 'This stage has an invoice, so it can no longer be changed or removed.' using errcode = 'P0001'; end if;
  if tg_op = 'DELETE' then return old; end if;
  if tg_op = 'UPDATE' and new.project_id <> old.project_id then raise exception 'A stage cannot move to another project.' using errcode = 'P0001'; end if;
  if new.invoice_id is not null and not exists (select from public.invoices where id = new.invoice_id and project_id = new.project_id and (status <> 'cancelled' or (tg_op = 'UPDATE' and new.invoice_id = old.invoice_id))) then
    raise exception 'That invoice does not belong to this project.' using errcode = 'P0001'; end if;
  return new;
end $$;
create trigger guard_milestone before insert or update or delete on public.project_milestones for each row execute function app.guard_milestone();

create function app.guard_project_link() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and tg_table_name = 'invoices' and new.project_id is distinct from old.project_id and exists (select from public.project_milestones where invoice_id = new.id) and new.status <> 'cancelled' then
    raise exception 'This invoice bills a stage of its project, so it stays with that project.' using errcode = 'P0001'; end if;
  if new.project_id is not null and not exists (select from public.projects where id = new.project_id and customer_id = new.customer_id) then
    raise exception 'This project belongs to another customer.' using errcode = 'P0001'; end if;
  return new;
end $$;
do $$ declare t text; begin
  foreach t in array array['quotations', 'invoices', 'delivery_challans'] loop
    execute format('create trigger guard_project_link before insert or update of project_id, customer_id on public.%I for each row execute function app.guard_project_link()', t);
  end loop;
end $$;

-- Everything on an issued document stays frozen except this label.
create or replace function app.guard_document() returns trigger language plpgsql set search_path = '' as $$
declare skip text[] := '{status,cancelled_at,cancelled_by,cancel_reason,updated_at,updated_by}'; label text[] := '{project_id,updated_at,updated_by}';
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then
      raise exception 'An issued document cannot be deleted. Cancel it instead.' using errcode = 'P0001';
    end if;
    return old;
  end if;
  if old.status <> 'draft' and to_jsonb(new) - label is distinct from to_jsonb(old) - label
     and not (old.status = 'issued' and new.status = 'cancelled' and to_jsonb(new) - skip = to_jsonb(old) - skip) then
    raise exception 'An issued document cannot be changed. Cancel it or issue a note instead.' using errcode = 'P0001';
  end if;
  return new;
end $$;
create or replace function app.guard_purchase() returns trigger language plpgsql set search_path = '' as $$
declare skip text[] := '{status,end_reason,cancel_reason,updated_at,updated_by}'; label text[] := '{project_id,updated_at,updated_by}';
begin
  -- Computed columns are still empty here; they follow the number and date, which are compared.
  if tg_table_name = 'purchase_bills' then skip := skip || '{normalised_number,financial_year}'; label := label || '{normalised_number,financial_year}'; end if;
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then raise exception 'Only a draft can be deleted. Cancel this instead.' using errcode = 'P0001'; end if;
    return old;
  end if;
  if old.status <> 'draft' and to_jsonb(new) - label is distinct from to_jsonb(old) - label
     and not (old.status in ('sent', 'approved') and new.status in ('closed', 'cancelled') and to_jsonb(new) - skip = to_jsonb(old) - skip) then
    raise exception 'This has been finalised and cannot be changed. Cancel it and enter it again.' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger guard_ledger on public.expenses;
create trigger guard_ledger before update or delete on public.expenses for each row execute function app.guard_ledger('status', 'cancel_reason', 'project_id', 'updated_at', 'updated_by');

create function app.set_project(p_table text, p_id uuid, p_project uuid) returns void language plpgsql volatile security definer set search_path = '' as $$
declare n int; note boolean;
begin
  if p_table is null or p_table not in ('quotations', 'invoices', 'delivery_challans', 'purchase_orders', 'purchase_bills', 'expenses') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if not app.has_role(variadic case when p_table in ('quotations', 'invoices', 'delivery_challans') then app.document_writers(p_table) else '{founder,accountant}' end) then
    raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_project is not null and not exists (select from public.projects where id = p_project) then raise exception 'Choose a project.' using errcode = 'P0001'; end if;
  if p_table = 'purchase_bills' then
    select document_type = 'credit_note' into note from public.purchase_bills where id = p_id;
    if note then raise exception 'A vendor credit note follows the project of its bill.' using errcode = 'P0001'; end if;
  end if;
  execute format('update public.%I set project_id = $2 where id = $1', p_table) using p_id, p_project;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'This was not found.' using errcode = 'P0001'; end if;
end $$;

-- ------------------------------------------------- one definition of every figure
-- Each reader sees only what the tables below allow them to.
create view public.sales_entries with (security_invoker = true) as
  select 'invoices'::text as section, i.id, i.document_type, i.number, i.document_date, i.gstin_id, i.customer_id, i.project_id, i.snapshot->'buyer'->>'name' as customer, i.snapshot->'buyer'->>'gstin' as customer_gstin,
         i.place_of_supply, i.reverse_charge, 1 as sign, i.taxable, i.igst, i.cgst, i.sgst, i.total from public.invoices i where i.status = 'issued'
  union all
  select 'notes', n.id, n.document_type, n.number, n.document_date, n.gstin_id, n.customer_id, i.project_id, n.snapshot->'buyer'->>'name', n.snapshot->'buyer'->>'gstin',
         n.place_of_supply, n.reverse_charge, s.x, s.x * n.taxable, s.x * n.igst, s.x * n.cgst, s.x * n.sgst, s.x * n.total
    from public.credit_debit_notes n join public.invoices i on i.id = n.invoice_id cross join lateral (select case n.document_type when 'credit_note' then -1 else 1 end as x) s where n.status = 'issued';
create view public.purchase_entries with (security_invoker = true) as
  select b.id, b.document_type, b.bill_number, b.bill_date, b.received_on, b.tax_period, b.gstin_id, b.vendor_id, coalesce(b.project_id, a.project_id) as project_id, b.vendor_snapshot->>'name' as vendor, b.vendor_snapshot->>'gstin' as vendor_gstin,
         b.reverse_charge, s.x as sign, s.x * b.taxable as taxable, s.x * b.igst as igst, s.x * b.cgst as cgst, s.x * b.sgst as sgst, s.x * b.total as total, s.x * l.claimed as claimed, s.x * l.blocked as blocked, s.x * l.pending as pending, l.credit_month
    from public.purchase_bills b left join public.purchase_bills a on a.id = b.against_bill_id cross join lateral (select case b.document_type when 'credit_note' then -1 else 1 end as x) s
    cross join lateral (select coalesce(sum(igst + cgst + sgst) filter (where credit in ('eligible', 'reverse_charge')), 0) as claimed, coalesce(sum(igst + cgst + sgst) filter (where credit = 'blocked'), 0) as blocked,
        coalesce(sum(igst + cgst + sgst) filter (where credit = 'pending'), 0) as pending, min(credit_period) as credit_month from public.purchase_bill_lines where document_id = b.id) l
   where b.status = 'approved';

-- What stock cost: bill price with any GST that cannot be claimed.
create view public.stock_purchases with (security_invoker = true) as
  select l.item_id, b.id as bill_id, b.project_id, b.bill_date, l.position, l.quantity, l.taxable + case when l.credit = 'blocked' then l.igst + l.cgst + l.sgst else 0 end as cost
    from public.purchase_bill_lines l join public.purchase_bills b on b.id = l.document_id and b.status = 'approved' and b.document_type = 'bill' join public.items i on i.id = l.item_id and i.track_stock and i.unit = l.unit;

-- First in, first out: what is left was bought last, so the latest bills give its value.
create function app.stock_value(p_on date) returns table (item_id uuid, quantity numeric, from_bills numeric, value numeric, unpriced boolean)
language sql stable set search_path = '' as $$
  with h as (select i.id, i.purchase_price, coalesce(sum(m.quantity) filter (where m.moved_on <= p_on), 0) as q from public.items i left join public.stock_movements m on m.item_id = i.id where i.track_stock group by i.id),
  b as (select p.item_id, p.quantity, p.cost, sum(p.quantity) over (partition by p.item_id order by p.bill_date desc, p.bill_id, p.position rows unbounded preceding) - p.quantity as newer from public.stock_purchases p where p.bill_date <= p_on),
  t as (select h.id, sum(least(b.quantity, h.q - b.newer)) as q, sum(b.cost * least(b.quantity, h.q - b.newer) / b.quantity) as v from h join b on b.item_id = h.id and h.q > b.newer group by h.id)
  select h.id, h.q, coalesce(t.q, 0), round(coalesce(t.v, 0) + greatest(h.q - coalesce(t.q, 0), 0) * h.purchase_price, 2), h.q > coalesce(t.q, 0) and h.purchase_price = 0 from h left join t on t.id = h.id $$;

-- Goods a project used beyond those bought for it came from general stock, at their average purchase price.
create view public.project_stock with (security_invoker = true) as
  with used as (
    select d.project_id, m.item_id, -sum(m.quantity) as q from public.stock_movements m
      join (select id, project_id from public.invoices where project_id is not null union all select id, project_id from public.delivery_challans where project_id is not null
            union all select n.id, i.project_id from public.credit_debit_notes n join public.invoices i on i.id = n.invoice_id where i.project_id is not null) d on d.id = m.document_id group by 1, 2),
  bought as (select project_id, item_id, sum(quantity) as q from public.stock_purchases where project_id is not null group by 1, 2),
  average as (select item_id, sum(cost) / sum(quantity) as price from public.stock_purchases group by 1)
  select u.project_id, u.item_id, u.q as used, coalesce(b.q, 0) as bought, greatest(u.q - coalesce(b.q, 0), 0) as taken, round(greatest(u.q - coalesce(b.q, 0), 0) * coalesce(a.price, i.purchase_price), 2) as cost,
         a.price is null and i.purchase_price = 0 as unpriced
    from used u join public.items i on i.id = u.item_id left join bought b on b.project_id = u.project_id and b.item_id = u.item_id left join average a on a.item_id = u.item_id where u.q <> 0;
create view public.project_figures with (security_invoker = true) as
  select p.id, coalesce(s.sold, 0) as sold, coalesce(b.bought, 0) as bought, coalesce(e.spent, 0) as spent, coalesce(k.cost, 0) as from_stock,
         coalesce(s.sold, 0) - coalesce(b.bought, 0) - coalesce(e.spent, 0) - coalesce(k.cost, 0) as profit
    from public.projects p left join (select project_id, sum(taxable) as sold from public.sales_entries group by 1) s on s.project_id = p.id
    left join (select project_id, sum(taxable + blocked) as bought from public.purchase_entries group by 1) b on b.project_id = p.id
    left join (select project_id, sum(amount) as spent from public.expenses where status = 'recorded' group by 1) e on e.project_id = p.id
    left join (select project_id, sum(cost) as cost from public.project_stock group by 1) k on k.project_id = p.id;
do $$ declare t text; begin
  foreach t in array array['sales_entries', 'purchase_entries', 'stock_purchases', 'project_stock', 'project_figures'] loop
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select on public.%I to app_user', t);
  end loop;
end $$;

-- ------------------------------------------------------- alerts, exports, import
-- One alert each time an item falls to its low level: the key is the entry that took it there.
create function app.send_stock_alerts() returns int language plpgsql volatile security definer set search_path = '' as $$
declare v_sent int;
begin
  insert into public.notifications (user_id, kind, title, body, href, once_key)
  select p.id, 'low_stock', i.name || case when s.q < 0 then ' is below zero in stock' else ' is low in stock' end, trim_scale(s.q) || ' ' || i.unit || ' left. The low level is ' || trim_scale(i.low_stock_level) || '.', '/stock/' || i.id, 'low ' || i.id || ' ' || s.since
    from public.items i cross join lateral (
      select max(x.after) filter (where x.latest) as q, coalesce((array_agg(x.id order by x.n desc) filter (where x.after <= i.low_stock_level and (x.n = 1 or x.after - x.quantity > i.low_stock_level)))[1]::text, 'start') as since
        from (select m.id, m.quantity, sum(m.quantity) over w as after, row_number() over w as n, row_number() over (order by m.created_at desc, m.id desc) = 1 as latest
                from public.stock_movements m where m.item_id = i.id window w as (order by m.created_at, m.id)) x) s
    join public.profiles p on p.is_active and p.role_code in ('founder', 'accountant', 'store')
   where i.is_active and i.track_stock and s.q <= i.low_stock_level and (i.low_stock_level > 0 or s.q < 0)
  on conflict do nothing;
  get diagnostics v_sent = row_count;
  return v_sent;
end $$;

alter table public.export_log drop constraint export_log_kind_check,
  add constraint export_log_kind_check check (kind in ('gstr1_file', 'gstr1_sheet', 'gstr3b_sheet', 'match_sheet', 'ca_pack', 'tally', 'report', 'full_export'));
create or replace function app.record_export(p_kind text, p_detail text, p_filing uuid, p_digest text) returns void language plpgsql volatile security definer set search_path = '' as $$
declare who text := (select full_name from public.profiles where id = app.uid());
begin
  if not (app.has_role('founder', 'accountant', 'ca') or (p_kind = 'report' and app.has_role('sales'))) or (p_kind = 'full_export' and not app.has_role('founder')) then raise exception 'Not allowed' using errcode = '42501'; end if;
  insert into public.export_log (kind, detail) values (p_kind, p_detail);
  if p_kind = 'gstr1_file' then update public.gst_filings set exported_digest = p_digest, exported_at = now() where id = p_filing and status = 'open'; end if;
  if p_kind in ('ca_pack', 'tally', 'full_export') then
    perform app.notify_founders('bulk_export', who || ' downloaded the ' || case p_kind when 'ca_pack' then 'CA pack' when 'tally' then 'Tally file' else 'full copy of all data' end, p_detail, null);
  elsif p_kind = 'report' and not app.has_role('founder') then
    -- One alert a day for each person; every download is in the export log.
    insert into public.notifications (user_id, kind, title, body, href, once_key)
    select id, 'bulk_export', who || ' downloaded reports', 'First today: ' || p_detail || '.', null, 'report ' || app.uid() || ' ' || app.today() from public.profiles where role_code = 'founder' and is_active on conflict do nothing;
  end if;
end $$;

alter table public.import_batches drop constraint import_batches_kind_check, add constraint import_batches_kind_check check (kind in ('customers', 'vendors', 'items', 'stock'));

revoke all on function app.set_project(text, uuid, uuid), app.stock_value(date), app.send_stock_alerts() from public;
grant execute on function app.set_project(text, uuid, uuid), app.stock_value(date), app.send_stock_alerts() to app_user;
grant execute on function app.send_stock_alerts() to app_server;
