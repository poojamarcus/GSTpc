-- E-way bills and e-invoices.
--
-- Numbers here always come from the government portal: typed in, imported, or sent back by a provider.
-- Nothing in this file makes one up. All writing goes through the functions below.

-- ------------------------------------------------------------- legal limits
alter table public.compliance_limits rename column days to value;
alter table public.compliance_limits drop constraint compliance_limits_code_check,
  add constraint compliance_limits_code_check check (code in ('msme_no_agreement', 'msme_longest', 'credit_unpaid', 'eway_km', 'eway_odc_km', 'eway_document_age', 'eway_part_b',
    'eway_extension_max', 'eway_extension_window', 'eway_cancel', 'einvoice_cancel', 'einvoice_report'));
insert into public.compliance_limits (code, value, effective_from, source) values
  ('eway_km', 200, '2021-01-01', 'CGST Rules 2017, rule 138(10), as changed by Notification 94/2020'),
  ('eway_odc_km', 20, '2018-04-01', 'CGST Rules 2017, rule 138(10)'),
  ('eway_part_b', 15, '2018-04-01', 'CGST Rules 2017, rule 138(9), second proviso'),
  ('eway_cancel', 24, '2018-04-01', 'CGST Rules 2017, rule 138(9)'),
  ('eway_extension_window', 8, '2018-04-01', 'After expiry: CGST Rules 2017, rule 138(10). Before expiry: portal practice, not opened at source.'),
  ('eway_document_age', 180, '2025-01-01', 'Portal rule since January 2025. Not opened at source.'),
  ('eway_extension_max', 360, '2025-01-01', 'Portal rule since January 2025. Not opened at source.'),
  ('einvoice_cancel', 24, '2020-10-01', 'Portal rule. Not opened at source.'),
  ('einvoice_report', 30, '2025-04-01', 'Portal rule for turnover of 10 crore or more. Not opened at source.');
create or replace function app.limit_on(p_code text, p_date date) returns int language sql stable set search_path = '' as $$
  select value from public.compliance_limits where code = p_code and p_date between effective_from and coalesce(effective_to, 'infinity') $$;
