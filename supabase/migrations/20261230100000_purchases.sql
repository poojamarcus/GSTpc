-- Purchases: orders, goods receipts, vendor bills, vendor payments, expenses, attached files.
--
-- As in sales, drafts are ordinary rows. Sending an order, receiving goods, approving a
-- bill and paying go only through the functions below.

alter table public.vendors add column msme_agreement boolean not null default false;

-- ------------------------------------------------------------- legal limits
create table public.compliance_limits (
  id uuid primary key default gen_random_uuid(),
  code text not null check (code in ('msme_no_agreement', 'msme_longest', 'credit_unpaid')),
  days int not null check (days between 1 and 1000),
  effective_from date not null, effective_to date,
  source text not null check (trim(source) <> ''),
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  constraint limits_no_overlap exclude using gist (code with =, daterange(effective_from, effective_to, '[]') with &&)
);
insert into public.compliance_limits (code, days, effective_from, source) values
  ('msme_no_agreement', 15, '2017-07-01', 'MSMED Act 2006, section 15 (no written agreement). Not opened at source.'),
  ('msme_longest', 45, '2017-07-01', 'MSMED Act 2006, section 15 (written agreement). Not opened at source.'),
  ('credit_unpaid', 180, '2017-07-01', 'CGST Act 2017, section 16(2), second proviso');
create function app.limit_on(p_code text, p_date date) returns int language sql stable set search_path = '' as $$
  select days from public.compliance_limits where code = p_code and p_date between effective_from and coalesce(effective_to, 'infinity') $$;

-- "inv-0012/26", "INV0012-26" and "INV 12/26" are the same bill to a person. Case, signs and leading
-- zeros are ignored, but a gap between two numbers stays, so 1/12 and 11/2 are different.
create function app.normalise_bill(p text) returns text language sql immutable set search_path = '' as $$
  select trim(regexp_replace(regexp_replace(regexp_replace(upper(p), '[^A-Z0-9]+', ' ', 'g'), '(^|[^0-9])0+(?=[0-9])', '\1', 'g'), '(?<=[A-Z]) | (?=[A-Z])', '', 'g')) $$;

-- --------------------------------------------------------------- documents
create table public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  gstin_id uuid not null references public.gstin_registrations (id),
  vendor_id uuid not null references public.vendors (id),
  status text not null default 'draft' check (status in ('draft', 'sent', 'closed', 'cancelled')),
  number text, financial_year text,
  document_date date not null, expected_date date,
  delivery_address text not null check (trim(delivery_address) <> ''),
  vendor_reference text not null default '',
  interstate boolean not null,
  notes text not null default '', terms text not null default '',
  taxable numeric(14,2) not null, cgst numeric(14,2) not null, sgst numeric(14,2) not null, igst numeric(14,2) not null, total numeric(14,2) not null,
  snapshot jsonb, sent_at timestamptz, sent_by uuid, end_reason text,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  check ((status = 'draft') = (number is null)), check ((status = 'draft') = (snapshot is null)),
  check ((status in ('closed', 'cancelled')) = (end_reason is not null)),
  check (expected_date is null or expected_date >= document_date),
  check (total = taxable + cgst + sgst + igst), check (cgst = sgst and (cgst = 0 or igst = 0))
);
create unique index purchase_orders_number on public.purchase_orders (gstin_id, financial_year, upper(number)) where number is not null;
create index on public.purchase_orders (vendor_id);

create table public.goods_receipts (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null unique,
  gstin_id uuid not null references public.gstin_registrations (id),
  vendor_id uuid not null references public.vendors (id),
  purchase_order_id uuid references public.purchase_orders (id),
  number text not null, financial_year text not null,
  received_on date not null,
  vendor_challan text not null default '', vehicle_number text not null default '', notes text not null default '',
  status text not null default 'received' check (status in ('received', 'cancelled')),
  cancel_reason text,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  check ((status = 'cancelled') = (cancel_reason is not null))
);
create unique index goods_receipts_number on public.goods_receipts (gstin_id, financial_year, upper(number));
create index on public.goods_receipts (vendor_id);
create index on public.goods_receipts (purchase_order_id);
create table public.goods_receipt_lines (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid not null references public.goods_receipts (id),
  position int not null check (position > 0),
  item_id uuid references public.items (id),
  name text not null check (trim(name) <> ''), unit text not null references public.units (code),
  quantity numeric(14,3) not null check (quantity > 0),
  serials text[] not null default '{}',
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  unique (receipt_id, position)
);
create index on public.goods_receipt_lines (item_id);

-- A vendor's bill, or a vendor's credit note against one.
create table public.purchase_bills (
  id uuid primary key default gen_random_uuid(),
  document_type text not null check (document_type in ('bill', 'credit_note')),
  gstin_id uuid not null references public.gstin_registrations (id),
  vendor_id uuid not null references public.vendors (id),
  vendor_key text not null, -- the vendor's GSTIN, or the vendor itself when it has none
  status text not null default 'draft' check (status in ('draft', 'approved', 'cancelled')),
  bill_number text not null check (trim(bill_number) <> ''),
  normalised_number text not null generated always as
    (app.normalise_bill(bill_number)) stored,
  bill_date date not null,
  financial_year text not null generated always as (app.financial_year(bill_date)) stored,
  received_on date not null, -- goods or service accepted; the legal payment limit counts from here
  due_date date,
  purchase_order_id uuid references public.purchase_orders (id),
  receipt_id uuid references public.goods_receipts (id),
  against_bill_id uuid references public.purchase_bills (id),
  interstate boolean not null, reverse_charge boolean not null default false,
  notes text not null default '',
  taxable numeric(14,2) not null, cgst numeric(14,2) not null, sgst numeric(14,2) not null, igst numeric(14,2) not null,
  round_off numeric(4,2) not null default 0 check (abs(round_off) <= 1), total numeric(14,2) not null check (total >= 0),
  difference_note text not null default '',
  vendor_snapshot jsonb, approved_at timestamptz, approved_by uuid,
  cancel_reason text,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  check ((document_type = 'credit_note') = (against_bill_id is not null)),
  check ((status = 'draft') = (vendor_snapshot is null)),
  check ((status = 'cancelled') = (cancel_reason is not null)),
  check (due_date is null or due_date >= bill_date),
  check (total = taxable + round_off + case when reverse_charge then 0 else cgst + sgst + igst end),
  check (cgst = sgst and (cgst = 0 or igst = 0))
);
create index on public.purchase_bills (vendor_id);
create index on public.purchase_bills (purchase_order_id);
create index on public.purchase_bills (against_bill_id);
create index on public.purchase_bills (bill_date desc);

