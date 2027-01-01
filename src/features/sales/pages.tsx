import { clsx } from "clsx";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Message } from "@/components/ui/message";
import { buttonLink, Card, PageHead } from "@/components/ui/page";
import { canEdit } from "@/lib/roles";
import { mailLink, whatsappLink } from "@/lib/sales/share";
import { canCancelDoc, canWriteDoc, CONVERT, DOCS, einvoiceApplies, NOTE_REASONS, SECTIONS, type DocType, type Section } from "@/lib/sales/types";
import { emptyDraft } from "@/lib/schemas/sales";
import { todayInIndia } from "@/lib/tax/dates";
import { formatINR } from "@/lib/tax/money";
import { OUTSIDE_INDIA, STATES } from "@/lib/tax/states";
import type { Sql } from "@/server/db";
import { copyLabels } from "@/server/pdf/document";
import { loadDocument, loadDraft, plain, type DocRow } from "@/server/sales/documents";
import { loadCategories, loadCustomers, loadGstins, loadItems } from "@/server/sales/lists";
import { loadProjects } from "@/server/projects/load";
import { requireScreen } from "@/server/session";
import { ProjectCard } from "../projects/label";
import { GovCards, GovWarnings, lacksIrn, loadGov } from "../gov/cards";
import { CancelForm, CopyButton } from "./controls";
import { DraftEditor } from "./editor";
import { statusOf, TONE } from "./status";

const LIMIT = 200;
const dmy = (iso: string) => iso.split("-").reverse().join("-");
type Params = Promise<Record<string, string | string[] | undefined>>;
const EINVOICE = "Your turnover setting means e-invoicing applies to this document. Without an IRN from the government portal it is not a valid invoice. After issuing, register it on the portal before you send it to the customer.";
const outline = `${buttonLink} border border-line bg-card hover:border-brand`;

