import { clsx } from "clsx";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { z } from "zod";
import { Message } from "@/components/ui/message";
import { buttonLink, Card, PageHead, RowList } from "@/components/ui/page";
import { NATURES, TABLES, type Gstr1, type HsnRow } from "@/lib/gst/gstr1";
import { LINES_3B, TAXES, type Line3b } from "@/lib/gst/gstr3b";
import { sectionName } from "@/lib/gst/gstr2b";
import { billKey, followUp, forMonth, lineKey, RESULTS, type BookBill, type Pair, type Result } from "@/lib/gst/match";
import { addMonths, dmy, FIGURES, HEADS, lastDay, monthLabel, periodLabel, RETURN_USE, RETURNS, taxOf, total, type Entry, type FigureKind, type Filing, type Money, type Problem } from "@/lib/gst/types";
import { canEdit } from "@/lib/roles";
import { mailLink, whatsappLink } from "@/lib/sales/share";
import { todayInIndia } from "@/lib/tax/dates";
import { formatINR } from "@/lib/tax/money";
import { STATES } from "@/lib/tax/states";
import { loadFiling, loadMatching, loadRegistrations, prepare, snapshotOf, type Gstin, type ImsRow, type Sheet3b } from "@/server/gst/load";
import { requireScreen, type Session } from "@/server/session";
import { AcceptAll, AcceptForm, Acknowledgement, FigureForm, FileForm, Fold, FollowUp, Import2b, ImsForm, ImsTyped, LinkForm, PlanForm, ReopenReturn, SkipReturn, UndoMatch } from "./controls";

type Params = Promise<Record<string, string | string[] | undefined>>;
const PORTAL = "https://www.gst.gov.in";
const outline = `${buttonLink} border border-line bg-card hover:border-brand`;
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const label = (f: Pick<Filing, "return_type" | "period_start" | "period_end">) => `${RETURNS[f.return_type]}, ${periodLabel(f.period_start, f.period_end)}`;
const Prepares = () => <Message tone="info">This app prepares and tracks returns. Filing happens on <a href={PORTAL} target="_blank" rel="noopener noreferrer" className="text-brand underline">the GST portal</a>, by the person authorised to sign.</Message>;
const NoGstin = () => <Card><p className="text-muted">Add your GSTIN in <Link href="/settings" className="text-brand underline">Company settings</Link> first.</p></Card>;
const Tabs = ({ name, items }: { name: string; items: { href: string; text: string; on: boolean }[] }) => (
  <nav aria-label={name} className="mb-4 flex flex-wrap gap-x-4 text-sm">{items.map((i) => <Link key={i.href} href={i.href} aria-current={i.on ? "page" : undefined} className={clsx("py-1", i.on ? "font-semibold text-brand underline underline-offset-4" : "text-muted hover:text-ink")}>{i.text}</Link>)}</nav>
);
/** A table that scrolls inside its card on a phone. */
const Table = ({ name, heads, children }: { name: string; heads: string[]; children: ReactNode }) => (
  <div className="-mx-4 overflow-x-auto px-4 md:-mx-5 md:px-5" tabIndex={0} role="region" aria-label={name}><table className={clsx("w-full text-sm", heads.length > 5 ? "min-w-xl" : heads.length > 4 && "min-w-md")}><thead><tr className="border-b border-line text-left">{heads.map((h, i) => <th key={h} scope="col" className={clsx("py-2 pr-3 font-medium last:pr-0 sm:pr-4", i > 0 && "text-right")}>{h}</th>)}</tr></thead><tbody className="tabular-nums">{children}</tbody></table></div>
);
const Row = ({ head, cells, strong }: { head: ReactNode; cells: string[]; strong?: boolean }) => <tr className={clsx("border-b border-line last:border-0", strong && "font-semibold")}><th scope="row" className={clsx("py-2 pr-3 text-left sm:pr-4", strong ? "font-semibold" : "font-normal")}>{head}</th>{cells.map((c, i) => <td key={i} className="py-2 pr-3 text-right whitespace-nowrap last:pr-0 sm:pr-4">{c}</td>)}</tr>;
const MONEY = ["Before tax", "IGST", "CGST", "SGST"];
const money = (m: Money) => HEADS.map((h) => formatINR(m[h]));

