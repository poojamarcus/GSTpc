import { randomUUID } from "node:crypto";
import { clsx } from "clsx";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { z } from "zod";
import { Message } from "@/components/ui/message";
import { buttonLink, Card, PageHead, RowList } from "@/components/ui/page";
import { ageing, BUCKETS, daysBetween, legalNotice } from "@/lib/purchases/ageing";
import { CREDITS, EXPENSE_CATEGORIES, ISSUES, ORDER_STATUS, PURCHASES, type Credit, type StoredFile } from "@/lib/purchases/types";
import { canEdit } from "@/lib/roles";
import { mailLink, whatsappLink } from "@/lib/sales/share";
import { PAYMENT_MODES } from "@/lib/sales/types";
import { emptyPurchase, type PurchaseValues } from "@/lib/schemas/purchases";
import { todayInIndia } from "@/lib/tax/dates";
import { D, formatINR } from "@/lib/tax/money";
import type { Sql } from "@/server/db";
import { loadBuyItems, loadFiles, loadLines, loadPurchase, loadUnits, loadVendors, type PurchaseLineRow } from "@/server/purchases/documents";
import { loadSources, openBills } from "@/server/purchases/lists";
import { plain } from "@/server/sales/documents";
import { loadCategories, loadGstins } from "@/server/sales/lists";
import { loadProjects } from "@/server/projects/load";
import { requireScreen } from "@/server/session";
import { ProjectCard } from "@/features/projects/label";
import { MoveCredit } from "@/features/gst/controls";
import { monthLabel } from "@/lib/gst/types";
import { ApproveForm, CancelBill, CancelExpense, CancelOrder, CancelReceipt, CancelVendorPayment, CloseOrder, DecideCredit, DeleteFile, InboxUpload, UsePayment } from "./controls";
import { PurchaseEditor, type EditorData } from "./editor";
import { FileView } from "./files";
import { ExpenseForm, VendorPaymentForm } from "./money-forms";
import { ReceiptForm } from "./receipt-form";

type Search = Promise<Record<string, string | string[] | undefined>>;
type Id = Promise<{ id: string }>;
const LIMIT = 200;
const dmy = (iso: string) => iso.split("-").reverse().join("-");
const zero = (v: string) => Number(v) === 0; // display only
const outline = `${buttonLink} border border-line bg-card hover:border-brand`;
const wide = `${outline} w-full justify-center`;
const wideMain = `${buttonLink} w-full justify-center bg-brand text-white hover:bg-brand-dark`;
const uuidOf = async (params: Id) => { const { id } = await params; if (!z.uuid().safeParse(id).success) notFound(); return id; };
const wanted = (v: string | string[] | undefined) => (typeof v === "string" && z.uuid().safeParse(v).success ? v : "");
const TONES: Record<string, string> = { draft: "text-muted", received: "text-ok", paid: "text-ok", cancelled: "text-danger", overdue: "text-danger" };

async function listParams(searchParams: Search, filters: string[]) {
  const p = await searchParams;
  const q = typeof p.q === "string" ? p.q.trim().slice(0, 100) : "";
  return { q, like: `%${q.replace(/[\\%_]/g, "\\$&")}%`, show: typeof p.show === "string" && filters.includes(p.show) ? p.show : "" };
}
type Row = { id: string; href: string; title: string; name: string; detail: string; amount?: string; status: string; tone?: string };
function List({ path, q, show, filters, label, rows, empty }: { path: string; q: string; show: string; filters: Record<string, string>; label: string; rows: Row[]; empty: string }) {
  return (
    <>
      <form role="search" className="mb-3 flex max-w-lg gap-2">
        {show && <input type="hidden" name="show" value={show} />}
        <input name="q" type="search" defaultValue={q} aria-label={label} placeholder={label} className="min-h-10 w-full rounded-md border border-line bg-card px-3" /><button className={outline}>Search</button>
      </form>
      {Object.keys(filters).length > 0 && <nav aria-label="Filter" className="mb-4 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {Object.entries({ "": "All", ...filters }).map(([f, l]) => <Link key={f} href={`${path}?${new URLSearchParams({ ...(q && { q }), ...(f && { show: f }) })}`} aria-current={show === f ? "page" : undefined}
          className={clsx("py-1", show === f ? "font-semibold text-brand underline underline-offset-4" : "text-muted hover:text-ink")}>{l}</Link>)}</nav>}
      {rows.length === 0 ? <Card><p className="text-muted">{q || show ? "Nothing matches." : empty}</p></Card> : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-card">
          {rows.slice(0, LIMIT).map((r) => (
            <li key={r.id}><Link href={r.href} className="grid grid-cols-[1fr_auto] gap-x-4 px-4 py-3 hover:bg-paper">
              <span className="min-w-0"><span className="font-medium">{r.title}</span> <span className="text-muted">{r.name}</span><span className="block text-sm text-muted">{r.detail}</span></span>
              <span className="text-right tabular-nums">{r.amount && `Rs ${formatINR(r.amount)}`}<span className={clsx("block text-sm", r.tone)}>{r.status}</span></span>
            </Link></li>))}
        </ul>)}
      {rows.length > LIMIT && <p className="mt-3 text-sm text-muted">Showing the first {LIMIT}. Search to find others.</p>}
    </>
  );
}
const Facts = ({ of }: { of: [string, ReactNode][] }) => <dl className="grid gap-3 sm:grid-cols-2">{of.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt className="text-sm text-muted">{k}</dt><dd className="whitespace-pre-line break-words">{v}</dd></div>)}</dl>;
const Links = ({ title, of }: { title: string; of: { href: string; text: string; side?: string }[] }) => of.length > 0 && <Card title={title}><ul className="space-y-1">{of.map((r) => <li key={r.href + r.text} className="flex justify-between gap-4"><Link href={r.href} className="text-brand underline">{r.text}</Link>{r.side && <span className="tabular-nums">{r.side}</span>}</li>)}</ul></Card>;
const Saved = ({ text }: { text: string }) => <div className="mb-4"><Message tone="ok">{text}</Message></div>;

