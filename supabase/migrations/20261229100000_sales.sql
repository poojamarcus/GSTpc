-- Sales: quotations, proformas, challans, invoices, notes, receipts, stock.
--
-- Drafts are ordinary rows that the server may change. Issuing, cancelling and
-- payments go only through the functions below, so no role can set a number,
-- a status or a payment directly.

-- --------------------------------------------------------------- documents
do $$
declare t text;
begin
  foreach t in array array['quotations', 'delivery_challans', 'invoices', 'credit_debit_notes'] loop
    execute format($t$
      create table public.%1$I (
        id uuid primary key default gen_random_uuid(),
        document_type text not null references public.document_types (code),
        gstin_id uuid not null references public.gstin_registrations (id),
        customer_id uuid not null references public.customers (id),
        status text not null default 'draft' check (status in ('draft', 'issued', 'cancelled')),
        number text, financial_year text,
        document_date date not null,
        due_date date, -- payment due, or "valid until" on a quotation
        billing_address_id uuid not null references public.addresses (id),
        shipping_address_id uuid references public.addresses (id),
        supply text not null check (supply in ('domestic', 'sez', 'export')),
        under_lut boolean not null default false,
        lut_reference text not null default '',
        reverse_charge boolean not null default false,
        place_of_supply text not null check (app.is_state(place_of_supply) or place_of_supply = '96'),
        place_reason text not null default '',
        customer_reference text not null default '',
        customer_reference_date date,
        notes text not null default '', terms text not null default '',
        invoice_discount numeric(14,2) not null default 0 check (invoice_discount >= 0),
        freight numeric(14,2) not null default 0 check (freight >= 0),
        round_to_rupee boolean not null default true,
        taxable numeric(14,2) not null default 0, cgst numeric(14,2) not null default 0, sgst numeric(14,2) not null default 0,
        igst numeric(14,2) not null default 0, round_off numeric(4,2) not null default 0, total numeric(14,2) not null default 0,
        snapshot jsonb,
        issued_at timestamptz, issued_by uuid,
        cancelled_at timestamptz, cancelled_by uuid, cancel_reason text,
        created_at timestamptz not null default now(), created_by uuid,
        updated_at timestamptz not null default now(), updated_by uuid,
        check ((status = 'draft') = (number is null)),
        check ((status = 'draft') = (snapshot is null)),
        check ((status = 'cancelled') = (cancel_reason is not null)),
        check (due_date is null or due_date >= document_date),
        check (not under_lut or supply <> 'domestic'),
        check (total = taxable + round_off + case when reverse_charge then 0 else cgst + sgst + igst end),
        check (cgst = sgst and (cgst = 0 or igst = 0))
      )$t$, t);
    execute format('create unique index %I on public.%I (gstin_id, financial_year, document_type, upper(number)) where number is not null', t || '_number', t);
    execute format('create index on public.%I (customer_id)', t);
    execute format('create index on public.%I (document_type, document_date desc)', t);
  end loop;
end $$;

alter table public.quotations add check (document_type in ('quotation', 'proforma')),
  add column quotation_id uuid references public.quotations (id);
alter table public.delivery_challans add check (document_type = 'delivery_challan'),
  add column purpose text not null default 'supply' check (purpose in ('supply', 'approval', 'job_work', 'other')),
  add column vehicle_number text not null default '',
  add column quotation_id uuid references public.quotations (id);
alter table public.invoices add check (document_type in ('tax_invoice', 'bill_of_supply')),
  add column quotation_id uuid references public.quotations (id),
  -- Goods that left on a challan are not taken out of stock again.
  add column challan_id uuid references public.delivery_challans (id);
create unique index one_invoice_per_challan on public.invoices (challan_id) where status <> 'cancelled';
alter table public.credit_debit_notes add check (document_type in ('credit_note', 'debit_note')),
  add column invoice_id uuid not null references public.invoices (id),
  add column reason text not null check (reason in ('return', 'price_change', 'tax_correction', 'quantity_difference', 'other')),
  add column return_to_stock boolean not null default false,
  add check (not return_to_stock or document_type = 'credit_note');
create index on public.credit_debit_notes (invoice_id);