do $$ declare t text; p text; begin
  for t, p in values ('purchase_order_lines', 'purchase_orders'), ('purchase_bill_lines', 'purchase_bills') loop
    execute format($t$
      create table public.%1$I (
        id uuid primary key default gen_random_uuid(),
        document_id uuid not null references public.%2$I (id) on delete cascade,
        position int not null check (position > 0),
        item_id uuid references public.items (id), -- empty for freight and other charges
        name text not null check (trim(name) <> ''), description text not null default '',
        hsn text not null default '' check (hsn ~ '^([0-9]{4}|[0-9]{6}|[0-9]{8})?$'),
        unit text not null references public.units (code),
        quantity numeric(14,3) not null check (quantity > 0),
        unit_price numeric(16,4) not null,
        discount_percent numeric(5,2) not null default 0 check (discount_percent between 0 and 100),
        rate numeric(5,2) not null check (rate between 0 and 100),
        taxable numeric(14,2) not null, cgst numeric(14,2) not null, sgst numeric(14,2) not null, igst numeric(14,2) not null,
        created_at timestamptz not null default now(), created_by uuid,
        updated_at timestamptz not null default now(), updated_by uuid,
        unique (document_id, position),
        -- The database works each line out for itself.
        constraint %3$I check (taxable = round(quantity * unit_price, 2) - round(round(quantity * unit_price, 2) * discount_percent / 100, 2)
          and cgst = sgst and ((igst = 0 and cgst = round(taxable * rate / 200, 2)) or (cgst = 0 and igst = round(taxable * rate / 100, 2))))
      )$t$, t, p, t || '_sums');
    execute format('create index on public.%I (item_id)', t);
  end loop;
end $$;
alter table public.purchase_order_lines add check (unit_price >= 0);
alter table public.purchase_bill_lines add column credit text not null default 'eligible' check (credit in ('eligible', 'blocked', 'reverse_charge', 'pending', 'none')),
  add constraint credit_needs_tax check ((credit = 'none') = (rate = 0));

-- ---------------------------------------------------------------- payments
create table public.payments_made (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null unique,
  vendor_id uuid not null references public.vendors (id),
  paid_on date not null,
  amount numeric(14,2) not null check (amount >= 0), tds_amount numeric(14,2) not null default 0 check (tds_amount >= 0),
  mode text not null check (mode in ('bank', 'upi', 'cheque', 'cash', 'card')),
  reference text not null default '', notes text not null default '',
  status text not null default 'paid' check (status in ('paid', 'cancelled')), cancel_reason text,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  check (amount + tds_amount > 0), check ((status = 'cancelled') = (cancel_reason is not null))
);
create index on public.payments_made (vendor_id);
create table public.payment_made_allocations (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments_made (id),
  bill_id uuid not null references public.purchase_bills (id),
  amount numeric(14,2) not null check (amount > 0),
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid
);
create index on public.payment_made_allocations (payment_id);
create index on public.payment_made_allocations (bill_id);

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null unique,
  spent_on date not null,
  category text not null check (category in ('rent', 'travel', 'fuel', 'salary', 'electricity', 'phone_internet', 'office', 'repairs', 'professional', 'bank_charges', 'insurance', 'marketing', 'other')),
  paid_to text not null check (trim(paid_to) <> ''),
  description text not null default '',
  amount numeric(14,2) not null check (amount > 0),
  mode text not null check (mode in ('bank', 'upi', 'cheque', 'cash', 'card')), reference text not null default '',
  status text not null default 'recorded' check (status in ('recorded', 'cancelled')), cancel_reason text,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  check ((status = 'cancelled') = (cancel_reason is not null))
);
create index on public.expenses (spent_on desc);

-- A file waits without an owner until its bill is entered.
create table public.attachments (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid references public.purchase_bills (id) on delete set null,
  expense_id uuid references public.expenses (id),
  file_name text not null check (trim(file_name) <> ''),
  content_type text not null check (content_type in ('application/pdf', 'image/png', 'image/jpeg')),
  size int not null check (size between 1 and 4194304),
  path text not null unique, sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  check (num_nonnulls(bill_id, expense_id) <= 1)
);
create index on public.attachments (bill_id);
create index on public.attachments (expense_id);
create index on public.attachments (sha256);
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('purchases', 'purchases', false, 4194304, '{application/pdf,image/png,image/jpeg}');

-- ------------------------------------------------------------------- stock
alter table public.stock_movements drop constraint stock_movements_reason_check,
  add constraint stock_movements_reason_check check (reason in ('opening', 'adjustment', 'sale', 'challan', 'sale_return', 'receipt', 'cancelled'));

-- ------------------------------------------------------------------ guards
create function app.guard_purchase() returns trigger language plpgsql set search_path = '' as $$
declare skip text[] := '{status,end_reason,cancel_reason,updated_at,updated_by}';
begin
  -- Computed columns are still empty here; they follow the number and date, which are compared.
  if tg_table_name = 'purchase_bills' then skip := skip || '{normalised_number,financial_year}'; end if;
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then raise exception 'Only a draft can be deleted. Cancel this instead.' using errcode = 'P0001'; end if;
    return old;
  end if;
  if old.status <> 'draft' and not (old.status in ('sent', 'approved') and new.status in ('closed', 'cancelled') and to_jsonb(new) - skip = to_jsonb(old) - skip) then
    raise exception 'This has been finalised and cannot be changed. Cancel it and enter it again.' using errcode = 'P0001';
  end if;
  return new;