function LineList({ lines, doc, decide }: { lines: PurchaseLineRow[]; doc: Record<string, string> & { interstate?: unknown }; decide?: boolean }) {
  const totals: [string, string][] = [["Value before GST", doc.taxable], ...(doc.interstate ? [["IGST", doc.igst]] : [["CGST", doc.cgst], ["SGST/UTGST", doc.sgst]]) as [string, string][], ...(doc.round_off && !zero(doc.round_off) ? [["Round-off", doc.round_off] as [string, string]] : [])];
  return (
    <Card title="Items">
      <ul className="divide-y divide-line">
        {lines.map((l) => (
          <li key={l.id} className="py-3"><div className="flex justify-between gap-4">
            <span><span className="font-medium">{l.name}</span><span className="block text-sm text-muted">{plain(l.quantity)} {l.unit} at {formatINR(l.unit_price)}{!zero(l.discount_percent) && `, less ${plain(l.discount_percent)}%`}{l.hsn && `, HSN/SAC ${l.hsn}`}, GST {plain(l.rate)}%</span>
              {l.credit && l.credit !== "none" && <span className={clsx("block text-sm", l.credit === "blocked" ? "text-danger" : "text-muted")}>Input credit: {CREDITS[l.credit as Credit].toLowerCase()}</span>}</span>
            <span className="tabular-nums">{formatINR(l.taxable)}</span></div>
            {decide && l.credit === "pending" && <DecideCredit id={l.id} name={l.name} />}
          </li>))}
      </ul>
      <dl className="ml-auto mt-3 max-w-xs space-y-1 border-t border-line pt-3 tabular-nums">
        {totals.map(([k, v]) => <div key={k} className="flex justify-between"><dt className="text-muted">{k}</dt><dd>{formatINR(v)}</dd></div>)}
        <div className="flex justify-between font-semibold"><dt>Total</dt><dd>{formatINR(doc.total)}</dd></div>
      </dl>
    </Card>
  );
}

async function editorData(sql: Sql, v?: PurchaseValues): Promise<Omit<EditorData, "files">> {
  const vendors = await loadVendors(sql);
  if (v?.vendorId && !vendors.some((x) => x.id === v.vendorId)) vendors.unshift(...(await loadVendors(sql, [v.vendorId])));
  return { vendors, items: await loadBuyItems(sql, v?.lines.map((l) => l.itemId).filter(Boolean)), units: await loadUnits(sql), categories: await loadCategories(sql), gstins: await loadGstins(sql), projects: await loadProjects(sql, v?.projectId),
    ...(v?.type === "bill" ? await loadSources(sql, { orderId: v.orderId, receiptId: v.receiptId }) : { orders: [], receipts: [] }) };
}
const NEED = <Message tone="info">Add your GSTIN in Company settings and at least one vendor first.</Message>;

// ------------------------------------------------------------ purchase orders
export async function OrderList({ searchParams }: { searchParams: Search }) {
  const s = await requireScreen("/orders");
  const { q, like, show } = await listParams(searchParams, Object.keys(ORDER_STATUS));
  const rows = await s.db((sql) => sql`select o.id, o.number, o.document_date, o.expected_date, o.total, v.name, x.status from purchase_orders o join vendors v on v.id = o.vendor_id join order_status x on x.id = o.id
    where (o.number ilike ${like} or v.name ilike ${like}) and (${show} = '' or x.status = ${show}) order by (o.status = 'draft') desc, o.document_date desc, o.number desc limit ${LIMIT + 1}`);
  const today = todayInIndia();
  return (
    <>
      <PageHead title="Purchase orders" action={canEdit(s.role, "purchases") ? { href: "/orders/new", label: "New purchase order" } : undefined} />
      <List path="/orders" q={q} show={show} filters={ORDER_STATUS} label="Search by number or vendor" empty="No purchase orders yet." rows={rows.map((o) => {
        const late = o.expected_date && o.expected_date < today && ["sent", "partly_received"].includes(o.status);
        return { id: o.id, href: `/orders/${o.id}`, title: o.number ?? "Draft order", name: o.name, detail: `${dmy(o.document_date)}${o.expected_date ? `, needed by ${dmy(o.expected_date)}` : ""}${late ? ", late" : ""}`, amount: o.total,
          status: ORDER_STATUS[o.status as keyof typeof ORDER_STATUS], tone: late ? "text-danger" : TONES[o.status] };
      })} />
    </>
  );
}
export async function OrderNew({ searchParams }: { searchParams: Search }) {
  const s = await requireScreen("/orders");
  if (!canEdit(s.role, "purchases")) notFound();
  const project = wanted((await searchParams).project);
  const { data, address } = await s.db(async (sql) => ({ data: await editorData(sql), address: (await sql`select c.legal_name, g.address_line1, g.address_line2, g.city, g.pincode from gstin_registrations g, company c where g.is_active order by g.created_at limit 1`)[0] }));
  const head = <PageHead title="New purchase order" />;
  if (!data.gstins.length || !data.vendors.length) return <>{head}{NEED}</>;
  const to = [address.legal_name, address.address_line1, address.address_line2, [address.city, address.pincode].filter(Boolean).join(" ")].filter(Boolean).join("\n");
  return <>{head}<PurchaseEditor data={{ ...data, files: [] }} initial={{ ...emptyPurchase("order", todayInIndia(), data.gstins[0].id), deliveryAddress: to, projectId: data.projects.find((p) => p.id === project)?.id ?? "" }} /></>;
}
export async function OrderPage({ params, searchParams }: { params: Id; searchParams: Search }) {
  const s = await requireScreen("/orders");
  const id = await uuidOf(params);
  const office = canEdit(s.role, "purchases");
  const x = await s.db(async (sql) => {
    const [o] = await sql`select o.*, v.name as vendor, x.status as now from purchase_orders o join vendors v on v.id = o.vendor_id join order_status x on x.id = o.id where o.id = ${id}`;
    if (!o) return null;
    if (o.status === "draft" && office) { const values = (await loadPurchase(sql, "order", id))!; return { o, edit: { values, data: await editorData(sql, values) } }; }
    return { o, edit: null, lines: await loadLines(sql, "order", id), progress: await sql`select * from order_lines_progress where order_id = ${id} order by first`,
      receipts: await sql`select id, number, received_on, status from goods_receipts where purchase_order_id = ${id} order by received_on, number`,
      bills: await sql`select id, bill_number, document_type, status, total from purchase_bills where purchase_order_id = ${id} order by bill_date`,
      contacts: await sql`select phone, email from contacts where vendor_id = ${o.vendor_id} and is_active order by created_at`, projects: await loadProjects(sql, o.project_id ?? ""), company: (await sql`select coalesce(trade_name, legal_name) as name from company`)[0] };
  });
  if (!x) notFound();
  if (x.edit) return <><PageHead title="Draft purchase order" /><PurchaseEditor key={id} initial={x.edit.values} data={{ ...x.edit.data, files: [] }} /></>;
  const { o, lines, progress, receipts, bills, contacts, company, projects } = x;
  const text = `Dear ${o.vendor},\n\nPlease find our purchase order ${o.number} dated ${dmy(o.document_date)} for Rs ${formatINR(o.total)}.${o.expected_date ? ` We need the goods by ${dmy(o.expected_date)}.` : ""}\nPlease confirm.\n\nRegards,\n${company.name}`;
  return (
    <>
      <PageHead title={o.number ?? "Draft purchase order"} intro="Purchase order" />
      {(await searchParams).done && <Saved text={`Order finalised as ${o.number}. The vendor does not have it yet: open the PDF and send it.`} />}
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_260px]">
        <div className="min-w-0 space-y-6">
          <Card><div className="mb-4 flex items-baseline justify-between gap-4"><p className={clsx("font-semibold", TONES[o.now])} data-testid="status">{ORDER_STATUS[o.now as keyof typeof ORDER_STATUS]}</p><p className="text-xl font-semibold tabular-nums">Rs {formatINR(o.total)}</p></div>
            <Facts of={[["Vendor", o.snapshot?.vendor.name ?? o.vendor], ["Date", dmy(o.document_date)], ["Needed by", o.expected_date && dmy(o.expected_date)], ["Vendor's reference", o.vendor_reference], ["Deliver to", o.delivery_address], ["Terms", o.terms], ["Notes", o.notes], [o.status === "closed" ? "Closed because" : "Cancelled because", o.end_reason]]} /></Card>
          {o.status !== "draft" && <Card title="Received so far"><ul className="divide-y divide-line">{progress.map((p) => {
            const left = new D(p.ordered).minus(p.received);
            return <li key={p.key} className="flex justify-between gap-4 py-2"><span>{p.name}</span><span className="text-right tabular-nums">{plain(p.received)} of {plain(p.ordered)} {p.unit}{left.isNegative() && <span className="block text-sm text-danger">{plain(left.abs().toFixed(3))} too many</span>}</span></li>;
          })}</ul></Card>}
          <LineList lines={lines} doc={o as never} />
          <Links title="Goods receipts" of={receipts.map((r) => ({ href: `/receipts/${r.id}`, text: `${r.number}, ${dmy(r.received_on)}${r.status === "cancelled" ? ", cancelled" : ""}` }))} />
          <Links title="Vendor bills" of={bills.map((b) => ({ href: `/bills/${b.id}`, text: `${b.bill_number}${b.status === "approved" ? "" : `, ${b.status}`}`, side: formatINR(b.total) }))} />
        </div>
        <aside className="space-y-4">
          {o.status !== "draft" && <Card title="Actions"><div className="space-y-3">
            {o.status === "sent" && canEdit(s.role, "receipts") && <Link href={`/receipts/new?order=${id}`} className={wideMain}>Goods have arrived</Link>}
            {["sent", "closed"].includes(o.status) && office && <Link href={`/bills/new?order=${id}`} className={wide}>Enter the bill</Link>}
            <a href={`/files/orders/${id}`} target="_blank" rel="noopener" className={wide}>Open PDF</a>
            {o.status === "sent" && office && <><a href={mailLink(contacts.find((c) => c.email)?.email ?? "", `Purchase order ${o.number} from ${company.name}`, text)} className={wide}>Write email</a>
              <a href={whatsappLink(contacts.find((c) => c.phone)?.phone ?? "", text)} target="_blank" rel="noopener" className={wide}>Write WhatsApp message</a>
              <p className="text-sm text-muted">These open a ready message. Attach the PDF yourself before sending.</p></>}
          </div></Card>}
          <ProjectCard table="purchase_orders" id={id} projectId={o.project_id} projects={projects} editable={office} />
          {o.status === "sent" && office && <><CloseOrder id={id} /><CancelOrder id={id} /></>}
        </aside>
      </div>
    </>
  );
}

