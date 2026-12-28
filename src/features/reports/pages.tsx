import { clsx } from "clsx";
import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonLink, Card, PageHead } from "@/components/ui/page";
import { Field } from "@/components/ui/field";
import { periodChoices } from "@/lib/reports/period";
import { filtersOf, reportFor, REPORTS, type Column, type ReportName } from "@/lib/reports/types";
import { D, formatINR } from "@/lib/tax/money";
import { contextFrom, contextQuery, type Query } from "@/server/reports/context";
import { LATE, loadReport, type Ctx } from "@/server/reports/load";
import { requireScreen } from "@/server/session";

const SHOWN = 500;
const outline = `${buttonLink} border border-line bg-card hover:border-brand`;
const dmy = (iso: string) => iso.split("-").reverse().join("-");
export const showCell = (c: Column, v: string) => (v === "" ? "" : c.kind === "date" ? dmy(v) : c.kind === "money" ? formatINR(v) : c.kind === "qty" ? new D(v).toFixed() : v);

export async function ReportList() {
  const s = await requireScreen("/reports");
  const mine = (Object.keys(REPORTS) as ReportName[]).filter((n) => reportFor(n, s.role));
  return (
    <>
      <PageHead title="Reports" intro="Every report can be downloaded as Excel or PDF." />
      <div className="space-y-6">{[...Map.groupBy(mine, (n) => REPORTS[n].group)].map(([g, names]) => (
        <section key={g}><h2 className="mb-2 font-semibold">{g}</h2><ul className="grid gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-2">
          {names.map((n) => <li key={n} className="bg-card"><Link href={`/reports/${n}`} className="block h-full px-4 py-3 hover:bg-paper"><span className="font-medium">{REPORTS[n].title}</span><span className="block text-sm text-muted">{REPORTS[n].intro}</span></Link></li>)}
        </ul></section>))}</div>
    </>
  );
}

/** Period and GSTIN as a plain form, so every view is a link that can be saved or shared. */
export function PeriodField({ c, label = "Period" }: { c: Ctx; label?: string }) {
  const groups = periodChoices(c.today), known = groups.some((g) => g.items.some((i) => i.key === c.span.key));
  return <Field label={label} name="period" defaultValue={c.span.key}>
    {!known && <option value={c.span.key}>{c.span.label}</option>}{groups.map((g) => <optgroup key={g.group} label={g.group}>{g.items.map((i) => <option key={i.key} value={i.key}>{i.label}</option>)}</optgroup>)}</Field>;
}
export const GstinField = ({ c }: { c: Ctx }) => (c.gstins.length > 1 ? <Field label="GSTIN" name="gstin" defaultValue={c.gstin?.id ?? ""}><option value="">All</option>{c.gstins.map((g) => <option key={g.id} value={g.id}>{g.gstin}</option>)}</Field> : null);