do $$
declare t text; p text;
begin
  foreach t in array array['quotation_lines', 'delivery_challan_lines', 'invoice_lines', 'credit_debit_note_lines'] loop
    p := case t when 'quotation_lines' then 'quotations' when 'delivery_challan_lines' then 'delivery_challans'
                when 'invoice_lines' then 'invoices' else 'credit_debit_notes' end;
    execute format($t$
      create table public.%I (
        id uuid primary key default gen_random_uuid(),
        document_id uuid not null references public.%I (id) on delete cascade,
        position int not null check (position > 0),
        item_id uuid not null references public.items (id),
        name text not null, description text not null default '',
        kind text not null check (kind in ('goods', 'service', 'solar_epc', 'works')),
        hsn text not null, service_hsn text, unit text not null references public.units (code),
        tax_category_id uuid not null references public.tax_categories (id),
        quantity numeric(14,3) not null check (quantity > 0),
        unit_price numeric(16,4) not null check (unit_price >= 0),
        discount_percent numeric(5,2) not null default 0 check (discount_percent between 0 and 100),
        serials text[] not null default '{}',
        gross numeric(14,2) not null, discount numeric(14,2) not null,
        invoice_discount numeric(14,2) not null, freight numeric(14,2) not null,
        taxable numeric(14,2) not null, tax numeric(14,2) not null,
        -- One entry for each rate: nature, hsn, taxable, rate, cgst, sgst, igst.
        parts jsonb not null check (jsonb_typeof(parts) = 'array' and jsonb_array_length(parts) > 0),
        created_at timestamptz not null default now(), created_by uuid,
        updated_at timestamptz not null default now(), updated_by uuid,
        unique (document_id, position),
        check (taxable = gross - discount - invoice_discount + freight)
      )$t$, t, p);
    execute format('create index on public.%I (item_id)', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- payments
create table public.payments_received (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null unique, -- the same form sent twice is saved once
  gstin_id uuid not null references public.gstin_registrations (id),
  customer_id uuid not null references public.customers (id),
  received_on date not null,
  amount numeric(14,2) not null check (amount >= 0),
  tds_amount numeric(14,2) not null default 0 check (tds_amount >= 0),
  mode text not null check (mode in ('bank', 'upi', 'cheque', 'cash', 'card')),
  reference text not null default '', notes text not null default '',
  -- Receipt voucher for an advance (Rule 50).
  voucher_number text, financial_year text,
  voucher jsonb, -- description, rate parts, place of supply, snapshot
  status text not null default 'received' check (status in ('received', 'cancelled')),
  cancel_reason text,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  check (amount + tds_amount > 0),
  check ((voucher_number is null) = (voucher is null)),
  check ((status = 'cancelled') = (cancel_reason is not null))
);
create unique index payments_voucher on public.payments_received (gstin_id, financial_year, upper(voucher_number));
create index on public.payments_received (customer_id);

create table public.payment_allocations (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments_received (id),
  invoice_id uuid not null references public.invoices (id),
  amount numeric(14,2) not null check (amount > 0),
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid
);
create index on public.payment_allocations (payment_id);
create index on public.payment_allocations (invoice_id);

-- ------------------------------------------------------------------- stock
create table public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items (id),
  moved_on date not null,
  quantity numeric(14,3) not null check (quantity <> 0), -- plus is in, minus is out
  reason text not null check (reason in ('opening', 'adjustment', 'sale', 'challan', 'sale_return', 'cancelled')),
  document_type text, document_id uuid, note text not null default '',
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  check ((document_id is null) = (reason in ('opening', 'adjustment')))
);
create index on public.stock_movements (item_id);
create index on public.stock_movements (document_id);

create table public.serial_numbers (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items (id),
  serial text not null check (serial = upper(trim(serial)) and serial <> ''),
  status text not null check (status in ('in_stock', 'out')),
  customer_id uuid references public.customers (id),
  document_type text, document_id uuid,
  warranty_until date,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  unique (item_id, serial)
);

-- ------------------------------------------------------------------ guards
create function app.guard_document() returns trigger language plpgsql set search_path = '' as $$
declare skip text[] := '{status,cancelled_at,cancelled_by,cancel_reason,updated_at,updated_by}';
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then
      raise exception 'An issued document cannot be deleted. Cancel it instead.' using errcode = 'P0001';
    end if;
    return old;
  end if;
  if old.status <> 'draft' and not (old.status = 'issued' and new.status = 'cancelled' and to_jsonb(new) - skip = to_jsonb(old) - skip) then
    raise exception 'An issued document cannot be changed. Cancel it or issue a note instead.' using errcode = 'P0001';
  end if;
  return new;
end $$;

create function app.guard_line() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_status text; v_id uuid := case when tg_op = 'DELETE' then old.document_id else new.document_id end;
begin
  if tg_op = 'UPDATE' and new.document_id <> old.document_id then
    raise exception 'A line cannot move to another document.' using errcode = 'P0001';
  end if;
  execute format('select status from public.%I where id = $1', tg_argv[0]) into v_status using v_id;
  if v_status <> 'draft' then
    raise exception 'An issued document cannot be changed. Cancel it or issue a note instead.' using errcode = 'P0001';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

-- Payments, allocations, movements: only the listed fields may ever change.
create function app.guard_ledger() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' or to_jsonb(new) - tg_argv is distinct from to_jsonb(old) - tg_argv
     or (tg_table_name = 'payments_received' and old.status = 'cancelled') then
    raise exception 'This entry cannot be changed. Cancel it and enter it again.' using errcode = 'P0001';
  end if;
  return new;
end $$;

do $$ declare t text; l text; begin
  for t, l in values ('quotations', 'quotation_lines'), ('delivery_challans', 'delivery_challan_lines'),
                     ('invoices', 'invoice_lines'), ('credit_debit_notes', 'credit_debit_note_lines') loop
    perform app.protect_table(('public.' || t)::regclass);
    -- Draft lines are not logged on every autosave. Once issued they cannot change, and the issue itself is logged.
    perform app.protect_table(('public.' || l)::regclass, false);
    execute format('create trigger guard_document before update or delete on public.%I for each row execute function app.guard_document()', t);
    execute format('create trigger guard_line before insert or update or delete on public.%I for each row execute function app.guard_line(%L)', l, t);
  end loop;
  foreach t in array array['payments_received', 'payment_allocations', 'stock_movements', 'serial_numbers'] loop
    perform app.protect_table(('public.' || t)::regclass);
  end loop;