// ------------------------------------------------------------- goods receipts
export async function ReceiptList({ searchParams }: { searchParams: Search }) {
  const s = await requireScreen("/receipts");
  const { q, like } = await listParams(searchParams, []);
  const { rows, waiting } = await s.db(async (sql) => ({
    rows: await sql`select g.*, v.name, o.number as order_number from goods_receipts g join vendors v on v.id = g.vendor_id left join purchase_orders o on o.id = g.purchase_order_id
      where g.number ilike ${like} or v.name ilike ${like} or g.vendor_challan ilike ${like} order by g.received_on desc, g.number desc limit ${LIMIT + 1}`,
    waiting: canEdit(s.role, "receipts") ? await sql`select o.id, o.number, o.expected_date, v.name, x.status from purchase_orders o join vendors v on v.id = o.vendor_id join order_status x on x.id = o.id where x.status in ('sent', 'partly_received') order by o.expected_date nulls last, o.document_date limit 50` : [],
  }));
  return (
    <>
      <PageHead title="Goods receipts" action={canEdit(s.role, "receipts") ? { href: "/receipts/new", label: "Receive without an order" } : undefined} />
      {waiting.length > 0 && !q && <section className="mb-6"><h2 className="mb-2 font-semibold">Goods we are waiting for</h2>
        <RowList empty="" rows={waiting.map((o) => ({ id: o.id, href: `/receipts/new?order=${o.id}`, title: `Receive goods for ${o.number}`, detail: o.name, side: [o.status === "partly_received" && "Partly received", o.expected_date && `needed by ${dmy(o.expected_date)}`].filter(Boolean).join(", ") }))} /></section>}
      <List path="/receipts" q={q} show="" filters={{}} label="Search by number, vendor or challan" empty="Nothing received yet." rows={rows.map((g) => ({ id: g.id, href: `/receipts/${g.id}`, title: g.number, name: g.name, detail: `${dmy(g.received_on)}${g.order_number ? `, for ${g.order_number}` : ", no order"}`, status: g.status === "cancelled" ? "Cancelled" : "", tone: "text-danger" }))} />
    </>
  );
}
export async function ReceiptNew({ searchParams }: { searchParams: Search }) {
  const s = await requireScreen("/receipts");
  if (!canEdit(s.role, "receipts")) notFound();
  const order = wanted((await searchParams).order);
  const d = await s.db(async (sql) => {
    const [o] = order ? await sql`select * from purchase_orders where id = ${order} and status = 'sent'` : [];
    if (order && !o) return null;
    const progress = o ? await sql`select * from order_lines_progress where order_id = ${o.id} order by first` : [];
    return { o, progress, vendors: await loadVendors(sql), items: await loadBuyItems(sql, progress.map((p) => p.item_id as string).filter(Boolean)), gstins: await loadGstins(sql) };
  });
  if (!d) notFound();
  const head = <PageHead title="Receive goods" />;
  if (!d.gstins.length || !d.vendors.length) return <>{head}{NEED}</>;
  return <>{head}<ReceiptForm data={{ requestId: randomUUID(), today: todayInIndia(), gstins: d.gstins, vendors: d.vendors, items: d.items, order: d.o && { id: d.o.id, number: d.o.number, vendorId: d.o.vendor_id, gstinId: d.o.gstin_id,
    lines: d.progress.map((p) => { const left = plain(D.max(0, new D(p.ordered).minus(p.received)).toFixed(3)); return { itemId: p.item_id ?? "", name: p.name, unit: p.unit, quantity: left, serials: "", left, info: `Ordered ${plain(p.ordered)}, received so far ${plain(p.received)}` }; }) } }} /></>;
}
export async function ReceiptPage({ params, searchParams }: { params: Id; searchParams: Search }) {
  const s = await requireScreen("/receipts");
  const id = await uuidOf(params);
  const x = await s.db(async (sql) => {
    const [g] = await sql`select g.*, v.name, o.number as order_number from goods_receipts g join vendors v on v.id = g.vendor_id left join purchase_orders o on o.id = g.purchase_order_id where g.id = ${id}`;
    return g && { g, lines: await sql`select * from goods_receipt_lines where receipt_id = ${id} order by position`, bills: await sql`select id, bill_number, status from purchase_bills where receipt_id = ${id}` };
  });
  if (!x) notFound();
  const { g, lines, bills } = x;
  const live = g.status === "received";
  return (
    <>
      <PageHead title={g.number} intro="Goods receipt" />
      {(await searchParams).saved && <Saved text="Receipt saved. The goods are in stock." />}
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_260px]">
        <div className="min-w-0 space-y-6">
          <Card>{!live && <p className="mb-3 font-semibold text-danger">Cancelled</p>}
            <Facts of={[["Vendor", g.name], ["Received", dmy(g.received_on)], ["Order", g.order_number ? <Link key="o" href={`/orders/${g.purchase_order_id}`} className="text-brand underline">{g.order_number}</Link> : "No order"], ["Vendor's challan", g.vendor_challan], ["Vehicle", g.vehicle_number], ["Notes", g.notes], ["Cancelled because", g.cancel_reason]]} /></Card>
          <Card title="What came"><ul className="divide-y divide-line">{lines.map((l) => <li key={l.id} className="py-2"><div className="flex justify-between gap-4"><span className="font-medium">{l.name}</span><span className="tabular-nums">{plain(l.quantity)} {l.unit}</span></div>{l.serials.length > 0 && <p className="break-all text-sm text-muted">Serial numbers: {l.serials.join(", ")}</p>}</li>)}</ul></Card>
          <Links title="Vendor bills" of={bills.map((b) => ({ href: `/bills/${b.id}`, text: `${b.bill_number}${b.status === "approved" ? "" : `, ${b.status}`}` }))} />
        </div>
        <aside className="space-y-4">
          {live && canEdit(s.role, "purchases") && <Card title="Actions"><Link href={`/bills/new?receipt=${id}`} className={wide}>Enter the bill</Link></Card>}
          {live && canEdit(s.role, "receipts") && <CancelReceipt id={id} />}
        </aside>
      </div>
    </>
  );
}

