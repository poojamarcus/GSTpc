-- Masters: company, GSTINs, bank, numbering, customers, vendors, tax rates, items, imports.
create extension if not exists btree_gist with schema extensions;

-- ------------------------------------------------------------- validators
create function app.is_state(p text) returns boolean language sql immutable as
$$ select p ~ '^(0[1-9]|[12][0-9]|3[0-8]|97)$' and p <> '28' $$;

create function app.gstin_valid(p text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare c text := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'; t int := 0; v int;
begin
  if p !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$' or not app.is_state(left(p, 2)) then return false; end if;
  for i in 1..14 loop
    v := (strpos(c, substr(p, i, 1)) - 1) * case when i % 2 = 0 then 2 else 1 end;
    t := t + v / 36 + v % 36;
  end loop;
  return substr(c, (36 - t % 36) % 36 + 1, 1) = right(p, 1);
end $$;

create function app.financial_year(p_date date) returns text language sql immutable as $$
  select y || '-' || lpad(((y + 1) % 100)::text, 2, '0')
  from (select extract(year from p_date)::int - case when extract(month from p_date) < 4 then 1 else 0 end as y) x
$$;
create function app.today() returns date language sql stable as
$$ select (now() at time zone 'Asia/Kolkata')::date $$;

grant execute on function app.is_state(text), app.gstin_valid(text), app.financial_year(date), app.today() to app_user;

-- --------------------------------------------------------------- company
create table public.company (
  id uuid primary key default gen_random_uuid(),
  only_one boolean not null default true unique check (only_one),
  legal_name text not null check (trim(legal_name) <> ''),
  trade_name text,
  business_type text check (business_type in ('proprietorship', 'partnership', 'llp', 'private_limited', 'other')),
  pan text check (pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
  cin text check (cin ~ '^[A-Z0-9]{21}$'),
  email text, phone text,
  turnover_band text check (turnover_band in ('upto_5cr', '5_to_10cr', 'above_10cr')),
  upi_id text check (upi_id ~ '^[A-Za-z0-9._-]{2,256}@[A-Za-z0-9.-]{2,64}$'),
  invoice_terms text not null default '',
  logo_path text, signature_path text,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid
);
insert into public.company (legal_name, turnover_band) values ('Power Crest Energy Systems', 'upto_5cr');

create table public.gstin_registrations (
  id uuid primary key default gen_random_uuid(),
  gstin text not null unique check (app.gstin_valid(gstin)),
  state_code text not null generated always as (left(gstin, 2)) stored,
  address_line1 text not null, address_line2 text,
  city text not null, pincode text not null check (pincode ~ '^[1-9][0-9]{5}$'),
  return_frequency text not null check (return_frequency in ('monthly', 'quarterly')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid
);

create table public.company_bank_accounts (
  id uuid primary key default gen_random_uuid(),
  account_name text not null, bank_name text not null, branch text,
  account_number text not null check (account_number ~ '^[0-9]{6,20}$'),
  ifsc text not null check (ifsc ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
  show_on_invoice boolean not null default true,
  is_active boolean not null default true,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid
);

-- ------------------------------------------------------------- numbering
create table public.document_types (
  code text primary key, name text not null, default_prefix text not null, sort_order int not null,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid
);
insert into public.document_types (code, name, default_prefix, sort_order) values
  ('tax_invoice', 'Tax invoice', 'INV/{FY}/', 1), ('bill_of_supply', 'Bill of supply', 'BOS/{FY}/', 2),
  ('credit_note', 'Credit note', 'CN/{FY}/', 3), ('debit_note', 'Debit note', 'DN/{FY}/', 4),
  ('receipt_voucher', 'Receipt voucher', 'RV/{FY}/', 5), ('delivery_challan', 'Delivery challan', 'DC/{FY}/', 6),
  ('quotation', 'Quotation', 'QT/{FY}/', 7), ('proforma', 'Proforma invoice', 'PI/{FY}/', 8),
  ('purchase_order', 'Purchase order', 'PO/{FY}/', 9), ('goods_receipt', 'Goods receipt', 'GR/{FY}/', 10);

create table public.number_series (
  id uuid primary key default gen_random_uuid(),
  gstin_id uuid not null references public.gstin_registrations (id),
  document_type text not null references public.document_types (code),
  financial_year text not null check (financial_year ~ '^20[0-9]{2}-[0-9]{2}$'),
  prefix text not null check (prefix = upper(prefix) and prefix ~ '^([A-Z0-9/-]|\{FY\})*$'),
  digits int not null default 4 check (digits between 1 and 8),
  next_number int not null default 1 check (next_number > 0),
  used boolean not null default false,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  unique (gstin_id, document_type, financial_year),
  -- Rule 46(b): at most 16 characters.
  check (length(replace(prefix, '{FY}', '26-27')) + greatest(digits, length(next_number::text)) <= 16)
);

-- Two document types must not produce the same number under one GSTIN and year.
create unique index number_series_prefix on public.number_series (gstin_id, financial_year, prefix);

create function app.guard_number_series() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.used and current_setting('app.allocating', true) is distinct from 'yes'
     and (new.prefix, new.digits, new.next_number, new.used) is distinct from (old.prefix, old.digits, old.next_number, old.used) then
    raise exception 'This series has already been used, so its numbering cannot be changed this year.' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger guard_number_series before update on public.number_series for each row execute function app.guard_number_series();

create function app.ensure_series(p_gstin uuid, p_fy text) returns void
language sql volatile security definer set search_path = '' as $$
  insert into public.number_series (gstin_id, document_type, financial_year, prefix, digits)
  select p_gstin, t.code, p_fy, coalesce(l.prefix, t.default_prefix), coalesce(l.digits, 4)
    from public.document_types t
    left join lateral (select prefix, digits from public.number_series s
                        where s.gstin_id = p_gstin and s.document_type = t.code and s.financial_year < p_fy
                        order by s.financial_year desc limit 1) l on true
  on conflict (gstin_id, document_type, financial_year) do nothing
$$;
create function app.new_gstin_series() returns trigger language plpgsql security definer set search_path = '' as $$
begin perform app.ensure_series(new.id, app.financial_year(app.today())); return null; end $$;
create trigger new_gstin_series after insert on public.gstin_registrations for each row execute function app.new_gstin_series();

-- Called only from the functions that issue a document, inside the same
-- transaction. The row lock makes everyone else wait, so there are no gaps.
create function app.allocate_number(p_gstin uuid, p_type text, p_date date) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare v_fy text := app.financial_year(p_date); s public.number_series;
begin
  perform app.ensure_series(p_gstin, v_fy);
  select * into strict s from public.number_series
   where gstin_id = p_gstin and document_type = p_type and financial_year = v_fy for update;
  perform set_config('app.allocating', 'yes', true);
  update public.number_series set next_number = next_number + 1, used = true where id = s.id;
  perform set_config('app.allocating', 'no', true);
  return replace(s.prefix, '{FY}', substr(v_fy, 3)) || lpad(s.next_number::text, greatest(s.digits, length(s.next_number::text)), '0');
end $$;

-- --------------------------------------------------- customers and vendors
create table public.customers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (trim(name) <> ''),
  registration text not null check (registration in ('registered', 'unregistered', 'sez', 'overseas')),
  gstin text check (app.gstin_valid(gstin)),
  pan text check (pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
  credit_days int not null default 0 check (credit_days between 0 and 365),
  opening_balance numeric(14,2) not null default 0,
  opening_date date,
  notes text not null default '',
  is_active boolean not null default true,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  check ((registration in ('registered', 'sez')) = (gstin is not null)),
  check (gstin is null or pan = substr(gstin, 3, 10)),
  check (opening_balance = 0 or opening_date is not null)
);
create unique index customers_gstin on public.customers (gstin) where is_active;
create index on public.customers (lower(name));

create table public.vendors (
  id uuid primary key default gen_random_uuid(),
  name text not null check (trim(name) <> ''),
  registration text not null check (registration in ('registered', 'unregistered', 'composition', 'overseas')),
  gstin text check (app.gstin_valid(gstin)),
  pan text check (pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
  credit_days int not null default 0 check (credit_days between 0 and 365),
  opening_balance numeric(14,2) not null default 0,
  opening_date date,
  msme_status text not null default 'not_msme' check (msme_status in ('not_msme', 'micro', 'small', 'medium')),
  udyam_number text check (udyam_number ~ '^UDYAM-[A-Z]{2}-[0-9]{2}-[0-9]{7}$'),
  notes text not null default '',
  is_active boolean not null default true,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  check ((registration in ('registered', 'composition')) = (gstin is not null)),
  check (gstin is null or pan = substr(gstin, 3, 10)),
  check (opening_balance = 0 or opening_date is not null)
);
create unique index vendors_gstin on public.vendors (gstin) where is_active;
create index on public.vendors (lower(name));

create table public.addresses (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references public.customers (id),
  vendor_id uuid references public.vendors (id),
  kind text not null check (kind in ('billing', 'shipping')),
  label text not null default '',
  line1 text not null check (trim(line1) <> ''), line2 text not null default '',
  city text not null check (trim(city) <> ''),
  state_code text not null check (app.is_state(state_code) or state_code = '96'),
  pincode text not null, country text not null default 'India',
  is_active boolean not null default true,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  check (num_nonnulls(customer_id, vendor_id) = 1),
  check (state_code = '96' or pincode ~ '^[1-9][0-9]{5}$')
);
create unique index one_billing_customer on public.addresses (customer_id) where kind = 'billing' and is_active;
create unique index one_billing_vendor on public.addresses (vendor_id) where kind = 'billing' and is_active;
create index on public.addresses (customer_id);
create index on public.addresses (vendor_id);

create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references public.customers (id),
  vendor_id uuid references public.vendors (id),
  name text not null check (trim(name) <> ''), phone text not null default '', email text not null default '',
  is_active boolean not null default true,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  check (num_nonnulls(customer_id, vendor_id) = 1)
);
create index on public.contacts (customer_id);
create index on public.contacts (vendor_id);

-- -------------------------------------------------------------- tax rates
create table public.tax_categories (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z0-9_]+$'),
  name text not null,
  is_split boolean not null default false,
  is_exempt boolean not null default false,
  warning text not null default '',
  is_active boolean not null default true,
  sort_order int not null default 100,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid
);
create table public.tax_rates (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.tax_categories (id),
  rate numeric(5,2) check (rate between 0 and 100),
  goods_share numeric(5,2) check (goods_share > 0 and goods_share < 100),
  goods_rate numeric(5,2) check (goods_rate between 0 and 100),
  service_rate numeric(5,2) check (service_rate between 0 and 100),
  effective_from date not null,
  effective_to date,
  source text not null check (trim(source) <> ''),
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  check (effective_to is null or effective_to >= effective_from),
  check ((rate is not null and num_nonnulls(goods_share, goods_rate, service_rate) = 0)
      or (rate is null and num_nonnulls(goods_share, goods_rate, service_rate) = 3)),
  constraint no_overlap exclude using gist
    (category_id with =, daterange(effective_from, effective_to, '[]') with &&)
);

create function app.guard_tax_rate() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select is_split from public.tax_categories where id = new.category_id) is distinct from (new.goods_share is not null) then
    raise exception 'This kind of tax rate needs different figures.' using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE' and (new.category_id, new.rate, new.goods_share, new.goods_rate, new.service_rate, new.effective_from)
     is distinct from (old.category_id, old.rate, old.goods_share, old.goods_rate, old.service_rate, old.effective_from) then
    raise exception 'A saved rate cannot be changed. Add a new rate from a later date.' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger guard_tax_rate before insert or update on public.tax_rates for each row execute function app.guard_tax_rate();

-- The document's date decides the rate. Raises rather than guessing.
create function app.rate_on(p_category uuid, p_date date) returns public.tax_rates
language plpgsql stable set search_path = '' as $$
declare r public.tax_rates;
begin
  select * into r from public.tax_rates where category_id = p_category
     and p_date between effective_from and coalesce(effective_to, 'infinity');
  if r.id is null then
    raise exception 'No tax rate is recorded for %. Add one on the Tax rates screen.', to_char(p_date, 'DD-MM-YYYY') using errcode = 'P0001';
  end if;
  return r;
end $$;

insert into public.tax_categories (code, name, is_split, is_exempt, warning, sort_order) values
  ('solar_devices', 'Solar panels and listed solar devices', false, false, 'Suggested rate. Confirm with your CA before the first invoice.', 1),
  ('solar_epc', 'Solar EPC, supply with installation (70:30)', true, false, 'Only for solar projects, not for other electrical work. Confirm the contract wording with your CA.', 2),
  ('gst_18', 'Standard 18%', false, false, '', 3),
  ('gst_5', 'Reduced 5%', false, false, '', 4),
  ('gst_40', 'Special 40%', false, false, '', 5),
  ('nil', 'Nil or exempt', false, true, 'Exempt sales use a bill of supply, not a tax invoice.', 6);
insert into public.tax_rates (category_id, rate, goods_share, goods_rate, service_rate, effective_from, effective_to, source)
select c.id, v.rate, v.gs, v.gr, v.sr, v.f, v.t, v.s from (values
  ('solar_devices', 12, null::numeric, null::numeric, null::numeric, date '2021-10-01', date '2025-09-21', 'Not confirmed at source. Needed only for old documents.'),
  ('solar_devices', 5, null, null, null, date '2025-09-22', null, 'Notification 9/2025-Integrated Tax (Rate), Schedule I, S. No. 437'),
  ('solar_epc', null, 70, 5, 18, date '2025-09-22', null, 'Notification 9/2025-Integrated Tax (Rate), S. No. 437 Explanation. The 18% service part is not confirmed at source.'),
  ('gst_18', 18, null, null, null, date '2025-09-22', null, 'Notification 9/2025-Integrated Tax (Rate), Schedule II'),
  ('gst_5', 5, null, null, null, date '2025-09-22', null, 'Notification 9/2025-Integrated Tax (Rate), Schedule I'),
  ('gst_40', 40, null, null, null, date '2025-09-22', null, 'Notification 9/2025-Integrated Tax (Rate), Schedule III'),
  ('nil', 0, null, null, null, date '2017-07-01', null, 'No tax')
) v (code, rate, gs, gr, sr, f, t, s) join public.tax_categories c using (code);

-- ------------------------------------------------------------------ items
create table public.units (
  code text primary key check (code ~ '^[A-Z]{3}$'), name text not null,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid
);
insert into public.units (code, name) values
  ('NOS', 'Numbers'), ('PCS', 'Pieces'), ('SET', 'Sets'), ('UNT', 'Units'), ('PRS', 'Pairs'), ('PAC', 'Packs'), ('BOX', 'Box'),
  ('MTR', 'Metres'), ('SQM', 'Square metres'), ('SQF', 'Square feet'), ('CBM', 'Cubic metres'), ('CMS', 'Centimetres'), ('KME', 'Kilometres'),
  ('KGS', 'Kilograms'), ('GMS', 'Grams'), ('MTS', 'Metric tons'), ('QTL', 'Quintals'), ('LTR', 'Litres'), ('MLT', 'Millilitres'),
  ('ROL', 'Rolls'), ('BDL', 'Bundles'), ('BAG', 'Bags'), ('CTN', 'Cartons'), ('DOZ', 'Dozens'), ('OTH', 'Others');

create table public.items (
  id uuid primary key default gen_random_uuid(),
  code text not null check (code = upper(trim(code)) and code <> ''),
  name text not null check (trim(name) <> ''),
  description text not null default '',
  kind text not null check (kind in ('goods', 'service', 'solar_epc', 'works')),
  hsn text not null check (hsn ~ '^([0-9]{4}|[0-9]{6}|[0-9]{8})$'),
  service_hsn text check (service_hsn ~ '^99([0-9]{2}|[0-9]{4})$'),
  unit text not null references public.units (code),
  sale_price numeric(16,4) not null default 0 check (sale_price >= 0),
  purchase_price numeric(16,4) not null default 0 check (purchase_price >= 0),
  tax_category_id uuid not null references public.tax_categories (id),
  track_stock boolean not null default false,
  track_serials boolean not null default false,
  low_stock_level numeric(14,3) not null default 0 check (low_stock_level >= 0),
  warranty_months int not null default 0 check (warranty_months between 0 and 600),
  is_active boolean not null default true,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  unique (code),
  check (kind = 'goods' or not track_stock),
  check (track_stock or not track_serials),
  check ((kind in ('service', 'works')) = (hsn like '99%')),
  check ((kind = 'solar_epc') = (service_hsn is not null))
);
create index on public.items (lower(name));
create index on public.items (tax_category_id);

create function app.guard_item() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select is_split from public.tax_categories where id = new.tax_category_id) <> (new.kind = 'solar_epc') then
    raise exception 'The 70:30 tax rate goes only with a Solar EPC item, and a Solar EPC item needs it.' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger guard_item before insert or update on public.items for each row execute function app.guard_item();

-- ---------------------------------------------------------------- imports
create table public.import_batches (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('customers', 'vendors', 'items')),
  file_name text not null,
  rows jsonb not null, errors jsonb not null,
  status text not null default 'preview' check (status in ('preview', 'imported')),
  imported_count int not null default 0,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid
);