export async function ReportPage({ params, searchParams }: { params: Promise<{ name: string }>; searchParams: Promise<Query> }) {
  const s = await requireScreen("/reports"), name = reportFor((await params).name, s.role);
  if (!name) notFound();
  const q = await searchParams, filters = filtersOf(name), side = filters.includes("customer") ? "customers" : filters.includes("vendor") ? "vendors" : null;
  const { c, r, parties } = await s.db(async (sql) => {
    const c = await contextFrom(sql, q, name);
    return { c, r: await loadReport(sql, name, c), parties: side ? [...(await sql<{ id: string; name: string }[]>`select id, name from ${sql(side)} order by lower(name)`)] : [] };
  });
  const dates = filters.includes("period") || filters.includes("asAt"), statement = name.endsWith("statement"), ready = !statement || !!c.party, file = (f: string) => `/files/reports/${name}?${contextQuery(c, { format: f })}`;
  const num = (x: Column) => x.kind === "money" || x.kind === "qty";
  return (
    <>
      <PageHead title={r.title} intro={REPORTS[name].intro} />
      {filters.length > 0 && <form className="mb-4 grid items-end gap-3 sm:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]" aria-label="Choose">
        {side && <Field label={side === "customers" ? "Customer" : "Vendor"} name="party" defaultValue={c.party?.id ?? ""}><option value="">{statement ? "Choose" : "All"}</option>{parties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Field>}
        {filters.includes("late") && <Field label="How late" name="late" defaultValue={c.late}><option value="">All</option>{Object.entries(LATE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Field>}
        {dates && <PeriodField c={c} label={filters.includes("asAt") ? "At the end of" : "Period"} />}
        {filters.includes("gstin") && <GstinField c={c} />}
        <button className={`${outline} justify-center`}>Show</button>
      </form>}
      {dates && !filters.includes("asAt") && <details className="mb-4 text-sm"><summary className="cursor-pointer text-brand underline underline-offset-2">Choose exact dates</summary>
        <form className="mt-3 flex flex-wrap items-end gap-3" aria-label="Exact dates">{[["party", c.party?.id], ["gstin", c.gstin?.id]].map(([k, v]) => v && <input key={k} type="hidden" name={k} value={v} />)}
          <Field label="From" type="date" name="from" defaultValue={c.span.from} required /><Field label="To" type="date" name="to" defaultValue={c.span.to} required /><button className={outline}>Show</button></form></details>}
      <Card>
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3"><p className="font-medium" data-testid="about">{r.about}</p>
          {ready && <div className="flex gap-2"><a href={file("xlsx")} className={outline}>Excel</a><a href={file("pdf")} target="_blank" rel="noopener" className={outline}>PDF</a></div>}</div>
        {r.rows.length === 0 ? <p className="text-muted">{r.empty}</p> : <div className="-mx-4 overflow-x-auto px-4 md:-mx-5 md:px-5" tabIndex={0} role="region" aria-label={r.title}>
          <table className={clsx("w-full text-sm tabular-nums", r.columns.length > 9 ? "min-w-[56rem] text-[13px]" : r.columns.length > 6 ? "min-w-[52rem]" : r.columns.length > 4 ? "min-w-[36rem]" : "min-w-[20rem]")} data-testid="report">
            <thead><tr className="border-b border-line">{r.columns.map((x) => <th key={x.label} scope="col" className={clsx("py-2 pr-3 align-bottom font-medium last:pr-0", num(x) ? "text-right" : "text-left")}>{x.label}</th>)}</tr></thead>
            <tbody>{r.rows.slice(0, SHOWN).map((row, n) => <tr key={n} className="border-b border-line last:border-0">{r.columns.map((x, i) => {
              const v = showCell(x, row.cells[i]), link = row.href && i === (r.columns[0].kind === "date" ? r.columns.findIndex((y) => y.kind === "text") : 0);
              return <td key={i} className={clsx("py-2 pr-3 align-top last:pr-0", num(x) ? "text-right whitespace-nowrap" : x.kind === "date" ? "whitespace-nowrap" : "break-words")}>{link ? <Link href={row.href!} className="text-brand underline">{v || "Open"}</Link> : v}</td>;
            })}</tr>)}</tbody>
            {r.totals && <tfoot><tr className="border-t-2 border-line font-semibold" data-testid="totals">{r.columns.map((x, i) => <td key={i} className={clsx("py-2 pr-3 last:pr-0", num(x) && "text-right whitespace-nowrap")}>{num(x) ? showCell(x, r.totals![i]) : r.totals![i]}</td>)}</tr></tfoot>}
          </table></div>}
        {r.rows.length > SHOWN && <p className="mt-3 text-sm text-muted">Showing the first {SHOWN} of {r.rows.length} lines. The total covers all of them, and so do the downloads.</p>}
        {r.notes.map((n) => <p key={n} className="mt-3 max-w-prose text-sm text-muted">{n}</p>)}
      </Card>
    </>
  );
}
