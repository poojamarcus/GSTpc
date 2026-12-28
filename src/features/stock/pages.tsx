import { clsx } from "clsx";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { buttonLink, Card, PageHead, Search } from "@/components/ui/page";
import { canEdit, canOpen, type Role } from "@/lib/roles";
import { DOCS, type DocType } from "@/lib/sales/types";
import { todayInIndia } from "@/lib/tax/dates";
import { D, formatINR, sum } from "@/lib/tax/money";
import { plain } from "@/server/sales/documents";
import { requireScreen } from "@/server/session";
import { StockForm } from "./controls";

type Params = Promise<Record<string, string | string[] | undefined>>;
const LIMIT = 300;
const dmy = (iso: string) => iso.split("-").reverse().join("-");
const outline = `${buttonLink} border border-line bg-card hover:border-brand`;
const search = async (p: Params) => { const v = await p, q = typeof v.q === "string" ? v.q.trim().slice(0, 100) : ""; return { v, q, like: `%${q.replace(/[\\%_]/g, "\\$&")}%` }; };
/** Where a stock entry came from, when this person may open it. */
function source(type: string | null, id: string | null, number: string | null, role: Role): { href?: string; text: string } | null {
  if (!type || !id) return null;
  if (type === "goods_receipt") return { text: `Goods receipt ${number ?? ""}`, href: canOpen(role, "/receipts") ? `/receipts/${id}` : undefined };
  const d = DOCS[type as DocType];
  return { text: `${d.title} ${number ?? ""}`, href: canOpen(role, `/${d.section}`) ? `/${d.section}/${id}` : undefined };
}
const REASON: Record<string, string> = { opening: "Opening stock", adjustment: "Correction", sale: "Sold", challan: "Sent out", sale_return: "Returned by customer", receipt: "Received", cancelled: "Cancelled" };

export async function StockList({ searchParams }: { searchParams: Params }) {
  const s = await requireScreen("/stock"), { v, q, like } = await search(searchParams), low = v.show === "low", books = canOpen(s.role, "/bills");
  const rows = await s.db((sql) => sql`select i.id, i.code, i.name, i.unit, i.track_serials, i.low_stock_level, h.quantity, h.quantity <= i.low_stock_level and (i.low_stock_level > 0 or h.quantity < 0) as low, ${books ? sql`x.value` : sql`null as value`}
    from stock_on_hand h join items i on i.id = h.item_id ${books ? sql`left join app.stock_value(app.today()) x on x.item_id = i.id` : sql``} where i.is_active and (i.name ilike ${like} or i.code ilike ${like}) order by low desc, lower(i.name)`);
  const shown = low ? rows.filter((r) => r.low) : rows, count = rows.filter((r) => r.low).length;
  return (
    <>
      <PageHead title="Stock" intro="Invoices and delivery challans take goods out of stock. Receipts and returns bring them in." />
      <Search q={q} label="Search by item or code" />
      <nav aria-label="Filter" className="mb-4 flex gap-4 text-sm">{[["", "All"], ["low", `Low or below zero (${count})`]].map(([k, l]) => <Link key={k} href={`/stock?${new URLSearchParams({ ...(q && { q }), ...(k && { show: k }) })}`} aria-current={low === !!k ? "page" : undefined} className={clsx("py-1", low === !!k ? "font-semibold text-brand underline underline-offset-4" : "text-muted hover:text-ink")}>{l}</Link>)}</nav>
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_320px]">
        <div>{shown.length ? <ul className="divide-y divide-line rounded-lg border border-line bg-card">
          {shown.map((r) => <li key={r.id}><Link href={`/stock/${r.id}`} className="flex justify-between gap-4 px-4 py-3 hover:bg-paper"><span><span className="font-medium">{r.name}</span><span className="block text-sm text-muted">{r.code}{r.track_serials && ", with serial numbers"}</span></span>
            <span className={clsx("text-right tabular-nums", r.low && "text-danger")}>{plain(r.quantity)} {r.unit}<span className="block text-sm">{r.low ? (new D(r.quantity).isNegative() ? "Below zero" : `Low, level ${plain(r.low_stock_level)}`) : r.value && <span className="text-muted">Rs {formatINR(r.value)}</span>}</span></span></Link></li>)}
        </ul> : <Card><p className="text-muted">{q ? "Nothing matches." : low ? "Nothing is low." : <>No items with stock. Open an item and turn on &quot;Keep stock of this item&quot;.</>}</p></Card>}
          {books && shown.length > 0 && !low && <p className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm"><Link href="/reports/stock" className="text-brand underline">Stock value report</Link><span>{q ? "Value of this list" : "Value of all stock"}: <span className="font-semibold tabular-nums">Rs {formatINR(sum(shown.map((r) => new D(r.value ?? 0))))}</span></span></p>}</div>
        {rows.length > 0 && canEdit(s.role, "stock") && <Card title="Enter opening stock or a correction"><StockForm today={todayInIndia()} items={rows.map((r) => ({ id: r.id, label: `${r.code}  ${r.name}`, serials: r.track_serials }))} /></Card>}
      </div>
    </>
  );
}