end $$;

-- Same vendor GSTIN, same number, same financial year: the same bill twice.
create function app.guard_duplicate_bill() returns trigger language plpgsql security definer set search_path = '' as $$
declare d record;
begin
  if new.status = 'cancelled' then return new; end if;
  if new.status = 'draft' then select coalesce(gstin, id::text) into new.vendor_key from public.vendors where id = new.vendor_id; end if;
  select b.bill_number, b.bill_date, b.status into d from public.purchase_bills b
   where b.vendor_key = new.vendor_key and b.document_type = new.document_type and b.status <> 'cancelled' and b.id <> new.id
     and b.financial_year = app.financial_year(new.bill_date)
     and b.normalised_number = app.normalise_bill(new.bill_number);
  if found then
    raise exception 'This looks like a duplicate. Number % dated % from this vendor is already here%.', d.bill_number, to_char(d.bill_date, 'DD-MM-YYYY'),
      case d.status when 'draft' then ' as a draft' else '' end using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger a_duplicate before insert or update on public.purchase_bills for each row execute function app.guard_duplicate_bill();
-- Holds even when two people save at the same moment.
create unique index duplicate_bill on public.purchase_bills (vendor_key, financial_year, document_type, normalised_number) where status <> 'cancelled';

-- After approval only one thing about a line may still change: undecided input credit gets decided.
create function app.guard_credit() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.credit <> 'pending' or to_jsonb(new) - '{credit,updated_at,updated_by}'::text[] <> to_jsonb(old) - '{credit,updated_at,updated_by}'::text[] then
    raise exception 'A finalised bill cannot be changed. Cancel it and enter it again.' using errcode = 'P0001'; end if;
  return new;
end $$;

create function app.guard_attachment() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_final boolean := old.expense_id is not null or exists (select from public.purchase_bills where id = old.bill_id and status <> 'draft');
begin
  if v_final then raise exception 'This file belongs to a finalised record and must be kept.' using errcode = 'P0001'; end if;
  if tg_op = 'DELETE' then return old; end if;
  if to_jsonb(new) - '{bill_id,expense_id,updated_at,updated_by}'::text[] <> to_jsonb(old) - '{bill_id,expense_id,updated_at,updated_by}'::text[] then
    raise exception 'A stored file cannot be replaced.' using errcode = 'P0001'; end if;
  return new;
end $$;

do $$ declare t text; begin
  foreach t in array array['compliance_limits', 'purchase_orders', 'purchase_bills', 'goods_receipts', 'goods_receipt_lines', 'payments_made', 'payment_made_allocations', 'expenses', 'attachments'] loop
    perform app.protect_table(('public.' || t)::regclass);
  end loop;
  foreach t in array array['purchase_orders', 'purchase_bills'] loop
    execute format('create trigger guard_purchase before update or delete on public.%I for each row execute function app.guard_purchase()', t);
    perform app.protect_table(('public.' || rtrim(t, 's') || '_lines')::regclass, false);
    execute format('create trigger guard_line before insert or update or delete on public.%I for each row execute function app.guard_line(%L)', rtrim(t, 's') || '_lines', t);
  end loop;
  foreach t in array array['goods_receipts', 'payments_made', 'expenses'] loop
    execute format('create trigger guard_ledger before update or delete on public.%I for each row execute function app.guard_ledger(''status'', ''cancel_reason'', ''updated_at'', ''updated_by'')', t);
  end loop;
  foreach t in array array['goods_receipt_lines', 'payment_made_allocations'] loop
    execute format('create trigger guard_ledger before update or delete on public.%I for each row execute function app.guard_ledger()', t);
  end loop;
end $$;
drop trigger guard_line on public.purchase_bill_lines;
create trigger guard_line before insert or delete on public.purchase_bill_lines for each row execute function app.guard_line('purchase_bills');
create trigger guard_credit before update on public.purchase_bill_lines for each row execute function app.guard_credit();
create trigger z_audit_credit after update on public.purchase_bill_lines for each row execute function app.audit_row();
alter table public.purchase_bill_lines enable always trigger z_audit_credit;
create trigger guard_attachment before update or delete on public.attachments for each row execute function app.guard_attachment();
-- A cancelled entry stays cancelled.
create or replace function app.guard_ledger() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' or to_jsonb(new) - tg_argv is distinct from to_jsonb(old) - tg_argv or to_jsonb(old)->>'status' = 'cancelled' then
    raise exception 'This entry cannot be changed. Cancel it and enter it again.' using errcode = 'P0001';
  end if;
  return new;
end $$;

-- ----------------------------------------------------------- who may do what
do $$
declare office text[] := '{founder,accountant}'; books text[] := '{founder,accountant,ca}'; goods text[] := '{founder,accountant,store,ca}';
  t text; r text[]; cols text;