-- -------------------------------------------------------- protect and grant
do $$ declare t text; begin
  foreach t in array array['company','gstin_registrations','company_bank_accounts','document_types','number_series','customers','vendors',
                           'addresses','contacts','tax_categories','tax_rates','units','items'] loop
    perform app.protect_table(('public.' || t)::regclass);
  end loop;
  perform app.protect_table('public.import_batches', false); -- the imported records are audited themselves
end $$;

-- p_read / p_write are role lists. No table allows delete.
create function app.allow(p_table text, p_read text[], p_write text[]) returns void
language plpgsql set search_path = '' as $$
begin
  execute format('grant select on public.%I to app_user', p_table);
  execute format('create policy r on public.%I for select to app_user using ((select app.has_role(variadic %L::text[])))', p_table, p_read);
  if cardinality(p_write) > 0 then
    execute format('grant insert, update on public.%I to app_user', p_table);
    execute format('create policy i on public.%I for insert to app_user with check ((select app.has_role(variadic %L::text[])))', p_table, p_write);
    execute format('create policy u on public.%I for update to app_user using ((select app.has_role(variadic %L::text[]))) with check ((select app.has_role(variadic %L::text[])))', p_table, p_write, p_write);
  end if;
end $$;

do $$
declare everyone text[] := '{founder,accountant,sales,store,ca}'; office text[] := '{founder,accountant}';
begin
  perform app.allow('company', everyone, '{founder}');
  perform app.allow('gstin_registrations', everyone, '{founder}');
  perform app.allow('company_bank_accounts', office, '{founder}');
  perform app.allow('document_types', everyone, '{}');
  perform app.allow('number_series', everyone, '{founder}');
  perform app.allow('customers', everyone, '{founder,accountant,sales}');
  perform app.allow('vendors', '{founder,accountant,store,ca}', office);
  perform app.allow('tax_categories', everyone, office);
  perform app.allow('tax_rates', everyone, office);
  perform app.allow('units', everyone, '{}');
  perform app.allow('items', everyone, office);
