-- Starting in the middle of a year: earlier invoices, notes and bills keep their own numbers.
-- They count in registers, returns and balances. They move no stock, need no e-way bill or IRN here, and never use the app's own counter.
alter table public.import_batches drop constraint import_batches_kind_check, add constraint import_batches_kind_check check (kind in ('customers', 'vendors', 'items', 'stock', 'sales', 'bills')),
  drop constraint import_batches_status_check, add constraint import_batches_status_check check (status in ('preview', 'imported', 'withdrawn'));
create policy founder_reads on public.import_batches for select to app_user using ((select app.has_role('founder')));

-- settled_before: what was paid before the app was in use. withdrawn: the import was undone, so the number is free again.
alter table public.invoices add column import_id uuid references public.import_batches (id), add column settled_before numeric(14,2) not null default 0 check (settled_before >= 0),
  add column withdrawn boolean not null default false, add check (import_id is not null or (settled_before = 0 and not withdrawn)), add check (not withdrawn or status = 'cancelled');
alter table public.credit_debit_notes add column import_id uuid references public.import_batches (id), add column withdrawn boolean not null default false,
  add check (import_id is not null or not withdrawn), add check (not withdrawn or status = 'cancelled');
alter table public.purchase_bills add column import_id uuid references public.import_batches (id), add column settled_before numeric(14,2) not null default 0 check (settled_before >= 0),
  add check (import_id is not null or settled_before = 0);
create index on public.invoices (import_id) where import_id is not null;
create index on public.credit_debit_notes (import_id) where import_id is not null;
create index on public.purchase_bills (import_id) where import_id is not null;
drop index public.invoices_number;
create unique index invoices_number on public.invoices (gstin_id, financial_year, document_type, upper(number)) where number is not null and not withdrawn;
drop index public.credit_debit_notes_number;
create unique index credit_debit_notes_number on public.credit_debit_notes (gstin_id, financial_year, document_type, upper(number)) where number is not null and not withdrawn;

create or replace function app.guard_document() returns trigger language plpgsql set search_path = '' as $$
declare skip text[] := '{status,cancelled_at,cancelled_by,cancel_reason,withdrawn,updated_at,updated_by}'; label text[] := '{project_id,updated_at,updated_by}';
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then
      raise exception 'An issued document cannot be deleted. Cancel it instead.' using errcode = 'P0001';
    end if;
    return old;
  end if;
  if old.status <> 'draft' and to_jsonb(new) - label is distinct from to_jsonb(old) - label
     and not (old.status = 'issued' and new.status = 'cancelled' and to_jsonb(new) - skip = to_jsonb(old) - skip)
     and not (old.status = 'cancelled' and to_jsonb(new) - '{withdrawn,updated_at,updated_by}'::text[] = to_jsonb(old) - '{withdrawn,updated_at,updated_by}'::text[] and (to_jsonb(new)->>'withdrawn')::boolean) then
    raise exception 'An issued document cannot be changed. Cancel it or issue a note instead.' using errcode = 'P0001';
  end if;
  return new;
end $$;
-- An imported invoice or note is undone with its whole import, never one by one: cancelling would put goods back that never left this stock.
create function app.guard_imported() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'cancelled' and old.status = 'issued' and new.import_id is not null and coalesce(current_setting('app.withdrawing', true), '') <> new.import_id::text then
    raise exception 'This came from your old records. Issue a credit note, or undo its import on the Import from Excel screen.' using errcode = 'P0001'; end if;
  return new;
end $$;
create trigger a_imported before update of status on public.invoices for each row execute function app.guard_imported();
create trigger a_imported before update of status on public.credit_debit_notes for each row execute function app.guard_imported();

