import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Message } from "@/components/ui/message";
import { buttonLink, Card, PageHead, RowList, Search } from "@/components/ui/page";
import { canEdit } from "@/lib/roles";
import { PAYMENT_MODES } from "@/lib/sales/types";
import { todayInIndia } from "@/lib/tax/dates";
import { formatINR } from "@/lib/tax/money";
import type { Sql } from "@/server/db";
import { loadCategories, loadCustomers, loadGstins } from "@/server/sales/lists";
import { requireScreen } from "@/server/session";
import { CancelPayment, UseAdvance } from "./controls";
import { PaymentForm } from "./form";
import type { UnpaidInvoice } from "./spread";

type Params = Promise<Record<string, string | string[] | undefined>>;
const dmy = (iso: string) => iso.split("-").reverse().join("-");
const LIMIT = 200;
const unpaid = async (sql: Sql, customer?: string, gstin?: string): Promise<UnpaidInvoice[]> => (await sql`select i.id, i.customer_id, i.gstin_id, i.number, i.document_date, b.balance from invoices i join invoice_balances b on b.id = i.id
  where b.balance > 0 ${customer ? sql`and i.customer_id = ${customer}` : sql``} ${gstin ? sql`and i.gstin_id = ${gstin}` : sql``} order by i.document_date, i.number`)
  .map((i) => ({ id: i.id, customerId: i.customer_id, gstinId: i.gstin_id, number: i.number, date: i.document_date, balance: i.balance }));

export async function PaymentList({ searchParams }: { searchParams: Params }) {
  const s = await requireScreen("/payments");
  const raw = (await searchParams).q;
  const q = typeof raw === "string" ? raw.trim().slice(0, 100) : "";
  const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  const rows = await s.db((sql) => sql`select r.*, c.name as customer, b.unused from payments_received r join customers c on c.id = r.customer_id join payment_balances b on b.id = r.id
    where c.name ilike ${like} or r.reference ilike ${like} or r.voucher_number ilike ${like} order by r.received_on desc, r.created_at desc limit ${LIMIT + 1}`);
  return (
    <>
      <PageHead title="Payments received" action={canEdit(s.role, "payments") ? { href: "/payments/new", label: "Record payment" } : undefined} />
      <Search q={q} label="Search by customer or reference" />
      <RowList empty={q ? "Nothing matches." : "No payments yet."} rows={rows.slice(0, LIMIT).map((r) => ({ id: r.id, href: `/payments/${r.id}`, title: r.customer,
        detail: [dmy(r.received_on), PAYMENT_MODES[r.mode as keyof typeof PAYMENT_MODES], r.reference, r.voucher_number && `voucher ${r.voucher_number}`, r.status === "cancelled" ? "cancelled" : Number(r.unused) > 0 && `Rs ${formatINR(r.unused)} not used yet`].filter(Boolean).join(", "),
        side: `Rs ${formatINR(r.amount)}${Number(r.tds_amount) ? ` + TDS ${formatINR(r.tds_amount)}` : ""}` }))} />
      {rows.length > LIMIT && <p className="mt-3 text-sm text-muted">Showing the first {LIMIT}. Search to find others.</p>}
    </>
  );
}

export async function PaymentNew({ searchParams }: { searchParams: Params }) {
  const s = await requireScreen("/payments");
  if (!canEdit(s.role, "payments")) notFound();
  const wanted = (await searchParams).invoice;
  const d = await s.db(async (sql) => ({ customers: await loadCustomers(sql), invoices: await unpaid(sql), categories: await loadCategories(sql), gstins: await loadGstins(sql) }));
  const head = <PageHead title="Record a payment" />;
  if (!d.gstins.length || !d.customers.length) return <>{head}<Message tone="info">Add your GSTIN and at least one customer first.</Message></>;
  const i = d.invoices.find((x) => x.id === wanted);
  return <>{head}<PaymentForm data={{ ...d, customers: d.customers.map((c) => ({ id: c.id, name: c.name, state: c.addresses.find((a) => a.kind === "billing")?.stateCode ?? "" })), today: todayInIndia(), requestId: randomUUID(),
    start: i && { customerId: i.customerId, gstinId: i.gstinId, invoiceId: i.id, amount: i.balance } }} /></>;
}

export async function PaymentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Params }) {
  const s = await requireScreen("/payments");
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const x = await s.db(async (sql) => {
    const [p] = await sql`select r.*, c.name as customer, b.unused from payments_received r join customers c on c.id = r.customer_id join payment_balances b on b.id = r.id where r.id = ${id}`;
    if (!p) return null;
    const used = await sql`select a.id, a.amount, i.id as invoice_id, i.number from payment_allocations a join invoices i on i.id = a.invoice_id where a.payment_id = ${id} order by a.created_at`;
    return { p, used, open: Number(p.unused) > 0 ? await unpaid(sql, p.customer_id, p.gstin_id) : [] };
  });
  if (!x) notFound();
  const { p, used, open } = x;
  const live = p.status === "received";
  const facts: [string, string][] = [["Received", dmy(p.received_on)], ["How", [PAYMENT_MODES[p.mode as keyof typeof PAYMENT_MODES], p.reference].filter(Boolean).join(", ")], ["Amount", `Rs ${formatINR(p.amount)}`],
    ...(Number(p.tds_amount) ? [["TDS deducted by the customer", `Rs ${formatINR(p.tds_amount)}`] as [string, string]] : []), ...(p.notes ? [["Notes", p.notes] as [string, string]] : []), ...(p.cancel_reason ? [["Cancelled because", p.cancel_reason] as [string, string]] : [])];
  return (
    <>
      <PageHead title={`Payment from ${p.customer}`} />
      {(await searchParams).saved && <div className="mb-4"><Message tone="ok">Payment saved.</Message></div>}
      <div className="space-y-6">
        <Card>
          {!live && <p className="mb-3 font-semibold text-danger">Cancelled</p>}
          <dl className="grid gap-3 sm:grid-cols-2">{facts.map(([k, v]) => <div key={k}><dt className="text-sm text-muted">{k}</dt><dd>{v}</dd></div>)}</dl>
          {p.voucher_number && <a href={`/files/vouchers/${id}`} target="_blank" rel="noopener" className={`${buttonLink} mt-4 border border-line hover:border-brand`}>Open receipt voucher {p.voucher_number}</a>}
        </Card>
        <Card title="Used for">
          {used.length ? <ul className="space-y-1">{used.map((a) => <li key={a.id} className="flex max-w-md justify-between"><Link href={`/invoices/${a.invoice_id}`} className="text-brand underline">{a.number}</Link><span className="tabular-nums">{formatINR(a.amount)}</span></li>)}</ul> : <p className="text-muted">Not used against an invoice yet.</p>}
          {live && Number(p.unused) > 0 && <div className="mt-4 border-t border-line pt-4"><p className="mb-3">Rs {formatINR(p.unused)} is left to use.</p>
            {canEdit(s.role, "payments") && (open.length ? <UseAdvance paymentId={id} unused={p.unused} invoices={open} /> : <p className="text-sm text-muted">This customer has no unpaid invoices now.</p>)}</div>}
        </Card>
        {live && canEdit(s.role, "payments") && <CancelPayment id={id} />}
      </div>
    </>
  );
}