end $$;
-- Series rows are created by the database; the founder only adjusts them.
revoke insert, update on public.number_series from app_user;
grant update (prefix, digits, next_number) on public.number_series to app_user;
revoke insert on public.company from app_user;

-- Addresses and contacts follow the customer or vendor they belong to.
do $$ declare t text; begin
  foreach t in array array['addresses', 'contacts'] loop
    execute format('grant select, insert, update on public.%I to app_user', t);
    execute format($p$create policy r on public.%I for select to app_user using (
      (customer_id is not null and (select app.has_role('founder','accountant','sales','store','ca')))
      or (vendor_id is not null and (select app.has_role('founder','accountant','store','ca'))))$p$, t);
    execute format($p$create policy i on public.%I for insert to app_user with check (
      (customer_id is not null and (select app.has_role('founder','accountant','sales')))
      or (vendor_id is not null and (select app.has_role('founder','accountant'))))$p$, t);
    execute format($p$create policy u on public.%I for update to app_user using (
      (customer_id is not null and (select app.has_role('founder','accountant','sales')))
      or (vendor_id is not null and (select app.has_role('founder','accountant')))) with check (
      (customer_id is not null and (select app.has_role('founder','accountant','sales')))
      or (vendor_id is not null and (select app.has_role('founder','accountant'))))$p$, t);
  end loop;