-- ------------------------------------------------------- balances and lists
create or replace view public.invoice_balances with (security_invoker = true) as
  select i.id, i.customer_id, i.total, coalesce(p.paid, 0) + i.settled_before as paid, coalesce(n.credited, 0) as credited, coalesce(n.debited, 0) as debited,
         case when i.status = 'issued' then i.total + coalesce(n.debited, 0) - coalesce(n.credited, 0) - coalesce(p.paid, 0) - i.settled_before else 0 end as balance
    from public.invoices i
    left join (select a.invoice_id, sum(a.amount) as paid from public.payment_allocations a
                 join public.payments_received r on r.id = a.payment_id and r.status = 'received' group by 1) p on p.invoice_id = i.id
    left join (select invoice_id, sum(total) filter (where document_type = 'credit_note') as credited, sum(total) filter (where document_type = 'debit_note') as debited
                 from public.credit_debit_notes where status = 'issued' group by 1) n on n.invoice_id = i.id;
create or replace view public.bill_balances with (security_invoker = true) as
  select b.id, b.vendor_id, b.total, coalesce(p.paid, 0) + b.settled_before as paid, coalesce(c.credited, 0) as credited,
         case when b.status = 'approved' then b.total - coalesce(p.paid, 0) - b.settled_before - coalesce(c.credited, 0) else 0 end as balance,
         -- Micro and small vendors only. The agreed date counts only with a written agreement.
         case when v.msme_status in ('micro', 'small') then b.received_on + case when v.msme_agreement
           then least(greatest(v.credit_days, 1), app.limit_on('msme_longest', b.received_on)) else app.limit_on('msme_no_agreement', b.received_on) end end as msme_date,
         case when b.cgst + b.sgst + b.igst > 0 and not b.reverse_charge then b.bill_date + app.limit_on('credit_unpaid', b.bill_date) end as credit_date
    from public.purchase_bills b join public.vendors v on v.id = b.vendor_id
    left join (select a.bill_id, sum(a.amount) as paid from public.payment_made_allocations a join public.payments_made m on m.id = a.payment_id and m.status = 'paid' group by 1) p on p.bill_id = b.id
    left join (select against_bill_id, sum(total) as credited from public.purchase_bills where document_type = 'credit_note' and status = 'approved' group by 1) c on c.against_bill_id = b.id
   where b.document_type = 'bill';
create or replace view public.eway_movements with (security_invoker = true) as
  select x.*, app.eway_limit(x.from_state, x.to_state, x.document_date) as limit_amount,
         x.value > app.eway_limit(x.from_state, x.to_state, x.document_date) or (x.purpose = 'job_work' and x.from_state <> x.to_state) as required,
         e.id as eway_id, e.status as eway_status
    from (select d.*, snapshot->'buyer'->>'name' as customer, snapshot->'seller'->>'state_code' as from_state, coalesce(snapshot->'shipping'->>'state_code', snapshot->'billing'->>'state_code') as to_state,
                 app.consignment_value(d.source, d.id) as value
            from (select 'invoices' as source, id, document_type, number, document_date, gstin_id, snapshot, 'supply' as purpose from public.invoices where status = 'issued' and challan_id is null and import_id is null
                  union all select 'delivery_challans', id, document_type, number, document_date, gstin_id, snapshot, purpose from public.delivery_challans where status = 'issued') d) x
    left join public.eway_bills e on x.id in (e.invoice_id, e.challan_id) and e.status <> 'cancelled'
   where x.value > 0;
-- The IRN of an old invoice, if it needed one, was obtained when it was made.
create or replace function app.irn_applies(p_type text, p_snapshot jsonb) returns boolean language sql stable security definer set search_path = '' as $$
  select (select turnover_band from public.company) is distinct from 'upto_5cr' and p_type in ('tax_invoice', 'credit_note', 'debit_note') and not coalesce((p_snapshot->>'imported')::boolean, false)
     and (p_snapshot->'buyer'->>'gstin' is not null or p_snapshot->'buyer'->>'registration' = 'overseas') $$;

