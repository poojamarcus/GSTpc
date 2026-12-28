-- Hardening before launch.

-- Internal tables: nobody but the app.* functions has any right on them. Row security as well, so that every table has it.
do $$ declare t text; begin
  foreach t in array array['session_activity', 'known_devices', 'environment'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
  end loop;
end $$;

-- Reminders and alerts by email. The app keeps working without an email account.
alter table public.notifications add column emailed_at timestamptz;
create index notifications_to_email on public.notifications (user_id, created_at) where emailed_at is null and read_at is null;

-- One person's unread notices, marked as sent. The caller sends the email inside the same transaction,
-- so a failed email leaves them to be sent next time.
create function app.take_notices() returns table (email text, name text, titles text[]) language plpgsql security definer set search_path = '' as $$
declare v_user uuid;
begin
  select n.user_id into v_user from public.notifications n join public.profiles p on p.id = n.user_id and p.is_active
   where n.emailed_at is null and n.read_at is null and n.created_at > now() - interval '3 days'
   order by n.created_at limit 1 for update of n skip locked;
  if v_user is null then return; end if;
  return query with sent as (
    update public.notifications n set emailed_at = now()
     where n.user_id = v_user and n.emailed_at is null and n.read_at is null and n.created_at > now() - interval '3 days' returning n.title, n.created_at)
    select p.email::text, p.full_name::text, (select array_agg(s.title order by s.created_at) from sent s) from public.profiles p where p.id = v_user;
end $$;
revoke all on function app.take_notices() from public;
grant execute on function app.take_notices() to app_server;

-- Speed with several years of documents, measured with 20,000 invoices and 8,000 bills. Functions called for each row
-- checked the person's role again for each row, so the same sums are written out here. The results do not change.
create or replace view public.eway_movements with (security_invoker = true) as
  select x.source, x.id, x.document_type, x.number, x.document_date, x.gstin_id, x.snapshot, x.purpose, x.customer, x.from_state, x.to_state, x.value, l.amount as limit_amount,
         x.value > l.amount or (x.purpose = 'job_work' and x.from_state <> x.to_state) as required, e.id as eway_id, e.status as eway_status
    from (select d.*, snapshot->'buyer'->>'name' as customer, snapshot->'seller'->>'state_code' as from_state, coalesce(snapshot->'shipping'->>'state_code', snapshot->'billing'->>'state_code') as to_state
            from (select 'invoices' as source, i.id, i.document_type, i.number, i.document_date, i.gstin_id, i.snapshot, 'supply' as purpose, g.value
                    from public.invoices i cross join lateral (
               select case when count(*) filter (where not c.is_exempt) > 0 then sum(a.v) filter (where not c.is_exempt) else coalesce(sum(a.v), 0) end as value
                 from public.invoice_lines l join public.tax_categories c on c.id = l.tax_category_id cross join lateral jsonb_array_elements(l.parts) p
                 cross join lateral (select (p->>'taxable')::numeric + case when i.reverse_charge then 0 else (p->>'cgst')::numeric + (p->>'sgst')::numeric + (p->>'igst')::numeric end as v) a
                where l.document_id = i.id and p->>'nature' = 'goods') g where i.status = 'issued' and i.challan_id is null and i.import_id is null
                  union all select 'delivery_challans', i.id, i.document_type, i.number, i.document_date, i.gstin_id, i.snapshot, i.purpose, g.value
                    from public.delivery_challans i cross join lateral (
               select case when count(*) filter (where not c.is_exempt) > 0 then sum(a.v) filter (where not c.is_exempt) else coalesce(sum(a.v), 0) end as value
                 from public.delivery_challan_lines l join public.tax_categories c on c.id = l.tax_category_id cross join lateral jsonb_array_elements(l.parts) p
                 cross join lateral (select (p->>'taxable')::numeric + case when i.reverse_charge then 0 else (p->>'cgst')::numeric + (p->>'sgst')::numeric + (p->>'igst')::numeric end as v) a
                where l.document_id = i.id and p->>'nature' = 'goods') g where i.status = 'issued') d) x
    left join public.eway_bills e on x.id = coalesce(e.invoice_id, e.challan_id) and e.status <> 'cancelled'
    left join lateral (select amount::numeric as amount from public.state_eway_limits where x.document_date between effective_from and coalesce(effective_to, 'infinity')
                         and state_code in ('ALL', case when x.from_state = x.to_state then x.from_state end) order by state_code = 'ALL' limit 1) l on true
   where x.value > 0;
create or replace view public.bill_balances with (security_invoker = true) as
  select b.id, b.vendor_id, b.total, coalesce(p.paid, 0) + b.settled_before as paid, coalesce(c.credited, 0) as credited,
         case when b.status = 'approved' then b.total - coalesce(p.paid, 0) - b.settled_before - coalesce(c.credited, 0) else 0 end as balance,
         -- Micro and small vendors only. The agreed date counts only with a written agreement.
         case when v.msme_status in ('micro', 'small') then b.received_on + case when v.msme_agreement
           then least(greatest(v.credit_days, 1), (select value from public.compliance_limits where code = 'msme_longest' and b.received_on between effective_from and coalesce(effective_to, 'infinity'))) else (select value from public.compliance_limits where code = 'msme_no_agreement' and b.received_on between effective_from and coalesce(effective_to, 'infinity')) end end as msme_date,
         case when b.cgst + b.sgst + b.igst > 0 and not b.reverse_charge then b.bill_date + (select value from public.compliance_limits where code = 'credit_unpaid' and b.bill_date between effective_from and coalesce(effective_to, 'infinity')) end as credit_date
    from public.purchase_bills b join public.vendors v on v.id = b.vendor_id
    left join (select a.bill_id, sum(a.amount) as paid from public.payment_made_allocations a join public.payments_made m on m.id = a.payment_id and m.status = 'paid' group by 1) p on p.bill_id = b.id
    left join (select against_bill_id, sum(total) as credited from public.purchase_bills where document_type = 'credit_note' and status = 'approved' group by 1) c on c.against_bill_id = b.id
   where b.document_type = 'bill';
