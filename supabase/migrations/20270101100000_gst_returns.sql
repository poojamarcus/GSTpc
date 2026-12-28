-- GST centre: returns to file, the lock on filed periods, GSTR-2B, IMS, reminders.
--
-- The app prepares and tracks. Filing happens on the GST portal, and its reference number is typed in here.

-- ------------------------------------------------------- limits and due dates
alter table public.compliance_limits drop constraint compliance_limits_days_check, drop constraint compliance_limits_code_check,
  add constraint compliance_limits_value_check check (value between 1 and 100000000),
  add constraint compliance_limits_code_check check (code in ('msme_no_agreement', 'msme_longest', 'credit_unpaid', 'eway_km', 'eway_odc_km', 'eway_document_age', 'eway_part_b',
    'eway_extension_max', 'eway_extension_window', 'eway_cancel', 'einvoice_cancel', 'einvoice_report',
    'due_gstr1_monthly', 'due_gstr1_quarterly', 'due_iff', 'due_3b_monthly', 'due_3b_group1', 'due_3b_group2', 'due_pmt06', 'due_annual_month',
    'b2c_large', 'iff_monthly_cap', 'filing_years', 'credit_claim_months', 'match_tolerance'));
insert into public.compliance_limits (code, value, effective_from, effective_to, source) values
  ('due_gstr1_monthly', 11, '2021-01-01', null, 'GST portal help, FAQs on Form GSTR-1, question 10 (opened 28-12-2026)'),
  ('due_gstr1_quarterly', 13, '2021-01-01', null, 'GST portal help, FAQs on Form GSTR-1, question 10 (opened 28-12-2026)'),
  ('due_iff', 13, '2021-01-01', null, 'CGST Rules 2017, rule 59(2)'),
  ('due_3b_monthly', 20, '2021-01-01', null, 'CGST Rules 2017, rule 61(1)(i)'),
  ('due_3b_group1', 22, '2021-01-01', null, 'CGST Rules 2017, rule 61(1)(ii), first row of the table'),
  ('due_3b_group2', 24, '2021-01-01', null, 'CGST Rules 2017, rule 61(1)(ii), second row of the table'),
  ('due_pmt06', 25, '2021-01-01', null, 'CGST Rules 2017, rule 61(3)'),
  ('due_annual_month', 12, '2021-01-01', null, 'CGST Rules 2017, rule 80: 31 December after the year. Not opened at source.'),
  ('b2c_large', 250000, '2017-07-01', '2024-07-31', 'CGST Rules 2017, rule 59(4)'),
  ('b2c_large', 100000, '2024-08-01', null, 'GST portal manual, Form GSTR-1, table 5 (opened 28-12-2026)'),
  ('iff_monthly_cap', 5000000, '2021-01-01', null, 'CGST Rules 2017, rule 59(2)'),
  ('filing_years', 3, '2021-01-01', null, 'CGST Act 2017, sections 37(5), 39(11), 44(2). Not opened at source.'),
  ('credit_claim_months', 8, '2021-01-01', null, 'CGST Act 2017, section 16(4): 30 November after the year. Not opened at source.'),
  ('match_tolerance', 1, '2017-07-01', null, 'Our own choice: vendors'' programs round differently');
insert into public.settings (key, value, description) values
  ('gstr3b_group1_states', '["22","23","24","25","26","27","29","30","31","32","33","34","35","36","37"]', 'States in the first row of the table in rule 61(1)(ii), whose quarterly GSTR-3B is due earlier'),
  ('credit_only_in_2b', 'false', 'Count input credit in the GSTR-3B sheet only when the bill is in GSTR-2B');

-- ------------------------------------------------------------------ filings
alter table public.gstin_registrations add column track_from date;
update public.gstin_registrations set track_from = date_trunc('month', created_at at time zone 'Asia/Kolkata')::date;
alter table public.gstin_registrations alter column track_from set not null, alter column track_from set default date_trunc('month', now() at time zone 'Asia/Kolkata')::date,
  add check (track_from = date_trunc('month', track_from)::date and track_from >= '2021-01-01');

create table public.gst_filings (
  id uuid primary key default gen_random_uuid(),
  gstin_id uuid not null references public.gstin_registrations (id),
  return_type text not null check (return_type in ('gstr1', 'iff', 'gstr3b', 'pmt06', 'gstr9', 'gstr9c')),
  frequency text not null check (frequency in ('monthly', 'quarterly', 'annual')),
  period_start date not null, period_end date not null,
  due_date date not null, due_note text not null default '', -- filled when the government extended this one
  status text not null default 'open' check (status in ('open', 'filed', 'not_needed')),
  reference text, filed_on date, challan_amount numeric(14,2) check (challan_amount >= 0), note text not null default '',
  responsible_id uuid references public.profiles (id),
  exported_digest text, exported_at timestamptz, -- what the last downloaded portal file contained
  snapshot jsonb, -- the figures as filed
  filed_at timestamptz, filed_by uuid,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  check (period_end > period_start),
  check ((status = 'filed') = (reference is not null) and (status = 'filed') = (filed_on is not null)),
  check (status <> 'not_needed' or note <> ''),
  unique (gstin_id, return_type, period_start)
);
create index on public.gst_filings (status, due_date);
alter table public.attachments add column filing_id uuid references public.gst_filings (id);
do $$ declare c text; begin
  select conname into c from pg_constraint where conrelid = 'public.attachments'::regclass and pg_get_constraintdef(oid) like '%num_nonnulls%';
  execute format('alter table public.attachments drop constraint %I', c);