-- ------------------------------------------------------------ bringing them in
create function app.check_import(p_batch uuid) returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  if not app.has_role('founder', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform 1 from public.import_batches where id = p_batch and created_by = app.uid() and status = 'preview' and kind in ('sales', 'bills') for update;
  if not found then raise exception 'This upload was not found, or was imported already.' using errcode = 'P0001'; end if;
end $$;

-- Amounts are taken as they were on the original. The database adds up the lines itself.
create function app.import_sale(p_batch uuid, p jsonb, p_lines jsonb) returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare t text; v_type text := p->>'type'; v_number text := upper(trim(p->>'number')); v_date date := (p->>'date')::date; v_reverse boolean := coalesce((p->>'reverse_charge')::boolean, false);
  c public.customers; g public.gstin_registrations; inv public.invoices; v_bill uuid; v_id uuid := gen_random_uuid(); s record; l record; v_round numeric; v_supply text; v_total numeric := (p->>'total')::numeric; n int := 0;
begin
  perform app.check_import(p_batch);
  t := app.document_table(v_type);
  if t is null or t not in ('invoices', 'credit_debit_notes') then raise exception 'Unknown kind of document.' using errcode = 'P0001'; end if;
  if v_number is null or v_number !~ '^[A-Z0-9/-]{1,16}$' then raise exception 'A number has at most 16 letters, digits, dashes and slashes.' using errcode = 'P0001'; end if;
  if v_date is null or v_date > app.today() then raise exception '%: The date cannot be in the future.', v_number using errcode = 'P0001'; end if;
  select * into g from public.gstin_registrations where id = (p->>'gstin_id')::uuid and is_active;
  select * into c from public.customers where id = (p->>'customer_id')::uuid;
  if g.id is null or c.id is null then raise exception '%: The GSTIN or customer was not found.', v_number using errcode = 'P0001'; end if;
  select id into v_bill from public.addresses where customer_id = c.id and kind = 'billing' and is_active order by created_at limit 1;
  if v_bill is null then raise exception '%: % has no billing address.', v_number, c.name using errcode = 'P0001'; end if;
  v_supply := case c.registration when 'sez' then 'sez' when 'overseas' then 'export' else 'domestic' end;
  if t = 'credit_debit_notes' then
    select * into inv from public.invoices where id = (p->>'invoice_id')::uuid and status = 'issued' for update;
    if inv.id is null or (inv.customer_id, inv.gstin_id) is distinct from (c.id, g.id) or inv.document_date > v_date then raise exception '%: The invoice this note corrects was not found.', v_number using errcode = 'P0001'; end if;
    v_reverse := inv.reverse_charge;
  end if;
  select count(*) as n, sum((x->>'taxable')::numeric) as taxable, sum((x->>'cgst')::numeric) as cgst, sum((x->>'sgst')::numeric) as sgst, sum((x->>'igst')::numeric) as igst,
      bool_or((x->>'taxable')::numeric < 0 or (x->>'cgst')::numeric <> (x->>'sgst')::numeric or abs((x->>'taxable')::numeric * (x->>'rate')::numeric / 100 - (x->>'cgst')::numeric - (x->>'sgst')::numeric - (x->>'igst')::numeric) > 1) as odd
    into s from jsonb_array_elements(p_lines) x;
  if s.n = 0 or s.odd is not false then raise exception '%: The tax does not fit the rate.', v_number using errcode = 'P0001'; end if;
  if (case when v_supply = 'domestic' and p->>'place' = g.state_code then s.igst else s.cgst end) <> 0 then raise exception '%: The kind of GST does not fit the place of supply.', v_number using errcode = 'P0001'; end if;
  v_round := v_total - s.taxable - case when v_reverse then 0 else s.cgst + s.sgst + s.igst end;
  if abs(v_round) > 1 then raise exception '%: The lines do not add up to the document total.', v_number using errcode = 'P0001'; end if;
  if t = 'invoices' and (v_type = 'bill_of_supply') is distinct from (select bool_and(k.is_exempt) from jsonb_array_elements(p_lines) x join public.items i on i.id = (x->>'item_id')::uuid join public.tax_categories k on k.id = i.tax_category_id) then
    raise exception '%: A bill of supply is for exempt items only, and exempt items alone need one.', v_number using errcode = 'P0001'; end if;
  execute format('insert into public.%I (id, document_type, gstin_id, customer_id, document_date, due_date, billing_address_id, supply, under_lut, reverse_charge, place_of_supply, place_reason, freight, taxable, cgst, sgst, igst, round_off, total, import_id, round_to_rupee %s)
      values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 0, $13, $14, $15, $16, $17, $18, $19, false %s)', t,
      case t when 'invoices' then ', settled_before' else ', invoice_id, reason' end, case t when 'invoices' then ', $20' else ', $21, $22' end)
    using v_id, v_type, g.id, c.id, v_date, case t when 'invoices' then nullif(p->>'due_date', '')::date end, v_bill, v_supply, v_supply <> 'domestic' and s.igst = 0, v_reverse, p->>'place', 'As on the original',
      s.taxable, s.cgst, s.sgst, s.igst, v_round, v_total, p_batch, coalesce((p->>'settled')::numeric, 0), inv.id, p->>'reason';
  for l in select x, i.id as item_id, i.name, i.kind, i.unit, i.tax_category_id, i.track_serials, i.warranty_months, x->>'hsn' as hsn, (x->>'quantity')::numeric as q, (x->>'taxable')::numeric as taxable, (x->>'rate')::numeric as rate,
        (x->>'hsn') like '99%' as service, array(select jsonb_array_elements_text(coalesce(x->'serials', '[]'))) as serials
      from jsonb_array_elements(p_lines) with ordinality j(x, o) join public.items i on i.id = (x->>'item_id')::uuid order by o loop
    n := n + 1;
    execute format('insert into public.%I (document_id, position, item_id, name, description, kind, hsn, unit, tax_category_id, quantity, unit_price, serials, gross, discount, invoice_discount, freight, taxable, tax, parts)
        values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 0, 0, 0, $13, $14, $15)', case t when 'invoices' then 'invoice_lines' else 'credit_debit_note_lines' end)
      using v_id, n, l.item_id, l.name, coalesce(l.x->>'description', ''), case when l.service then case l.kind when 'works' then 'works' else 'service' end else 'goods' end, l.hsn, l.unit, l.tax_category_id, l.q, round(l.taxable / l.q, 4), l.serials, l.taxable,
        (l.x->>'cgst')::numeric + (l.x->>'sgst')::numeric + (l.x->>'igst')::numeric,
        jsonb_build_array(jsonb_build_object('nature', case when l.service then 'service' else 'goods' end, 'hsn', l.hsn, 'taxable', l.x->>'taxable', 'rate', l.x->>'rate', 'cgst', l.x->>'cgst', 'sgst', l.x->>'sgst', 'igst', l.x->>'igst'));
    -- Old serial numbers are needed for warranty and for goods that come back.
    if t = 'invoices' and cardinality(l.serials) > 0 and not coalesce((p->>'cancelled')::boolean, false) then
      if not l.track_serials then raise exception '%: % has no serial numbers.', v_number, l.name using errcode = 'P0001'; end if;
      insert into public.serial_numbers (item_id, serial, status, customer_id, document_type, document_id, warranty_until)
        select l.item_id, x, 'out', c.id, v_type, v_id, case when l.warranty_months > 0 then (v_date + make_interval(months => l.warranty_months))::date end from unnest(l.serials) x;
    end if;
  end loop;
  if n <> s.n then raise exception '%: An item was not found.', v_number using errcode = 'P0001'; end if;
  begin
    execute format('update public.%I set status = ''issued'', number = $2, financial_year = app.financial_year($3), snapshot = $4, issued_at = $3, issued_by = app.uid() where id = $1', t)
      using v_id, v_number, v_date, app.seller_snapshot(g.id, false) || app.buyer_snapshot(c.id, v_bill, null) || jsonb_build_object('imported', true)
        || case when inv.id is null then '{}' else jsonb_build_object('invoice', jsonb_build_object('number', inv.number, 'date', inv.document_date)) end;
  exception when unique_violation then raise exception '% is already in the app for that year.', v_number using errcode = 'P0001'; end;
  if coalesce((p->>'cancelled')::boolean, false) then
    perform set_config('app.withdrawing', p_batch::text, true);
    execute format('update public.%I set status = ''cancelled'', cancelled_at = now(), cancelled_by = app.uid(), cancel_reason = ''Cancelled before this app was in use'' where id = $1', t) using v_id;
    perform set_config('app.withdrawing', '', true);
  end if;
  return v_id;