export async function StockItem({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireScreen("/stock"), { id } = await params, books = canOpen(s.role, "/bills");
  if (!z.uuid().safeParse(id).success) notFound();
  const x = await s.db(async (sql) => {
    const [i] = await sql`select i.*, h.quantity from items i join stock_on_hand h on h.item_id = i.id where i.id = ${id}`;
    return i && { i, value: books ? (await sql`select * from app.stock_value(app.today()) where item_id = ${id}`)[0] : null,
      moves: await sql`select m.*, sum(m.quantity) over (order by m.moved_on, m.created_at, m.id) as after,
          coalesce((select number from delivery_challans where id = m.document_id), (select number from invoices where id = m.document_id), (select number from credit_debit_notes where id = m.document_id), (select number from goods_receipts where id = m.document_id)) as number
        from stock_movements m where m.item_id = ${id} order by m.moved_on desc, m.created_at desc, m.id desc limit ${LIMIT + 1}`,
      serials: i.track_serials ? await sql`select serial from serial_numbers where item_id = ${id} and status = 'in_stock' order by serial limit ${LIMIT}` : [] };
  });
  if (!x) notFound();
  const { i, moves, serials, value } = x;
  return (
    <>
      <PageHead title={i.name} intro={`Stock of ${i.code}`} />
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_260px]">
        <Card title="Ins and outs">{moves.length === 0 ? <p className="text-muted">Nothing yet. Enter the opening stock on the <Link href="/stock" className="text-brand underline">Stock</Link> screen.</p> : <div className="-mx-4 overflow-x-auto px-4 md:-mx-5 md:px-5" tabIndex={0} role="region" aria-label="Ins and outs"><table className="w-full min-w-md text-sm tabular-nums">
          <thead><tr className="border-b border-line text-left">{["Date", "What", "In", "Out", "Left"].map((h, n) => <th key={h} scope="col" className={clsx("py-2 pr-4 font-medium last:pr-0", n > 1 && "text-right")}>{h}</th>)}</tr></thead>
          <tbody>{moves.slice(0, LIMIT).map((m) => { const from = source(m.document_type, m.document_id, m.number, s.role), out = new D(m.quantity).isNegative(), n = plain(new D(m.quantity).abs().toFixed(3)); return (
            <tr key={m.id} className="border-b border-line align-top last:border-0"><td className="py-2 pr-4 whitespace-nowrap">{dmy(m.moved_on)}</td><td className="py-2 pr-4">{REASON[m.reason]}{from && <span className="block">{from.href ? <Link href={from.href} className="text-brand underline">{from.text}</Link> : from.text}</span>}{m.note && <span className="block text-muted">{m.note}</span>}</td>
              <td className="py-2 pr-4 text-right">{out ? "" : n}</td><td className="py-2 pr-4 text-right">{out ? n : ""}</td><td className={clsx("py-2 text-right", new D(m.after).isNegative() && "text-danger")}>{plain(m.after)}</td></tr>); })}</tbody></table></div>}
          {moves.length > LIMIT && <p className="mt-3 text-sm text-muted">Showing the latest {LIMIT}.</p>}</Card>
        <aside className="space-y-4">
          <Card title="Now"><p className="text-2xl font-semibold tabular-nums" data-testid="on-hand">{plain(i.quantity)} {i.unit}</p>
            {value && <p className="mt-1 tabular-nums">Worth Rs {formatINR(value.value)}</p>}{value?.unpriced && <p className="mt-1 text-sm text-danger">Some of it has no bill and no purchase price.</p>}
            <p className="mt-1 text-sm text-muted">{new D(i.low_stock_level).gt(0) ? `Alert at ${plain(i.low_stock_level)} or less.` : "No low stock level is set."}</p>
            <Link href={`/items/${id}`} className={`${outline} mt-4 w-full justify-center`}>Open item</Link></Card>
          {i.track_serials && <Card title="Serial numbers in stock">{serials.length ? <p className="text-sm break-all">{serials.map((r) => r.serial).join(", ")}</p> : <p className="text-muted">None.</p>}<Link href={`/serials?q=${encodeURIComponent(i.code)}`} className="mt-3 block text-sm text-brand underline">Find a serial number</Link></Card>}
        </aside>
      </div>
    </>
  );
}