begin
  perform app.allow('compliance_limits', goods, '{}');
  perform app.allow('goods_receipts', goods, '{}');
  perform app.allow('goods_receipt_lines', goods, '{}');
  perform app.allow('payments_made', books, '{}');
  perform app.allow('payment_made_allocations', books, '{}');
  perform app.allow('expenses', books, '{}');
  foreach t in array array['purchase_orders', 'purchase_bills'] loop
    r := case t when 'purchase_orders' then goods else books end;
    select string_agg(quote_ident(column_name), ', ') into cols from information_schema.columns
     where table_schema = 'public' and table_name = t and is_generated = 'NEVER' and column_name not in ('id', 'status', 'number', 'financial_year', 'snapshot', 'sent_at', 'sent_by', 'end_reason',
       'vendor_key', 'vendor_snapshot', 'difference_note', 'approved_at', 'approved_by', 'cancel_reason', 'created_at', 'created_by', 'updated_at', 'updated_by');
    execute format('grant select, delete, insert (%s), update (%s) on public.%I to app_user', cols, cols, t);
    execute format('create policy r on public.%I for select to app_user using ((select app.has_role(variadic %L::text[])))', t, r);
    execute format('create policy i on public.%I for insert to app_user with check ((select app.has_role(variadic %L::text[])))', t, office);
    execute format('create policy u on public.%I for update to app_user using (status = ''draft'' and (select app.has_role(variadic %L::text[]))) with check (status = ''draft'')', t, office);
    execute format('create policy d on public.%I for delete to app_user using (status = ''draft'' and (select app.has_role(variadic %L::text[])))', t, office);
    t := rtrim(t, 's') || '_lines';
    execute format('grant select, insert, delete on public.%I to app_user', t);
    execute format('create policy r on public.%I for select to app_user using ((select app.has_role(variadic %L::text[])))', t, r);
    execute format('create policy i on public.%I for insert to app_user with check ((select app.has_role(variadic %L::text[])))', t, office);
    execute format('create policy d on public.%I for delete to app_user using ((select app.has_role(variadic %L::text[])))', t, office);
  end loop;
end $$;
-- Store staff can photograph a bill, and see only what they sent in.
grant select, delete, insert (file_name, content_type, size, path, sha256), update (bill_id, expense_id) on public.attachments to app_user;
create policy r on public.attachments for select to app_user using ((select app.has_role('founder', 'accountant', 'ca')) or (created_by = (select app.uid()) and (select app.has_role('store'))));
create policy i on public.attachments for insert to app_user with check ((select app.has_role('founder', 'accountant', 'store')));
create policy u on public.attachments for update to app_user using ((select app.has_role('founder', 'accountant'))) with check ((select app.has_role('founder', 'accountant')));
create policy d on public.attachments for delete to app_user using ((select app.has_role('founder', 'accountant')) or (created_by = (select app.uid()) and bill_id is null and (select app.has_role('store'))));

-- ------------------------------------------------------- balances and matching
create view public.bill_balances with (security_invoker = true) as
  select b.id, b.vendor_id, b.total, coalesce(p.paid, 0) as paid, coalesce(c.credited, 0) as credited,
         case when b.status = 'approved' then b.total - coalesce(p.paid, 0) - coalesce(c.credited, 0) else 0 end as balance,
         -- Micro and small vendors only. The agreed date counts only with a written agreement.
         case when v.msme_status in ('micro', 'small') then b.received_on + case when v.msme_agreement
           then least(greatest(v.credit_days, 1), app.limit_on('msme_longest', b.received_on)) else app.limit_on('msme_no_agreement', b.received_on) end end as msme_date,
         case when b.cgst + b.sgst + b.igst > 0 and not b.reverse_charge then b.bill_date + app.limit_on('credit_unpaid', b.bill_date) end as credit_date
    from public.purchase_bills b join public.vendors v on v.id = b.vendor_id
    left join (select a.bill_id, sum(a.amount) as paid from public.payment_made_allocations a join public.payments_made m on m.id = a.payment_id and m.status = 'paid' group by 1) p on p.bill_id = b.id
    left join (select against_bill_id, sum(total) as credited from public.purchase_bills where document_type = 'credit_note' and status = 'approved' group by 1) c on c.against_bill_id = b.id
   where b.document_type = 'bill';
create view public.payment_made_balances with (security_invoker = true) as
  select m.id, m.vendor_id, case when m.status = 'paid' then m.amount + m.tds_amount - coalesce(sum(a.amount), 0) else 0 end as unused
    from public.payments_made m left join public.payment_made_allocations a on a.payment_id = m.id group by m.id;
-- Lines are compared by item, or by name when there is no item.
create view public.order_lines_progress with (security_invoker = true) as
  select o.id as order_id, l.key, l.item_id, l.name, l.unit, l.ordered, l.price, l.first, coalesce(r.received, 0) as received
    from public.purchase_orders o
    join (select document_id, coalesce(item_id::text, lower(trim(name))) as key, (array_agg(item_id))[1] as item_id, min(name) as name, min(unit) as unit, sum(quantity) as ordered,
                 sum(taxable) / sum(quantity) as price, min(position) as first from public.purchase_order_lines group by 1, 2) l on l.document_id = o.id
    left join (select g.purchase_order_id, coalesce(x.item_id::text, lower(trim(x.name))) as key, sum(x.quantity) as received
                 from public.goods_receipt_lines x join public.goods_receipts g on g.id = x.receipt_id and g.status = 'received' group by 1, 2) r on r.purchase_order_id = o.id and r.key = l.key;
create view public.order_status with (security_invoker = true) as
  select o.id, case when o.status <> 'sent' then o.status when p.done then 'received' when p.started then 'partly_received' else 'sent' end as status
    from public.purchase_orders o left join (select order_id, bool_and(received >= ordered) as done, bool_or(received > 0) as started from public.order_lines_progress group by 1) p on p.order_id = o.id;