// ------------------------------------------------------------------- the list
export async function ReturnsList({ searchParams }: { searchParams: Params }) {
  const s = await requireScreen("/returns");
  const old = (await searchParams).show === "filed", today = todayInIndia();
  const { rows, gstins } = await s.db(async (sql) => {
    await sql`select app.ensure_filings()`;
    return { gstins: await loadRegistrations(sql), rows: await sql<(Filing & { responsible: string | null })[]>`select f.*, g.gstin, (select name from app.filing_people() p where p.id = f.responsible_id) as responsible from gst_filings f join gstin_registrations g on g.id = f.gstin_id
      where ${old ? sql`f.status <> 'open'` : sql`f.status = 'open'`} order by ${old ? sql`f.period_end desc, f.return_type` : sql`f.due_date, f.return_type`} limit 300` };
  });
  const row = (f: (typeof rows)[number]) => {
    const left = days(today, f.due_date), soon = f.period_end < today;
    return { id: f.id, href: `/returns/${f.id}`, title: label(f), detail: [gstins.length > 1 && f.gstin, old ? (f.status === "filed" ? `Filed ${dmy(f.filed_on!)}, ${f.reference}` : `Not needed: ${f.note}`) : `${RETURN_USE[f.return_type]}. Due ${dmy(f.due_date)}`, f.responsible].filter(Boolean).join(", "),
      side: old ? "" : !soon ? `Ends ${dmy(f.period_end)}` : left < 0 ? `Late by ${-left} ${left === -1 ? "day" : "days"}` : left === 0 ? "Due today" : `${left} ${left === 1 ? "day" : "days"} left` };
  };
  const late = rows.filter((f) => f.due_date < today), now = rows.filter((f) => f.due_date >= today && f.period_end < today), next = rows.filter((f) => f.period_end >= today);
  return (
    <>
      <PageHead title="GST returns" intro="What to file, by when, and what has been filed." />
      <div className="mb-6"><Prepares /></div>
      <Tabs name="Filter" items={[{ href: "/returns", text: "To do", on: !old }, { href: "/returns?show=filed", text: "Finished", on: old }]} />
      {gstins.length === 0 ? <NoGstin /> : old ? <RowList empty="Nothing has been filed yet." rows={rows.map(row)} /> : <div className="space-y-6">
        {late.length > 0 && <section aria-label="Overdue"><h2 className="mb-2 font-semibold text-danger">Overdue</h2><RowList empty="" rows={late.map(row)} /></section>}
        <section aria-label="Ready to file"><h2 className="mb-2 font-semibold">Ready to file</h2><RowList empty="Nothing is waiting." rows={now.map(row)} /></section>
        <section aria-label="Still running"><h2 className="mb-2 font-semibold">Still running</h2><RowList empty="None." rows={next.map(row)} /></section>
        <p className="text-sm text-muted">Reminders appear on the Home page 7, 3 and 1 day before a due date, and every day once it has passed.</p></div>}
    </>
  );
}

// ------------------------------------------------------------------ one return
const Problems = ({ list }: { list: Problem[] }) => {
  const part = (level: Problem["level"], title: string) => { const l = list.filter((p) => p.level === level); return l.length > 0 && <div><p className={clsx("font-medium", level === "error" && "text-danger")}>{title}</p><ul className="mt-1 list-disc space-y-1 pl-5 text-sm">{l.map((p, i) => <li key={i} className="break-words">{p.href ? <Link href={p.href} className="underline underline-offset-2">{p.text}</Link> : p.text}</li>)}</ul></div>; };
  return <Card title="Checks">{list.length === 0 ? <p className="text-ok">Nothing wrong was found.</p> : <div className="space-y-4">{part("error", "Correct these before filing")}{part("warning", "Please look at these")}</div>}</Card>;
};
const HsnTable = ({ name, rows }: { name: string; rows: HsnRow[] }) => rows.length === 0 ? null : <div><h3 className="mb-1 text-sm font-medium">{name}</h3><Table name={name} heads={["HSN", "Unit", "Quantity", "Rate", ...MONEY]}>{rows.map((h) => <Row key={`${h.hsn} ${h.unit} ${h.rate}`} head={h.hsn} cells={[h.unit, formatINR(h.quantity), `${h.rate}%`, ...money(h)]} />)}</Table></div>;