end $$;
create trigger guard_ledger before update or delete on public.payments_received for each row
  execute function app.guard_ledger('status', 'cancel_reason', 'updated_at', 'updated_by');
create trigger guard_ledger before update on public.payment_allocations for each row execute function app.guard_ledger();
create trigger guard_ledger before update or delete on public.stock_movements for each row execute function app.guard_ledger();

-- ----------------------------------------------------------- who may do what
create function app.document_table(p_type text) returns text language sql immutable set search_path = '' as $$
  select case when p_type in ('quotation', 'proforma') then 'quotations' when p_type = 'delivery_challan' then 'delivery_challans'
              when p_type in ('tax_invoice', 'bill_of_supply') then 'invoices' when p_type in ('credit_note', 'debit_note') then 'credit_debit_notes' end $$;
create function app.document_writers(p_table text) returns text[] language sql immutable set search_path = '' as $$
  select case p_table when 'quotations' then '{founder,accountant,sales}'::text[] when 'invoices' then '{founder,accountant,sales}'::text[]
                      when 'delivery_challans' then '{founder,accountant,store}'::text[] when 'credit_debit_notes' then '{founder,accountant}'::text[] end $$;

do $$
declare t text; l text; w text[]; r text[]; cols text; extra text;
begin
  for t, l in values ('quotations', 'quotation_lines'), ('delivery_challans', 'delivery_challan_lines'),
                     ('invoices', 'invoice_lines'), ('credit_debit_notes', 'credit_debit_note_lines') loop
    w := app.document_writers(t);
    r := case t when 'delivery_challans' then '{founder,accountant,sales,store,ca}'::text[] else '{founder,accountant,sales,ca}'::text[] end;
    -- Status, number, snapshot, issue and cancel fields are left out: only the functions set them.
    select string_agg(quote_ident(column_name), ', ') into cols from information_schema.columns
     where table_schema = 'public' and table_name = t and column_name not in ('id', 'status', 'number', 'financial_year', 'snapshot', 'issued_at', 'issued_by',
       'cancelled_at', 'cancelled_by', 'cancel_reason', 'created_at', 'created_by', 'updated_at', 'updated_by');
    execute format('grant select, delete, insert (%s), update (%s) on public.%I to app_user', cols, cols, t);
    execute format('create policy r on public.%I for select to app_user using ((select app.has_role(variadic %L::text[])))', t, r);
    execute format('create policy i on public.%I for insert to app_user with check ((select app.has_role(variadic %L::text[])))', t, w);
    execute format('create policy u on public.%I for update to app_user using (status = ''draft'' and (select app.has_role(variadic %L::text[]))) with check (status = ''draft'')', t, w);
    execute format('create policy d on public.%I for delete to app_user using (status = ''draft'' and (select app.has_role(variadic %L::text[])))', t, w);
    execute format('grant select, insert, delete on public.%I to app_user', l);
    execute format('create policy r on public.%I for select to app_user using ((select app.has_role(variadic %L::text[])))', l, r);
    execute format('create policy i on public.%I for insert to app_user with check ((select app.has_role(variadic %L::text[])))', l, w);
    execute format('create policy d on public.%I for delete to app_user using ((select app.has_role(variadic %L::text[])))', l, w);
  end loop;
  perform app.allow('payments_received', '{founder,accountant,sales,ca}', '{}');
  perform app.allow('payment_allocations', '{founder,accountant,sales,ca}', '{}');
  perform app.allow('stock_movements', '{founder,accountant,sales,store,ca}', '{}');
  perform app.allow('serial_numbers', '{founder,accountant,sales,store,ca}', '{}');
end $$;

-- ---------------------------------------------------------------- balances
-- security_invoker: the reader's own access rules apply.
create view public.invoice_balances with (security_invoker = true) as
  select i.id, i.customer_id, i.total, coalesce(p.paid, 0) as paid, coalesce(n.credited, 0) as credited, coalesce(n.debited, 0) as debited,
         case when i.status = 'issued' then i.total + coalesce(n.debited, 0) - coalesce(n.credited, 0) - coalesce(p.paid, 0) else 0 end as balance
    from public.invoices i
    left join (select a.invoice_id, sum(a.amount) as paid from public.payment_allocations a
                 join public.payments_received r on r.id = a.payment_id and r.status = 'received' group by 1) p on p.invoice_id = i.id
    left join (select invoice_id, sum(total) filter (where document_type = 'credit_note') as credited, sum(total) filter (where document_type = 'debit_note') as debited
                 from public.credit_debit_notes where status = 'issued' group by 1) n on n.invoice_id = i.id;
create view public.payment_balances with (security_invoker = true) as
  select r.id, r.customer_id, r.amount + r.tds_amount as received,
         case when r.status = 'received' then r.amount + r.tds_amount - coalesce(sum(a.amount), 0) else 0 end as unused
    from public.payments_received r left join public.payment_allocations a on a.payment_id = r.id group by r.id;
create view public.stock_on_hand with (security_invoker = true) as
  select i.id as item_id, coalesce(sum(m.quantity), 0) as quantity
    from public.items i left join public.stock_movements m on m.item_id = i.id where i.track_stock group by i.id;