// ------------------------------------------------------------------- the inbox
export async function InboxPage() {
  const s = await requireScreen("/bill-inbox");
  const files = await s.db((sql) => sql`select id, file_name, content_type, created_at::text as at, (created_at at time zone 'Asia/Kolkata')::date::text as day from attachments where bill_id is null and expense_id is null and filing_id is null order by created_at`);
  const office = canEdit(s.role, "purchases");
  return (
    <>
      <PageHead title="Bills to enter" intro={office ? "Photos and PDFs waiting to be typed in. Anyone in the store can add them from a phone." : "Take a photo of each bill that comes with the goods. The office enters it from here."} />
      <div className="mb-6 max-w-sm"><InboxUpload /></div>
      {files.length === 0 ? <Card><p className="text-muted">Nothing is waiting.</p></Card> : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {files.map((f) => (
            <li key={f.id} className="space-y-2 rounded-lg border border-line bg-card p-3">
              {f.content_type === "application/pdf" ? <p className="flex h-40 items-center justify-center rounded bg-paper text-muted">PDF</p>
                // eslint-disable-next-line @next/next/no-img-element -- private file, served after an access check
                : <img src={`/files/attachments/${f.id}`} alt="" loading="lazy" className="h-40 w-full rounded bg-paper object-cover object-top" />}
              <p className="text-sm break-all"><a href={`/files/attachments/${f.id}`} target="_blank" rel="noopener" className="text-brand underline">{f.file_name}</a><span className="block text-muted">Added {dmy(f.day)}</span></p>
              {office && <><Link href={`/bills/new?file=${f.id}`} className={wideMain}>Enter this bill</Link><Link href={`/expenses/new?file=${f.id}`} className={wide}>It is a small expense</Link></>}
              <DeleteFile id={f.id} name={f.file_name} />
            </li>))}
        </ul>)}
    </>
  );
}