function SalesReturn({ id, g, iff, quarterly }: { id: string; g: Gstr1; iff: boolean; quarterly: boolean }) {
  return (
    <>
      <Card title="Figures">{g.tables.length === 0 ? <p className="text-muted">No sales in this period. {iff ? "An IFF is not needed." : "A nil return must still be filed."}</p> : <Table name="Figures" heads={["Table", ...MONEY]}>
        {g.tables.map((t) => <Row key={t.key} head={<Link href={`/returns/${id}/documents?figure=${t.key}`} className="text-brand underline">{TABLES[t.key]} ({t.count})</Link>} cells={money(t.money)} />)}
        <Row strong head={iff ? "Sales to registered buyers" : "Sales register"} cells={money(g.register)} /></Table>}
        {g.tables.some((t) => t.key === "advances" || t.key === "adjusted") && <p className="mt-3 text-sm text-muted">Advances are not sales yet, so they are not part of the register total.</p>}</Card>
      {(g.hsn.b2b.length > 0 || g.hsn.b2c.length > 0) && <Card title="12  HSN summary"><div className="space-y-5"><HsnTable name="Registered buyers (B2B)" rows={g.hsn.b2b} /><HsnTable name="Unregistered buyers and exports (B2C)" rows={g.hsn.b2c} /></div>
        {quarterly && <p className="mt-3 text-sm text-muted">Covers the whole quarter, with what the IFF already reported. Ask your CA if they want it that way.</p>}</Card>}
      {g.series.length > 0 && <Card title="13  Documents issued"><Table name="Documents issued" heads={["Kind", "From", "To", "Total", "Cancelled", "Net"]}>{g.series.map((r) => <Row key={r.from} head={NATURES[r.nature]} cells={[r.from, r.to, String(r.count), String(r.cancelled), String(r.count - r.cancelled)]} />)}</Table></Card>}
    </>
  );
}
const OPEN: Line3b[] = ["3.1a", "3.1b", "3.1c", "3.1d", "4a1", "4a2", "4a3", "4a5", "4b1", "4b2", "4d1", "5inter", "5intra"];
function Summary3b({ id, r, open, editor }: { id: string; r: Sheet3b; open: boolean; editor: boolean }) {
  const taxes = (t: Record<(typeof TAXES)[number], string>) => TAXES.map((h) => formatINR(t[h]));
  const count = (k: string) => r.entries.filter((e) => e.figure === k).length;
  const shown = r.lines.filter((l) => !["5inter", "5intra", "4d1", "4a1", "4a2"].includes(l.key) || HEADS.some((h) => !/^0/.test(l.money[h])));
  return (
    <>
      <Card title="Figures"><Table name="Figures" heads={["Row", ...MONEY]}>{shown.map((l) => <Row key={l.key} strong={l.key === "4c"} head={OPEN.includes(l.key) && count(l.key) + (l.typed ? 1 : 0) > 0 ? <Link href={`/returns/${id}/documents?figure=${l.key}`} className="text-brand underline">{LINES_3B[l.key]} ({count(l.key)})</Link> : LINES_3B[l.key]} cells={l.key === "4c" ? ["", ...money(l.money).slice(1)] : money(l.money)} />)}</Table>
        {r.consumers.length > 0 && <div className="mt-5"><h3 className="mb-1 text-sm font-medium">3.2  Sales to unregistered buyers in other states (already inside 3.1a)</h3><Table name="Sales to unregistered buyers in other states" heads={["State", "Before tax", "IGST"]}>{r.consumers.map((c) => <Row key={c.place} head={STATES[c.place]} cells={[formatINR(c.taxable), formatINR(c.igst)]} />)}</Table></div>}
        <p className="mt-3 text-sm text-muted">The portal fills 3.1 and 3.2 from your GSTR-1. If they differ from this sheet, correct GSTR-1 first, with GSTR-1A.</p></Card>
      <Card title="6  Paying the tax"><Table name="Paying the tax" heads={["", "IGST", "CGST", "SGST"]}>
        <Row head={r.previous && !r.figures.opening_credit ? <Link href={`/returns/${r.previous}`} className="text-brand underline">Credit balance at the start, from the last return</Link> : "Credit balance at the start"} cells={taxes(r.opening)} />
        <Row head="Tax on sales" cells={taxes(r.setOff.liability)} />
        {r.setOff.used.map((u) => <Row key={`${u.from} ${u.to}`} head={`${u.from.toUpperCase()} credit used for ${u.to.toUpperCase()}`} cells={TAXES.map((h) => (h === u.to ? `-${formatINR(u.amount)}` : ""))} />)}
        <Row head="Reverse charge, always in cash" cells={taxes(r.reverseCharge)} />
        {[["Interest", r.interest], ["Late fee", r.lateFee]].map(([n, t]) => TAXES.some((h) => !/^0/.test((t as typeof r.cash)[h])) && <Row key={n as string} head={n as string} cells={taxes(t as typeof r.cash)} />)}
        <Row strong head="To pay in cash" cells={taxes(r.cash)} /><Row head="Credit left for next time" cells={taxes(r.setOff.closing)} /></Table>
        <p className="mt-3 text-lg font-semibold" data-testid="cash">Cash to pay: Rs {formatINR(r.cashTotal)}</p>
        <p className="mt-1 text-sm text-muted">After payments recorded under PMT-06. IGST credit is used first, as the law requires; CGST credit never pays SGST, or the other way round. The portal rounds to whole rupees.</p></Card>
      {(editor || Object.keys(r.figures).length > 0) && <Card title="Figures only you know"><p className="mb-3 max-w-prose text-sm text-muted">Type these in when they apply. Zero in all three boxes removes a figure; for the credit balance, zero is an answer too.</p>
        <ul className="divide-y divide-line">{(Object.keys(FIGURES) as FigureKind[]).filter((k) => (open && editor) || r.figures[k]).map((k) => { const v = r.figures[k]; return <li key={k} className="py-2">{v && <p className="flex flex-wrap justify-between gap-x-4 text-sm tabular-nums"><span>{FIGURES[k]}</span><span>IGST {formatINR(v.igst)}, CGST {formatINR(v.cgst)}, SGST {formatINR(v.sgst)}</span></p>}{v && <p className="text-sm text-muted">{v.note}</p>}
          {open && editor && <Fold title={v ? "Change" : FIGURES[k]}><FigureForm id={id} kind={k} value={v} /></Fold>}</li>; })}</ul></Card>}
    </>
  );
}
const ABOUT: Partial<Record<Filing["return_type"], ReactNode>> = {
  pmt06: "With quarterly filing you pay the tax of the first two months with a PMT-06 challan. The portal can suggest a fixed amount, or you pay what you owe after credit. Record the payment here and the quarterly GSTR-3B sheet takes it off the cash to pay. If nothing is payable, mark it as not needed.",
  gstr9: "This app tracks the date and the filing of the yearly return. It does not prepare its figures. Your CA can work from the twelve CA packs of the year. Smaller businesses may not need it: ask your CA, then mark it as not needed.",
  gstr9c: "This app tracks the date and the filing. The comparison is prepared from your accounts in Tally by your CA.",
};