revoke all on public.invoice_balances, public.payment_balances, public.stock_on_hand from public, anon, authenticated, service_role;
grant select on public.invoice_balances, public.payment_balances, public.stock_on_hand to app_user;

-- ------------------------------------------------------------ issue a document
create function app.seller_snapshot(p_gstin uuid, p_bank boolean) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'seller', (select jsonb_build_object('legal_name', c.legal_name, 'trade_name', c.trade_name, 'cin', c.cin, 'email', c.email, 'phone', c.phone,
                 'logo_path', c.logo_path, 'signature_path', c.signature_path, 'gstin', g.gstin, 'state_code', g.state_code, 'line1', g.address_line1,
                 'line2', g.address_line2, 'city', g.city, 'pincode', g.pincode) from public.company c, public.gstin_registrations g where g.id = p_gstin),
    'bank', case when p_bank then (select jsonb_build_object('account_name', account_name, 'bank_name', bank_name, 'branch', branch, 'account_number', account_number, 'ifsc', ifsc)
                 from public.company_bank_accounts where is_active and show_on_invoice order by created_at desc limit 1) end,
    'upi_id', case when p_bank then (select upi_id from public.company) end) $$;
create function app.buyer_snapshot(p_customer uuid, p_billing uuid, p_shipping uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('buyer', (select jsonb_build_object('name', name, 'gstin', gstin, 'pan', pan, 'registration', registration) from public.customers where id = p_customer),
    'billing', (select to_jsonb(x) from (select line1, line2, city, state_code, pincode, country from public.addresses where id = p_billing) x),
    'shipping', (select to_jsonb(x) from (select label, line1, line2, city, state_code, pincode, country from public.addresses where id = p_shipping) x)) $$;

-- Takes goods out of (-1) or into (+1) stock for every tracked line.
create function app.post_stock(p_lines text, p_type text, p_id uuid, p_customer uuid, p_date date, p_sign int, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare l record; s text; v_status text;
begin
  for l in execute format('select l.item_id, l.name, l.quantity, l.serials, i.track_serials, i.warranty_months from public.%I l
      join public.items i on i.id = l.item_id where l.document_id = $1 and i.track_stock order by l.item_id, l.position', p_lines) using p_id loop
    insert into public.stock_movements (item_id, moved_on, quantity, reason, document_type, document_id)
    values (l.item_id, p_date, l.quantity * p_sign, p_reason, p_type, p_id);
    continue when not l.track_serials;
    if cardinality(l.serials) <> l.quantity then
      raise exception '% needs % serial number(s), but % entered.', l.name, l.quantity::float8, cardinality(l.serials) using errcode = 'P0001';
    end if;
    foreach s in array l.serials loop
      select status into v_status from public.serial_numbers where item_id = l.item_id and serial = s for update;
      if p_sign < 0 then
        if v_status = 'out' then raise exception 'Serial number % of % has already left stock.', s, l.name using errcode = 'P0001'; end if;
        insert into public.serial_numbers as n (item_id, serial, status, customer_id, document_type, document_id, warranty_until)
        values (l.item_id, s, 'out', p_customer, p_type, p_id, case when l.warranty_months > 0 then (p_date + make_interval(months => l.warranty_months))::date end)
        on conflict (item_id, serial) do update set status = 'out', customer_id = excluded.customer_id, document_type = excluded.document_type,
          document_id = excluded.document_id, warranty_until = excluded.warranty_until where n.status = 'in_stock';
        if not found then raise exception 'Serial number % of % has already left stock.', s, l.name using errcode = 'P0001'; end if;
      else
        if v_status is distinct from 'out' then raise exception 'Serial number % of % is not with a customer.', s, l.name using errcode = 'P0001'; end if;
        update public.serial_numbers set status = 'in_stock', customer_id = null, document_type = p_type, document_id = p_id, warranty_until = null
         where item_id = l.item_id and serial = s;
      end if;
    end loop;
  end loop;
end $$;

-- p_expected is the version the person was looking at.
create function app.issue_document(p_type text, p_id uuid, p_expected text) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  t text := app.document_table(p_type); l text; d jsonb; v_date date; v_rate_date date; v_number text; v_last date; x record; g record; r public.tax_rates;
  inv public.invoices; v_state text; v_snapshot jsonb; v_balance numeric;
begin
  if t is null or not app.has_role(variadic app.document_writers(t)) then raise exception 'Not allowed' using errcode = '42501'; end if;
  l := case t when 'quotations' then 'quotation_lines' when 'delivery_challans' then 'delivery_challan_lines' when 'invoices' then 'invoice_lines' else 'credit_debit_note_lines' end;
  execute format('select to_jsonb(d) || jsonb_build_object(''version'', d.updated_at::text) from public.%I d where id = $1 and document_type = $2 for update', t) into d using p_id, p_type;
  if d is null then raise exception 'This document was not found.' using errcode = 'P0001'; end if;
  if d->>'status' <> 'draft' then raise exception 'This document has already been issued as %.', d->>'number' using errcode = 'P0001'; end if;
  if d->>'version' <> p_expected then raise exception 'This draft changed while you had it open. Refresh the page and check it again.' using errcode = 'P0001'; end if;
  v_date := (d->>'document_date')::date;
  v_rate_date := v_date;
  if v_date > app.today() then raise exception 'The date cannot be in the future.' using errcode = 'P0001'; end if;

  select state_code into v_state from public.gstin_registrations where id = (d->>'gstin_id')::uuid and is_active;
  if v_state is null then raise exception 'This GSTIN is no longer in use.' using errcode = 'P0001'; end if;
  if not exists (select from public.customers where id = (d->>'customer_id')::uuid and is_active) then
    raise exception 'This customer is not in use.' using errcode = 'P0001'; end if;
  if (select supply_type from (select case registration when 'sez' then 'sez' when 'overseas' then 'export' else 'domestic' end as supply_type
        from public.customers where id = (d->>'customer_id')::uuid) s) <> d->>'supply' then
    raise exception 'The customer type has changed. Open the draft and save it again.' using errcode = 'P0001'; end if;
  if exists (select from public.addresses where id in ((d->>'billing_address_id')::uuid, (d->>'shipping_address_id')::uuid) and customer_id is distinct from (d->>'customer_id')::uuid) then
    raise exception 'The address belongs to another customer.' using errcode = 'P0001'; end if;

  if t = 'credit_debit_notes' then
    select * into inv from public.invoices where id = (d->>'invoice_id')::uuid for update;
    if inv.status <> 'issued' then raise exception 'The invoice for this note is not in force.' using errcode = 'P0001'; end if;
    if (inv.customer_id, inv.gstin_id, inv.place_of_supply, inv.supply, inv.reverse_charge, inv.under_lut)
       is distinct from ((d->>'customer_id')::uuid, (d->>'gstin_id')::uuid, d->>'place_of_supply', d->>'supply', (d->>'reverse_charge')::boolean, (d->>'under_lut')::boolean) then
      raise exception 'The note must match its invoice.' using errcode = 'P0001'; end if;
    if v_date < inv.document_date then raise exception 'The note cannot be dated before its invoice.' using errcode = 'P0001'; end if;
    v_rate_date := inv.document_date; -- the rate that applied to the original supply
    if p_type = 'credit_note' then
      for x in execute format('select item_id, name, sum(quantity) as q, sum(taxable) as v from public.%I where document_id = $1 group by 1, 2', l) using p_id loop
        if x.q > (select coalesce(sum(quantity), 0) from public.invoice_lines where document_id = inv.id and item_id = x.item_id)
           - (select coalesce(sum(nl.quantity), 0) from public.credit_debit_note_lines nl join public.credit_debit_notes n on n.id = nl.document_id
               where n.invoice_id = inv.id and n.status = 'issued' and n.document_type = 'credit_note' and n.reason in ('return', 'quantity_difference')
                 and d->>'reason' in ('return', 'quantity_difference') and nl.item_id = x.item_id) then
          raise exception 'The quantity of % is more than was invoiced.', x.name using errcode = 'P0001'; end if;
      end loop;
      select inv.total + coalesce(sum(case document_type when 'debit_note' then total else -total end), 0) into v_balance
        from public.credit_debit_notes where invoice_id = inv.id and status = 'issued';
      if (d->>'total')::numeric > v_balance then raise exception 'Credit notes cannot be more than the invoice. At most Rs % is left.', v_balance using errcode = 'P0001'; end if;
    end if;
  end if;
  if t = 'invoices' and d->>'challan_id' is not null and not exists (
      select from public.delivery_challans where id = (d->>'challan_id')::uuid and status = 'issued' and customer_id = (d->>'customer_id')::uuid) then
    raise exception 'The delivery challan for this invoice is not in force.' using errcode = 'P0001'; end if;

  -- Totals must equal the lines, and rates must be those in force.
  execute format('select count(*) as n, coalesce(sum(taxable), 0) as taxable, coalesce(sum(tax), 0) as tax, bool_and(c.is_exempt) as all_exempt,
      coalesce(sum(l.freight), 0) as freight, coalesce(sum(l.invoice_discount), 0) as off
      from public.%I l join public.tax_categories c on c.id = l.tax_category_id where document_id = $1', l) into g using p_id;
  if g.n = 0 then raise exception 'Add at least one line.' using errcode = 'P0001'; end if;
  if g.all_exempt and p_type = 'tax_invoice' then raise exception 'Every line is exempt, so this must be a bill of supply.' using errcode = 'P0001'; end if;
  if not g.all_exempt and p_type = 'bill_of_supply' then raise exception 'A bill of supply is only for exempt items. Use a tax invoice.' using errcode = 'P0001'; end if;
  execute format('select coalesce(sum((p->>''taxable'')::numeric), 0) as taxable, coalesce(sum((p->>''cgst'')::numeric), 0) as cgst, coalesce(sum((p->>''sgst'')::numeric), 0) as sgst,
      coalesce(sum((p->>''igst'')::numeric), 0) as igst from public.%I l, jsonb_array_elements(l.parts) p where document_id = $1', l) into x using p_id;
  if (g.taxable, g.tax, x.taxable, x.cgst, x.sgst, x.igst, g.freight, g.off) is distinct from ((d->>'taxable')::numeric, x.cgst + x.sgst + x.igst, (d->>'taxable')::numeric,
      (d->>'cgst')::numeric, (d->>'sgst')::numeric, (d->>'igst')::numeric, (d->>'freight')::numeric, (d->>'invoice_discount')::numeric) then
    raise exception 'The totals do not match the lines. Open the draft and save it again.' using errcode = 'P0001'; end if;
  if abs((d->>'round_off')::numeric) > 0.5 then raise exception 'The round-off is too large.' using errcode = 'P0001'; end if;
  if (case when d->>'supply' = 'domestic' and d->>'place_of_supply' = v_state then x.igst else x.cgst end) <> 0 then
    raise exception 'The kind of GST does not match the place of supply. Open the draft and save it again.' using errcode = 'P0001'; end if;
  for x in execute format('select l.name, l.tax_category_id, l.kind, l.parts from public.%I l where document_id = $1', l) using p_id loop
    r := app.rate_on(x.tax_category_id, v_rate_date);
    if not (d->>'under_lut')::boolean and (case when x.kind = 'solar_epc'
        then (x.parts->0->>'rate')::numeric <> r.goods_rate or (x.parts->1->>'rate')::numeric <> r.service_rate
        else (x.parts->0->>'rate')::numeric <> r.rate end) is not false then
      raise exception 'The tax rate of % is not the one in force on the document date. Open the draft and save it again.', x.name using errcode = 'P0001'; end if;
  end loop;

  -- The database works out each tax again for itself.
  execute format('select l.name from public.%I l, jsonb_array_elements(l.parts) p where document_id = $1 and (
      ((p->>''rate'')::numeric, (p->>''igst'')::numeric) is distinct from (case when $2 then 0 else (p->>''rate'')::numeric end, case when $3 then 0 else round((p->>''taxable'')::numeric * (p->>''rate'')::numeric / 100, 2) end)
      or ((p->>''cgst'')::numeric, (p->>''sgst'')::numeric) is distinct from (case when $3 then round((p->>''taxable'')::numeric * (p->>''rate'')::numeric / 200, 2) else 0 end,
                                                                          case when $3 then round((p->>''taxable'')::numeric * (p->>''rate'')::numeric / 200, 2) else 0 end)
      or l.taxable <> (select sum((q->>''taxable'')::numeric) from jsonb_array_elements(l.parts) q)) limit 1', l)
    into x using p_id, (d->>'under_lut')::boolean, d->>'supply' = 'domestic' and d->>'place_of_supply' = v_state;
  if x is not null then raise exception 'The tax on % is not right. Open the draft and save it again.', x.name using errcode = 'P0001'; end if;

  -- The counter row is locked from here to the end of the transaction.
  v_number := app.allocate_number((d->>'gstin_id')::uuid, p_type, v_date);
  execute format('select max(document_date) from public.%I where gstin_id = $1 and document_type = $2 and financial_year = $3', t)
    into v_last using (d->>'gstin_id')::uuid, p_type, app.financial_year(v_date);
  if v_last > v_date then
    raise exception 'A later document is already dated %. Numbers must follow the dates, so use that date or a later one.', to_char(v_last, 'DD-MM-YYYY') using errcode = 'P0001'; end if;
  v_snapshot := app.seller_snapshot((d->>'gstin_id')::uuid, t in ('invoices', 'quotations'))
    || app.buyer_snapshot((d->>'customer_id')::uuid, (d->>'billing_address_id')::uuid, (d->>'shipping_address_id')::uuid);
  if t = 'credit_debit_notes' then
    v_snapshot := v_snapshot || jsonb_build_object('invoice', jsonb_build_object('number', inv.number, 'date', inv.document_date)); end if;
  execute format('update public.%I set status = ''issued'', number = $2, financial_year = $3, snapshot = $4, issued_at = now(), issued_by = app.uid() where id = $1', t)
    using p_id, v_number, app.financial_year(v_date), v_snapshot;

  if t = 'delivery_challans' then
    perform app.post_stock(l, p_type, p_id, (d->>'customer_id')::uuid, v_date, -1, 'challan');
  elsif t = 'invoices' and d->>'challan_id' is null then
    perform app.post_stock(l, p_type, p_id, (d->>'customer_id')::uuid, v_date, -1, 'sale');
  elsif t = 'credit_debit_notes' and (d->>'return_to_stock')::boolean then
    perform app.post_stock(l, p_type, p_id, (d->>'customer_id')::uuid, v_date, 1, 'sale_return');
  end if;
  return v_number;
end $$;

create function app.cancel_document(p_type text, p_id uuid, p_reason text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare t text := app.document_table(p_type); l text; d jsonb;
begin
  -- Sales may cancel a quotation. Cancelling an invoice needs the founder or accountant.
  if t is null or not app.has_role(variadic case t when 'invoices' then '{founder,accountant}'::text[] else app.document_writers(t) end) then
    raise exception 'Not allowed' using errcode = '42501'; end if;
  if length(trim(p_reason)) < 5 then raise exception 'Write a short reason for cancelling.' using errcode = 'P0001'; end if;
  l := case t when 'delivery_challans' then 'delivery_challan_lines' when 'invoices' then 'invoice_lines' when 'credit_debit_notes' then 'credit_debit_note_lines' end;
  if t = 'credit_debit_notes' then -- same lock order as issuing: the invoice is not locked before its note
    perform 1 from public.credit_debit_notes where id = p_id for update;
    perform 1 from public.invoices i join public.credit_debit_notes n on n.invoice_id = i.id where n.id = p_id for update of i;
  end if;
  execute format('select to_jsonb(d) from public.%I d where id = $1 and document_type = $2 for update', t) into d using p_id, p_type;
  if d is null or d->>'status' <> 'issued' then raise exception 'Only an issued document can be cancelled.' using errcode = 'P0001'; end if;
  if t = 'invoices' then
    if exists (select from public.payment_allocations a join public.payments_received r on r.id = a.payment_id and r.status = 'received' where a.invoice_id = p_id) then
      raise exception 'This invoice has a payment. Cancel or move the payment first, or issue a credit note.' using errcode = 'P0001'; end if;
    if exists (select from public.credit_debit_notes where invoice_id = p_id and status = 'issued') then
      raise exception 'This invoice has a credit or debit note, so it cannot be cancelled.' using errcode = 'P0001'; end if;
  elsif t = 'delivery_challans' and exists (select from public.invoices where challan_id = p_id and status <> 'cancelled') then
    raise exception 'An invoice was made from this challan. Cancel or discard that first.' using errcode = 'P0001';
  elsif p_type = 'debit_note' and exists (select from public.invoice_balances where id = (d->>'invoice_id')::uuid and balance < (d->>'total')::numeric) then
    raise exception 'The customer has already paid against this debit note, so it cannot be cancelled.' using errcode = 'P0001';
  end if;
  execute format('update public.%I set status = ''cancelled'', cancelled_at = now(), cancelled_by = app.uid(), cancel_reason = $2 where id = $1', t) using p_id, trim(p_reason);
  if t = 'delivery_challans' or (t = 'invoices' and d->>'challan_id' is null) then
    perform app.post_stock(l, p_type, p_id, (d->>'customer_id')::uuid, app.today(), 1, 'cancelled');
  elsif t = 'credit_debit_notes' and (d->>'return_to_stock')::boolean then
    perform app.post_stock(l, p_type, p_id, (d->>'customer_id')::uuid, app.today(), -1, 'cancelled');
  end if;
  if t in ('invoices', 'credit_debit_notes') then
    perform app.notify_founders('document_cancelled', (select name from public.document_types where code = p_type) || ' ' || (d->>'number') || ' was cancelled',
      trim(p_reason), case t when 'invoices' then '/invoices/' else '/notes/' end || p_id);
  end if;
end $$;

-- ---------------------------------------------------------------- payments
create function app.allocate_payment(p_payment uuid, p_invoice uuid, p_amount numeric) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare p public.payments_received; i public.invoices; v numeric;
begin
  if not app.has_role('founder', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into p from public.payments_received where id = p_payment for update;
  select * into i from public.invoices where id = p_invoice for update;
  if p.status is distinct from 'received' or i.status is distinct from 'issued' then raise exception 'The payment or invoice is not in force.' using errcode = 'P0001'; end if;
  if (p.customer_id, p.gstin_id) is distinct from (i.customer_id, i.gstin_id) then
    raise exception 'The payment and the invoice belong to different customers or GSTINs.' using errcode = 'P0001'; end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then raise exception 'Enter an amount above zero.' using errcode = 'P0001'; end if;
  select unused into v from public.payment_balances where id = p_payment;
  if p_amount > v then raise exception 'Only Rs % of this payment is left to use.', v using errcode = 'P0001'; end if;
  select balance into v from public.invoice_balances where id = p_invoice;
  if p_amount > v then raise exception 'Only Rs % is due on invoice %.', v, i.number using errcode = 'P0001'; end if;
  insert into public.payment_allocations (payment_id, invoice_id, amount) values (p_payment, p_invoice, p_amount);
end $$;

-- p_allocations: [{"invoice_id", "amount"}]. p_voucher is set for an advance.
create function app.record_payment(p_request uuid, p_gstin uuid, p_customer uuid, p_date date, p_amount numeric, p_tds numeric, p_mode text, p_reference text, p_notes text,
                                   p_allocations jsonb, p_voucher jsonb) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare v_id uuid; a record; v_number text; v_voucher jsonb := p_voucher; v_billing uuid; v_last date;
begin
  if not app.has_role('founder', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request::text, 0));
  select id into v_id from public.payments_received where request_id = p_request;
  if v_id is not null then return v_id; end if;
  if p_date > app.today() then raise exception 'The date cannot be in the future.' using errcode = 'P0001'; end if;
  if p_voucher is not null then
    if (p_voucher->>'taxable')::numeric + (p_voucher->>'cgst')::numeric + (p_voucher->>'sgst')::numeric + (p_voucher->>'igst')::numeric <> p_amount + p_tds then
      raise exception 'The tax on the advance does not add up.' using errcode = 'P0001'; end if;
    select id into v_billing from public.addresses where customer_id = p_customer and kind = 'billing' and is_active;
    v_number := app.allocate_number(p_gstin, 'receipt_voucher', p_date);
    select max(received_on) into v_last from public.payments_received where gstin_id = p_gstin and financial_year = app.financial_year(p_date);
    if v_last > p_date then raise exception 'A later receipt voucher is already dated %. Use that date or a later one.', to_char(v_last, 'DD-MM-YYYY') using errcode = 'P0001'; end if;
    v_voucher := p_voucher || app.seller_snapshot(p_gstin, false) || app.buyer_snapshot(p_customer, v_billing, null);
  end if;
  insert into public.payments_received (request_id, gstin_id, customer_id, received_on, amount, tds_amount, mode, reference, notes, voucher_number, financial_year, voucher)
  values (p_request, p_gstin, p_customer, p_date, p_amount, p_tds, p_mode, p_reference, p_notes, v_number, case when v_number is not null then app.financial_year(p_date) end, v_voucher)
  returning id into v_id;
  for a in select (x->>'invoice_id')::uuid as invoice_id, (x->>'amount')::numeric as amount from jsonb_array_elements(p_allocations) x order by 1 loop
    perform app.allocate_payment(v_id, a.invoice_id, a.amount);
  end loop;
  return v_id;
end $$;

create function app.cancel_payment(p_id uuid, p_reason text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare p public.payments_received;
begin
  if not app.has_role('founder', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if length(trim(p_reason)) < 5 then raise exception 'Write a short reason for cancelling.' using errcode = 'P0001'; end if;
  select * into p from public.payments_received where id = p_id for update;
  if p.status is distinct from 'received' then raise exception 'This payment has already been cancelled.' using errcode = 'P0001'; end if;
  update public.payments_received set status = 'cancelled', cancel_reason = trim(p_reason) where id = p_id;
  perform app.notify_founders('payment_cancelled', 'A payment of Rs ' || (p.amount + p.tds_amount) || ' was cancelled', trim(p_reason), '/payments/' || p_id);
end $$;

-- ------------------------------------------------------------ manual stock
create function app.adjust_stock(p_item uuid, p_date date, p_quantity numeric, p_reason text, p_note text, p_serials text[]) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare i public.items; s text; v_status text;
begin
  if not app.has_role('founder', 'accountant', 'store') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_reason not in ('opening', 'adjustment') then raise exception 'Choose opening stock or a correction.' using errcode = 'P0001'; end if;
  if p_date > app.today() then raise exception 'The date cannot be in the future.' using errcode = 'P0001'; end if;
  select * into i from public.items where id = p_item for update;
  if not coalesce(i.track_stock, false) then raise exception 'Stock is not kept for this item.' using errcode = 'P0001'; end if;
  if p_reason = 'opening' and (p_quantity < 0 or exists (select from public.stock_movements where item_id = p_item and reason = 'opening')) then
    raise exception 'Opening stock can be entered once, and must be above zero. Use a correction instead.' using errcode = 'P0001'; end if;
  insert into public.stock_movements (item_id, moved_on, quantity, reason, note) values (p_item, p_date, p_quantity, p_reason, p_note);
  if i.track_serials then
    if cardinality(p_serials) <> abs(p_quantity) then
      raise exception 'Enter % serial number(s). There are %.', abs(p_quantity)::float8, cardinality(p_serials) using errcode = 'P0001'; end if;
    foreach s in array p_serials loop
      select status into v_status from public.serial_numbers where item_id = p_item and serial = s for update;
      if p_quantity > 0 then
        if v_status is not null then raise exception 'Serial number % is already recorded.', s using errcode = 'P0001'; end if;
        insert into public.serial_numbers (item_id, serial, status) values (p_item, s, 'in_stock');
      else
        if v_status is distinct from 'in_stock' then raise exception 'Serial number % is not in stock.', s using errcode = 'P0001'; end if;
        update public.serial_numbers set status = 'out' where item_id = p_item and serial = s;
      end if;
    end loop;
  end if;
end $$;

grant execute on function app.issue_document(text, uuid, text), app.cancel_document(text, uuid, text), app.allocate_payment(uuid, uuid, numeric),
  app.record_payment(uuid, uuid, uuid, date, numeric, numeric, text, text, text, jsonb, jsonb), app.cancel_payment(uuid, text),
  app.adjust_stock(uuid, date, numeric, text, text, text[]) to app_user;

-- For the PDF preview of a draft the caller may read. Leaves out the bank account.
create function app.draft_snapshot(p_type text, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare t text := app.document_table(p_type); d jsonb;
begin
  if t is null or not app.has_role(variadic case t when 'delivery_challans' then '{founder,accountant,sales,store,ca}'::text[] else '{founder,accountant,sales,ca}'::text[] end) then
    raise exception 'Not allowed' using errcode = '42501'; end if;
  execute format('select to_jsonb(x) from public.%I x where id = $1 and status = ''draft''', t) into d using p_id;
  if d is null then return null; end if;
  return app.seller_snapshot((d->>'gstin_id')::uuid, false) || app.buyer_snapshot((d->>'customer_id')::uuid, (d->>'billing_address_id')::uuid, (d->>'shipping_address_id')::uuid)
    || case when t = 'credit_debit_notes' then (select jsonb_build_object('invoice', jsonb_build_object('number', number, 'date', document_date)) from public.invoices where id = (d->>'invoice_id')::uuid) else '{}'::jsonb end;
end $$;
grant execute on function app.draft_snapshot(text, uuid) to app_user;