export async function DocumentList({ section, searchParams }: { section: Section; searchParams: Params }) {
  const s = await requireScreen(`/${section}`);
  const { table, title, newTypes } = SECTIONS[section];
  const p = await searchParams;
  const q = typeof p.q === "string" ? p.q.trim().slice(0, 100) : "";
  const filters = section === "invoices" ? ["draft", "unpaid", "overdue", "paid", "cancelled"] : ["draft", "issued", "cancelled"];
  const show = typeof p.show === "string" && filters.includes(p.show) ? p.show : "";
  const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  const today = todayInIndia();
  const { rows, sum } = await s.db(async (sql) => {
    const invoices = section === "invoices";
    const where = sql`(d.number ilike ${like} or c.name ilike ${like}) and ${show === "" ? sql`true` : show === "unpaid" ? sql`b.balance > 0` : show === "overdue" ? sql`b.balance > 0 and d.due_date < ${today}`
      : show === "paid" ? sql`d.status = 'issued' and b.balance <= 0` : sql`d.status = ${show}`}`;
    const from = sql`${sql(table)} d join customers c on c.id = d.customer_id ${invoices ? sql`join invoice_balances b on b.id = d.id` : sql``}`;
    const rows = await sql<(DocRow & { customer: string; balance?: string; paid?: string })[]>`select d.id, d.document_type, d.status, d.number, d.document_date, d.due_date, d.total, c.name as customer ${invoices ? sql`, b.balance, b.paid` : sql``}
      from ${from} where ${where} order by (d.status = 'draft') desc, d.document_date desc, d.number desc nulls first limit ${LIMIT + 1}`;
    const [sum] = invoices ? await sql`select coalesce(sum(b.balance), 0) as due from ${from} where ${where} and b.balance > 0` : [];
    return { rows: [...rows], sum };
  });
  const link = (f: string) => `/${section}?${new URLSearchParams({ ...(q && { q }), ...(f && { show: f }) })}`;
  return (
    <>
      <PageHead title={title} />
      {canWriteDoc(s.role, table) && newTypes.length > 0 && <div className="mb-4 flex flex-wrap gap-2">{newTypes.map((t, i) => <Link key={t} href={`/${section}/new${i ? `?type=${t}` : ""}`} className={i ? outline : `${buttonLink} bg-brand text-white hover:bg-brand-dark`}>New {DOCS[t].name}</Link>)}</div>}
      <form role="search" className="mb-3 flex max-w-lg gap-2">
        {show && <input type="hidden" name="show" value={show} />}
        <input name="q" type="search" defaultValue={q} aria-label="Search by number or customer" placeholder="Search by number or customer" className="min-h-10 w-full rounded-md border border-line bg-card px-3" />
        <button className={outline}>Search</button>
      </form>
      <nav aria-label="Filter" className="mb-4 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {["", ...filters].map((f) => <Link key={f} href={link(f)} aria-current={show === f ? "page" : undefined} className={clsx("py-1 capitalize", show === f ? "font-semibold text-brand underline underline-offset-4" : "text-muted hover:text-ink")}>{f || "all"}</Link>)}
      </nav>
      {rows.length === 0 ? <Card><p className="text-muted">{q || show ? "Nothing matches." : section === "notes" ? "No notes yet. To make one, open an issued invoice and choose Create credit note or Create debit note." : `No ${title.toLowerCase()} yet.`}</p></Card> : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-card">
          {rows.slice(0, LIMIT).map((d) => {
            const st = statusOf(d, today, d.balance, d.paid);
            return (
              <li key={d.id}><Link href={`/${section}/${d.id}`} className="grid grid-cols-[1fr_auto] gap-x-4 px-4 py-3 hover:bg-paper">
                <span><span className="font-medium">{d.number ?? `Draft ${DOCS[d.document_type].name}`}</span> <span className="text-muted">{d.customer}</span>
                  <span className="block text-sm text-muted">{dmy(d.document_date)}{d.due_date && `, ${section === "invoices" ? "due" : "valid until"} ${dmy(d.due_date)}`}{["proforma", "bill_of_supply", "debit_note"].includes(d.document_type) && `, ${DOCS[d.document_type].name}`}</span></span>
                <span className="text-right tabular-nums">Rs {formatINR(d.total)}<span className={clsx("block text-sm", TONE[st.tone])}>{st.text}{Number(d.balance) > 0 && d.balance !== d.total && `, ${formatINR(d.balance!)} due`}</span></span>
              </Link></li>
            );
          })}
        </ul>)}
      {sum && Number(sum.due) > 0 && <p className="mt-3 text-right text-sm">Total due in this list: <span className="font-semibold tabular-nums">Rs {formatINR(sum.due)}</span></p>}
      {rows.length > LIMIT && <p className="mt-3 text-sm text-muted">Showing the first {LIMIT}. Search to find others.</p>}
    </>
  );
}

const pickers = async (sql: Sql, usedItems: string[] = [], project = "") => ({ projects: await loadProjects(sql, project), customers: await loadCustomers(sql), items: await loadItems(sql, usedItems, true), categories: await loadCategories(sql), gstins: await loadGstins(sql) });

export async function DocumentNew({ section, searchParams }: { section: Section; searchParams: Params }) {
  const s = await requireScreen(`/${section}`);
  const { table, first, newTypes } = SECTIONS[section];
  if (!canWriteDoc(s.role, table) || !newTypes.length) notFound();
  const query = await searchParams, wanted = query.type;
  const type = newTypes.find((t) => t === wanted) ?? first;
  const [data, company] = await s.db(async (sql) => [await pickers(sql), (await sql`select invoice_terms from company`)[0]] as const);
  const head = <PageHead title={`New ${DOCS[type].name}`} />;
  if (!data.gstins.length) return <>{head}<Message tone="info">Add your GSTIN in Company settings first. It decides the numbering and the kind of GST.</Message></>;
  const missing = !data.customers.length ? ["customer", "/customers/new"] : !data.items.length ? ["item", "/items/new"] : null;
  if (missing) return <>{head}<Message tone="info">You have no {missing[0]} yet, so nothing can be chosen here. {missing[0] === "item" && "An item is something you sell, such as an inverter or a service. "}
    <Link href={missing[1]} className="font-medium underline">Add your first {missing[0]}</Link></Message></>;
  const start = emptyDraft(type, todayInIndia(), data.gstins[0].id, table === "invoices" ? company.invoice_terms : "");
  const project = data.projects.find((p) => p.id === query.project);
  if (project && data.customers.some((c) => c.id === project.customerId)) Object.assign(start, { customerId: project.customerId, projectId: project.id, shippingAddressId: project.siteId });
  return <>{head}<DraftEditor data={data} initial={start} /></>;
}