const uuidOf = async (params: Promise<{ id: string }>) => { const { id } = await params; if (!z.uuid().safeParse(id).success) notFound(); return id; };
export async function ReturnPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireScreen("/returns");
  const id = await uuidOf(params);
  const x = await s.db(async (sql) => {
    const f = await loadFiling(sql, id);
    return f && { f, p: await prepare(sql, f), people: Object.fromEntries((await sql`select id, name from app.filing_people()`).map((r) => [r.id, r.name as string])), files: await sql`select id, file_name from attachments where filing_id = ${id} order by created_at`,
      bar: (await sql`select (${f.due_date}::date + make_interval(years => app.limit_on('filing_years', ${f.due_date})))::date::text as d`)[0].d as string };
  });
  if (!x) notFound();
  const { f, p, files } = x, today = todayInIndia(), open = f.status === "open", over = f.period_end < today;
  const editor = canEdit(s.role, "returns"), files_ = canEdit(s.role, "filing"), left = days(today, f.due_date);
  const problems = p?.data.problems ?? [];
  const changed = f.status === "filed" && p && f.snapshot && (f.snapshot as { digest: string }).digest !== p.digest && JSON.stringify({ ...snapshotOf(p), digest: "" }) !== JSON.stringify({ ...f.snapshot, digest: "" });
  return (
    <>
      <PageHead title={label(f)} intro={`GSTIN ${f.gstin}. ${RETURN_USE[f.return_type]}.`} />
      <div className="mb-6 space-y-3"><Prepares />
        {changed && <Message tone="error">These figures are no longer the ones that were filed. Ask your technical support.</Message>}
        {open && today > x.bar && <Message tone="error">The portal does not accept returns after this long. Ask your CA.</Message>}</div>
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-6">
          {open && p && <Problems list={problems} />}
          {p?.kind === "sales" && <SalesReturn id={id} g={p.data} iff={f.return_type === "iff"} quarterly={f.return_type === "gstr1" && f.frequency === "quarterly"} />}
          {p?.kind === "3b" && <Summary3b id={id} r={p.data} open={open} editor={editor} />}
          {ABOUT[f.return_type] && <Card title="About this one"><p className="max-w-prose">{ABOUT[f.return_type]}</p></Card>}
        </div>
        <aside className="min-w-0 space-y-6">
          <Card><p data-testid="status" className={clsx("mb-3 text-lg font-semibold", open && left < 0 ? "text-danger" : f.status === "filed" ? "text-ok" : "")}>{f.status === "filed" ? (f.return_type === "pmt06" ? "Paid" : "Filed") : !open ? "Not needed" : !over ? "Period still running" : left < 0 ? `Late by ${-left} ${left === -1 ? "day" : "days"}` : left === 0 ? "Due today" : `Due in ${left} ${left === 1 ? "day" : "days"}`}</p>
            <dl className="space-y-2 text-sm">{([["Due", dmy(f.due_date)], ["Date extended by", f.due_note], ["Person responsible", f.responsible], ["Filed on", f.filed_on && dmy(f.filed_on)], [f.return_type === "pmt06" ? "Challan number" : "ARN", f.reference], ["Paid by challan", f.challan_amount && `Rs ${formatINR(f.challan_amount)}`], ["Note", f.note]] as const)
              .filter(([, v]) => v).map(([k, v]) => <div key={k}><dt className="text-muted">{k}</dt><dd className="break-words">{v}</dd></div>)}</dl></Card>
          {p && <Card title="Download"><div className="flex flex-col gap-2">
            <a href={`/files/returns/${id}?as=excel`} className={`${outline} justify-center`}>Excel working sheet</a>
            {p.kind === "sales" && open && (problems.some((q) => q.level === "error") ? <p className="text-sm text-muted">The portal file can be downloaded once the errors are corrected.</p> : <>
              <a href={`/files/returns/${id}?as=json`} className={`${outline} justify-center`}>File for the portal (JSON)</a>
              <p className="text-sm text-muted">On the portal: Returns, choose the period, GSTR-1, Prepare offline, Upload. Compare the totals there before you file. The file leaves out corrections of earlier returns (amendments): enter those on the portal.</p></>)}</div></Card>}
          {open && files_ && over && <Card title={f.return_type === "pmt06" ? "After paying" : "After filing on the portal"}><FileForm id={id} type={f.return_type} digest={p?.digest ?? ""} today={today} /></Card>}
          {(files.length > 0 || (f.status === "filed" && files_)) && <Card title="Acknowledgement"><ul className="mb-3 space-y-1">{files.map((a) => <li key={a.id}><a href={`/files/attachments/${a.id}`} target="_blank" className="break-all text-brand underline">{a.file_name}</a></li>)}</ul>{f.status === "filed" && files_ && <Acknowledgement id={id} />}</Card>}
          <div className="space-y-2">{open && editor && <PlanForm id={id} people={x.people} responsible={f.responsible_id ?? ""} due={f.due_date} normal={!f.due_note} note={f.due_note} />}
            {open && files_ && f.return_type !== "gstr1" && f.return_type !== "gstr3b" && <SkipReturn id={id} />}
            {!open && s.role === "founder" && <ReopenReturn id={id} />}</div>
        </aside>
      </div>
    </>
  );
}