create or replace function app.set_limit(p_code text, p_days int, p_from date, p_source text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare l public.compliance_limits;
begin
  if not app.has_role('founder') then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into l from public.compliance_limits where code = p_code order by effective_from desc limit 1 for update;
  if l.id is null or p_from <= l.effective_from then raise exception 'Choose a date after the start of the present limit.' using errcode = 'P0001'; end if;
  update public.compliance_limits set effective_to = p_from - 1 where id = l.id;
  insert into public.compliance_limits (code, value, effective_from, source) values (p_code, p_days, p_from, p_source);
end $$;
alter policy r on public.compliance_limits using ((select app.has_role('founder', 'accountant', 'sales', 'store', 'ca')));

-- "ALL" is used between states, and inside every state that has no row of its own.
create table public.state_eway_limits (
  id uuid primary key default gen_random_uuid(),
  state_code text not null check (state_code = 'ALL' or app.is_state(state_code)),
  amount numeric(14,2) not null check (amount > 0),
  effective_from date not null, effective_to date,
  source text not null check (trim(source) <> ''),
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  constraint state_limits_no_overlap exclude using gist (state_code with =, daterange(effective_from, effective_to, '[]') with &&)
);
insert into public.state_eway_limits (state_code, amount, effective_from, source) values ('ALL', 50000, '2018-04-01', 'CGST Rules 2017, rule 138(1)');
create function app.eway_limit(p_from text, p_to text, p_date date) returns numeric language sql stable set search_path = '' as $$
  select amount from public.state_eway_limits where p_date between effective_from and coalesce(effective_to, 'infinity')
     and state_code in ('ALL', case when p_from = p_to then p_from end) order by state_code = 'ALL' limit 1 $$;
create function app.set_state_limit(p_state text, p_amount numeric, p_from date, p_source text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare l public.state_eway_limits;
begin
  if not app.has_role('founder') then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into l from public.state_eway_limits where state_code = p_state order by effective_from desc limit 1 for update;
  if p_from <= l.effective_from then raise exception 'Choose a date after the start of the present limit.' using errcode = 'P0001'; end if;
  update public.state_eway_limits set effective_to = p_from - 1 where id = l.id;
  insert into public.state_eway_limits (state_code, amount, effective_from, source) values (p_state, p_amount, p_from, p_source);
end $$;

insert into public.settings (key, value, description) values
  ('eway_ship_to_and_closure', 'false', 'E-way bill changes that GSTN put on hold in July 2026: ship-to GSTIN in the portal file, and closing an e-way bill');

-- Has a row only on a developer's computer, from supabase/seed.sql. Test numbers are refused without it.
create table app.environment (name text primary key check (name = 'development'));
alter table app.environment enable row level security;
revoke all on app.environment from public, anon, authenticated, service_role;

-- -------------------------------------------------------------- e-way bills
create table public.eway_bills (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid references public.invoices (id),
  challan_id uuid references public.delivery_challans (id),
  status text not null default 'prepared' check (status in ('prepared', 'active', 'cancelled', 'closed', 'not_needed')),
  value numeric(14,2) not null, -- goods and their tax, the figure compared with the limit
  -- transport
  mode text check (mode in ('road', 'rail', 'air', 'ship')),
  vehicle_type text not null default 'regular' check (vehicle_type in ('regular', 'odc')),
  vehicle_number text not null default '' check (vehicle_number ~ '^([A-Z0-9]{4,15})?$'),
  transporter_id text not null default '' check (transporter_id ~ '^([0-9]{2}[A-Z0-9]{13})?$'),
  transporter_name text not null default '',
  transport_document text not null default '' check (length(transport_document) <= 15), transport_document_date date,
  distance_km int check (distance_km between 1 and 4000),
  from_pincode text check (from_pincode ~ '^[1-9][0-9]{5}$'), to_pincode text check (to_pincode ~ '^[1-9][0-9]{5}$'),
  ship_to_gstin text not null default '',
  purpose_note text not null default '',
  -- from the portal
  number text, generated_at timestamptz, valid_until timestamptz,
  source text check (source in ('typed', 'imported', 'provider', 'test')), is_test boolean not null default false,
  ended_at timestamptz, reason text,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  check (num_nonnulls(invoice_id, challan_id) = 1),
  check ((status in ('prepared', 'not_needed')) = (number is null)),
  check ((number is null) = (generated_at is null) and (number is null) = (source is null)),
  -- A test number can never look like a real one.
  constraint eway_number_form check (case when is_test then number like 'TEST-%' and source = 'test' else number ~ '^[0-9]{12}$' and source <> 'test' end),
  constraint eway_transport check (status = 'not_needed' or (distance_km is not null and from_pincode is not null and to_pincode is not null and case mode
    when 'road' then vehicle_number <> '' when 'ship' then vehicle_number <> '' and transport_document <> ''
    when 'rail' then transport_document <> '' when 'air' then transport_document <> '' else transporter_id <> '' end)),
  check (transport_document <> '' or transport_document_date is null),
  check ((status in ('cancelled', 'not_needed')) = (reason is not null)),
  check (valid_until > generated_at)
);
create unique index eway_number on public.eway_bills (number) where number is not null;
create unique index one_eway_per_invoice on public.eway_bills (invoice_id) where status <> 'cancelled';
create unique index one_eway_per_challan on public.eway_bills (challan_id) where status <> 'cancelled';

create table public.eway_events (
  id uuid primary key default gen_random_uuid(),
  eway_bill_id uuid not null references public.eway_bills (id),
  kind text not null check (kind in ('vehicle', 'extension')),
  happened_at timestamptz not null,
  mode text, vehicle_number text not null default '', transport_document text not null default '',
  place text not null default '', state_code text, pincode text, remaining_km int,
  reason text not null, note text not null default '',
  valid_until timestamptz,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid
);
create index on public.eway_events (eway_bill_id);

-- --------------------------------------------------------------- e-invoices
create table public.einvoice_records (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid unique references public.invoices (id), -- a number can be registered once only, even after cancelling
  note_id uuid unique references public.credit_debit_notes (id),
  status text not null default 'active' check (status in ('active', 'cancelled')),
  irn text not null, ack_number text not null, ack_at timestamptz not null,
  signed_qr text not null, -- exactly as received
  source text not null check (source in ('typed', 'imported', 'provider', 'test')), is_test boolean not null default false,
  cancelled_at timestamptz, cancel_reason text,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  check (num_nonnulls(invoice_id, note_id) = 1),
  check ((status = 'cancelled') = (cancel_reason is not null)),
  constraint irn_form check (case when is_test then irn like 'TEST-%' and ack_number like 'TEST-%' and signed_qr = 'TEST - NOT VALID' and source = 'test'
    else irn ~ '^[0-9a-f]{64}$' and ack_number ~ '^[0-9]{6,20}$' and source <> 'test' end)
);
create unique index einvoice_irn on public.einvoice_records (irn);

-- Sending happens outside the app; this is the person's own note that it was done.
create table public.document_sends (
  id uuid primary key default gen_random_uuid(),
  document_type text not null references public.document_types (code), document_id uuid not null,
  sent_on date not null, how text not null check (how in ('email', 'whatsapp', 'print', 'other')),
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid
);
create index on public.document_sends (document_id);

-- What was asked of a provider and what came back, with secrets already removed by the server.
create table public.gov_request_log (
  id uuid primary key default gen_random_uuid(), -- also sent to the provider as the request id
  provider text not null, action text not null,
  subject_id uuid not null, -- e-way bill, invoice or note
  status text not null default 'started' check (status in ('started', 'done', 'failed')),
  request jsonb not null, response jsonb, http_status int, attempts int not null default 0, error text, finished_at timestamptz,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid
);
create unique index one_request_at_a_time on public.gov_request_log (subject_id, action) where status = 'started';
create index on public.gov_request_log (created_at desc);

-- ------------------------------------------------------------------ guards
create function app.guard_portal_record() returns trigger language plpgsql set search_path = '' as $$
declare fixed text[] := case tg_table_name when 'eway_bills' then '{invoice_id,challan_id,number,generated_at,source,is_test,value,distance_km}'::text[]
  else '{invoice_id,note_id,irn,ack_number,ack_at,signed_qr,source,is_test}'::text[] end; k text;
begin
  if tg_op = 'DELETE' then
    if to_jsonb(old)->>'status' not in ('prepared', 'not_needed') then raise exception 'A record from the portal cannot be deleted.' using errcode = 'P0001'; end if;
    return old;
  end if;
  if old.status in ('cancelled', 'closed') then raise exception 'This has been cancelled or closed and cannot be changed.' using errcode = 'P0001'; end if;
  if old.status = 'active' then
    foreach k in array fixed loop
      if to_jsonb(new)->k is distinct from to_jsonb(old)->k then raise exception 'What the portal issued cannot be changed.' using errcode = 'P0001'; end if;
    end loop;
  end if;
  return new;
end $$;
create function app.guard_request_log() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' or old.status <> 'started' then raise exception 'The request log cannot be changed.' using errcode = 'P0001'; end if;
  return new;
end $$;

do $$ declare t text; everyone text[] := '{founder,accountant,sales,store,ca}'; begin
  foreach t in array array['state_eway_limits', 'eway_bills', 'eway_events', 'einvoice_records', 'document_sends'] loop
    perform app.protect_table(('public.' || t)::regclass);
  end loop;
  perform app.protect_table('public.gov_request_log', false);
  foreach t in array array['eway_bills', 'einvoice_records'] loop
    execute format('create trigger guard_portal_record before update or delete on public.%I for each row execute function app.guard_portal_record()', t);
  end loop;
  foreach t in array array['eway_events', 'document_sends'] loop
    execute format('create trigger guard_ledger before update or delete on public.%I for each row execute function app.guard_ledger()', t);
  end loop;
  perform app.allow('state_eway_limits', everyone, '{}');
  perform app.allow('eway_bills', everyone, '{}');
  perform app.allow('eway_events', everyone, '{}');
  perform app.allow('einvoice_records', '{founder,accountant,sales,ca}', '{}');
  perform app.allow('document_sends', '{founder,accountant,sales,ca}', '{}');
  perform app.allow('gov_request_log', '{founder,accountant}', '{}');
end $$;
create trigger guard_request_log before update or delete on public.gov_request_log for each row execute function app.guard_request_log();

-- ------------------------------------------------------- which goods need one
-- Rule 138(1), Explanation 2: goods with the tax charged, leaving out exempt goods on a mixed document. Services are not goods.
create function app.consignment_value(p_table text, p_id uuid) returns numeric language plpgsql stable set search_path = '' as $$
declare v numeric;
begin
  execute format('with g as (select c.is_exempt, (p->>''taxable'')::numeric + case when d.reverse_charge then 0 else (p->>''cgst'')::numeric + (p->>''sgst'')::numeric + (p->>''igst'')::numeric end as v
      from public.%I l join public.%I d on d.id = l.document_id join public.tax_categories c on c.id = l.tax_category_id, jsonb_array_elements(l.parts) p
      where l.document_id = $1 and p->>''nature'' = ''goods'')
    select coalesce(sum(v) filter (where not is_exempt), sum(v), 0) from g', case p_table when 'invoices' then 'invoice_lines' when 'delivery_challans' then 'delivery_challan_lines' end, p_table) into v using p_id;
  return v;
end $$;
-- Every issued document whose goods move on it. An invoice made from a challan is left out, because the challan went with the goods.
-- security_invoker: the reader's own access rules apply, so the store sees challans only.
create view public.eway_movements with (security_invoker = true) as
  select x.*, app.eway_limit(x.from_state, x.to_state, x.document_date) as limit_amount,
         x.value > app.eway_limit(x.from_state, x.to_state, x.document_date) or (x.purpose = 'job_work' and x.from_state <> x.to_state) as required,
         e.id as eway_id, e.status as eway_status
    from (select d.*, snapshot->'buyer'->>'name' as customer, snapshot->'seller'->>'state_code' as from_state, coalesce(snapshot->'shipping'->>'state_code', snapshot->'billing'->>'state_code') as to_state,
                 app.consignment_value(d.source, d.id) as value
            from (select 'invoices' as source, id, document_type, number, document_date, gstin_id, snapshot, 'supply' as purpose from public.invoices where status = 'issued' and challan_id is null
                  union all select 'delivery_challans', id, document_type, number, document_date, gstin_id, snapshot, purpose from public.delivery_challans where status = 'issued') d) x
    left join public.eway_bills e on x.id in (e.invoice_id, e.challan_id) and e.status <> 'cancelled'
   where x.value > 0;
revoke all on public.eway_movements from public, anon, authenticated, service_role;
grant select on public.eway_movements to app_user;

-- ---------------------------------------------------------- e-way functions
-- The store sends goods on challans; invoices belong to the office.
create function app.check_eway_role(p_invoice uuid) returns void language plpgsql stable set search_path = '' as $$
begin
  if not (app.has_role('founder', 'accountant') or (p_invoice is null and app.has_role('store'))) then raise exception 'Not allowed' using errcode = '42501'; end if;
end $$;
create function app.lock_eway(p_id uuid, p_status text) returns public.eway_bills language plpgsql volatile security definer set search_path = '' as $$
declare e public.eway_bills;
begin
  select * into e from public.eway_bills where id = p_id for update;
  perform app.check_eway_role(e.invoice_id);
  if e.id is null then raise exception 'This e-way bill was not found.' using errcode = 'P0001'; end if;
  if e.status <> p_status then raise exception 'This e-way bill has changed. Refresh the page.' using errcode = 'P0001'; end if;
  return e;
end $$;

-- Checks a document and returns it. Used before preparing and before recording.
create function app.eway_document(p_table text, p_id uuid) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare d jsonb; v_age int := app.limit_on('eway_document_age', app.today());
begin
  perform app.check_eway_role(case when p_table = 'invoices' then p_id end);
  if p_table not in ('invoices', 'delivery_challans') then raise exception 'Not allowed' using errcode = '42501'; end if;
  execute format('select to_jsonb(d) from public.%I d where id = $1 for update', p_table) into d using p_id;
  if d is null or d->>'status' <> 'issued' then raise exception 'Only an issued invoice or challan can have an e-way bill.' using errcode = 'P0001'; end if;
  if d->>'challan_id' is not null then raise exception 'These goods left on a delivery challan. Make the e-way bill from the challan.' using errcode = 'P0001'; end if;
  if app.consignment_value(p_table, p_id) <= 0 then raise exception 'This document has no goods, so it needs no e-way bill.' using errcode = 'P0001'; end if;
  return d;
end $$;

create function app.prepare_eway(p_table text, p_document uuid, p jsonb) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare d jsonb := app.eway_document(p_table, p_document); v_id uuid; v_status text; v_age int := app.limit_on('eway_document_age', app.today());
begin
  if app.today() > (d->>'document_date')::date + v_age then
    raise exception 'This document is more than % days old, so the portal will not accept an e-way bill for it.', v_age using errcode = 'P0001'; end if;
  if (p->>'transport_document_date')::date < (d->>'document_date')::date then raise exception 'The transport document cannot be dated before the invoice or challan.' using errcode = 'P0001'; end if;
  if p_table = 'delivery_challans' and d->>'purpose' = 'other' and length(trim(p->>'purpose_note')) < 3 then
    raise exception 'Write why the goods are moving. The portal asks for it.' using errcode = 'P0001'; end if;
  select id, status into v_id, v_status from public.eway_bills where p_document in (invoice_id, challan_id) and status <> 'cancelled' for update;
  if v_status in ('active', 'closed') then raise exception 'This document already has an e-way bill.' using errcode = 'P0001'; end if;
  delete from public.eway_bills where id = v_id;
  insert into public.eway_bills (id, invoice_id, challan_id, value, mode, vehicle_type, vehicle_number, transporter_id, transporter_name, transport_document, transport_document_date,
      distance_km, from_pincode, to_pincode, ship_to_gstin, purpose_note)
  values (coalesce(v_id, gen_random_uuid()), case p_table when 'invoices' then p_document end, case p_table when 'delivery_challans' then p_document end, app.consignment_value(p_table, p_document),
      nullif(p->>'mode', ''), p->>'vehicle_type', p->>'vehicle_number', p->>'transporter_id', p->>'transporter_name', p->>'transport_document', (p->>'transport_document_date')::date,
      (p->>'distance_km')::int, p->>'from_pincode', p->>'to_pincode', p->>'ship_to_gstin', p->>'purpose_note')
  returning id into v_id;
  return v_id;
end $$;

-- For goods that need none, such as goods carried by hand for a short distance. The reason stays in the record.
create function app.skip_eway(p_table text, p_document uuid, p_reason text) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  perform app.eway_document(p_table, p_document);
  if length(trim(p_reason)) < 5 then raise exception 'Write a short reason.' using errcode = 'P0001'; end if;
  delete from public.eway_bills where p_document in (invoice_id, challan_id) and status = 'prepared';
  insert into public.eway_bills (invoice_id, challan_id, status, value, reason)
  values (case p_table when 'invoices' then p_document end, case p_table when 'delivery_challans' then p_document end, 'not_needed', app.consignment_value(p_table, p_document), trim(p_reason));
end $$;
create function app.discard_eway(p_id uuid) returns void language plpgsql volatile security definer set search_path = '' as $$
declare e public.eway_bills;
begin
  select * into e from public.eway_bills where id = p_id for update;
  perform app.check_eway_role(e.invoice_id);
  delete from public.eway_bills where id = p_id; -- the guard refuses anything the portal issued
end $$;

create function app.refuse_test(p_source text) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if p_source = 'test' and not exists (select from app.environment where name = 'development') then
    raise exception 'Test numbers are not accepted here.' using errcode = 'P0001'; end if;
end $$;

create function app.record_eway(p_id uuid, p_number text, p_generated timestamptz, p_valid timestamptz, p_source text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare e public.eway_bills := app.lock_eway(p_id, 'prepared'); d jsonb; v_age int; v_day date := (p_generated at time zone 'Asia/Kolkata')::date;
begin
  perform app.refuse_test(p_source);
  d := app.eway_document(case when e.invoice_id is null then 'delivery_challans' else 'invoices' end, coalesce(e.invoice_id, e.challan_id));
  v_age := app.limit_on('eway_document_age', v_day);
  if p_generated > now() + interval '5 minutes' then raise exception 'The time it was made cannot be in the future.' using errcode = 'P0001'; end if;
  if v_day < (d->>'document_date')::date then raise exception 'The e-way bill cannot be older than its document, dated %.', to_char((d->>'document_date')::date, 'DD-MM-YYYY') using errcode = 'P0001'; end if;
  if v_day > (d->>'document_date')::date + v_age then raise exception 'The portal does not accept documents older than % days.', v_age using errcode = 'P0001'; end if;
  if e.mode is not null and p_valid is null then raise exception 'Enter until when it is valid, as shown on the portal.' using errcode = 'P0001'; end if;
  if p_valid <= p_generated or p_valid > p_generated + make_interval(days => app.limit_on('eway_extension_max', app.today())) then
    raise exception 'Check the date until which it is valid.' using errcode = 'P0001'; end if;
  update public.eway_bills set status = 'active', number = p_number, generated_at = p_generated, valid_until = p_valid, source = p_source, is_test = p_source = 'test' where id = p_id;
end $$;

create function app.change_eway_vehicle(p_id uuid, p jsonb, p_at timestamptz, p_valid timestamptz) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare e public.eway_bills := app.lock_eway(p_id, 'active'); v_first boolean := e.valid_until is null; v_days int := app.limit_on('eway_part_b', app.today());
begin
  if p_at > now() + interval '5 minutes' or p_at < e.generated_at then raise exception 'Check when the vehicle was changed.' using errcode = 'P0001'; end if;
  if v_first and p_at > e.generated_at + make_interval(days => v_days) then raise exception 'The first vehicle must be added within % days. Cancel this and make a new e-way bill.', v_days using errcode = 'P0001'; end if;
  if e.valid_until < p_at then raise exception 'This e-way bill had expired by then. Extend it first.' using errcode = 'P0001'; end if;
  if v_first and (p_valid is null or p_valid <= p_at or p_valid > e.generated_at + make_interval(days => app.limit_on('eway_extension_max', app.today()))) then
    raise exception 'Enter until when it is valid, as shown on the portal.' using errcode = 'P0001'; end if;
  update public.eway_bills set mode = p->>'mode', vehicle_number = p->>'vehicle_number', transport_document = p->>'transport_document', transport_document_date = (p->>'transport_document_date')::date,
    valid_until = coalesce(valid_until, p_valid) where id = p_id;
  insert into public.eway_events (eway_bill_id, kind, happened_at, mode, vehicle_number, transport_document, place, state_code, reason, note, valid_until)
  values (p_id, 'vehicle', p_at, p->>'mode', p->>'vehicle_number', p->>'transport_document', p->>'place', p->>'state_code', p->>'reason', p->>'note', coalesce(e.valid_until, p_valid));
end $$;

create function app.extend_eway(p_id uuid, p jsonb, p_at timestamptz, p_valid timestamptz) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare e public.eway_bills := app.lock_eway(p_id, 'active'); v_hours int := app.limit_on('eway_extension_window', app.today()); v_max int := app.limit_on('eway_extension_max', app.today());
begin
  if e.valid_until is null then raise exception 'Add the vehicle first. Validity starts then.' using errcode = 'P0001'; end if;
  if p_at > now() + interval '5 minutes' then raise exception 'The time of the extension cannot be in the future.' using errcode = 'P0001'; end if;
  if p_at not between e.valid_until - make_interval(hours => v_hours) and e.valid_until + make_interval(hours => v_hours) then
    raise exception 'It can be extended only from % hours before it expires to % hours after.', v_hours, v_hours using errcode = 'P0001'; end if;
  if p_valid is null or p_valid <= e.valid_until then raise exception 'The new date must be later than the present one.' using errcode = 'P0001'; end if;
  if p_valid > e.generated_at + make_interval(days => v_max) then raise exception 'An e-way bill cannot be extended beyond % days from when it was made.', v_max using errcode = 'P0001'; end if;
  if (p->>'remaining_km')::int > e.distance_km then raise exception 'The distance left cannot be more than the whole distance, % km.', e.distance_km using errcode = 'P0001'; end if;
  update public.eway_bills set valid_until = p_valid, mode = p->>'mode', vehicle_number = p->>'vehicle_number', transport_document = p->>'transport_document' where id = p_id;
  insert into public.eway_events (eway_bill_id, kind, happened_at, mode, vehicle_number, transport_document, place, state_code, pincode, remaining_km, reason, note, valid_until)
  values (p_id, 'extension', p_at, p->>'mode', p->>'vehicle_number', p->>'transport_document', p->>'place', p->>'state_code', p->>'pincode', (p->>'remaining_km')::int, p->>'reason', p->>'note', p_valid);
end $$;

create function app.cancel_eway(p_id uuid, p_reason text, p_at timestamptz) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare e public.eway_bills := app.lock_eway(p_id, 'active'); v_hours int := app.limit_on('eway_cancel', app.today());
begin
  if p_at > now() + interval '5 minutes' or p_at < e.generated_at then raise exception 'Check when it was cancelled.' using errcode = 'P0001'; end if;
  if p_at > e.generated_at + make_interval(hours => v_hours) then raise exception 'An e-way bill can be cancelled only within % hours of being made.', v_hours using errcode = 'P0001'; end if;
  update public.eway_bills set status = 'cancelled', ended_at = p_at, reason = p_reason where id = p_id;
  perform app.notify_founders('eway_cancelled', 'E-way bill ' || e.number || ' was cancelled', p_reason, '/eway-bills/' || p_id);
end $$;
create function app.close_eway(p_id uuid, p_at timestamptz) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare e public.eway_bills := app.lock_eway(p_id, 'active');
begin
  if (select value from public.settings where key = 'eway_ship_to_and_closure') is distinct from 'true'::jsonb then raise exception 'Closing an e-way bill is not in force yet.' using errcode = 'P0001'; end if;
  if p_at > now() + interval '5 minutes' or p_at < e.generated_at then raise exception 'Check when it was closed.' using errcode = 'P0001'; end if;
  update public.eway_bills set status = 'closed', ended_at = p_at where id = p_id;
end $$;

-- ------------------------------------------------------ e-invoice functions
create function app.irn_applies(p_type text, p_snapshot jsonb) returns boolean language sql stable security definer set search_path = '' as $$
  select (select turnover_band from public.company) is distinct from 'upto_5cr' and p_type in ('tax_invoice', 'credit_note', 'debit_note')
     and (p_snapshot->'buyer'->>'gstin' is not null or p_snapshot->'buyer'->>'registration' = 'overseas') $$;
-- What the signed QR says. It is read, never written, and shows whether it belongs to this document.
create function app.read_signed_qr(p text) returns jsonb language plpgsql immutable set search_path = '' as $$
declare b text := translate(split_part(p, '.', 2), '-_', '+/'); j jsonb;
begin
  if p !~ '^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' then return null; end if;
  j := convert_from(decode(rpad(b, (length(b) + 3) / 4 * 4, '='), 'base64'), 'UTF8')::jsonb;
  return case jsonb_typeof(j->'data') when 'string' then (j->>'data')::jsonb else j->'data' end;
exception when others then return null;
end $$;

create function app.record_einvoice(p_type text, p_id uuid, p_irn text, p_ack text, p_at timestamptz, p_qr text, p_source text) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare t text := app.document_table(p_type); d jsonb; q jsonb; v_id uuid;
begin
  if not app.has_role('founder', 'accountant') or t is null or t not in ('invoices', 'credit_debit_notes') then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform app.refuse_test(p_source);
  execute format('select to_jsonb(d) from public.%I d where id = $1 and document_type = $2 for update', t) into d using p_id, p_type;
  if d is null or d->>'status' <> 'issued' then raise exception 'Only an issued document can have an IRN.' using errcode = 'P0001'; end if;
  if not app.irn_applies(p_type, d->'snapshot') then raise exception 'E-invoicing does not apply to this document under your present settings.' using errcode = 'P0001'; end if;
  if exists (select from public.einvoice_records where p_id in (invoice_id, note_id)) then raise exception 'This document already has an IRN. A number can be registered only once.' using errcode = 'P0001'; end if;
  if p_at > now() + interval '5 minutes' or (p_at at time zone 'Asia/Kolkata')::date < (d->>'document_date')::date then raise exception 'Check the acknowledgement date.' using errcode = 'P0001'; end if;
  if p_source <> 'test' then
    q := app.read_signed_qr(p_qr);
    if q is null then raise exception 'This is not the signed QR text from the portal. Copy all of it, or import the portal''s file.' using errcode = 'P0001'; end if;
    if lower(q->>'Irn') is distinct from p_irn then raise exception 'The signed QR belongs to a different IRN.' using errcode = 'P0001'; end if;
    if upper(q->>'DocNo') is distinct from upper(d->>'number') or q->>'SellerGstin' is distinct from d->'snapshot'->'seller'->>'gstin' then
      raise exception 'The signed QR is for document % of %, not for %.', q->>'DocNo', q->>'SellerGstin', d->>'number' using errcode = 'P0001'; end if;
    if (q->>'TotInvVal')::numeric is distinct from (d->>'total')::numeric then
      raise exception 'The portal registered Rs %, but this document is for Rs %.', q->>'TotInvVal', d->>'total' using errcode = 'P0001'; end if;
  end if;
  insert into public.einvoice_records (invoice_id, note_id, irn, ack_number, ack_at, signed_qr, source, is_test)
  values (case t when 'invoices' then p_id end, case t when 'credit_debit_notes' then p_id end, p_irn, p_ack, p_at, p_qr, p_source, p_source = 'test') returning id into v_id;
  return v_id;
end $$;

create function app.cancel_einvoice(p_id uuid, p_reason text, p_at timestamptz) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare r public.einvoice_records; v_hours int := app.limit_on('einvoice_cancel', app.today());
begin
  if not app.has_role('founder', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into r from public.einvoice_records where id = p_id for update;
  if r.status is distinct from 'active' then raise exception 'This IRN is not in force.' using errcode = 'P0001'; end if;
  if exists (select from public.eway_bills where invoice_id = r.invoice_id and status = 'active') then raise exception 'Cancel the e-way bill first.' using errcode = 'P0001'; end if;
  if p_at > now() + interval '5 minutes' or p_at < r.ack_at then raise exception 'Check when it was cancelled.' using errcode = 'P0001'; end if;
  if p_at > r.ack_at + make_interval(hours => v_hours) then raise exception 'An IRN can be cancelled only within % hours. Issue a credit note instead.', v_hours using errcode = 'P0001'; end if;
  update public.einvoice_records set status = 'cancelled', cancelled_at = p_at, cancel_reason = p_reason where id = p_id;
  perform app.notify_founders('irn_cancelled', 'An IRN was cancelled. Cancel the document in the app too', p_reason, case when r.invoice_id is null then '/notes/' || r.note_id else '/invoices/' || r.invoice_id end);
end $$;

create function app.mark_sent(p_type text, p_id uuid, p_how text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare t text := app.document_table(p_type); d jsonb;
begin
  if t is null or t not in ('invoices', 'credit_debit_notes') or not app.has_role(variadic app.document_writers(t)) then raise exception 'Not allowed' using errcode = '42501'; end if;
  execute format('select to_jsonb(d) from public.%I d where id = $1 and document_type = $2 for share', t) into d using p_id, p_type;
  if d is null or d->>'status' <> 'issued' then raise exception 'Only an issued document can be marked as sent.' using errcode = 'P0001'; end if;
  if app.irn_applies(p_type, d->'snapshot') and not exists (select from public.einvoice_records where p_id in (invoice_id, note_id) and status = 'active') then
    raise exception 'E-invoicing applies, so this is not a valid invoice without an IRN. Register it on the portal before sending it.' using errcode = 'P0001'; end if;
  insert into public.document_sends (document_type, document_id, sent_on, how) values (p_type, p_id, app.today(), p_how);
end $$;

-- The portal must be told before a document is cancelled here.
create function app.guard_cancel_portal() returns trigger language plpgsql security definer set search_path = '' as $$
declare e record;
begin
  if old.status = 'issued' and new.status = 'cancelled' then
    if exists (select from public.einvoice_records where new.id in (invoice_id, note_id) and status = 'active') then
      raise exception 'This has an IRN. Cancel the IRN on the portal first and record that here. After 24 hours, issue a credit note instead.' using errcode = 'P0001'; end if;
    select number, generated_at into e from public.eway_bills where new.id in (invoice_id, challan_id) and status = 'active';
    -- Goods that went out on a challan may come back later, when the e-way bill can no longer be cancelled.
    if found and (tg_table_name = 'invoices' or now() < e.generated_at + make_interval(hours => app.limit_on('eway_cancel', app.today()))) then
      raise exception 'E-way bill % is in force for this. Cancel it on the portal first and record that here.%', e.number,
        case tg_table_name when 'invoices' then ' If it is too late for that, issue a credit note instead.' else '' end using errcode = 'P0001'; end if;
    delete from public.eway_bills where new.id in (invoice_id, challan_id) and status in ('prepared', 'not_needed');
  end if;
  return new;
end $$;
create trigger guard_cancel_portal before update on public.invoices for each row execute function app.guard_cancel_portal();
create trigger guard_cancel_portal before update on public.delivery_challans for each row execute function app.guard_cancel_portal();
create trigger guard_cancel_portal before update on public.credit_debit_notes for each row execute function app.guard_cancel_portal();

-- ------------------------------------------------------------- request log
create function app.start_gov_request(p_provider text, p_action text, p_subject uuid, p_request jsonb) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not app.has_role('founder', 'accountant', 'store') then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.gov_request_log set status = 'failed', error = 'No answer was recorded.', finished_at = now()
   where subject_id = p_subject and action = p_action and status = 'started' and created_at < now() - interval '5 minutes';
  insert into public.gov_request_log (provider, action, subject_id, request) values (p_provider, p_action, p_subject, p_request)
    on conflict (subject_id, action) where status = 'started' do nothing returning id into v_id;
  if v_id is null then raise exception 'This is already being sent. Wait a minute, then refresh the page.' using errcode = 'P0001'; end if;
  return v_id;
end $$;
create function app.finish_gov_request(p_id uuid, p_ok boolean, p_http int, p_attempts int, p_response jsonb, p_error text) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.gov_request_log set status = case when p_ok then 'done' else 'failed' end, http_status = p_http, attempts = p_attempts, response = p_response, error = p_error, finished_at = now()
   where id = p_id and created_by = app.uid();
  if not found then raise exception 'Not allowed' using errcode = '42501'; end if;
end $$;

grant execute on function app.irn_applies(text, jsonb), app.eway_limit(text, text, date), app.consignment_value(text, uuid), app.set_state_limit(text, numeric, date, text), app.prepare_eway(text, uuid, jsonb), app.skip_eway(text, uuid, text),
  app.discard_eway(uuid), app.record_eway(uuid, text, timestamptz, timestamptz, text), app.change_eway_vehicle(uuid, jsonb, timestamptz, timestamptz), app.extend_eway(uuid, jsonb, timestamptz, timestamptz),
  app.cancel_eway(uuid, text, timestamptz), app.close_eway(uuid, timestamptz), app.record_einvoice(text, uuid, text, text, timestamptz, text, text), app.cancel_einvoice(uuid, text, timestamptz),
  app.mark_sent(text, uuid, text), app.start_gov_request(text, text, uuid, jsonb), app.finish_gov_request(uuid, boolean, int, int, jsonb, text) to app_user;