-- Three-way match: this bill, with other approved bills for the same order or receipt, against what was ordered and received.
create function app.match_bill(p_id uuid) returns table (name text, unit text, ordered numeric, received numeric, billed numeric, order_price numeric, bill_price numeric, issues text[])
language sql stable set search_path = '' as $$
  with b as (select * from public.purchase_bills where id = p_id and document_type = 'bill' and num_nonnulls(purchase_order_id, receipt_id) > 0),
  mine as (select coalesce(l.item_id::text, lower(trim(l.name))) as key, min(l.name) as name, min(l.unit) as unit, sum(l.quantity) as q, sum(l.taxable) / sum(l.quantity) as price
             from b join public.purchase_bill_lines l on l.document_id = b.id group by 1),
  others as (select coalesce(l.item_id::text, lower(trim(l.name))) as key, sum(l.quantity) as q from b
               join public.purchase_bills x on x.id <> b.id and x.status = 'approved' and x.document_type = 'bill'
                and (x.purchase_order_id = b.purchase_order_id or (b.purchase_order_id is null and x.receipt_id = b.receipt_id))
               join public.purchase_bill_lines l on l.document_id = x.id group by 1),
  got as (select coalesce(l.item_id::text, lower(trim(l.name))) as key, sum(l.quantity) as q from b
            join public.goods_receipts g on g.status = 'received' and (g.purchase_order_id = b.purchase_order_id or (b.purchase_order_id is null and g.id = b.receipt_id))
            join public.goods_receipt_lines l on l.receipt_id = g.id group by 1),
  ord as (select p.key, p.ordered as q, p.price from b join public.order_lines_progress p on p.order_id = b.purchase_order_id),
  j as (select m.name, m.unit, o.q as ordered, coalesce(g.q, 0) as received, m.q + coalesce(x.q, 0) as billed, round(o.price, 4) as op, round(m.price, 4) as bp, b.purchase_order_id is not null as has_order
          from mine m cross join b left join ord o using (key) left join got g using (key) left join others x using (key))
  select name, unit, ordered, received, billed, op, bp, array_remove(array[
      case when has_order and ordered is null then 'not_ordered' end,
      case when billed > ordered then 'over_order' end,
      case when billed > received and (ordered is not null or not has_order) then 'not_received' end,
      case when abs(bp - op) > 0.01 then 'price' end], null) from j order by name $$;

revoke all on public.bill_balances, public.payment_made_balances, public.order_lines_progress, public.order_status from public, anon, authenticated, service_role;
grant select on public.bill_balances, public.payment_made_balances, public.order_lines_progress, public.order_status to app_user;

-- --------------------------------------------------------- purchase orders
create function app.vendor_snapshot(p_vendor uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', v.name, 'gstin', v.gstin, 'pan', v.pan, 'registration', v.registration, 'msme_status', v.msme_status,
    'address', (select to_jsonb(x) from (select line1, line2, city, state_code, pincode, country from public.addresses where vendor_id = v.id and kind = 'billing' and is_active) x))
    from public.vendors v where v.id = p_vendor $$;
create function app.check_purchase(p_table text, p_id uuid, p_vendor uuid, p_interstate boolean, p_reverse boolean, p_taxable numeric, p_cgst numeric, p_igst numeric, p_slack numeric) returns void
language plpgsql stable security definer set search_path = '' as $$
declare x record; v public.vendors;
begin
  select * into v from public.vendors where id = p_vendor and is_active;
  if v.id is null then raise exception 'This vendor is not in use.' using errcode = 'P0001'; end if;
  execute format('select count(*) as n, sum(taxable) as t, sum(cgst) as c, sum(igst) as i, sum(rate) as r from public.%I where document_id = $1', p_table) into x using p_id;
  if x.n = 0 then raise exception 'Add at least one line.' using errcode = 'P0001'; end if;
  if x.t <> p_taxable or abs(x.c - p_cgst) > p_slack or abs(x.i - p_igst) > p_slack then
    raise exception 'The totals do not match the lines. Open the draft and save it again.' using errcode = 'P0001'; end if;
  if (case when p_interstate then x.c + p_cgst else x.i + p_igst end) <> 0 then raise exception 'Choose either CGST and SGST, or IGST.' using errcode = 'P0001'; end if;
  if v.registration <> 'registered' and not p_reverse and x.r > 0 then
    raise exception 'This vendor cannot charge GST, so the tax rate must be 0. If you pay the GST yourself, choose reverse charge.' using errcode = 'P0001'; end if;
end $$;