const hrefOf = (e: Entry) => `/${{ invoice: "invoices", note: "notes", advance: "payments", bill: "bills" }[e.source]}/${e.id}`;
export async function ReturnDocuments({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Params }) {
  const s = await requireScreen("/returns");
  const id = await uuidOf(params), figure = String((await searchParams).figure ?? "");
  const x = await s.db(async (sql) => { const f = await loadFiling(sql, id); return f && { f, p: await prepare(sql, f) }; });
  const names: Record<string, string> = x?.p?.kind === "3b" ? LINES_3B : TABLES;
  if (!x?.p || !Object.hasOwn(names, figure)) notFound();
  const entries: Entry[] = x.p.data.entries.filter((e) => e.figure === figure);
  const typed = x.p.kind === "3b" ? x.p.data.lines.find((l) => l.key === figure)?.typed : null;
  return (
    <>
      <PageHead title={names[figure]} intro={label(x.f)} />
      <p className="mb-4"><Link href={`/returns/${id}`} className="text-brand underline">Back to the return</Link></p>
      <Card>{entries.length + (typed ? 1 : 0) === 0 ? <p className="text-muted">No documents.</p> : <Table name="Documents" heads={["Document", ...MONEY]}>
        {entries.map((e, i) => <Row key={i} head={<><Link href={hrefOf(e)} className="text-brand underline">{e.number}</Link><span className="block text-muted">{e.party}, {dmy(e.date)}</span></>} cells={money(e)} />)}
        {typed && <Row head="Typed in on the return" cells={money(typed)} />}
        <Row strong head="Total" cells={money(total([...entries, ...(typed ? [typed] : [])]))} /></Table>}</Card>
    </>
  );
}

// ----------------------------------------------------------- choosing a month
type Chosen = { gstins: Gstin[]; g: Gstin | null; month: string; start: string; end: string };
async function choose(s: Session, searchParams: Params): Promise<Chosen> {
  const q = await searchParams, today = todayInIndia(), gstins = await s.db(loadRegistrations);
  const month = typeof q.month === "string" && /^20\d\d-(0[1-9]|1[0-2])$/.test(q.month) && q.month <= today.slice(0, 7) ? q.month : addMonths(today, -1).slice(0, 7);
  return { gstins, g: gstins.find((x) => x.id === q.gstin) ?? gstins[0] ?? null, month, start: `${month}-01`, end: lastDay(`${month}-01`) };
}
/** A plain form, so it also works before the page's script has loaded. */
function Chooser({ c, action = "" }: { c: Chosen; action?: string }) {
  const today = todayInIndia(), months = Array.from({ length: 24 }, (_, i) => addMonths(today, -i));
  const box = "min-h-10 rounded-md border border-line bg-card px-3";
  return (
    <form action={action || undefined} className="mb-6 flex flex-wrap items-end gap-3">
      {c.gstins.length > 1 ? <label className="text-sm font-medium">GSTIN<select name="gstin" defaultValue={c.g!.id} className={`${box} mt-1 block`}>{c.gstins.map((g) => <option key={g.id} value={g.id}>{g.gstin}</option>)}</select></label> : <input type="hidden" name="gstin" value={c.g!.id} />}
      <label className="text-sm font-medium">Month<select name="month" key={c.month} defaultValue={c.month} className={`${box} mt-1 block`}>{months.map((m) => <option key={m} value={m.slice(0, 7)}>{monthLabel(m)}</option>)}</select></label>
      <button className={outline}>Show</button>
    </form>
  );
}