export async function Serials({ searchParams }: { searchParams: Params }) {
  const s = await requireScreen("/serials"), { q, like } = await search(searchParams), today = todayInIndia();
  const rows = await s.db((sql) => sql`select n.id, n.serial, n.status, n.warranty_until, n.document_type, n.document_id, n.customer_id, i.id as item_id, i.name as item, i.code, c.name as customer,
      coalesce(d.number, v.number) as number, coalesce(d.document_date, v.document_date) as sent_on, inv.id as invoice_id, inv.number as invoice
    from serial_numbers n join items i on i.id = n.item_id left join customers c on c.id = n.customer_id left join delivery_challans d on d.id = n.document_id left join invoices v on v.id = n.document_id left join invoices inv on inv.challan_id = d.id and inv.status = 'issued'
    where n.serial ilike ${like} or i.name ilike ${like} or i.code ilike ${like} or c.name ilike ${like} or coalesce(d.number, v.number, '') ilike ${like} or inv.number ilike ${like} order by (upper(n.serial) = upper(${q})) desc, n.updated_at desc limit ${LIMIT + 1}`);
  return (
    <>
      <PageHead title="Serial numbers" intro="Find a piece by its serial number, customer or invoice, and see if it is still under warranty." />
      <Search q={q} label="Serial number, customer, item or invoice" />
      {rows.length === 0 ? <Card><p className="text-muted">{q ? "Nothing matches." : "No serial numbers yet. Turn on serial numbers for an item, and they are recorded when goods come in or go out."}</p></Card> : <ul className="divide-y divide-line rounded-lg border border-line bg-card">
        {rows.slice(0, LIMIT).map((r) => { const from = r.status === "out" ? source(r.document_type, r.document_id, r.number, s.role) : null; return (
          <li key={r.id} className="grid gap-x-4 px-4 py-3 sm:grid-cols-[1fr_auto]" aria-label={r.serial}><div><p><span className="font-medium break-all">{r.serial}</span> <Link href={`/stock/${r.item_id}`} className="text-brand underline">{r.item}</Link></p>
            <p className="text-sm text-muted">{r.status === "in_stock" ? "In stock" : r.customer ? <>With <Link href={`/customers/${r.customer_id}`} className="text-brand underline">{r.customer}</Link>{r.sent_on && ` since ${dmy(r.sent_on)}`}</> : "Taken out of stock"}{from && <>. {from.href ? <Link href={from.href} className="text-brand underline">{from.text}</Link> : from.text}</>}{r.invoice_id && <>, <Link href={`/invoices/${r.invoice_id}`} className="text-brand underline">invoice {r.invoice}</Link></>}</p></div>
            {r.status === "out" && r.customer && <p className={clsx("text-sm sm:text-right", r.warranty_until && r.warranty_until >= today ? "text-ok" : "text-muted")}>{!r.warranty_until ? "No warranty recorded" : r.warranty_until >= today ? `Warranty until ${dmy(r.warranty_until)}` : `Warranty ended ${dmy(r.warranty_until)}`}</p>}</li>); })}
      </ul>}
      {rows.length > LIMIT && <p className="mt-3 text-sm text-muted">Showing the first {LIMIT}. Search to find others.</p>}
    </>
  );
}