end $$;
alter table public.attachments add constraint attachments_one_owner check (num_nonnulls(bill_id, expense_id, filing_id) <= 1);
create index on public.attachments (filing_id);
create or replace function app.guard_attachment() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.expense_id is not null or old.filing_id is not null or exists (select from public.purchase_bills where id = old.bill_id and status <> 'draft') then
    raise exception 'This file belongs to a finalised record and must be kept.' using errcode = 'P0001'; end if;
  if tg_op = 'DELETE' then return old; end if;
  if to_jsonb(new) - '{bill_id,expense_id,filing_id,updated_at,updated_by}'::text[] <> to_jsonb(old) - '{bill_id,expense_id,filing_id,updated_at,updated_by}'::text[] then
    raise exception 'A stored file cannot be replaced.' using errcode = 'P0001'; end if;
  return new;
end $$;

-- Figures for GSTR-3B that no document in the app holds. One row for each kind.
create table public.gstr3b_figures (
  id uuid primary key default gen_random_uuid(),
  filing_id uuid not null references public.gst_filings (id),
  kind text not null check (kind in ('opening_credit', 'import_credit', 'reversal_permanent', 'reversal_temporary', 'reclaimed', 'interest', 'late_fee')),
  igst numeric(14,2) not null default 0 check (igst >= 0), cgst numeric(14,2) not null default 0 check (cgst >= 0), sgst numeric(14,2) not null default 0 check (sgst >= 0),
  note text not null check (trim(note) <> ''),
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  unique (filing_id, kind)
);

create function app.period_label(p_start date, p_end date) returns text language sql immutable set search_path = '' as $$
  select case when p_end - p_start > 200 then to_char(p_start, 'YYYY') || '-' || to_char(p_end, 'YY')
              when p_end - p_start > 40 then to_char(p_start, 'FMMonth') || ' to ' || to_char(p_end, 'FMMonth YYYY') else to_char(p_start, 'FMMonth YYYY') end $$;
create function app.return_name(p_type text) returns text language sql immutable set search_path = '' as $$
  select case p_type when 'gstr1' then 'GSTR-1' when 'iff' then 'IFF' when 'gstr3b' then 'GSTR-3B' when 'pmt06' then 'PMT-06' when 'gstr9' then 'GSTR-9' when 'gstr9c' then 'GSTR-9C' end $$;

create function app.filing_due(p_type text, p_frequency text, p_state text, p_end date) returns date language sql stable security definer set search_path = '' as $$
  select case when p_type in ('gstr9', 'gstr9c') then (make_date(extract(year from p_end)::int, app.limit_on('due_annual_month', p_end), 1) + interval '1 month - 1 day')::date
    else p_end + app.limit_on(case p_type when 'gstr1' then 'due_gstr1_' || p_frequency when 'iff' then 'due_iff' when 'pmt06' then 'due_pmt06'
      else case when p_frequency = 'monthly' then 'due_3b_monthly' when (select value from public.settings where key = 'gstr3b_group1_states') ? p_state then 'due_3b_group1' else 'due_3b_group2' end end, p_end) end $$;

-- Makes the list of returns up to today. Safe to run any number of times.
create function app.ensure_filings() returns void language plpgsql volatile security definer set search_path = '' as $$
declare g public.gstin_registrations; q date; v_this date := date_trunc('quarter', app.today())::date; f text; v_kept text; m date; y date; v_band text := (select turnover_band from public.company);
begin
  perform pg_advisory_xact_lock(hashtext('ensure_filings'));
  for g in select * from public.gstin_registrations where is_active order by id loop
    delete from public.gst_filings x where x.gstin_id = g.id and x.status = 'open' and x.period_end < g.track_from and not exists (select from public.gstr3b_figures y where y.filing_id = x.id);
    q := date_trunc('quarter', g.track_from)::date;
    while q <= v_this loop
      -- A quarter keeps the frequency it began with, unless it is the present one and nothing in it was done yet.
      select min(frequency) into v_kept from public.gst_filings where gstin_id = g.id and frequency <> 'annual' and period_start between q and q + 80
         and (q < v_this or status <> 'open' or exists (select from public.gstr3b_figures x where x.filing_id = gst_filings.id));
      f := coalesce(v_kept, g.return_frequency);
      delete from public.gst_filings where gstin_id = g.id and frequency not in ('annual', f) and period_start between q and q + 80 and status = 'open';
      for i in 0..2 loop
        m := (q + make_interval(months => i))::date;
        continue when m > app.today() or m < g.track_from;
        insert into public.gst_filings (gstin_id, return_type, frequency, period_start, period_end, due_date)
          select g.id, t, f, m, x.e, app.filing_due(t, f, g.state_code, x.e) from (select (m + interval '1 month - 1 day')::date as e) x,
            unnest(case when f = 'monthly' then '{gstr1,gstr3b}'::text[] when i < 2 then '{iff,pmt06}'::text[] else '{}'::text[] end) t
        on conflict do nothing;
      end loop;
      if f = 'quarterly' then
        insert into public.gst_filings (gstin_id, return_type, frequency, period_start, period_end, due_date)
          select g.id, t, f, q, x.e, app.filing_due(t, f, g.state_code, x.e) from (select (q + interval '3 months - 1 day')::date as e) x, unnest('{gstr1,gstr3b}'::text[]) t
        on conflict do nothing;
      end if;
      q := (q + interval '3 months')::date;
    end loop;
    y := make_date(left(app.financial_year(g.track_from), 4)::int, 4, 1);
    while (y + interval '1 year')::date <= app.today() loop
      insert into public.gst_filings (gstin_id, return_type, frequency, period_start, period_end, due_date)
        select g.id, t, 'annual', y, x.e, app.filing_due(t, 'annual', g.state_code, x.e) from (select (y + interval '1 year - 1 day')::date as e) x, unnest(case when v_band = 'upto_5cr' then '{gstr9}'::text[] else '{gstr9,gstr9c}'::text[] end) t
      on conflict do nothing;
      y := (y + interval '1 year')::date;
    end loop;
    -- A changed due day in Settings reaches returns that are still open.
    update public.gst_filings x set due_date = app.filing_due(x.return_type, x.frequency, g.state_code, x.period_end)
     where x.gstin_id = g.id and x.status = 'open' and x.due_note = '' and x.due_date <> app.filing_due(x.return_type, x.frequency, g.state_code, x.period_end);
  end loop;