export async function DocumentPage({ section, params, searchParams }: { section: Section; params: Promise<{ id: string }>; searchParams: Params }) {
  const s = await requireScreen(`/${section}`);
  const { id } = await params;
  const { table } = SECTIONS[section];
  if (!z.uuid().safeParse(id).success) notFound();
  const x = await s.db(async (sql) => {
    const found = await loadDocument(sql, table, id);
    if (!found) return null;
    const { doc } = found;
    const [company] = await sql`select turnover_band, trade_name, legal_name from company`;
    const [customer] = await loadCustomers(sql, [doc.customer_id]);
    if (doc.status === "draft" && canWriteDoc(s.role, table)) {
      const values = (await loadDraft(sql, table, id))!;
      const data = await pickers(sql, values.lines.map((l) => l.itemId), values.projectId);
      const [inv] = doc.invoice_id ? await sql`select number, document_date, place_of_supply from invoices where id = ${doc.invoice_id}` : [];
      if (!data.customers.some((c) => c.id === customer.id)) data.customers.unshift(customer);
      return { ...found, company, customer, edit: { values, data: { ...data, invoice: inv && { number: inv.number, date: inv.document_date, place: inv.place_of_supply } } } };
    }
    const [balance] = section === "invoices" ? await sql`select * from invoice_balances where id = ${id}` : [];
    const contacts = await sql`select phone, email from contacts where customer_id = ${doc.customer_id} and is_active order by created_at`;
    const payments = section === "invoices" ? await sql`select a.id, a.amount, r.id as payment_id, r.received_on, r.mode, r.status from payment_allocations a join payments_received r on r.id = a.payment_id where a.invoice_id = ${id} order by r.received_on` : [];
    // Everything made from this document, and what it was made from. Each table applies its own access rules.
    const related: { href: string; text: string }[] = [];
    const add = (sec: Section, rows: readonly { id: string; document_type: DocType; number: string | null; status: string }[]) => {
      for (const r of rows) related.push({ href: `/${sec}/${r.id}`, text: `${DOCS[r.document_type].title} ${r.number ?? "(draft)"}${r.status === "cancelled" ? ", cancelled" : ""}` });
    };
    type R = { id: string; document_type: DocType; number: string | null; status: string }[];
    if (doc.quotation_id) add("quotations", await sql<R>`select id, document_type, number, status from quotations where id = ${doc.quotation_id}`);
    if (doc.challan_id) add("challans", await sql<R>`select id, document_type, number, status from delivery_challans where id = ${doc.challan_id}`);
    if (doc.invoice_id) add("invoices", await sql<R>`select id, document_type, number, status from invoices where id = ${doc.invoice_id}`);
    if (section === "quotations") {
      add("quotations", await sql<R>`select id, document_type, number, status from quotations where quotation_id = ${id}`);
      add("challans", await sql<R>`select id, document_type, number, status from delivery_challans where quotation_id = ${id}`);
      add("invoices", await sql<R>`select id, document_type, number, status from invoices where quotation_id = ${id}`);
    }
    if (section === "challans") add("invoices", await sql<R>`select id, document_type, number, status from invoices where challan_id = ${id}`);
    if (section === "invoices") add("notes", await sql<R>`select id, document_type, number, status from credit_debit_notes where invoice_id = ${id}`);
    return { ...found, company, customer, edit: null, gov: await loadGov(sql, doc), balance, contacts, payments: [...payments], related, projects: section === "notes" ? [] : (await loadProjects(sql, doc.project_id ?? "")).filter((p) => p.customerId === doc.customer_id) };
  });
  if (!x) notFound();
  const { doc, lines, company, customer } = x;
  const type = DOCS[doc.document_type];
  const buyer = doc.snapshot?.buyer ?? customer;
  if (x.edit) return <><PageHead title={`Draft ${type.name}`} /><DraftEditor key={doc.id} initial={x.edit.values} data={x.edit.data} warning={einvoiceApplies(company.turnover_band, doc.document_type, buyer) ? EINVOICE : undefined} /></>;

  const { balance, contacts, payments, related, gov, projects } = x, old = !!doc.import_id;
  const needsIrn = lacksIrn(gov);
  const st = statusOf(doc, todayInIndia(), balance?.balance, balance?.paid);
  const hasGoods = lines.some((l) => l.parts.some((p) => p.nature === "goods"));
  const pdf = `/files/documents/${doc.document_type}/${doc.id}`;
  const copies = copyLabels(doc.document_type, hasGoods, "all").filter((c) => c !== null);
  const due = Number(balance?.balance ?? 0);
  const issued = doc.status === "issued";
  const payer = company.trade_name || company.legal_name;
  const text = `Dear ${buyer.name},\n\nPlease find ${type.name} ${doc.number} dated ${dmy(doc.document_date)} for Rs ${formatINR(doc.total)}.${section === "invoices" && due > 0 ? `\nAmount due: Rs ${formatINR(balance!.balance)}${doc.due_date ? ` by ${dmy(doc.due_date)}` : ""}.` : ""}\n\nRegards,\n${payer}`;
  const phone = contacts.find((c) => c.phone)?.phone ?? "";
  const email = contacts.find((c) => c.email)?.email ?? "";
  const intra = Number(doc.igst) === 0 && Number(doc.cgst) > 0;
  const totals: [string, string][] = [["Taxable value", doc.taxable], ...(intra ? [["CGST", doc.cgst], ["SGST/UTGST", doc.sgst]] : [["IGST", doc.igst]]) as [string, string][], ["Round-off", doc.round_off]];
  const facts: [string, string][] = [
    ["Customer", buyer.name], ["Date", dmy(doc.document_date)], ...(doc.due_date ? [[section === "quotations" ? "Valid until" : "Payment due", dmy(doc.due_date)] as [string, string]] : []),
    ["Place of supply", `${doc.place_of_supply === OUTSIDE_INDIA ? "Outside India" : STATES[doc.place_of_supply]}${doc.place_reason ? ` (${doc.place_reason})` : ""}`],
    ...(doc.reason ? [["Reason", NOTE_REASONS[doc.reason as keyof typeof NOTE_REASONS]] as [string, string]] : []), ...(doc.customer_reference ? [["Customer's order", doc.customer_reference] as [string, string]] : []),
    ...(doc.cancel_reason ? [["Cancelled because", doc.cancel_reason] as [string, string]] : []),
  ];
  return (
    <>
      <PageHead title={doc.number ?? `Draft ${type.name}`} intro={type.title} />
      {(await searchParams).issued && <div className="mb-4"><Message tone="ok">Issued as {doc.number}.</Message></div>}
      {old && <div className="mb-4"><Message tone="info">From your old records. It counts in returns, reports and balances. The original is where you made it, so there is no PDF here.</Message></div>}
      {gov && !old && <GovWarnings gov={gov} doc={doc} role={s.role} />}
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_260px]">
        <div className="space-y-6">
          <Card>
            <div className="mb-4 flex items-baseline justify-between gap-4"><p className={clsx("font-semibold", TONE[st.tone])} data-testid="status">{st.text}</p><p className="text-xl font-semibold tabular-nums">Rs {formatINR(doc.total)}</p></div>
            <dl className="grid gap-3 sm:grid-cols-2">{facts.map(([k, v]) => <div key={k}><dt className="text-sm text-muted">{k}</dt><dd>{v}</dd></div>)}</dl>
          </Card>
          <Card title="Items">
            <ul className="divide-y divide-line">
              {lines.map((l) => (
                <li key={l.id} className="flex justify-between gap-4 py-3">
                  <span><span className="font-medium">{l.name}</span>{l.description && <span className="block text-sm">{l.description}</span>}
                    <span className="block text-sm text-muted">{plain(l.quantity)} {l.unit} at {formatINR(l.unit_price)}{Number(l.discount_percent) > 0 && `, less ${plain(l.discount_percent)}%`}, HSN/SAC {[l.hsn, l.service_hsn].filter(Boolean).join(" and ")}, GST {l.parts.map((p) => `${p.rate}%`).join(" and ")}</span>
                    {l.serials.length > 0 && <span className="block break-all text-sm text-muted">Serial numbers: {l.serials.join(", ")}</span>}</span>
                  <span className="tabular-nums">{formatINR(l.taxable)}</span>
                </li>))}
            </ul>
            <dl className="ml-auto mt-3 max-w-xs space-y-1 border-t border-line pt-3 tabular-nums">
              {totals.map(([k, v]) => <div key={k} className="flex justify-between"><dt className="text-muted">{k}</dt><dd>{formatINR(v)}</dd></div>)}
              <div className="flex justify-between font-semibold"><dt>Total</dt><dd>{formatINR(doc.total)}</dd></div>
              {balance && Number(balance.credited) > 0 && <div className="flex justify-between"><dt className="text-muted">Credit notes</dt><dd>-{formatINR(balance.credited)}</dd></div>}
              {balance && Number(balance.debited) > 0 && <div className="flex justify-between"><dt className="text-muted">Debit notes</dt><dd>{formatINR(balance.debited)}</dd></div>}
              {balance && Number(balance.paid) > 0 && <div className="flex justify-between"><dt className="text-muted">Paid</dt><dd>-{formatINR(balance.paid)}</dd></div>}
              {balance && issued && <div className="flex justify-between font-semibold"><dt>{due < 0 ? "Credit to customer" : "Balance due"}</dt><dd data-testid="balance">{formatINR(String(balance.balance).replace("-", ""))}</dd></div>}
            </dl>
          </Card>
          {payments.length > 0 && <Card title="Payments"><ul className="space-y-1">{payments.map((p) => <li key={p.id} className="flex justify-between"><Link href={`/payments/${p.payment_id}`} className="text-brand underline">{dmy(p.received_on)}{p.status === "cancelled" && ", cancelled"}</Link><span className="tabular-nums">{formatINR(p.amount)}</span></li>)}</ul></Card>}
          {related.length > 0 && <Card title="Related documents"><ul className="space-y-1">{related.map((r) => <li key={r.href}><Link href={r.href} className="text-brand underline">{r.text}</Link></li>)}</ul></Card>}
        </div>
        <aside className="space-y-4">
          <Card title="Actions">
            <div className="space-y-3">
              {!old && <a href={pdf} target="_blank" rel="noopener" className={`${outline} w-full justify-center`}>{doc.status === "draft" ? "Preview PDF" : "Open PDF"}</a>}
              {!old && copies.length > 0 && doc.status !== "draft" && <a href={`${pdf}?copy=all`} target="_blank" rel="noopener" className={`${outline} w-full justify-center`}>PDF with all {copies.length} copies</a>}
              {issued && section === "invoices" && due > 0 && canEdit(s.role, "payments") && <Link href={`/payments/new?invoice=${doc.id}`} className={`${buttonLink} w-full justify-center bg-brand text-white hover:bg-brand-dark`}>Record payment</Link>}
              {issued && !old && !needsIrn && section !== "challans" && <>
                <a href={mailLink(email, `${type.title} ${doc.number} from ${payer}`, text)} className={`${outline} w-full justify-center`}>Write email</a>
                <a href={whatsappLink(phone, text)} target="_blank" rel="noopener" className={`${outline} w-full justify-center`}>Write WhatsApp message</a>
                <p className="text-sm text-muted">These open a ready message. Attach the PDF yourself before sending.</p>
              </>}
            </div>
          </Card>
          {section !== "notes" && <ProjectCard table={table} id={doc.id} projectId={doc.project_id} projects={projects} editable={canWriteDoc(s.role, table)} />}
          {gov && !old && <GovCards gov={gov} doc={doc} role={s.role} />}
          {issued && CONVERT[doc.document_type].some((t) => canWriteDoc(s.role, DOCS[t].table)) && <Card title="Create from this"><div className="space-y-3">
            {CONVERT[doc.document_type].filter((t) => canWriteDoc(s.role, DOCS[t].table) && (t !== "delivery_challan" || lines.some((l) => l.kind === "goods"))).map((t) => <CopyButton key={t} from={doc.document_type} id={doc.id} to={t} label={`Create ${DOCS[t].name}`} />)}</div></Card>}
          {section !== "notes" && canWriteDoc(s.role, table) && <CopyButton from={doc.document_type} id={doc.id} to={doc.document_type} label="Duplicate" />}
          {issued && !old && canCancelDoc(s.role, table) && <CancelForm type={doc.document_type} id={doc.id} name={type.name} />}
        </aside>
      </div>
    </>
  );
}