// ------------------------------------------------------------ GSTR-2B matching
const compare = (p: Pair) => { const b = p.bill, l = p.line; return <dl className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">{([["Your bill", b, b && `${b.number}, ${dmy(b.date)}`], ["GSTR-2B", l, l && `${l.number}, ${dmy(l.date)}`]] as const).map(([k, m, t]) => m && <div key={k}><dt className="text-muted">{k}</dt><dd className="tabular-nums">{t}<span className="block">Rs {formatINR(m.taxable)} and GST {formatINR(taxOf(m))}</span></dd></div>)}</dl>; };
export async function ReconcilePage({ searchParams }: { searchParams: Params }) {
  const s = await requireScreen("/reconcile");
  const c = await choose(s, searchParams), q = await searchParams, editor = canEdit(s.role, "returns");
  const show = (Object.hasOwn(RESULTS, String(q.show)) ? q.show : "") as Result | "";
  if (!c.g) return <><PageHead title="GSTR-2B matching" /><NoGstin /></>;
  const g = c.g;
  const x = await s.db(async (sql) => ({ m: await loadMatching(sql, g.id, c.end), company: (await sql`select coalesce(legal_name, '') as name from company`)[0].name as string,
    contacts: await sql`select distinct on (vendor_id) vendor_id, email, phone from contacts where vendor_id is not null and is_active order by vendor_id, (email <> '') desc, created_at`,
    imported: await sql`select file_name, generated_on, line_count from gstr2b_imports where gstin_id = ${g.id} and period = ${c.start} and is_current` }));
  const pairs = forMonth(x.m.pairs, c.start, c.end), by = (r: Result) => pairs.filter((p) => p.result === r);
  const pick = show || (["mismatch", "missing_in_2b", "missing_in_books", "matched"] as const).find((r) => by(r).length) || "matched";
  const list = by(pick), shown = list.slice(0, 200), here = `/reconcile?gstin=${g.id}&month=${c.month}`;
  const vendors = pick === "missing_in_2b" ? [...Map.groupBy(list, (p) => p.bill!.vendorId)] : [];
  const loose = pick === "missing_in_books" ? x.m.pairs.filter((p) => p.result === "missing_in_2b").map((p) => p.bill!) : [];
  const choices = (gstin: string) => Object.fromEntries(loose.filter((b) => b.vendorGstin === gstin).map((b: BookBill) => [b.id, `${b.number}, ${dmy(b.date)}, GST ${formatINR(taxOf(b))}`]));
  return (
    <>
      <PageHead title="GSTR-2B matching" intro="GSTR-2B is the government's list of what your vendors reported. Compare it with your bills before you claim credit." />
      <Chooser c={c} />
      <div className="space-y-6">
        {x.imported.length === 0 ? <Message tone="info">GSTR-2B for {monthLabel(c.start)} is not imported yet. The portal makes it on the 14th of the next month.</Message> : <p className="text-sm text-muted">Imported from {x.imported[0].file_name}, {x.imported[0].line_count} entries{x.imported[0].generated_on && `, made by the portal on ${dmy(x.imported[0].generated_on)}`}.</p>}
        {editor && <Card title="Import from the portal"><div className="grid gap-6 md:grid-cols-2"><ol className="list-decimal space-y-2 pl-5 text-sm"><li>Sign in to <a href={PORTAL} target="_blank" rel="noopener noreferrer" className="text-brand underline">the GST portal</a> and open Returns.</li><li>Choose the month and open GSTR-2B.</li><li>Press Download and choose Excel or JSON.</li><li>Choose the file here.</li></ol><Import2b gstinId={g.id} /></div></Card>}
        <section aria-label="Results"><Tabs name="Results" items={(Object.keys(RESULTS) as Result[]).map((r) => ({ href: `${here}&show=${r}`, text: `${RESULTS[r]} (${by(r).length})`, on: r === pick }))} />
          {pick === "missing_in_2b" && <p className="mb-3 max-w-prose text-sm text-muted">Bills you entered up to {monthLabel(c.end)} that no imported month shows. The vendor may not have filed, or used a wrong GSTIN or number.</p>}
          {pick === "missing_in_books" && <p className="mb-3 max-w-prose text-sm text-muted">The vendor reported these, but you have no such bill. Enter the bill, or ask the vendor if it is not yours.</p>}
          {vendors.length > 0 ? <ul className="space-y-4">{vendors.map(([v, l]) => { const bills = l.map((p) => p.bill!), k = x.contacts.find((y) => y.vendor_id === v); return <li key={v}><Card><p className="font-medium">{bills[0].vendor}</p>
              <ul className="mt-1 text-sm">{bills.map((b) => <li key={b.id} className="flex flex-wrap justify-between gap-x-4 py-1"><Link href={`/bills/${b.id}`} className="text-brand underline">{b.number}, {dmy(b.date)}</Link><span className="tabular-nums">GST Rs {formatINR(taxOf(b))}</span></li>)}</ul>
              <Fold title="Write to the vendor"><FollowUp key={bills.map((b) => b.id).join()} text={followUp({ vendor: bills[0].vendor, company: x.company, gstin: g.gstin, period: monthLabel(c.end), bills })} mail={k?.email ? mailLink(k.email, `Invoices missing in our GSTR-2B`, "") : null} whatsapp={whatsappLink(k?.phone ?? "", "")} /></Fold></Card></li>; })}</ul>
            : list.length === 0 ? <Card><p className="text-muted">None.</p></Card>
            : <ul className="divide-y divide-line rounded-lg border border-line bg-card">{shown.map((p, i) => <li key={i} className="p-4"><div className="flex flex-wrap justify-between gap-x-4"><p className="font-medium">{p.bill ? <Link href={`/bills/${p.bill.id}`} className="text-brand underline">{p.bill.vendor}</Link> : p.line!.supplierName || p.line!.supplierGstin}</p><span className="text-sm text-muted">{p.line && !["b2b", "cdnr"].includes(p.line.section) ? sectionName(p.line.section) : ""}</span></div>
                {compare(p)}
                {p.differences.length > 0 && <ul className={clsx("mt-2 text-sm", !p.decision && "text-danger")}>{p.differences.map((d) => <li key={d}>{d}</li>)}</ul>}
                {p.line && !p.line.creditAvailable && <p className="mt-2 text-sm text-danger">GSTR-2B says this credit is not available.{p.line.reason && ` ${p.line.reason}.`}</p>}
                {p.decision && <div className="mt-2 text-sm"><p>Accepted: {p.decision.note}</p>{editor && <UndoMatch id={p.decision.id} />}</div>}
                {editor && p.result === "mismatch" && <AcceptForm gstinId={g.id} lineId={p.line!.id} billId={p.bill!.id} />}
                {editor && p.result === "missing_in_books" && Object.keys(choices(p.line!.supplierGstin)).length > 0 && <LinkForm gstinId={g.id} lineId={p.line!.id} bills={choices(p.line!.supplierGstin)} />}</li>)}</ul>}
          {list.length > shown.length && !vendors.length && <p className="mt-2 text-sm text-muted">The first {shown.length} of {list.length} are shown. The Excel file has all of them.</p>}</section>
        <p><a href={`/files/reconcile?gstin=${g.id}&month=${c.month}`} className={outline}>Download as Excel</a></p>
      </div>
    </>
  );
}

// ------------------------------------------------------------------------ IMS
export async function ImsPage({ searchParams }: { searchParams: Params }) {
  const s = await requireScreen("/ims");
  const c = await choose(s, searchParams), editor = canEdit(s.role, "returns");
  if (!c.g) return <><PageHead title="IMS record" /><NoGstin /></>;
  const g = c.g, m = await s.db((sql) => loadMatching(sql, g.id, c.end));
  const pairs = m.pairs.filter((p) => p.line && p.line.period === c.start), keys = new Set(pairs.map((p) => lineKey(p.line!)));
  const books = new Map(m.bills.filter((b) => b.vendorGstin).map((b) => [billKey(b), b]));
  const others = [...m.ims.values()].filter((i) => !keys.has(i.line_key) && i.document_date <= c.end && !m.pairs.some((p) => p.line && lineKey(p.line) === i.line_key));
  const waiting = pairs.filter((p) => !m.ims.has(lineKey(p.line!))), ready = waiting.filter((p) => p.result === "matched").length;
  const Mark = ({ i }: { i?: ImsRow }) => i ? <p className={clsx("text-sm font-medium", i.action === "accepted" ? "text-ok" : i.action === "rejected" ? "text-danger" : "")}>{{ accepted: "Accepted", rejected: "Rejected", pending: "Kept pending" }[i.action]}{i.note && <span className="font-normal text-muted">: {i.note}</span>}</p> : <p className="text-sm text-muted">Nothing recorded</p>;
  return (
    <>
      <PageHead title="IMS record" intro="On the portal, the Invoice Management System lets you accept, reject or keep pending each document a vendor reports. Do that there, and keep a record here." />
      <div className="mb-6"><Message tone="info">An entry you leave untouched on the portal counts as accepted. This page changes nothing on the portal.</Message></div>
      <Chooser c={c} />
      <div className="space-y-6">
        <section aria-label="From GSTR-2B"><h2 className="mb-2 font-semibold">In GSTR-2B for {monthLabel(c.start)}{pairs.length > 0 && `: ${waiting.length} of ${pairs.length} not recorded`}</h2>
          {editor && ready > 0 && <div className="mb-3"><AcceptAll gstinId={g.id} period={c.start} count={ready} /></div>}
          {pairs.length === 0 ? <Card><p className="text-muted">Import GSTR-2B for this month under <Link href={`/reconcile?gstin=${g.id}&month=${c.month}`} className="text-brand underline">GSTR-2B matching</Link> to see its entries here.</p></Card>
            : <ul className="divide-y divide-line rounded-lg border border-line bg-card">{pairs.slice(0, 300).map((p) => { const l = p.line!, i = m.ims.get(lineKey(l)); return <li key={l.id} className="p-4"><div className="flex flex-wrap justify-between gap-x-4"><p className="font-medium">{l.supplierName || l.supplierGstin}</p><p className="text-sm tabular-nums">GST Rs {formatINR(taxOf(l))}</p></div>
              <p className="text-sm text-muted">{l.kind === "credit_note" ? "Credit note" : l.kind === "debit_note" ? "Debit note" : "Invoice"} {l.number}, {dmy(l.date)}. {RESULTS[p.result]}.</p><Mark i={i} />{editor && <ImsForm key={i?.action ?? ""} lineId={l.id} now={i?.action} />}</li>; })}</ul>}
          {pairs.length > 300 && <p className="mt-2 text-sm text-muted">The first 300 are shown.</p>}</section>
        <section aria-label="Others"><h2 className="mb-2 font-semibold">Recorded, but not in any GSTR-2B</h2>
          {others.length === 0 ? <Card><p className="text-muted">None.</p></Card> : <ul className="divide-y divide-line rounded-lg border border-line bg-card">{others.slice(0, 100).map((i) => <li key={i.id} className="p-4"><div className="flex flex-wrap justify-between gap-x-4"><p className="font-medium">{books.has(i.line_key) ? <Link href={`/bills/${books.get(i.line_key)!.id}`} className="text-brand underline">{i.supplier_name}</Link> : i.supplier_name}</p><p className="text-sm tabular-nums">GST Rs {formatINR(i.tax)}</p></div><p className="text-sm text-muted">{i.number}, {dmy(i.document_date)}</p><Mark i={i} /></li>)}</ul>}
          {editor && <div className="mt-3"><ImsTyped gstinId={g.id} today={todayInIndia()} /></div>}</section>
      </div>
    </>
  );
}

// -------------------------------------------------------------------- CA pack
export async function CaPackPage({ searchParams }: { searchParams: Params }) {
  const s = await requireScreen("/ca-pack");
  const c = await choose(s, searchParams);
  if (!c.g) return <><PageHead title="CA pack" /><NoGstin /></>;
  const q = `gstin=${c.g.id}&month=${c.month}`;
  return (
    <>
      <PageHead title="CA pack" intro="Everything your CA needs for one month, in one ZIP file." />
      <Chooser c={c} />
      <div className="grid items-start gap-6 md:grid-cols-2">
        <Card title={`Whole pack for ${monthLabel(c.start)}`}><ul className="mb-4 list-disc space-y-1 pl-5 text-sm"><li>Sales and purchase registers, and the HSN summary</li><li>GSTR-1 and GSTR-3B working sheets, and GSTR-2B matching</li><li>PDFs of your invoices, notes, challans and receipt vouchers</li><li>The vendors&apos; bills you uploaded, and acknowledgements</li><li>The Tally files</li></ul>
          <a href={`/files/ca-pack?${q}`} className={`${buttonLink} bg-brand text-white hover:bg-brand-dark`}>Download CA pack</a><p className="mt-3 text-sm text-muted">A busy month can take a minute or two. The founder gets an alert each time, because it holds all your business data.</p></Card>
        <Card title="Only the Tally files"><p className="mb-4 text-sm">Two files: names first, then the entries. Ask your CA to try them in a copy of your Tally company before the real one.</p><a href={`/files/tally?${q}`} className={outline}>Download Tally files</a></Card>
      </div>
    </>
  );
}