end $$;

-- ------------------------------------------------------- lock on filed periods
-- Issuing takes this lock shared and marking a return as filed takes it alone, so the two never overlap.
create function app.filing_key(p_gstin uuid) returns bigint language sql immutable set search_path = '' as $$ select hashtextextended('filing' || p_gstin, 0) $$;
-- The filed return a document of this date belongs to. An IFF covers registered buyers only.
create function app.filed_sales_return(p_gstin uuid, p_date date, p_registered boolean) returns text language plpgsql volatile security definer set search_path = '' as $$
declare r text;
begin
  perform pg_advisory_xact_lock_shared(app.filing_key(p_gstin));
  select app.return_name(return_type) || ' for ' || app.period_label(period_start, period_end) into r from public.gst_filings
   where gstin_id = p_gstin and status = 'filed' and p_date between period_start and period_end and (return_type = 'gstr1' or (return_type = 'iff' and p_registered)) limit 1;
  return r;
end $$;
create function app.guard_filed_sale() returns trigger language plpgsql security definer set search_path = '' as $$
declare r text;
begin
  if new.status = old.status then return new; end if;
  r := app.filed_sales_return(new.gstin_id, new.document_date, new.snapshot->'buyer'->>'gstin' is not null);
  if r is not null then
    if new.status = 'cancelled' then raise exception '% has been filed, so this can no longer be cancelled. Correct it with a credit or debit note.', r using errcode = 'P0001'; end if;
    raise exception '% has been filed, so nothing more can be dated in it. Use a later date.', r using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger b_filed before update on public.invoices for each row execute function app.guard_filed_sale();
create trigger b_filed before update on public.credit_debit_notes for each row execute function app.guard_filed_sale();

-- An advance counts from its own date; it is used up on the date of the invoice, or today when that period is already filed.
alter table public.payment_allocations add column adjusted_on date;
alter table public.payment_allocations disable trigger user;
update public.payment_allocations a set adjusted_on = greatest(i.document_date, p.received_on) from public.invoices i, public.payments_received p where i.id = a.invoice_id and p.id = a.payment_id;
alter table public.payment_allocations enable trigger user;
alter table public.payment_allocations enable always trigger z_audit_row;
alter table public.payment_allocations alter column adjusted_on set not null;
create function app.set_adjusted_on() returns trigger language plpgsql security definer set search_path = '' as $$
declare p public.payments_received;
begin
  select * into p from public.payments_received where id = new.payment_id;
  select greatest(document_date, p.received_on) into new.adjusted_on from public.invoices where id = new.invoice_id;
  if p.voucher is not null and app.filed_sales_return(p.gstin_id, new.adjusted_on, false) is not null then new.adjusted_on := app.today(); end if;
  return new;
end $$;
create trigger b_adjusted before insert on public.payment_allocations for each row execute function app.set_adjusted_on();
create function app.guard_filed_advance() returns trigger language plpgsql security definer set search_path = '' as $$
declare r text; d date;
begin
  if new.voucher is null or (tg_op = 'UPDATE' and new.status = old.status) then return new; end if;
  for d in select new.received_on union select adjusted_on from public.payment_allocations where payment_id = new.id loop
    r := app.filed_sales_return(new.gstin_id, d, false);
    if r is not null then raise exception '% has been filed with this advance in it, so it can no longer be %. Ask your CA how to correct it.', r, case tg_op when 'INSERT' then 'added' else 'cancelled' end using errcode = 'P0001'; end if;
  end loop;
  return new;
end $$;
create trigger b_filed before insert or update on public.payments_received for each row execute function app.guard_filed_advance();

-- Purchases enter GSTR-3B in the first month, from their own date, whose return is still open.
alter table public.purchase_bills add column tax_period date;
alter table public.purchase_bill_lines add column credit_period date, add column held_period date, add column decided_period date;
create function app.open_credit_month(p_gstin uuid, p_date date) returns date language plpgsql volatile security definer set search_path = '' as $$
declare m date := date_trunc('month', p_date)::date; e date;
begin
  perform pg_advisory_xact_lock_shared(app.filing_key(p_gstin));
  loop
    select period_end into e from public.gst_filings where gstin_id = p_gstin and return_type = 'gstr3b' and status = 'filed' and m between period_start and period_end;
    if e is null then return m; end if;
    m := e + 1;
  end loop;
