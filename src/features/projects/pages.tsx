import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { z } from "zod";
import { Message } from "@/components/ui/message";
import { buttonLink, Card, PageHead, RowList, Search } from "@/components/ui/page";
import { EXPENSE_CATEGORIES } from "@/lib/purchases/types";
import { canEdit, canOpen } from "@/lib/roles";
import { DOCS, canWriteDoc, type DocType } from "@/lib/sales/types";
import { D, formatINR, sum, toAmount } from "@/lib/tax/money";
import type { Sql } from "@/server/db";
import { loadStages } from "@/server/projects/load";
import { PROFIT } from "@/server/reports/load";
import { plain } from "@/server/sales/documents";
import { loadCustomers, loadGstins } from "@/server/sales/lists";
import { requireScreen } from "@/server/session";
import { ProjectForm, StageActions, StageForm, type ProjectValues } from "./controls";

type Params = Promise<Record<string, string | string[] | undefined>>;
type Id = Promise<{ id: string }>;
const outline = `${buttonLink} border border-line bg-card hover:border-brand`;
const dmy = (iso: string) => iso.split("-").reverse().join("-");
const idOf = async (p: Id) => { const { id } = await p; if (!z.uuid().safeParse(id).success) notFound(); return id; };

export async function ProjectList({ searchParams }: { searchParams: Params }) {
  const s = await requireScreen("/projects"), p = await searchParams, q = typeof p.q === "string" ? p.q.trim().slice(0, 100) : "", like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  const books = canOpen(s.role, "/bills");
  const rows = await s.db((sql) => sql`select p.id, p.name, p.status, p.ends_on, c.name as customer, f.profit::numeric(14,2) as profit from projects p join customers c on c.id = p.customer_id ${books ? sql`join project_figures f on f.id = p.id` : sql`left join (select null::uuid as id, 0 as profit) f on false`}
    where p.name ilike ${like} or c.name ilike ${like} order by p.status desc, lower(p.name) limit 300`);
  return (
    <>
      <PageHead title="Projects" intro="Each job or site, with its documents, billing stages and profit." action={canEdit(s.role, "projects") ? { href: "/projects/new", label: "New project" } : undefined} />
      <Search q={q} label="Search by project or customer" />
      <RowList empty={q ? "Nothing matches." : "No projects yet. Add one for each site, then choose it on quotations, orders, bills, expenses and invoices."} rows={rows.map((r) => ({ id: r.id, href: `/projects/${r.id}`, title: r.name, detail: [r.customer, r.status === "closed" ? "Finished" : r.ends_on && `Ends ${dmy(r.ends_on)}`].filter(Boolean).join(", "), side: books ? `${new D(r.profit).isNegative() ? "Loss" : "Profit"} Rs ${formatINR(new D(r.profit).abs())}` : undefined }))} />
    </>
  );
}
const customersFor = async (sql: Sql) => (await loadCustomers(sql)).map((c) => ({ id: c.id, name: c.name, addresses: c.addresses.map((a) => ({ id: a.id, text: a.text })) }));
export async function ProjectNew() {
  const s = await requireScreen("/projects");
  if (!canEdit(s.role, "projects")) notFound();
  const customers = await s.db(customersFor);
  return <><PageHead title="New project" />{customers.length ? <Card><ProjectForm customers={customers} values={{ id: "", version: "", name: "", customerId: "", siteId: "", startsOn: "", endsOn: "", notes: "", closed: false }} /></Card> : <Message tone="info">Add the customer first.</Message>}</>;
}
export async function ProjectEdit({ params }: { params: Id }) {
  const s = await requireScreen("/projects"), id = await idOf(params);
  if (!canEdit(s.role, "projects")) notFound();
  const x = await s.db(async (sql) => {
    const [p] = await sql`select *, updated_at::text as version from projects where id = ${id}`;
    if (!p) return null;
    const customers = await customersFor(sql);
    if (!customers.some((c) => c.id === p.customer_id)) customers.unshift(...(await loadCustomers(sql, [p.customer_id])));
    return { customers, values: { id, version: p.version, name: p.name, customerId: p.customer_id, siteId: p.site_address_id ?? "", startsOn: p.starts_on ?? "", endsOn: p.ends_on ?? "", notes: p.notes, closed: p.status === "closed" } satisfies ProjectValues };
  });
  if (!x) notFound();
  return <><PageHead title={`Change ${x.values.name}`} /><Card><ProjectForm {...x} /></Card></>;
}