// --------------------------------------------------------------- vendor bills
const BILL_FILTERS = { draft: "Draft", unpaid: "Unpaid", overdue: "Overdue", paid: "Paid", credit: "Credit undecided", cancelled: "Cancelled" };
export async function BillList({ searchParams }: { searchParams: Search }) {
  const s = await requireScreen("/bills");
  const { q, like, show } = await listParams(searchParams, Object.keys(BILL_FILTERS));
  const today = todayInIndia();
  const rows = await s.db((sql) => sql`select b.id, b.document_type, b.bill_number, b.bill_date, b.due_date, b.status, b.total, v.name, x.balance, x.paid from purchase_bills b join vendors v on v.id = b.vendor_id left join bill_balances x on x.id = b.id
    where (b.bill_number ilike ${like} or v.name ilike ${like}) and ${show === "" ? sql`true` : show === "unpaid" ? sql`x.balance > 0` : show === "overdue" ? sql`x.balance > 0 and coalesce(b.due_date, b.bill_date) < ${today}` : show === "paid" ? sql`b.status = 'approved' and x.balance <= 0`
      : show === "credit" ? sql`b.status = 'approved' and exists (select from purchase_bill_lines l where l.document_id = b.id and l.credit = 'pending')` : sql`b.status = ${show}`}
    order by (b.status = 'draft') desc, b.bill_date desc, b.created_at desc limit ${LIMIT + 1}`);
  return (
    <>
      <PageHead title="Vendor bills" action={canEdit(s.role, "purchases") ? { href: "/bills/new", label: "Enter a bill" } : undefined} />
      <List path="/bills" q={q} show={show} filters={BILL_FILTERS} label="Search by bill number or vendor" empty="No vendor bills yet." rows={rows.map((b) => {
        const note = b.document_type === "credit_note";
        const due = b.due_date ?? b.bill_date;
        const st = b.status !== "approved" ? b.status : note ? "credit" : new D(b.balance).lte(0) ? "paid" : due < today ? "overdue" : zero(b.paid) ? "unpaid" : "part";
        const words: Record<string, string> = { draft: "Draft", cancelled: "Cancelled", credit: "Credit note", paid: "Paid", overdue: "Overdue", unpaid: "Unpaid", part: "Partly paid" };
        return { id: b.id, href: `/bills/${b.id}`, title: b.bill_number, name: b.name, detail: `${dmy(b.bill_date)}${b.due_date ? `, due ${dmy(b.due_date)}` : ""}`, amount: b.total, tone: TONES[st], status: `${words[st]}${note && st !== "credit" ? " credit note" : ""}${["overdue", "part"].includes(st) && b.balance !== b.total ? `, ${formatINR(b.balance)} due` : ""}` };
      })} />
    </>
  );
}
export async function BillNew({ searchParams }: { searchParams: Search }) {
  const s = await requireScreen("/bills");
  if (!canEdit(s.role, "purchases")) notFound();
  const p = await searchParams;
  const x = await s.db(async (sql) => {
    const files: StoredFile[] = wanted(p.file) ? (await sql`select id, file_name, content_type from attachments where id = ${wanted(p.file)} and bill_id is null and expense_id is null and filing_id is null`).map((f) => ({ id: f.id, name: f.file_name, type: f.content_type })) : [];
    const [bill] = wanted(p.against) ? await sql`select * from purchase_bills where id = ${wanted(p.against)} and status = 'approved' and document_type = 'bill'` : [];
    if (p.against && !bill) return null;
    const gstins = await loadGstins(sql);
    const start = emptyPurchase(bill ? "credit_note" : "bill", todayInIndia(), gstins[0]?.id ?? "");
    start.files = files.map((f) => f.id);
    if (bill) {
      const v = (await loadPurchase(sql, "bill", bill.id))!;
      Object.assign(start, { vendorId: v.vendorId, gstinId: v.gstinId, interstate: v.interstate, reverseCharge: v.reverseCharge, againstId: bill.id, lines: v.lines });
      return { start, files, data: { ...(await editorData(sql, start)), against: { number: bill.bill_number as string } } };
    }
    const data = await editorData(sql, start);
    const src = data.orders.find((o) => o.id === wanted(p.order)) ?? data.receipts.find((r) => r.id === wanted(p.receipt));
    if (src) {
      const vendor = data.vendors.find((v) => v.id === src.vendorId);
      const [o] = src.orderId ? await sql`select interstate from purchase_orders where id = ${src.orderId}` : [];
      const isReceipt = !!wanted(p.receipt);
      const state = gstins.find((g) => g.id === src.gstinId)?.stateCode;
      Object.assign(start, { vendorId: src.vendorId, gstinId: src.gstinId, orderId: src.orderId, receiptId: isReceipt ? src.id : "", projectId: src.projectId, ...(isReceipt ? { receivedOn: src.date } : {}), ...(src.lines.length ? { lines: src.lines } : {}),
        interstate: o ? o.interstate : !!vendor && (vendor.registration === "overseas" || vendor.stateCode !== state) });
    }
    start.projectId ||= data.projects.find((j) => j.id === wanted(p.project))?.id ?? "";
    return { start, files, data };
  });
  if (!x) notFound();
  const head = <PageHead title={x.start.type === "credit_note" ? "Vendor credit note" : "Enter a vendor bill"} />;
  if (!x.data.gstins.length || !x.data.vendors.length) return <>{head}{NEED}</>;
  return <>{head}<PurchaseEditor initial={x.start} data={{ ...x.data, files: x.files }} /></>;
}
type Match = { name: string; unit: string; ordered: string | null; received: string; billed: string; order_price: string | null; bill_price: string; issues: (keyof typeof ISSUES)[] };
function MatchTable({ rows }: { rows: Match[] }) {
  return (
    <Card title="Order, goods and bill compared">
      <ul className="divide-y divide-line">
        {rows.map((m) => (
          <li key={m.name} className="py-3" aria-label={`Compare ${m.name}`}>
            <p className="font-medium">{m.name}</p>
            <dl className="mt-1 grid grid-cols-3 gap-2 text-sm tabular-nums">
              {([["Ordered", m.ordered && `${plain(m.ordered)} ${m.unit}`, m.order_price && `at ${formatINR(m.order_price)}`], ["Received", `${plain(m.received)} ${m.unit}`, null], ["Billed in all", `${plain(m.billed)} ${m.unit}`, `at ${formatINR(m.bill_price)}`]] as const).map(([k, v, w]) =>
                <div key={k}><dt className="text-muted">{k}</dt><dd>{v ?? "None"}{w && <span className="block text-muted">{w}</span>}</dd></div>)}
            </dl>
            <p className={clsx("mt-1 text-sm font-medium", m.issues.length ? "text-danger" : "text-ok")}>{m.issues.length ? m.issues.map((i) => ISSUES[i]).join(". ") : "Matches"}</p>
          </li>))}
      </ul>
    </Card>
  );
}
export async function BillPage({ params, searchParams }: { params: Id; searchParams: Search }) {
  const s = await requireScreen("/bills");
  const id = await uuidOf(params);
  const p = await searchParams;
  const office = canEdit(s.role, "purchases");
  const x = await s.db(async (sql) => {
    const [b] = await sql`select b.*, b.updated_at::text as version, v.name as vendor, o.number as order_number, g.number as receipt_number, a.bill_number as against_number, x.paid, x.credited, x.balance, x.msme_date, x.credit_date from purchase_bills b join vendors v on v.id = b.vendor_id
      left join purchase_orders o on o.id = b.purchase_order_id left join goods_receipts g on g.id = b.receipt_id left join purchase_bills a on a.id = b.against_bill_id left join bill_balances x on x.id = b.id where b.id = ${id}`;
    if (!b) return null;
    const files = await loadFiles(sql, "bill_id", id);
    if (b.status === "draft" && office && !p.check) { const values = (await loadPurchase(sql, "bill", id))!; return { b, files, edit: { values, data: { ...(await editorData(sql, values)), against: b.against_number && { number: b.against_number as string } } } }; }
    return { b, files, edit: null, lines: await loadLines(sql, "bill", id), match: [...(await sql<Match[]>`select * from app.match_bill(${id})`)],
      payments: await sql`select a.id, a.amount, m.id as payment_id, m.paid_on, m.status from payment_made_allocations a join payments_made m on m.id = a.payment_id where a.bill_id = ${id} order by m.paid_on`,
      notes: await sql`select id, bill_number, status, total from purchase_bills where against_bill_id = ${id} order by bill_date`, projects: b.document_type === "bill" ? await loadProjects(sql, b.project_id ?? "") : [] };
  });
  if (!x) notFound();
  const { b, files } = x;
  const name = PURCHASES[b.document_type as "bill" | "credit_note"].name;
  if (x.edit) return <><PageHead title={`Draft ${name}`} /><PurchaseEditor key={id} initial={x.edit.values} data={{ ...x.edit.data, files }} /></>;
  const { lines, match, payments, notes, projects } = x;
  const today = todayInIndia();
  const checking = b.status === "draft" && office;
  const approved = b.status === "approved";
  const month = approved ? ((lines as unknown as { credit_period: string | null }[]).find((l) => l.credit_period)?.credit_period ?? null) : null;
  const isBill = b.document_type === "bill";
  const differs = match.some((m) => m.issues.length > 0);
  const owing = approved && isBill && new D(b.balance).gt(0);
  const law = owing ? legalNotice(b.msme_date, today) : null;
  const creditLeft = owing && b.credit_date ? daysBetween(today, b.credit_date) : null;
  const due = b.due_date ?? b.bill_date;
  const st = !approved ? b.status : !isBill ? "paid" : !owing ? "paid" : due < today ? "overdue" : "";
  const label = !approved ? { draft: "Draft", cancelled: "Cancelled" }[b.status as string] : !isBill ? "Approved" : !owing ? "Paid" : `${due < today ? "Overdue" : zero(b.paid) ? "Unpaid" : "Partly paid"}`;
  return (
    <>
      <PageHead title={checking ? `Check ${name} ${b.bill_number}` : b.bill_number} intro={checking ? undefined : PURCHASES[b.document_type as "bill" | "credit_note"].title} />
      {p.approved && approved && <Saved text="Approved." />}
      {b.import_id && <div className="mb-4"><Message tone="info">From your old records. It counts in returns, reports and balances.</Message></div>}
      {checking && differs && <div className="mb-4"><Message tone="error">This bill does not match the order or the goods received. See the comparison below.</Message></div>}
      {law && <div className="mb-4"><Message tone="error">Micro or small vendor: {law.text} ({dmy(b.msme_date)}). Interest may be due after it, and the cost may not count for income tax until you pay.</Message></div>}
      {creditLeft !== null && creditLeft <= 30 && <div className="mb-4"><Message tone="error">Pay by {dmy(b.credit_date)}. If a bill is unpaid after that, the GST credit you claimed on it must be returned until you pay.</Message></div>}
      <div className={clsx("grid items-start gap-6", files.length ? "lg:grid-cols-2" : "lg:grid-cols-[1fr_260px]")}>
        <div className="min-w-0 space-y-6">
          <Card><div className="mb-4 flex items-baseline justify-between gap-4"><p className={clsx("font-semibold", TONES[st])} data-testid="status">{label}</p><p className="text-xl font-semibold tabular-nums">Rs {formatINR(b.total)}</p></div>
            <Facts of={[["Vendor", b.vendor_snapshot?.name ?? b.vendor], [isBill ? "Bill date" : "Credit note date", dmy(b.bill_date)], ["Accepted on", isBill && dmy(b.received_on)], ["Payment due", b.due_date && dmy(b.due_date)], ["Legal limit to pay (MSME)", b.msme_date && dmy(b.msme_date)],
              ["Order", b.purchase_order_id && <Link key="o" href={`/orders/${b.purchase_order_id}`} className="text-brand underline">{b.order_number}</Link>], ["Goods receipt", b.receipt_id && <Link key="r" href={`/receipts/${b.receipt_id}`} className="text-brand underline">{b.receipt_number}</Link>],
              ["Against bill", b.against_bill_id && <Link key="a" href={`/bills/${b.against_bill_id}`} className="text-brand underline">{b.against_number}</Link>], ["Input credit counted in", month && (b.reverse_charge ? monthLabel(month) : <Link key="c" href="/returns" className="text-brand underline">{monthLabel(month)}</Link>)], ["Reverse charge", b.reverse_charge && "Yes, you pay the GST to the government"], ["Notes", b.notes], ["Differences accepted because", b.difference_note], ["Cancelled because", b.cancel_reason]]} />
            {approved && isBill && <dl className="mt-4 max-w-xs space-y-1 border-t border-line pt-3 tabular-nums">{!zero(b.credited) && <div className="flex justify-between"><dt className="text-muted">Credit notes</dt><dd>-{formatINR(b.credited)}</dd></div>}{!zero(b.paid) && <div className="flex justify-between"><dt className="text-muted">Paid</dt><dd>-{formatINR(b.paid)}</dd></div>}
              <div className="flex justify-between font-semibold"><dt>{new D(b.balance).isNegative() ? "Vendor owes you" : "Still to pay"}</dt><dd data-testid="balance">{formatINR(new D(b.balance).abs())}</dd></div></dl>}
          </Card>
          {match.length > 0 && <MatchTable rows={match} />}
          {checking && isBill && !match.length && <Message tone="info">This bill is not linked to an order or a goods receipt, so there is nothing to compare it with.</Message>}
          <LineList lines={lines} doc={b as never} decide={approved && office} />
          {b.reverse_charge && <Message tone="info">With reverse charge you may need to make your own invoice for this purchase. This app does not make that document yet. Ask your CA.</Message>}
          <Links title="Payments" of={payments.map((m) => ({ href: `/vendor-payments/${m.payment_id}`, text: `${dmy(m.paid_on)}${m.status === "cancelled" ? ", cancelled" : ""}`, side: formatINR(m.amount) }))} />
          <Links title="Vendor credit notes" of={notes.map((n) => ({ href: `/bills/${n.id}`, text: `${n.bill_number}${n.status === "approved" ? "" : `, ${n.status}`}`, side: formatINR(n.total) }))} />
        </div>
        <aside className="min-w-0 space-y-4">
          {checking && <Card title="Approve"><ApproveForm id={id} version={b.version} differs={differs} /><a href={`/bills/${id}`} className={`${wide} mt-3`}>Back to edit</a></Card>}
          {approved && office && isBill && <Card title="Actions"><div className="space-y-3">
            {owing && <Link href={`/vendor-payments/new?bill=${id}`} className={wideMain}>Record payment</Link>}
            <Link href={`/bills/new?against=${id}`} className={wide}>Enter vendor credit note</Link></div></Card>}
          {files.length > 0 && <FileView files={files} />}
          {approved && isBill && <ProjectCard table="purchase_bills" id={id} projectId={b.project_id} projects={projects} editable={office} />}
          {approved && office && month && !b.reverse_charge && <MoveCredit id={id} month={month.slice(0, 7)} />}
          {approved && office && <CancelBill id={id} name={name} />}
        </aside>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- what we owe
export async function PayablesPage() {
  const s = await requireScreen("/payables");
  const today = todayInIndia();
  const d = await s.db(async (sql) => ({ bills: await openBills(sql), drafts: (await sql`select count(*)::int as n from purchase_bills where status = 'draft'`)[0].n as number,
    advances: await sql`select v.id, v.name, sum(b.unused) as unused from payment_made_balances b join vendors v on v.id = b.vendor_id where b.unused > 0 group by v.id, v.name order by v.name`,
    opening: await sql`select id, name, opening_balance, opening_date from vendors where opening_balance <> 0 order by lower(name)` }));
  const a = ageing(d.bills, today);
  const soon = d.bills.filter((b) => { const n = daysBetween(today, b.due); return n >= 0 && n <= 7; });
  const law = d.bills.flatMap((b) => { const n = legalNotice(b.msmeDate, today); return n ? [{ ...b, ...n }] : []; }).sort((x, y) => x.msmeDate!.localeCompare(y.msmeDate!));
  const credit = d.bills.filter((b) => b.creditDate && daysBetween(today, b.creditDate) <= 30);
  const row = (b: (typeof d.bills)[number], side: string) => ({ id: b.id, href: `/bills/${b.id}`, title: b.vendor, detail: `Bill ${b.number} of ${dmy(b.date)}, Rs ${formatINR(b.balance)} due`, side });
  return (
    <>
      <PageHead title="What we owe" intro={`Approved vendor bills that are not fully paid, on ${dmy(today)}.`} action={canEdit(s.role, "purchases") ? { href: "/vendor-payments/new", label: "Record payment" } : undefined} />
      <div className="space-y-6">
        {d.drafts > 0 && <Message tone="info">{d.drafts} {d.drafts === 1 ? "bill is" : "bills are"} still a draft and not counted here. <Link href="/bills?show=draft" className="underline">Open drafts</Link></Message>}
        {law.length > 0 && <section><h2 className="mb-2 font-semibold text-danger">Micro and small vendors: pay these first</h2><RowList empty="" rows={law.map((b) => row(b, `${b.text}, ${dmy(b.msmeDate!)}`))} /></section>}
        {credit.length > 0 && <section><h2 className="mb-2 font-semibold text-danger">GST credit at risk</h2><RowList empty="" rows={credit.map((b) => row(b, `pay by ${dmy(b.creditDate!)}`))} /></section>}
        {soon.length > 0 && <section><h2 className="mb-2 font-semibold">Due in the next 7 days</h2><RowList empty="" rows={soon.map((b) => row(b, `due ${dmy(b.due)}`))} /></section>}
        <Card title="How late">
          {a.rows.length === 0 ? <p className="text-muted">Nothing is unpaid.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[44rem] text-sm tabular-nums">
            <thead><tr className="border-b border-line text-right text-muted"><th scope="col" className="py-2 pr-3 text-left font-medium">Vendor</th>{BUCKETS.map((x) => <th key={x} scope="col" className="px-3 font-medium">{x}</th>)}<th scope="col" className="pl-3 font-medium">Total</th></tr></thead>
            <tbody>{a.rows.map((r) => <tr key={r.vendorId} className="border-b border-line text-right"><th scope="row" className="py-2 pr-3 text-left font-medium"><Link href={`/bills?show=unpaid&q=${encodeURIComponent(r.vendor)}`} className="text-brand underline">{r.vendor}</Link></th>{r.buckets.map((x, i) => <td key={i} className={clsx("px-3", i > 0 && !x.isZero() && "text-danger")}>{x.isZero() ? "" : formatINR(x)}</td>)}<td className="pl-3 font-semibold">{formatINR(r.total)}</td></tr>)}</tbody>
            <tfoot><tr className="text-right font-semibold"><th scope="row" className="py-2 text-left">Total</th>{a.totals.map((x, i) => <td key={i} className="px-3">{formatINR(x)}</td>)}<td className="pl-3" data-testid="owed">{formatINR(a.total)}</td></tr></tfoot>
          </table></div>}
        </Card>
        {d.advances.length > 0 && <Card title="Paid but not used against a bill"><ul className="max-w-md space-y-1">{d.advances.map((v) => <li key={v.id} className="flex justify-between"><Link href={`/vendor-payments?q=${encodeURIComponent(v.name)}`} className="text-brand underline">{v.name}</Link><span className="tabular-nums">{formatINR(v.unused)}</span></li>)}</ul></Card>}
        {d.opening.length > 0 && <Card title="From before this app"><p className="mb-3 text-sm text-muted">Opening balances typed on the vendor. They are not part of the table above.</p><ul className="max-w-md space-y-1">{d.opening.map((v) => <li key={v.id} className="flex justify-between"><Link href={`/vendors/${v.id}`} className="text-brand underline">{v.name}</Link><span className="tabular-nums">{formatINR(v.opening_balance)}</span></li>)}</ul></Card>}
      </div>
    </>
  );
}

// ------------------------------------------------------------ vendor payments
const mode = (m: string) => PAYMENT_MODES[m as keyof typeof PAYMENT_MODES];
export async function VendorPaymentList({ searchParams }: { searchParams: Search }) {
  const s = await requireScreen("/vendor-payments");
  const { q, like } = await listParams(searchParams, []);
  const rows = await s.db((sql) => sql`select m.*, v.name, b.unused from payments_made m join vendors v on v.id = m.vendor_id join payment_made_balances b on b.id = m.id where v.name ilike ${like} or m.reference ilike ${like} order by m.paid_on desc, m.created_at desc limit ${LIMIT + 1}`);
  return (
    <>
      <PageHead title="Vendor payments" action={canEdit(s.role, "purchases") ? { href: "/vendor-payments/new", label: "Record payment" } : undefined} />
      <List path="/vendor-payments" q={q} show="" filters={{}} label="Search by vendor or reference" empty="No vendor payments yet." rows={rows.map((m) => ({ id: m.id, href: `/vendor-payments/${m.id}`, title: m.name, name: "", amount: m.amount, tone: m.status === "cancelled" ? "text-danger" : "text-muted",
        detail: [dmy(m.paid_on), mode(m.mode), m.reference, !zero(m.tds_amount) && `TDS ${formatINR(m.tds_amount)}`].filter(Boolean).join(", "), status: m.status === "cancelled" ? "Cancelled" : zero(m.unused) ? "" : `${formatINR(m.unused)} not used yet` }))} />
    </>
  );
}
export async function VendorPaymentNew({ searchParams }: { searchParams: Search }) {
  const s = await requireScreen("/vendor-payments");
  if (!canEdit(s.role, "purchases")) notFound();
  const bill = wanted((await searchParams).bill);
  const d = await s.db(async (sql) => ({ vendors: (await loadVendors(sql)).map(({ id, name }) => ({ id, name })), bills: await openBills(sql) }));
  for (const b of d.bills) if (!d.vendors.some((v) => v.id === b.vendorId)) d.vendors.push({ id: b.vendorId, name: b.vendor });
  const head = <PageHead title="Record a vendor payment" />;
  return <>{head}{d.vendors.length ? <VendorPaymentForm data={{ ...d, today: todayInIndia(), requestId: randomUUID(), start: d.bills.find((b) => b.id === bill) }} /> : <Message tone="info">Add a vendor first.</Message>}</>;
}
export async function VendorPaymentPage({ params, searchParams }: { params: Id; searchParams: Search }) {
  const s = await requireScreen("/vendor-payments");
  const id = await uuidOf(params);
  const x = await s.db(async (sql) => {
    const [m] = await sql`select m.*, v.name, b.unused from payments_made m join vendors v on v.id = m.vendor_id join payment_made_balances b on b.id = m.id where m.id = ${id}`;
    return m && { m, used: await sql`select a.id, a.amount, b.id as bill_id, b.bill_number from payment_made_allocations a join purchase_bills b on b.id = a.bill_id where a.payment_id = ${id} order by a.created_at`, open: zero(m.unused) ? [] : await openBills(sql, m.vendor_id) };
  });
  if (!x) notFound();
  const { m, used, open } = x;
  const live = m.status === "paid";
  const office = canEdit(s.role, "purchases");
  return (
    <>
      <PageHead title={`Payment to ${m.name}`} />
      {(await searchParams).saved && <Saved text="Payment saved." />}
      <div className="space-y-6">
        <Card>{!live && <p className="mb-3 font-semibold text-danger">Cancelled</p>}
          <Facts of={[["Paid", dmy(m.paid_on)], ["How", [mode(m.mode), m.reference].filter(Boolean).join(", ")], ["Amount", `Rs ${formatINR(m.amount)}`], ["TDS deducted", !zero(m.tds_amount) && `Rs ${formatINR(m.tds_amount)}`], ["Notes", m.notes], ["Cancelled because", m.cancel_reason]]} /></Card>
        <Card title="Used for">
          {used.length ? <ul className="space-y-1">{used.map((a) => <li key={a.id} className="flex max-w-md justify-between"><Link href={`/bills/${a.bill_id}`} className="text-brand underline">{a.bill_number}</Link><span className="tabular-nums">{formatINR(a.amount)}</span></li>)}</ul> : <p className="text-muted">Not used against a bill yet.</p>}
          {live && !zero(m.unused) && <div className="mt-4 border-t border-line pt-4"><p className="mb-3">Rs {formatINR(m.unused)} is left to use.</p>{office && (open.length ? <UsePayment paymentId={id} unused={m.unused} bills={open} /> : <p className="text-sm text-muted">This vendor has no unpaid bills now.</p>)}</div>}
        </Card>
        {live && office && <CancelVendorPayment id={id} />}
      </div>
    </>
  );
}

// ------------------------------------------------------------------- expenses
export async function ExpenseList({ searchParams }: { searchParams: Search }) {
  const s = await requireScreen("/expenses");
  const { q, like, show } = await listParams(searchParams, Object.keys(EXPENSE_CATEGORIES));
  const { rows, sum } = await s.db(async (sql) => {
    const where = sql`(e.paid_to ilike ${like} or e.description ilike ${like} or e.reference ilike ${like}) and (${show} = '' or e.category = ${show})`;
    return { rows: await sql`select e.*, exists (select from attachments a where a.expense_id = e.id) as has_file from expenses e where ${where} order by e.spent_on desc, e.created_at desc limit ${LIMIT + 1}`, sum: (await sql`select coalesce(sum(amount), 0) as t from expenses e where ${where} and e.status = 'recorded'`)[0].t as string };
  });
  return (
    <>
      <PageHead title="Expenses" intro="Rent, travel, fuel and other small costs." action={canEdit(s.role, "purchases") ? { href: "/expenses/new", label: "Add expense" } : undefined} />
      <List path="/expenses" q={q} show={show} filters={EXPENSE_CATEGORIES} label="Search by name or details" empty="No expenses yet." rows={rows.map((e) => ({ id: e.id, href: `/expenses/${e.id}`, title: e.paid_to, name: e.description, detail: [dmy(e.spent_on), EXPENSE_CATEGORIES[e.category as keyof typeof EXPENSE_CATEGORIES], mode(e.mode)].join(", "), amount: e.amount,
        status: e.status === "cancelled" ? "Cancelled" : e.has_file ? "" : "No receipt", tone: e.status === "cancelled" ? "text-danger" : "text-muted" }))} />
      {!zero(sum) && <p className="mt-3 text-right text-sm">Total of this list, without cancelled ones: <span className="font-semibold tabular-nums">Rs {formatINR(sum)}</span></p>}
    </>
  );
}
export async function ExpenseNew({ searchParams }: { searchParams: Search }) {
  const s = await requireScreen("/expenses");
  if (!canEdit(s.role, "purchases")) notFound();
  const p = await searchParams, id = wanted(p.file);
  const { f, projects } = await s.db(async (sql) => ({ projects: await loadProjects(sql), f: id ? (await sql`select id, file_name, content_type from attachments where id = ${id} and bill_id is null and expense_id is null and filing_id is null`)[0] : undefined }));
  return <><PageHead title="Add an expense" /><ExpenseForm data={{ today: todayInIndia(), requestId: randomUUID(), projects: projects.map(({ id, name }) => ({ id, name })), project: projects.find((j) => j.id === wanted(p.project))?.id ?? "", file: f && { id: f.id, name: f.file_name, type: f.content_type } }} /></>;
}
export async function ExpensePage({ params, searchParams }: { params: Id; searchParams: Search }) {
  const s = await requireScreen("/expenses");
  const id = await uuidOf(params);
  const x = await s.db(async (sql) => { const [e] = await sql`select * from expenses where id = ${id}`; return e && { e, files: await loadFiles(sql, "expense_id", id), projects: await loadProjects(sql, e.project_id ?? "") }; });
  if (!x) notFound();
  const { e, files, projects } = x;
  const live = e.status === "recorded";
  return (
    <>
      <PageHead title={`Rs ${formatINR(e.amount)} to ${e.paid_to}`} intro="Expense" />
      {(await searchParams).saved && <Saved text="Expense saved." />}
      <div className={clsx("grid items-start gap-6", files.length > 0 && "lg:grid-cols-2")}>
        <div className="space-y-6"><Card>{!live && <p className="mb-3 font-semibold text-danger">Cancelled</p>}
          <Facts of={[["Date", dmy(e.spent_on)], ["What for", EXPENSE_CATEGORIES[e.category as keyof typeof EXPENSE_CATEGORIES]], ["How", [mode(e.mode), e.reference].filter(Boolean).join(", ")], ["Details", e.description], ["Cancelled because", e.cancel_reason]]} /></Card>
          {live && <ProjectCard table="expenses" id={id} projectId={e.project_id} projects={projects} editable={canEdit(s.role, "purchases")} />}
          {live && canEdit(s.role, "purchases") && <CancelExpense id={id} />}</div>
        <FileView files={files} />
      </div>
    </>
  );
}