end $$;
create or replace function app.guard_credit() returns trigger language plpgsql set search_path = '' as $$
declare free text[] := '{credit,credit_period,held_period,decided_period,updated_at,updated_by}';
begin
  if (old.credit <> 'pending' and new.credit <> old.credit) or to_jsonb(new) - free <> to_jsonb(old) - free then
    raise exception 'A finalised bill cannot be changed. Cancel it and enter it again.' using errcode = 'P0001'; end if;
  return new;
end $$;
alter table public.purchase_bills disable trigger user;
alter table public.purchase_bill_lines disable trigger user;
update public.purchase_bills set tax_period = date_trunc('month', greatest(bill_date, received_on)) where status <> 'draft';
update public.purchase_bill_lines l set credit_period = b.tax_period from public.purchase_bills b where b.id = l.document_id and b.tax_period is not null and l.rate > 0;
alter table public.purchase_bills enable trigger user;
alter table public.purchase_bill_lines enable trigger user;
alter table public.purchase_bills enable always trigger z_audit_row;
alter table public.purchase_bill_lines enable always trigger z_audit_credit;
alter table public.purchase_bills add check ((status = 'draft') = (tax_period is null));
-- Neither column may be set by hand.
revoke insert on public.purchase_bill_lines from app_user;
do $$ declare c text; begin
  select string_agg(quote_ident(column_name), ', ') into c from information_schema.columns where table_schema = 'public' and table_name = 'purchase_bill_lines'
     and column_name not in ('id', 'credit_period', 'held_period', 'decided_period', 'created_at', 'created_by', 'updated_at', 'updated_by');
  execute format('grant insert (%s) on public.purchase_bill_lines to app_user', c);
end $$;

create function app.filed_credit_return(p_gstin uuid, p_month date) returns text language plpgsql volatile security definer set search_path = '' as $$
declare r text;
begin
  perform pg_advisory_xact_lock_shared(app.filing_key(p_gstin));
  select 'GSTR-3B for ' || app.period_label(period_start, period_end) into r from public.gst_filings where gstin_id = p_gstin and return_type = 'gstr3b' and status = 'filed' and p_month between period_start and period_end;
  return r;
end $$;
create function app.guard_filed_purchase() returns trigger language plpgsql security definer set search_path = '' as $$
declare r text; d date;
begin
  if old.status = 'draft' and new.status = 'approved' then
    new.tax_period := app.open_credit_month(new.gstin_id, greatest(new.bill_date, new.received_on));
  elsif old.status = 'approved' and new.status = 'cancelled' then
    for d in select old.tax_period union select credit_period from public.purchase_bill_lines where document_id = old.id and credit_period is not null loop
      r := app.filed_credit_return(new.gstin_id, d);
      if r is not null then raise exception '% has been filed with this bill in it, so it can no longer be cancelled. Enter the vendor''s credit note instead.', r using errcode = 'P0001'; end if;
    end loop;
  end if;
  return new;
end $$;
create trigger b_filed before update on public.purchase_bills for each row execute function app.guard_filed_purchase();
create function app.start_credit() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.purchase_bill_lines set credit_period = new.tax_period where document_id = new.id and rate > 0;
  return null;
end $$;
create trigger start_credit after update on public.purchase_bills for each row when (old.status = 'draft' and new.status = 'approved') execute function app.start_credit();