type Line = { id: string; href: string; text: string; side: string };
/** The records behind one figure. The last line is their sum, so it can be checked by eye. */
function Behind({ title, lines, total, empty, note }: { title: string; lines: Line[]; total: string; empty: string; note?: ReactNode }) {
  return <Card title={title}>{lines.length === 0 ? <p className="text-muted">{empty}</p> : <ul className="space-y-1">{lines.map((l) => <li key={l.id} className="flex justify-between gap-4"><Link href={l.href} className="min-w-0 break-words text-brand underline">{l.text}</Link><span className="tabular-nums whitespace-nowrap">{l.side}</span></li>)}
    <li className="flex justify-between gap-4 border-t border-line pt-1 font-semibold"><span>Total</span><span className="tabular-nums">{total}</span></li></ul>}{note}</Card>;
}
export async function ProjectPage({ params, searchParams }: { params: Id; searchParams: Params }) {
  const s = await requireScreen("/projects"), id = await idOf(params);
  const books = canOpen(s.role, "/bills"), selling = canOpen(s.role, "/invoices"), buying = canOpen(s.role, "/orders"), editor = canEdit(s.role, "projects");
  const x = await s.db(async (sql) => {
    const [p] = await sql`select p.*, c.name as customer, concat_ws(', ', nullif(a.label, ''), a.line1, a.city) as site from projects p join customers c on c.id = p.customer_id left join addresses a on a.id = p.site_address_id where p.id = ${id}`;
    if (!p) return null;
    type R = { id: string; document_type: DocType; number: string | null; status: string; total: string }[];
    return {
      p, figures: books ? (await sql`select sold::numeric(14,2), bought::numeric(14,2), spent::numeric(14,2), from_stock::numeric(14,2), profit::numeric(14,2) from project_figures where id = ${id}`)[0] : null,
      stages: selling ? await loadStages(sql, id) : [], money: selling ? (await sql`select coalesce(sum(i.total), 0)::numeric(14,2) as billed, coalesce(sum(b.balance), 0)::numeric(14,2) as due from invoices i join invoice_balances b on b.id = i.id where i.project_id = ${id} and i.status = 'issued'`)[0] : null,
      sales: selling ? await sql`select section, id, document_type, number, document_date, taxable::numeric(14,2) as taxable from sales_entries where project_id = ${id} order by document_date, number` : [],
      bills: books ? await sql`select id, bill_number, bill_date, vendor, document_type, (taxable + blocked)::numeric(14,2) as cost from purchase_entries where project_id = ${id} order by bill_date, bill_number` : [],
      expenses: books ? await sql`select id, paid_to, spent_on, category, amount from expenses where project_id = ${id} and status = 'recorded' order by spent_on, created_at` : [],
      stock: books ? await sql`select k.*, i.name, i.unit from project_stock k join items i on i.id = k.item_id where k.project_id = ${id} order by lower(i.name)` : [],
      quotes: selling ? await sql<R>`select id, document_type, number, status, total from quotations where project_id = ${id} order by document_date` : [], drafts: selling ? await sql<R>`select id, document_type, number, status, total from invoices where project_id = ${id} and status = 'draft' order by document_date` : [],
      challans: await sql<R>`select id, document_type, number, status, total from delivery_challans where project_id = ${id} order by document_date`, orders: buying ? await sql`select id, number, status, total from purchase_orders where project_id = ${id} order by document_date` : [],
      free: editor ? await sql`select i.id, i.number, i.taxable from invoices i where i.project_id = ${id} and i.status <> 'cancelled' and not exists (select from project_milestones m where m.invoice_id = i.id) order by i.document_date` : [],
      items: editor ? [...(await sql<{ id: string; name: string }[]>`select id, name from items where is_active and not track_stock order by kind = 'goods', lower(name)`)] : [], gstins: editor ? (await loadGstins(sql)).map((g) => ({ id: g.id, gstin: g.gstin })) : [],
    };
  });
  if (!x) notFound();
  const { p, figures: f, stages, money } = x;
  const total = sum(stages.map((m) => new D(m.amount))), billed = sum(stages.filter((m) => m.invoice_id).map((m) => new D(m.amount)));
  const start: [string, string][] = p.status === "closed" ? [] : [...(canWriteDoc(s.role, "quotations") ? [["New quotation", `/quotations/new?project=${id}`], ["New invoice", `/invoices/new?project=${id}`]] : []), ...(canWriteDoc(s.role, "delivery_challans") ? [["New delivery challan", `/challans/new?project=${id}`]] : []),
    ...(canEdit(s.role, "purchases") ? [["New purchase order", `/orders/new?project=${id}`], ["Enter a vendor bill", `/bills/new?project=${id}`], ["Add expense", `/expenses/new?project=${id}`]] : [])] as [string, string][];
  const others = [...x.quotes.map((d) => ({ ...d, href: `/quotations/${d.id}`, name: DOCS[d.document_type].title })), ...x.drafts.map((d) => ({ ...d, href: `/invoices/${d.id}`, name: "Invoice" })), ...x.challans.map((d) => ({ ...d, href: `/challans/${d.id}`, name: "Delivery challan" })), ...x.orders.map((d) => ({ id: d.id as string, number: d.number as string | null, status: d.status as string, total: d.total as string, href: `/orders/${d.id}`, name: "Purchase order" }))];
  const taken = x.stock.filter((k) => new D(k.taken).gt(0));
  return (
    <>
      <PageHead title={p.name} intro={p.status === "closed" ? "Project, finished" : "Project"} />
      {(await searchParams).saved && <div className="mb-4"><Message tone="ok">Project saved.</Message></div>}
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_260px]">
        <div className="min-w-0 space-y-6">
          {f && <Card title="Profit so far"><dl className="max-w-md space-y-1 tabular-nums">
            {[["Sales before GST", f.sold, ""], ["Vendor bills", f.bought, "-"], ["Expenses", f.spent, "-"], ["Taken from general stock", f.from_stock, "-"]].map(([k, v, sign]) => <div key={k} className="flex justify-between"><dt className="text-muted">{k}</dt><dd>{new D(v).isZero() ? "" : sign}{formatINR(v)}</dd></div>)}
            <div className="flex justify-between border-t border-line pt-1 text-lg font-semibold"><dt>{new D(f.profit).isNegative() ? "Loss" : "Profit"}</dt><dd data-testid="profit">Rs {formatINR(new D(f.profit).abs())}</dd></div></dl>
            <p className="mt-3 max-w-prose text-sm text-muted">{PROFIT}</p></Card>}
          {selling && <Card title="Billing stages">
            {stages.length === 0 ? <p className="text-muted">No stages yet. Add one for each payment in the contract, such as advance, delivery and handover.</p> : <>
              <ol className="divide-y divide-line">{stages.map((m) => <li key={m.id} className="py-3" aria-label={m.name}>
                <div className="flex justify-between gap-4"><span><span className="font-medium">{m.name}</span><span className="block text-sm text-muted">{m.invoice_id ? <Link href={`/invoices/${m.invoice_id}`} className="text-brand underline">{m.number ?? "Draft invoice"}</Link> : m.due_on ? `Expected ${dmy(m.due_on)}` : "Not invoiced yet"}{m.invoice_status === "issued" && (new D(m.balance ?? 0).gt(0) ? `, Rs ${formatINR(m.balance!)} still to come` : ", paid")}</span></span><span className="tabular-nums whitespace-nowrap">Rs {formatINR(m.amount)}</span></div>
                {!m.invoice_id && editor && p.status === "open" && <StageActions projectId={id} stage={{ id: m.id, name: m.name, amount: plain(m.amount), dueOn: m.due_on ?? "" }} items={x.items} gstins={x.gstins} invoices={x.free.map((i) => ({ id: i.id, name: `${i.number ?? "Draft invoice"}, Rs ${formatINR(i.taxable)} before GST` }))} />}
              </li>)}</ol>
              <dl className="mt-3 max-w-md space-y-1 border-t border-line pt-3 tabular-nums">{[["Contract, before GST", total], ["Invoiced", billed], ["Left to invoice", total.minus(billed)]].map(([k, v]) => <div key={k as string} className="flex justify-between"><dt className="text-muted">{k as string}</dt><dd>{formatINR(toAmount(v as typeof total))}</dd></div>)}</dl></>}
            {editor && p.status === "open" && <details className="mt-4 border-t border-line pt-4" open={stages.length === 0}><summary className="cursor-pointer font-medium">Add a stage</summary><div className="mt-3 max-w-md"><StageForm projectId={id} /></div></details>}
          </Card>}
          {selling && <Behind title="Sales" empty="Nothing invoiced yet." total={f ? formatINR(f.sold) : formatINR(sum(x.sales.map((r) => new D(r.taxable))))} lines={x.sales.map((r) => ({ id: r.id, href: `/${r.section}/${r.id}`, text: `${DOCS[r.document_type as DocType].title} ${r.number}, ${dmy(r.document_date)}`, side: formatINR(r.taxable) }))}
            note={money && x.sales.length > 0 && <p className="mt-3 text-sm text-muted">Amounts before GST. Invoiced with GST: Rs {formatINR(money.billed)}. Still to come from the customer: Rs {formatINR(money.due)}.</p>} />}
          {f && <><Behind title="Vendor bills" empty="No bills for this project yet." total={formatINR(f.bought)} lines={x.bills.map((r) => ({ id: r.id, href: `/bills/${r.id}`, text: `${r.vendor}, ${r.document_type === "bill" ? "" : "credit note "}${r.bill_number}, ${dmy(r.bill_date)}`, side: formatINR(r.cost) }))} />
            <Behind title="Expenses" empty="No expenses for this project yet." total={formatINR(f.spent)} lines={x.expenses.map((r) => ({ id: r.id, href: `/expenses/${r.id}`, text: `${r.paid_to}, ${EXPENSE_CATEGORIES[r.category as keyof typeof EXPENSE_CATEGORIES].toLowerCase()}, ${dmy(r.spent_on)}`, side: formatINR(r.amount) }))} />
            <Behind title="Taken from general stock" empty="Nothing. All goods sent out were bought for this project." total={formatINR(f.from_stock)} lines={taken.map((k) => ({ id: k.item_id, href: `/stock/${k.item_id}`, text: `${k.name}: ${plain(k.taken)} ${k.unit} (${plain(k.used)} sent out, ${plain(k.bought)} bought for it)`, side: k.unpriced ? "No price" : formatINR(k.cost) }))}
              note={taken.some((k) => k.unpriced) && <p className="mt-3 text-sm text-danger">Some items have no bill and no purchase price, so the profit looks higher than it is. Enter a purchase price on the item.</p>} /></>}
          {others.length > 0 && <Card title="Other documents"><ul className="space-y-1">{others.map((d) => <li key={d.id} className="flex justify-between gap-4"><Link href={d.href} className="text-brand underline">{d.name} {d.number ?? "(draft)"}{d.status === "cancelled" && ", cancelled"}</Link>{(d.name !== "Delivery challan" || selling) && <span className="tabular-nums">{formatINR(d.total)}</span>}</li>)}</ul></Card>}
        </div>
        <aside className="space-y-4">
          <Card title="Details"><dl className="space-y-3">{[["Customer", <Link key="c" href={`/customers/${p.customer_id}`} className="text-brand underline">{p.customer}</Link>], ["Site", p.site], ["Starts", p.starts_on && dmy(p.starts_on)], ["Ends", p.ends_on && dmy(p.ends_on)], ["Notes", p.notes]].filter(([, v]) => v).map(([k, v]) => <div key={k as string}><dt className="text-sm text-muted">{k as string}</dt><dd className="break-words whitespace-pre-line">{v}</dd></div>)}</dl>
            {editor && <Link href={`/projects/${id}/edit`} className={`${outline} mt-4 w-full justify-center`}>Change details</Link>}</Card>
          {start.length > 0 && <Card title="Add to this project"><div className="space-y-3">{start.map(([t, h]) => <Link key={h} href={h} className={`${outline} w-full justify-center`}>{t}</Link>)}</div></Card>}
        </aside>
      </div>
    </>
  );
}