end $$;

create function app.approve_imported_bill(p_batch uuid, p_id uuid, p_settled numeric) returns void language plpgsql volatile security definer set search_path = '' as $$
declare b public.purchase_bills; r text;
begin
  perform app.check_import(p_batch);
  select * into b from public.purchase_bills where id = p_id and status = 'draft' for update;
  if b.id is null then raise exception 'This is no longer a draft.' using errcode = 'P0001'; end if;
  r := app.filed_credit_return(b.gstin_id, date_trunc('month', greatest(b.bill_date, b.received_on))::date);
  if r is not null then raise exception 'Bill %: % is marked as filed. Its credit would be claimed twice. Bring old bills in before marking returns as filed.', b.bill_number, r using errcode = 'P0001'; end if;
  update public.purchase_bills set import_id = p_batch, settled_before = p_settled where id = p_id returning * into b;
  perform app.approve_bill(p_id, b.updated_at::text, 'From old records');
end $$;

-- Closes an import: balances must make sense, and the app's own numbers must go on after the old ones.
create function app.finish_import(p_batch uuid, p_count int) returns void language plpgsql volatile security definer set search_path = '' as $$
declare x record; s public.number_series; v_file text;
begin
  perform app.check_import(p_batch);
  for x in select i.number from public.invoices i join public.invoice_balances b on b.id = i.id
      where i.status = 'issued' and b.balance < 0 and (i.import_id = p_batch or exists (select from public.credit_debit_notes n where n.import_id = p_batch and n.invoice_id = i.id)) limit 1 loop
    raise exception 'Invoice %: the notes and the amount already paid come to more than the invoice.', x.number using errcode = 'P0001'; end loop;
  for x in select b.bill_number from public.purchase_bills b join public.bill_balances y on y.id = b.id
      where y.balance < 0 and (b.import_id = p_batch or exists (select from public.purchase_bills n where n.import_id = p_batch and n.against_bill_id = b.id)) limit 1 loop
    raise exception 'Bill %: the credit notes and the amount already paid come to more than the bill.', x.bill_number using errcode = 'P0001'; end loop;
  for x in select gstin_id, document_type, financial_year, array_agg(number) as numbers from (select gstin_id, document_type, financial_year, number from public.invoices where import_id = p_batch
      union all select gstin_id, document_type, financial_year, number from public.credit_debit_notes where import_id = p_batch) d group by 1, 2, 3 order by 1, 2, 3 loop
    perform app.ensure_series(x.gstin_id, x.financial_year);
    select * into s from public.number_series where gstin_id = x.gstin_id and document_type = x.document_type and financial_year = x.financial_year for update;
    select max(substr(n, length(q) + 1)::int) as last into strict x from (select replace(s.prefix, '{FY}', substr(s.financial_year, 3)) as q) p, unnest(x.numbers) n where starts_with(n, q) and substr(n, length(q) + 1) ~ '^[0-9]{1,8}$';
    continue when x.last is null or x.last < s.next_number;
    if s.used then raise exception 'Your old records hold number %, but this app has already issued up to %. Two documents would get the same number. Ask for help before importing.', x.last, s.next_number - 1 using errcode = 'P0001'; end if;
    update public.number_series set next_number = x.last + 1 where id = s.id;
  end loop;
  update public.import_batches set status = 'imported', imported_count = p_count where id = p_batch returning file_name into v_file;
  perform app.notify_founders('old_records', p_count || ' old documents were imported', v_file, '/import');