create or replace function app.decide_credit(p_line uuid, p_claim boolean) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare b public.purchase_bills;
begin
  if not app.has_role('founder', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  select x.* into b from public.purchase_bills x join public.purchase_bill_lines l on l.document_id = x.id where l.id = p_line for update of x;
  if b.status is distinct from 'approved' then raise exception 'The bill is not in force.' using errcode = 'P0001'; end if;
  if p_claim and app.other_state_gst(b.id) then raise exception 'CGST and SGST of another state cannot be claimed.' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock_shared(app.filing_key(b.gstin_id));
  -- Undecided credit in a filed return was reported as held back, so claiming it now belongs to the next open return.
  update public.purchase_bill_lines set credit = case when not p_claim then 'blocked' when b.reverse_charge then 'reverse_charge' else 'eligible' end,
    decided_period = case when held_period is not null and p_claim then app.open_credit_month(b.gstin_id, app.today()) end where id = p_line and credit = 'pending';
  if not found then raise exception 'This has already been decided.' using errcode = 'P0001'; end if;
end $$;

-- Claim the credit of a bill in a later return, for example until the vendor has filed.
create function app.move_credit(p_bill uuid, p_to date) returns void language plpgsql volatile security definer set search_path = '' as $$
declare b public.purchase_bills; r text; v_now date;
begin
  if not app.has_role('founder', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into b from public.purchase_bills where id = p_bill for update;
  if b.status is distinct from 'approved' then raise exception 'The bill is not in force.' using errcode = 'P0001'; end if;
  if b.reverse_charge then raise exception 'Reverse charge is paid and claimed in the month of the bill, so it cannot be moved.' using errcode = 'P0001'; end if;
  select min(credit_period) into v_now from public.purchase_bill_lines where document_id = p_bill;
  if v_now is null then raise exception 'This bill has no GST to claim.' using errcode = 'P0001'; end if;
  r := coalesce(app.filed_credit_return(b.gstin_id, v_now), app.filed_credit_return(b.gstin_id, p_to));
  if r is not null then raise exception '% has already been filed.', r using errcode = 'P0001'; end if;
  if p_to <> date_trunc('month', p_to)::date or p_to < b.tax_period or p_to > (date_trunc('month', app.today()) + interval '1 month')::date then
    raise exception 'Choose a month from that of the bill up to next month.' using errcode = 'P0001'; end if;
  update public.purchase_bill_lines set credit_period = p_to where document_id = p_bill and credit_period is not null;
end $$;

-- ----------------------------------------------------------- marking as filed
create function app.lock_returns(p_filing uuid) returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  if not app.has_role('founder', 'accountant', 'ca') then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(app.filing_key((select gstin_id from public.gst_filings where id = p_filing)));
end $$;

-- p_carry: bills left out of this GSTR-3B, whose credit moves to the next one.
create function app.file_return(p_id uuid, p_reference text, p_on date, p_amount numeric, p_note text, p_snapshot jsonb, p_carry uuid[]) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare f public.gst_filings; o public.gst_filings; v_name text;
begin
  perform app.lock_returns(p_id);
  select * into f from public.gst_filings where id = p_id for update;
  if f.id is null or f.status <> 'open' then raise exception 'This return is no longer open.' using errcode = 'P0001'; end if;
  v_name := app.return_name(f.return_type) || ' for ' || app.period_label(f.period_start, f.period_end);
  if p_reference !~ (case f.return_type when 'pmt06' then '^[A-Z0-9]{14,17}$' else '^[A-Z0-9]{15}$' end) then
    raise exception '%', case f.return_type when 'pmt06' then 'A challan number (CPIN or CIN) has 14 or 17 characters.' else 'An ARN has 15 letters and digits, for example AA330112345678X.' end using errcode = 'P0001'; end if;
  if p_on is null or p_on > app.today() or p_on <= f.period_end then raise exception 'The filing date must be after the end of the period, and not in the future.' using errcode = 'P0001'; end if;
  if f.return_type = 'gstr1' then
    select * into o from public.gst_filings where gstin_id = f.gstin_id and return_type = 'gstr1' and status = 'open' and period_start < f.period_start order by period_start limit 1;
  elsif f.return_type = 'gstr3b' then
    select * into o from public.gst_filings where gstin_id = f.gstin_id and status = 'open' and ((return_type = 'gstr3b' and period_start < f.period_start) or (return_type = 'gstr1' and period_start <= f.period_start)) order by period_start, return_type limit 1;
  elsif f.return_type = 'iff' and exists (select from public.gst_filings where gstin_id = f.gstin_id and return_type = 'gstr1' and status = 'filed' and f.period_start between period_start and period_end) then
    raise exception 'GSTR-1 for this quarter has already been filed with these invoices in it.' using errcode = 'P0001';
  end if;
  if o.id is not null then raise exception 'Mark % for % as filed first. The portal accepts returns only in order.', app.return_name(o.return_type), app.period_label(o.period_start, o.period_end) using errcode = 'P0001'; end if;
  if f.return_type in ('gstr1', 'iff', 'gstr3b') and p_snapshot is null then raise exception 'The figures are missing.' using errcode = 'P0001'; end if;
  if f.return_type = 'gstr3b' then
    update public.purchase_bill_lines l set credit_period = f.period_end + 1 from public.purchase_bills b where b.id = l.document_id and b.id = any(p_carry) and b.gstin_id = f.gstin_id and b.status = 'approved'
       and not b.reverse_charge and l.credit_period between f.period_start and f.period_end;
    update public.purchase_bill_lines l set held_period = l.credit_period from public.purchase_bills b where b.id = l.document_id and b.gstin_id = f.gstin_id and b.status = 'approved'
       and l.credit = 'pending' and l.credit_period between f.period_start and f.period_end;
  end if;
  update public.gst_filings set status = 'filed', reference = p_reference, filed_on = p_on, challan_amount = p_amount, note = trim(p_note), snapshot = p_snapshot, filed_at = now(), filed_by = app.uid() where id = p_id;
end $$;

-- For a return marked as filed by mistake. Only the founder, only the last one, and every founder is told.
create function app.reopen_return(p_id uuid, p_reason text) returns void language plpgsql volatile security definer set search_path = '' as $$
declare f public.gst_filings; v_name text;
begin
  if not app.has_role('founder') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if length(trim(p_reason)) < 5 then raise exception 'Write a short reason.' using errcode = 'P0001'; end if;
  perform app.lock_returns(p_id);
  select * into f from public.gst_filings where id = p_id for update;
  if f.status is distinct from 'filed' and f.status is distinct from 'not_needed' then raise exception 'This return is still open.' using errcode = 'P0001'; end if;
  v_name := app.return_name(f.return_type) || ' for ' || app.period_label(f.period_start, f.period_end);
  if f.status = 'filed' and exists (select from public.gst_filings x where x.gstin_id = f.gstin_id and x.status = 'filed' and x.id <> f.id and case f.return_type
      when 'gstr1' then (x.return_type = 'gstr1' and x.period_start > f.period_start) or (x.return_type = 'gstr3b' and x.period_start >= f.period_start)
      when 'iff' then x.return_type in ('gstr1', 'gstr3b') and x.period_end >= f.period_end
      when 'gstr3b' then x.return_type = 'gstr3b' and x.period_start > f.period_start else false end) then
    raise exception 'A later return has been filed after this one, so it cannot be opened again.' using errcode = 'P0001'; end if;
  if f.return_type = 'gstr3b' then
    update public.purchase_bill_lines l set held_period = null from public.purchase_bills b where b.id = l.document_id and b.gstin_id = f.gstin_id and l.credit = 'pending' and l.held_period between f.period_start and f.period_end;
  end if;
  update public.gst_filings set status = 'open', reference = null, filed_on = null, challan_amount = null, snapshot = null, filed_at = null, filed_by = null, exported_digest = null, exported_at = null, note = '' where id = p_id;
  perform app.notify_founders('return_reopened', v_name || ' was opened again', trim(p_reason), '/returns/' || p_id);
end $$;

create function app.skip_return(p_id uuid, p_reason text) returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  if not app.has_role('founder', 'accountant', 'ca') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if length(trim(p_reason)) < 5 then raise exception 'Write a short reason.' using errcode = 'P0001'; end if;
  update public.gst_filings set status = 'not_needed', note = trim(p_reason) where id = p_id and status = 'open' and return_type in ('iff', 'pmt06', 'gstr9', 'gstr9c');
  if not found then raise exception 'GSTR-1 and GSTR-3B must be filed even when there was no business.' using errcode = 'P0001'; end if;
end $$;

-- p_due is empty for the normal date, or the date the government extended this return to.
create function app.plan_return(p_id uuid, p_responsible uuid, p_due date, p_due_note text) returns void language plpgsql volatile security definer set search_path = '' as $$
declare f public.gst_filings; v_normal date;
begin
  if not app.has_role('founder', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  select x.* into f from public.gst_filings x where id = p_id for update;
  if f.status is distinct from 'open' then raise exception 'This return is no longer open.' using errcode = 'P0001'; end if;
  if p_responsible is not null and not exists (select from public.profiles where id = p_responsible and is_active and role_code in ('founder', 'accountant', 'ca')) then
    raise exception 'Choose a founder, accountant or CA.' using errcode = 'P0001'; end if;
  select app.filing_due(f.return_type, f.frequency, state_code, f.period_end) into v_normal from public.gstin_registrations where id = f.gstin_id;
  if p_due is not null and p_due <> v_normal then
    if p_due < v_normal then raise exception 'An extended date must be later than %.', to_char(v_normal, 'DD-MM-YYYY') using errcode = 'P0001'; end if;
    if length(trim(p_due_note)) < 5 then raise exception 'Write which notification extended the date.' using errcode = 'P0001'; end if;
    update public.gst_filings set responsible_id = p_responsible, due_date = p_due, due_note = trim(p_due_note) where id = p_id;
  else update public.gst_filings set responsible_id = p_responsible, due_date = v_normal, due_note = '' where id = p_id; end if;
end $$;

create function app.attach_acknowledgement(p_id uuid, p_name text, p_type text, p_size int, p_path text, p_sha text) returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  if not app.has_role('founder', 'accountant', 'ca') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if not exists (select from public.gst_filings where id = p_id and status = 'filed') then raise exception 'Mark the return as filed first.' using errcode = 'P0001'; end if;
  insert into public.attachments (filing_id, file_name, content_type, size, path, sha256) values (p_id, p_name, p_type, p_size, p_path, p_sha);
end $$;

-- An amount of zero everywhere removes the figure.
create function app.set_3b_figure(p_id uuid, p_kind text, p_igst numeric, p_cgst numeric, p_sgst numeric, p_note text) returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  if not app.has_role('founder', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform app.lock_returns(p_id);
  if not exists (select from public.gst_filings where id = p_id and status = 'open' and return_type = 'gstr3b') then raise exception 'This return is no longer open.' using errcode = 'P0001'; end if;
  if p_igst + p_cgst + p_sgst = 0 and p_kind <> 'opening_credit' then delete from public.gstr3b_figures where filing_id = p_id and kind = p_kind; return; end if;
  if length(trim(p_note)) < 3 then raise exception 'Write where this figure comes from.' using errcode = 'P0001'; end if;
  insert into public.gstr3b_figures (filing_id, kind, igst, cgst, sgst, note) values (p_id, p_kind, p_igst, p_cgst, p_sgst, trim(p_note))
  on conflict (filing_id, kind) do update set igst = excluded.igst, cgst = excluded.cgst, sgst = excluded.sgst, note = excluded.note;
end $$;
create function app.filing_people() returns table (id uuid, name text) language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name || ' (' || r.name || ')' from public.profiles p join public.roles r on r.code = p.role_code
   where p.is_active and p.role_code in ('founder', 'accountant', 'ca') and app.has_role('founder', 'accountant', 'ca') order by p.full_name $$;

-- ------------------------------------------------------------------ exports
create table public.export_log (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('gstr1_file', 'gstr1_sheet', 'gstr3b_sheet', 'match_sheet', 'ca_pack', 'tally')),
  detail text not null,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid
);
create function app.record_export(p_kind text, p_detail text, p_filing uuid, p_digest text) returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  if not app.has_role('founder', 'accountant', 'ca') then raise exception 'Not allowed' using errcode = '42501'; end if;
  insert into public.export_log (kind, detail) values (p_kind, p_detail);
  if p_kind = 'gstr1_file' then update public.gst_filings set exported_digest = p_digest, exported_at = now() where id = p_filing and status = 'open'; end if;
  if p_kind in ('ca_pack', 'tally') then
    perform app.notify_founders('bulk_export', (select full_name from public.profiles where id = app.uid()) || ' downloaded the ' || case p_kind when 'ca_pack' then 'CA pack' else 'Tally file' end, p_detail, null);
  end if;
end $$;

-- ------------------------------------------------------------------ GSTR-2B
create table public.gstr2b_imports (
  id uuid primary key default gen_random_uuid(),
  gstin_id uuid not null references public.gstin_registrations (id),
  period date not null check (period = date_trunc('month', period)::date),
  generated_on date, file_name text not null, sha256 text not null, line_count int not null,
  is_current boolean not null default true,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid
);
create unique index one_current_2b on public.gstr2b_imports (gstin_id, period) where is_current;
create table public.gstr2b_lines (
  id uuid primary key default gen_random_uuid(),
  import_id uuid not null references public.gstr2b_imports (id),
  position int not null, section text not null,
  kind text not null check (kind in ('invoice', 'credit_note', 'debit_note', 'import', 'isd')),
  supplier_gstin text not null, supplier_name text not null,
  number text not null, normalised_number text not null generated always as (app.normalise_bill(number)) stored,
  original_number text not null default '',
  document_date date not null,
  value numeric(14,2) not null, taxable numeric(14,2) not null, igst numeric(14,2) not null, cgst numeric(14,2) not null, sgst numeric(14,2) not null, cess numeric(14,2) not null default 0,
  reverse_charge boolean not null default false,
  credit_available boolean not null, reason text not null default '',
  supplier_period text not null default '', supplier_filed_on date,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  unique (import_id, position)
);
create function app.import_2b(p_gstin uuid, p_period date, p_generated date, p_file text, p_sha text, p_lines jsonb) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not app.has_role('founder', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_period > app.today() then raise exception 'This GSTR-2B is for a month that has not come yet.' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtextextended('2b' || p_gstin || p_period, 0));
  update public.gstr2b_imports set is_current = false where gstin_id = p_gstin and period = p_period and is_current;
  insert into public.gstr2b_imports (gstin_id, period, generated_on, file_name, sha256, line_count) values (p_gstin, p_period, p_generated, p_file, p_sha, jsonb_array_length(p_lines)) returning id into v_id;
  insert into public.gstr2b_lines (import_id, position, section, kind, supplier_gstin, supplier_name, number, original_number, document_date, value, taxable, igst, cgst, sgst, cess, reverse_charge, credit_available, reason, supplier_period, supplier_filed_on)
  select v_id, ord, x->>'section', x->>'kind', x->>'supplierGstin', x->>'supplierName', x->>'number', x->>'originalNumber', (x->>'date')::date, (x->>'value')::numeric, (x->>'taxable')::numeric, (x->>'igst')::numeric, (x->>'cgst')::numeric,
         (x->>'sgst')::numeric, (x->>'cess')::numeric, (x->>'reverseCharge')::boolean, (x->>'creditAvailable')::boolean, x->>'reason', x->>'supplierPeriod', (x->>'supplierFiledOn')::date
    from jsonb_array_elements(p_lines) with ordinality j (x, ord);
  return v_id;
end $$;

-- What a person decided about a line. Kept by supplier, kind and number, so it survives a newer GSTR-2B.
-- "amounts" is what the line said then: when it changes, the decision no longer counts.
create table public.reconciliation_matches (
  id uuid primary key default gen_random_uuid(),
  gstin_id uuid not null references public.gstin_registrations (id),
  line_key text not null, amounts text not null,
  bill_id uuid not null references public.purchase_bills (id),
  note text not null check (trim(note) <> ''),
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  unique (gstin_id, line_key)
);
create unique index one_line_per_bill on public.reconciliation_matches (bill_id);
create function app.accept_match(p_gstin uuid, p_key text, p_amounts text, p_bill uuid, p_note text) returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  if not app.has_role('founder', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if length(trim(p_note)) < 5 then raise exception 'Write why the difference is all right.' using errcode = 'P0001'; end if;
  if not exists (select from public.purchase_bills where id = p_bill and gstin_id = p_gstin and status = 'approved') then raise exception 'The bill is not in force.' using errcode = 'P0001'; end if;
  delete from public.reconciliation_matches where bill_id = p_bill and line_key <> p_key;
  insert into public.reconciliation_matches (gstin_id, line_key, amounts, bill_id, note) values (p_gstin, p_key, p_amounts, p_bill, trim(p_note))
  on conflict (gstin_id, line_key) do update set amounts = excluded.amounts, bill_id = excluded.bill_id, note = excluded.note;
end $$;
create function app.undo_match(p_id uuid) returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  if not app.has_role('founder', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  delete from public.reconciliation_matches where id = p_id;
end $$;

-- Our record of what was chosen in the portal's Invoice Management System.
create table public.ims_actions (
  id uuid primary key default gen_random_uuid(),
  gstin_id uuid not null references public.gstin_registrations (id),
  line_key text not null,
  supplier_gstin text not null, supplier_name text not null, kind text not null, number text not null, document_date date not null, tax numeric(14,2) not null,
  action text not null check (action in ('accepted', 'rejected', 'pending')),
  note text not null default '',
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  unique (gstin_id, line_key),
  check (action = 'accepted' or note <> '')
);
create function app.record_ims(p_gstin uuid, p_key text, p_supplier text, p_name text, p_kind text, p_number text, p_date date, p_tax numeric, p_action text, p_note text) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not app.has_role('founder', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_action <> 'accepted' and length(trim(p_note)) < 3 then raise exception 'Write why.' using errcode = 'P0001'; end if;
  insert into public.ims_actions (gstin_id, line_key, supplier_gstin, supplier_name, kind, number, document_date, tax, action, note)
  values (p_gstin, p_key, p_supplier, p_name, p_kind, p_number, p_date, p_tax, p_action, trim(p_note))
  on conflict (gstin_id, line_key) do update set action = excluded.action, note = excluded.note, tax = excluded.tax;
end $$;

-- ---------------------------------------------------------------- reminders
alter table public.notifications add column once_key text;
create unique index notifications_once on public.notifications (user_id, once_key) where once_key is not null;
-- 7, 3 and 1 day before, then every day while overdue. A day that was missed is caught up; running twice sends nothing twice.
create function app.send_filing_reminders() returns int language plpgsql volatile security definer set search_path = '' as $$
declare v_sent int;
begin
  perform app.ensure_filings();
  insert into public.notifications (user_id, kind, title, body, href, once_key)
  select p.id, 'filing_due', app.return_name(f.return_type) || ' for ' || app.period_label(f.period_start, f.period_end) || case when x.left_days < 0 then ' is overdue' when x.left_days = 0 then ' is due today'
           else ' is due in ' || x.left_days || case x.left_days when 1 then ' day' else ' days' end end,
         'Due ' || to_char(f.due_date, 'DD-MM-YYYY') || '.' || case f.return_type when 'iff' then ' This one is optional.' when 'pmt06' then ' Only when tax is payable for the month.' else '' end,
         '/returns/' || f.id, f.id || case when x.left_days < 0 then ' late ' || app.today() when x.left_days <= 1 then ' 1' when x.left_days <= 3 then ' 3' else ' 7' end
    from public.gst_filings f cross join lateral (select f.due_date - app.today() as left_days) x
    join public.profiles p on p.is_active and (p.role_code = 'founder' or p.id = f.responsible_id or (f.responsible_id is null and p.role_code = 'accountant'))
   where f.status = 'open' and f.period_end < app.today() and x.left_days <= 7 and not (f.return_type = 'iff' and x.left_days < 0)
  on conflict do nothing;
  get diagnostics v_sent = row_count;
  return v_sent;
end $$;

-- Without a list of free columns tg_argv is NULL, not empty, and the comparison let every update through.
create or replace function app.guard_ledger() returns trigger language plpgsql set search_path = '' as $$
declare free text[] := coalesce(tg_argv, '{}');
begin
  if tg_op = 'DELETE' or to_jsonb(new) - free is distinct from to_jsonb(old) - free or to_jsonb(old)->>'status' = 'cancelled' then
    raise exception 'This entry cannot be changed. Cancel it and enter it again.' using errcode = 'P0001';
  end if;
  return new;
end $$;

-- ------------------------------------------------------------ who may do what
do $$ declare t text; books text[] := '{founder,accountant,ca}'; begin
  foreach t in array array['gst_filings', 'gstr3b_figures', 'export_log', 'gstr2b_imports', 'reconciliation_matches', 'ims_actions'] loop
    perform app.protect_table(('public.' || t)::regclass);
    perform app.allow(t, books, '{}');
  end loop;
  -- Lines are copied from the portal and never changed; the import itself is logged.
  perform app.protect_table('public.gstr2b_lines', false);
  perform app.allow('gstr2b_lines', books, '{}');
end $$;
create trigger guard_ledger before update or delete on public.gstr2b_lines for each row execute function app.guard_ledger();
create trigger guard_ledger before update or delete on public.gstr2b_imports for each row execute function app.guard_ledger('is_current', 'updated_at', 'updated_by');
create trigger guard_ledger before update or delete on public.export_log for each row execute function app.guard_ledger();
create function app.guard_filing() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.status <> 'open' then raise exception 'A return that was filed cannot be deleted.' using errcode = 'P0001'; end if;
  return old;
end $$;
create trigger guard_filing before delete on public.gst_filings for each row execute function app.guard_filing();

grant execute on function app.period_label(date, date), app.return_name(text), app.ensure_filings(), app.lock_returns(uuid), app.file_return(uuid, text, date, numeric, text, jsonb, uuid[]),
  app.reopen_return(uuid, text), app.skip_return(uuid, text), app.plan_return(uuid, uuid, date, text), app.attach_acknowledgement(uuid, text, text, int, text, text), app.set_3b_figure(uuid, text, numeric, numeric, numeric, text),
  app.filing_people(), app.record_export(text, text, uuid, text), app.move_credit(uuid, date), app.import_2b(uuid, date, date, text, text, jsonb), app.accept_match(uuid, text, text, uuid, text), app.undo_match(uuid),
  app.record_ims(uuid, text, text, text, text, text, date, numeric, text, text), app.send_filing_reminders() to app_user;
grant execute on function app.send_filing_reminders() to app_server;