create function app.send_order(p_id uuid, p_expected text) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare o public.purchase_orders; v_number text;
begin
  if not app.has_role('founder', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into o from public.purchase_orders where id = p_id for update;
  if o.status is distinct from 'draft' then raise exception 'This order is no longer a draft.' using errcode = 'P0001'; end if;
  if o.updated_at::text <> p_expected then raise exception 'This draft changed while you had it open. Refresh the page and check it again.' using errcode = 'P0001'; end if;
  if o.document_date > app.today() then raise exception 'The date cannot be in the future.' using errcode = 'P0001'; end if;
  perform app.check_purchase('purchase_order_lines', p_id, o.vendor_id, o.interstate, false, o.taxable, o.cgst, o.igst, 0);
  v_number := app.allocate_number(o.gstin_id, 'purchase_order', o.document_date);
  update public.purchase_orders set status = 'sent', number = v_number, financial_year = app.financial_year(o.document_date), sent_at = now(), sent_by = app.uid(),
    snapshot = app.seller_snapshot(o.gstin_id, false) || jsonb_build_object('vendor', app.vendor_snapshot(o.vendor_id)) where id = p_id;
  return v_number;
end $$;

-- p_status: closed (nothing more is expected) or cancelled (nothing ever came).
create function app.end_order(p_id uuid, p_status text, p_reason text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare o public.purchase_orders;
begin
  if not app.has_role('founder', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_status not in ('closed', 'cancelled') then raise exception 'Choose close or cancel.' using errcode = 'P0001'; end if;
  if length(trim(p_reason)) < 5 then raise exception 'Write a short reason.' using errcode = 'P0001'; end if;
  select * into o from public.purchase_orders where id = p_id for update;
  if o.status is distinct from 'sent' then raise exception 'Only an open order can be closed or cancelled.' using errcode = 'P0001'; end if;
  if p_status = 'cancelled' and (exists (select from public.goods_receipts where purchase_order_id = p_id and status = 'received')
      or exists (select from public.purchase_bills where purchase_order_id = p_id and status <> 'cancelled')) then
    raise exception 'Goods or a bill have already come for this order. Close it instead.' using errcode = 'P0001'; end if;
  update public.purchase_orders set status = p_status, end_reason = trim(p_reason) where id = p_id;
end $$;

-- --------------------------------------------------------- goods receipts
-- p_lines: [{"item_id", "name", "unit", "quantity", "serials": []}]
create function app.receive_goods(p_request uuid, p_gstin uuid, p_vendor uuid, p_order uuid, p_date date, p_challan text, p_vehicle text, p_notes text, p_lines jsonb) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare v_id uuid; o public.purchase_orders; l record; i public.items; s text; n record; v_number text;
begin
  if not app.has_role('founder', 'accountant', 'store') then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request::text, 0));
  select id into v_id from public.goods_receipts where request_id = p_request;
  if v_id is not null then return v_id; end if;
  if p_date > app.today() then raise exception 'The date cannot be in the future.' using errcode = 'P0001'; end if;
  if jsonb_array_length(p_lines) = 0 then raise exception 'Enter what was received.' using errcode = 'P0001'; end if;
  if p_order is not null then
    select * into o from public.purchase_orders where id = p_order for update;
    if o.status is distinct from 'sent' then raise exception 'This order is not open.' using errcode = 'P0001'; end if;
    if p_date < o.document_date then raise exception 'The goods cannot arrive before the order was made.' using errcode = 'P0001'; end if;
    p_gstin := o.gstin_id; p_vendor := o.vendor_id;
  elsif not exists (select from public.vendors where id = p_vendor and is_active) then raise exception 'This vendor is not in use.' using errcode = 'P0001';
  end if;
  v_number := app.allocate_number(p_gstin, 'goods_receipt', p_date);
  insert into public.goods_receipts (request_id, gstin_id, vendor_id, purchase_order_id, number, financial_year, received_on, vendor_challan, vehicle_number, notes)
  values (p_request, p_gstin, p_vendor, p_order, v_number, app.financial_year(p_date), p_date, p_challan, p_vehicle, p_notes) returning id into v_id;
  for l in select ord, (x->>'item_id')::uuid as item_id, x->>'name' as name, x->>'unit' as unit, (x->>'quantity')::numeric as quantity,
                  array(select jsonb_array_elements_text(coalesce(x->'serials', '[]'))) as serials
             from jsonb_array_elements(p_lines) with ordinality j (x, ord) order by (x->>'item_id'), ord loop
    i := null;
    if l.item_id is not null then
      select * into i from public.items where id = l.item_id;
      if i.id is null then raise exception 'An item was not found.' using errcode = 'P0001'; end if;
      l.name := i.name; l.unit := i.unit;
    end if;
    if p_order is not null and not exists (select from public.order_lines_progress where order_id = p_order and key = coalesce(l.item_id::text, lower(trim(l.name)))) then
      raise exception '% is not on this order.', l.name using errcode = 'P0001'; end if;
    insert into public.goods_receipt_lines (receipt_id, position, item_id, name, unit, quantity, serials) values (v_id, l.ord, l.item_id, l.name, l.unit, l.quantity, l.serials);
    continue when not coalesce(i.track_stock, false);
    insert into public.stock_movements (item_id, moved_on, quantity, reason, document_type, document_id) values (l.item_id, p_date, l.quantity, 'receipt', 'goods_receipt', v_id);
    continue when not i.track_serials;
    if cardinality(l.serials) <> l.quantity then
      raise exception '% needs % serial number(s), but % entered.', l.name, l.quantity::float8, cardinality(l.serials) using errcode = 'P0001'; end if;
    foreach s in array l.serials loop
      select status, customer_id into n from public.serial_numbers where item_id = l.item_id and serial = s for update;
      if found and (n.status = 'in_stock' or n.customer_id is not null) then
        raise exception 'Serial number % of % is already recorded.', s, l.name using errcode = 'P0001'; end if;
      insert into public.serial_numbers (item_id, serial, status, document_type, document_id) values (l.item_id, s, 'in_stock', 'goods_receipt', v_id)
      on conflict (item_id, serial) do update set status = 'in_stock', document_type = 'goods_receipt', document_id = v_id;
    end loop;
  end loop;
  return v_id;
end $$;

create function app.cancel_receipt(p_id uuid, p_reason text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare g public.goods_receipts; l record; s text;
begin
  if not app.has_role('founder', 'accountant', 'store') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if length(trim(p_reason)) < 5 then raise exception 'Write a short reason for cancelling.' using errcode = 'P0001'; end if;
  select * into g from public.goods_receipts where id = p_id;
  perform 1 from public.purchase_orders where id = g.purchase_order_id for update; -- same order as receiving and approving
  select * into g from public.goods_receipts where id = p_id for update;
  if g.status is distinct from 'received' then raise exception 'This receipt is not in force.' using errcode = 'P0001'; end if;
  if exists (select from public.purchase_bills where status = 'approved' and (receipt_id = p_id or purchase_order_id = g.purchase_order_id)) then
    raise exception 'A bill for these goods has been approved, so the receipt must stay. Correct the stock instead.' using errcode = 'P0001'; end if;
  update public.goods_receipts set status = 'cancelled', cancel_reason = trim(p_reason) where id = p_id;
  for l in select x.*, i.track_stock, i.track_serials from public.goods_receipt_lines x join public.items i on i.id = x.item_id where x.receipt_id = p_id and i.track_stock order by x.item_id, x.position loop
    insert into public.stock_movements (item_id, moved_on, quantity, reason, document_type, document_id) values (l.item_id, app.today(), -l.quantity, 'cancelled', 'goods_receipt', p_id);
    foreach s in array l.serials loop
      update public.serial_numbers set status = 'out' where item_id = l.item_id and serial = s and status = 'in_stock';
      if not found then raise exception 'Serial number % has already left stock, so this receipt cannot be cancelled.', s using errcode = 'P0001'; end if;
    end loop;
  end loop;
end $$;

-- ------------------------------------------------------------ vendor bills
-- CGST and SGST of another state cannot be claimed here.
create function app.other_state_gst(p_bill uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select b.cgst > 0 and not b.reverse_charge and coalesce(left(v.gstin, 2), a.state_code) is distinct from g.state_code
    from public.purchase_bills b join public.gstin_registrations g on g.id = b.gstin_id join public.vendors v on v.id = b.vendor_id
    left join public.addresses a on a.vendor_id = v.id and a.kind = 'billing' and a.is_active where b.id = p_bill $$;
create function app.decide_credit(p_line uuid, p_claim boolean) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare b public.purchase_bills;
begin
  if not app.has_role('founder', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  select x.* into b from public.purchase_bills x join public.purchase_bill_lines l on l.document_id = x.id where l.id = p_line for update of x;
  if b.status is distinct from 'approved' then raise exception 'The bill is not in force.' using errcode = 'P0001'; end if;
  if p_claim and app.other_state_gst(b.id) then raise exception 'CGST and SGST of another state cannot be claimed.' using errcode = 'P0001'; end if;
  update public.purchase_bill_lines set credit = case when not p_claim then 'blocked' when b.reverse_charge then 'reverse_charge' else 'eligible' end where id = p_line and credit = 'pending';
  if not found then raise exception 'This has already been decided.' using errcode = 'P0001'; end if;
end $$;

create function app.approve_bill(p_id uuid, p_expected text, p_note text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare b public.purchase_bills; a public.purchase_bills; v_left numeric;
begin
  if not app.has_role('founder', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into b from public.purchase_bills where id = p_id;
  perform 1 from public.purchase_orders where id = b.purchase_order_id for update; -- bills for one order are approved one at a time
  perform 1 from public.goods_receipts where id = b.receipt_id for update;
  select * into a from public.purchase_bills where id = b.against_bill_id for update;
  select * into b from public.purchase_bills where id = p_id for update;
  if b.status is distinct from 'draft' then raise exception 'This is no longer a draft.' using errcode = 'P0001'; end if;
  if b.updated_at::text <> p_expected then raise exception 'This draft changed while you had it open. Refresh the page and check it again.' using errcode = 'P0001'; end if;
  if greatest(b.bill_date, b.received_on) > app.today() then raise exception 'The dates cannot be in the future.' using errcode = 'P0001'; end if;
  perform app.check_purchase('purchase_bill_lines', p_id, b.vendor_id, b.interstate, b.reverse_charge, b.taxable, b.cgst, b.igst, 1);

  if exists (select from public.purchase_bill_lines where document_id = p_id and credit = case when b.reverse_charge then 'eligible' else 'reverse_charge' end) then
    raise exception 'The input credit of a line does not fit reverse charge. Open the draft and save it again.' using errcode = 'P0001'; end if;
  if app.other_state_gst(p_id) and exists (select from public.purchase_bill_lines where document_id = p_id and credit = 'eligible') then
    raise exception 'This bill has CGST and SGST of another state, which you cannot claim. Mark the input credit of its lines as blocked.' using errcode = 'P0001'; end if;

  if b.purchase_order_id is not null and not exists (select from public.purchase_orders where id = b.purchase_order_id and vendor_id = b.vendor_id and gstin_id = b.gstin_id and status in ('sent', 'closed')) then
    raise exception 'The purchase order is for another vendor, or is not in force.' using errcode = 'P0001'; end if;
  if b.receipt_id is not null and not exists (select from public.goods_receipts where id = b.receipt_id and vendor_id = b.vendor_id and gstin_id = b.gstin_id and status = 'received'
       and (b.purchase_order_id is null or purchase_order_id = b.purchase_order_id)) then
    raise exception 'The goods receipt is for another vendor or order, or is not in force.' using errcode = 'P0001'; end if;
  if b.document_type = 'credit_note' then
    if a.status is distinct from 'approved' or a.document_type <> 'bill' or (a.vendor_id, a.gstin_id, a.interstate, a.reverse_charge) is distinct from (b.vendor_id, b.gstin_id, b.interstate, b.reverse_charge) then
      raise exception 'The credit note must match an approved bill of this vendor.' using errcode = 'P0001'; end if;
    if b.bill_date < a.bill_date then raise exception 'The credit note cannot be dated before its bill.' using errcode = 'P0001'; end if;
    select a.total - credited into v_left from public.bill_balances where id = a.id;
    if b.total > v_left then raise exception 'Credit notes cannot be more than the bill. At most Rs % is left.', v_left using errcode = 'P0001'; end if;
  elsif exists (select from app.match_bill(p_id) where cardinality(issues) > 0) and length(trim(p_note)) < 5 then
    raise exception 'The bill does not match the order or the goods received. Write why you accept it, or correct it first.' using errcode = 'P0001';
  end if;
  update public.purchase_bills set status = 'approved', difference_note = trim(p_note), approved_at = now(), approved_by = app.uid(), vendor_snapshot = app.vendor_snapshot(b.vendor_id) where id = p_id;
end $$;

create function app.cancel_bill(p_id uuid, p_reason text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare b public.purchase_bills;
begin
  if not app.has_role('founder', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if length(trim(p_reason)) < 5 then raise exception 'Write a short reason for cancelling.' using errcode = 'P0001'; end if;
  select * into b from public.purchase_bills where id = p_id for update;
  if b.status is distinct from 'approved' then raise exception 'Only an approved bill can be cancelled.' using errcode = 'P0001'; end if;
  if exists (select from public.payment_made_allocations a join public.payments_made m on m.id = a.payment_id and m.status = 'paid' where a.bill_id = p_id) then
    raise exception 'This bill has a payment. Cancel the payment first.' using errcode = 'P0001'; end if;
  if exists (select from public.purchase_bills where against_bill_id = p_id and status <> 'cancelled') then
    raise exception 'This bill has a credit note. Cancel or discard that first.' using errcode = 'P0001'; end if;
  update public.purchase_bills set status = 'cancelled', cancel_reason = trim(p_reason) where id = p_id;
  perform app.notify_founders('document_cancelled', 'Vendor ' || replace(b.document_type, '_', ' ') || ' ' || b.bill_number || ' was cancelled', trim(p_reason), '/bills/' || p_id);
end $$;

-- --------------------------------------------------------- vendor payments
create function app.allocate_payment_made(p_payment uuid, p_bill uuid, p_amount numeric) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare m public.payments_made; b public.purchase_bills; v numeric;
begin
  if not app.has_role('founder', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into m from public.payments_made where id = p_payment for update;
  select * into b from public.purchase_bills where id = p_bill and document_type = 'bill' for update;
  if m.status is distinct from 'paid' or b.status is distinct from 'approved' then raise exception 'The payment or bill is not in force.' using errcode = 'P0001'; end if;
  if m.vendor_id <> b.vendor_id then raise exception 'The payment and the bill belong to different vendors.' using errcode = 'P0001'; end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then raise exception 'Enter an amount above zero.' using errcode = 'P0001'; end if;
  select unused into v from public.payment_made_balances where id = p_payment;
  if p_amount > v then raise exception 'Only Rs % of this payment is left to use.', v using errcode = 'P0001'; end if;
  select balance into v from public.bill_balances where id = p_bill;
  if p_amount > v then raise exception 'Only Rs % is due on bill %.', v, b.bill_number using errcode = 'P0001'; end if;
  insert into public.payment_made_allocations (payment_id, bill_id, amount) values (p_payment, p_bill, p_amount);
end $$;
create function app.pay_vendor(p_request uuid, p_vendor uuid, p_date date, p_amount numeric, p_tds numeric, p_mode text, p_reference text, p_notes text, p_allocations jsonb) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare v_id uuid; a record;
begin
  if not app.has_role('founder', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request::text, 0));
  select id into v_id from public.payments_made where request_id = p_request;
  if v_id is not null then return v_id; end if;
  if p_date > app.today() then raise exception 'The date cannot be in the future.' using errcode = 'P0001'; end if;
  insert into public.payments_made (request_id, vendor_id, paid_on, amount, tds_amount, mode, reference, notes)
  values (p_request, p_vendor, p_date, p_amount, p_tds, p_mode, p_reference, p_notes) returning id into v_id;
  for a in select (x->>'bill_id')::uuid as bill_id, (x->>'amount')::numeric as amount from jsonb_array_elements(p_allocations) x order by 1 loop
    perform app.allocate_payment_made(v_id, a.bill_id, a.amount);
  end loop;
  return v_id;
end $$;
create function app.cancel_payment_made(p_id uuid, p_reason text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare m public.payments_made;
begin
  if not app.has_role('founder', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if length(trim(p_reason)) < 5 then raise exception 'Write a short reason for cancelling.' using errcode = 'P0001'; end if;
  select * into m from public.payments_made where id = p_id for update;
  if m.status is distinct from 'paid' then raise exception 'This payment has already been cancelled.' using errcode = 'P0001'; end if;
  update public.payments_made set status = 'cancelled', cancel_reason = trim(p_reason) where id = p_id;
  perform app.notify_founders('payment_cancelled', 'A vendor payment of Rs ' || (m.amount + m.tds_amount) || ' was cancelled', trim(p_reason), '/vendor-payments/' || p_id);
end $$;

-- ---------------------------------------------------------------- expenses
create function app.record_expense(p_request uuid, p_date date, p_category text, p_paid_to text, p_description text, p_amount numeric, p_mode text, p_reference text, p_files uuid[]) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not app.has_role('founder', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request::text, 0));
  select id into v_id from public.expenses where request_id = p_request;
  if v_id is not null then return v_id; end if;
  if p_date > app.today() then raise exception 'The date cannot be in the future.' using errcode = 'P0001'; end if;
  insert into public.expenses (request_id, spent_on, category, paid_to, description, amount, mode, reference)
  values (p_request, p_date, p_category, p_paid_to, p_description, p_amount, p_mode, p_reference) returning id into v_id;
  update public.attachments set expense_id = v_id where id = any(p_files) and bill_id is null;
  return v_id;
end $$;
create function app.cancel_expense(p_id uuid, p_reason text) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not app.has_role('founder', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if length(trim(p_reason)) < 5 then raise exception 'Write a short reason for cancelling.' using errcode = 'P0001'; end if;
  update public.expenses set status = 'cancelled', cancel_reason = trim(p_reason) where id = p_id and status = 'recorded';
  if not found then raise exception 'This expense has already been cancelled.' using errcode = 'P0001'; end if;
end $$;

-- A new legal limit applies from a date; the old one stays for older bills.
create function app.set_limit(p_code text, p_days int, p_from date, p_source text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare l public.compliance_limits;
begin
  if not app.has_role('founder') then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into l from public.compliance_limits where code = p_code order by effective_from desc limit 1 for update;
  if l.id is null or p_from <= l.effective_from then raise exception 'Choose a date after the start of the present limit.' using errcode = 'P0001'; end if;
  update public.compliance_limits set effective_to = p_from - 1 where id = l.id;
  insert into public.compliance_limits (code, days, effective_from, source) values (p_code, p_days, p_from, p_source);
end $$;

grant execute on function app.normalise_bill(text), app.limit_on(text, date), app.match_bill(uuid), app.send_order(uuid, text), app.end_order(uuid, text, text),
  app.receive_goods(uuid, uuid, uuid, uuid, date, text, text, text, jsonb), app.cancel_receipt(uuid, text), app.approve_bill(uuid, text, text), app.cancel_bill(uuid, text), app.decide_credit(uuid, boolean),
  app.allocate_payment_made(uuid, uuid, numeric), app.pay_vendor(uuid, uuid, date, numeric, numeric, text, text, text, jsonb), app.cancel_payment_made(uuid, text),
  app.record_expense(uuid, date, text, text, text, numeric, text, text, uuid[]), app.cancel_expense(uuid, text), app.set_limit(text, int, date, text) to app_user;