end $$;

grant select, insert, update on public.import_batches to app_user;
create policy own on public.import_batches for all to app_user
  using (created_by = (select app.uid()) and (select app.has_role('founder', 'accountant')))
  with check ((select app.has_role('founder', 'accountant')));

-- The CA sees only the last four digits, here and in the activity log.
create function app.masked_bank_accounts() returns table (id uuid, bank_name text, account_last4 text, ifsc text)
language sql stable security definer set search_path = '' as $$
  select id, bank_name, right(account_number, 4), ifsc from public.company_bank_accounts
   where is_active and app.has_role('founder', 'accountant', 'ca') order by created_at
$$;
grant execute on function app.masked_bank_accounts() to app_user;
drop policy audit_read on public.audit_log;
create policy audit_read on public.audit_log for select to app_user using (
  (select app.has_role('founder')) or
  ((select app.has_role('ca')) and table_name not in ('company_bank_accounts', 'import_batches')));

create function app.alert_bank_change() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or (to_jsonb(new) - 'updated_at' - 'updated_by') is distinct from (to_jsonb(old) - 'updated_at' - 'updated_by') then
    perform app.notify_founders('bank_changed', 'Company bank details were changed',
      new.bank_name || ', account ending ' || right(new.account_number, 4), '/settings');
  end if;
  return null;
end $$;
create trigger alert_bank_change after insert or update on public.company_bank_accounts for each row execute function app.alert_bank_change();
create function app.alert_upi_change() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.upi_id is distinct from old.upi_id then
    perform app.notify_founders('bank_changed', 'The UPI ID for payments was changed', coalesce(new.upi_id, '(removed)'), '/settings');
  end if;
  return null;
end $$;
create trigger alert_upi_change after update on public.company for each row execute function app.alert_upi_change();

-- Private bucket for the logo and signature. No storage policies: only the server reaches it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('company', 'company', false, 1048576, '{image/png,image/jpeg}');

-- On 1 April the Settings screen can prepare the new year's series before the first document.
create function app.prepare_series() returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  if not app.has_role('founder') then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform app.ensure_series(id, app.financial_year(app.today())) from public.gstin_registrations where is_active;
end $$;
grant execute on function app.prepare_series() to app_user;