end $$;

-- Undoes a whole import. The records stay in the log as cancelled, and their numbers can be imported again.
create function app.withdraw_import(p_batch uuid, p_reason text) returns void language plpgsql volatile security definer set search_path = '' as $$
declare b public.import_batches; r text; v text := 'Import undone: ' || trim(p_reason);
begin
  if not app.has_role('founder', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if length(trim(p_reason)) < 5 then raise exception 'Write a short reason.' using errcode = 'P0001'; end if;
  select * into b from public.import_batches where id = p_batch and kind in ('sales', 'bills') and (created_by = app.uid() or app.has_role('founder')) for update;
  if b.status is distinct from 'imported' then raise exception 'Only an import of old invoices or bills that is in force can be undone.' using errcode = 'P0001'; end if;
  perform 1 from public.invoices where import_id = p_batch for update;
  if exists (select from public.payment_allocations a join public.payments_received r on r.id = a.payment_id and r.status = 'received' join public.invoices i on i.id = a.invoice_id where i.import_id = p_batch)
     or exists (select from public.payment_made_allocations a join public.payments_made m on m.id = a.payment_id and m.status = 'paid' join public.purchase_bills i on i.id = a.bill_id where i.import_id = p_batch) then
    raise exception 'A payment is recorded against one of these documents, so the import can no longer be undone.' using errcode = 'P0001'; end if;
  if exists (select from public.credit_debit_notes n join public.invoices i on i.id = n.invoice_id where i.import_id = p_batch and n.import_id is distinct from p_batch and n.status <> 'cancelled')
     or exists (select from public.purchase_bills n join public.purchase_bills i on i.id = n.against_bill_id where i.import_id = p_batch and n.import_id is distinct from p_batch and n.status <> 'cancelled') then
    raise exception 'A note was made later for one of these documents, so the import can no longer be undone.' using errcode = 'P0001'; end if;
  if exists (select from public.serial_numbers s join public.invoices i on i.id = s.document_id where i.import_id = p_batch and s.status <> 'out') then
    raise exception 'Goods from one of these invoices came back, so the import can no longer be undone.' using errcode = 'P0001'; end if;
  select app.filed_sales_return(d.gstin_id, d.document_date, d.snapshot->'buyer'->>'gstin' is not null) as f into r from (select gstin_id, document_date, snapshot from public.invoices where import_id = p_batch
      union all select gstin_id, document_date, snapshot from public.credit_debit_notes where import_id = p_batch) d order by 1 nulls last limit 1;
  if r is not null then raise exception '% has been marked as filed with these documents in it, so the import can no longer be undone.', r using errcode = 'P0001'; end if;
  perform set_config('app.withdrawing', p_batch::text, true);
  update public.credit_debit_notes set status = 'cancelled', withdrawn = true, cancelled_at = now(), cancelled_by = app.uid(), cancel_reason = v where import_id = p_batch and status = 'issued';
  update public.invoices set status = 'cancelled', withdrawn = true, cancelled_at = now(), cancelled_by = app.uid(), cancel_reason = v where import_id = p_batch and status = 'issued';
  -- Documents that were cancelled from the start give their numbers back too.
  update public.credit_debit_notes set withdrawn = true where import_id = p_batch and not withdrawn;
  update public.invoices set withdrawn = true where import_id = p_batch and not withdrawn;
  delete from public.serial_numbers s using public.invoices i where i.id = s.document_id and i.import_id = p_batch;
  update public.purchase_bills set status = 'cancelled', cancel_reason = v where import_id = p_batch and status = 'approved' and document_type = 'credit_note';
  update public.purchase_bills set status = 'cancelled', cancel_reason = v where import_id = p_batch and status = 'approved';
  perform set_config('app.withdrawing', '', true);
  update public.import_batches set status = 'withdrawn' where id = p_batch;
  perform app.notify_founders('old_records', 'An import of old records was undone', b.file_name || '. ' || trim(p_reason), '/import');
end $$;

-- ----------------------------------------------- comparing with what was filed
create table public.filed_totals (
  id uuid primary key default gen_random_uuid(),
  gstin_id uuid not null references public.gstin_registrations (id),
  period_start date not null, period_end date not null check (period_end > period_start),
  taxable numeric(14,2) not null, igst numeric(14,2) not null, cgst numeric(14,2) not null, sgst numeric(14,2) not null,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  unique (gstin_id, period_start, period_end)
);
select app.protect_table('public.filed_totals');
select app.allow('filed_totals', '{founder,accountant,ca}', '{founder,accountant}');

revoke all on function app.check_import(uuid), app.import_sale(uuid, jsonb, jsonb), app.approve_imported_bill(uuid, uuid, numeric), app.finish_import(uuid, int), app.withdraw_import(uuid, text) from public;
grant execute on function app.import_sale(uuid, jsonb, jsonb), app.approve_imported_bill(uuid, uuid, numeric), app.finish_import(uuid, int), app.withdraw_import(uuid, text) to app_user;
