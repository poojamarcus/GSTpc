import { clsx } from "clsx";
import Link from "next/link";
import type { ReactNode } from "react";
import { buttonLink, Card } from "@/components/ui/page";
import { daysBetween } from "@/lib/purchases/ageing";
import type { ReportRow } from "@/lib/reports/types";
import { financialYear } from "@/lib/tax/dates";
import { D, formatINR, toAmount } from "@/lib/tax/money";
import type { Compared, loadDashboard, Owed } from "@/server/reports/dashboard";
import type { Ctx } from "@/server/reports/load";
import { CollectedChart } from "./chart";
import { GstinField, PeriodField } from "./pages";

type Data = Awaited<ReturnType<typeof loadDashboard>>;
const Money = ({ v, href, big, testid }: { v: string; href: string; big?: boolean; testid?: string }) => <Link href={href} data-testid={testid} className={clsx("tabular-nums underline-offset-4 hover:underline", big ? "text-2xl font-semibold text-ink" : "text-brand underline")}>Rs {formatINR(v)}</Link>;
/** "12% more than 01-11-2026 to 28-11-2026". The earlier amount opens its own register. */
function Change({ c, g }: { c: Compared; g: string }) {
  const now = new D(c.amount), then = new D(c.earlier), share = then.gt(0) ? now.minus(then).div(then).times(100).toDecimalPlaces(0) : null;
  return <p className="mt-1 text-sm text-muted">{share && !share.isZero() && <span className={share.gt(0) ? "text-ok" : "text-danger"}>{share.abs().toFixed()}% {share.gt(0) ? "more" : "less"} than </span>}{share?.isZero() && "Same as "}<Money v={c.earlier} href={`/reports/sales?period=${c.then.key}${g && `&${g}`}`} /> in {c.then.label}</p>;
}
const Figure = ({ title, children }: { title: string; children: ReactNode }) => <Card className="min-w-0"><h2 className="mb-1 text-sm font-medium text-muted">{title}</h2>{children}</Card>;
const AGES = ["Not due", "1-30 days", "31-60 days", "61-90 days", "Over 90 days"];
/** One line of figures by age. Together they equal the unpaid documents. */
function Ages({ o, base, g }: { o: Owed; base: string; g: string }) {
  return <dl className="mt-3 space-y-1 text-sm">{o.buckets.map((v, i) => <div key={i} className="flex justify-between gap-3"><dt className={clsx("text-muted", i > 0 && !new D(v).isZero() && "text-danger")}>{AGES[i]}</dt><dd>{new D(v).isZero() ? <span className="text-muted">0.00</span> : <Money v={v} href={`/reports/${base}?late=${i}${g && `&${g}`}`} />}</dd></div>)}</dl>;
}
const Other = ({ v, href, text }: { v: string; href: string; text: string }) => new D(v).isZero() ? null : <p className="mt-2 border-t border-line pt-2 text-sm text-muted">{text} <Money v={v} href={href} /></p>;
function Top({ title, rows, side, all, empty }: { title: string; rows: ReportRow[]; side: number; all: string; empty: string }) {
  return <Card className="min-w-0"><div className="mb-3 flex items-baseline justify-between gap-3"><h2 className="font-semibold">{title}</h2><Link href={all} className="text-sm text-brand underline">See all</Link></div>
    {rows.length === 0 ? <p className="text-sm text-muted">{empty}</p> : <ol className="space-y-2 text-sm">{rows.map((r) => <li key={r.href} className="flex justify-between gap-3"><Link href={r.href!} className="min-w-0 break-words text-brand underline">{r.cells[0]}</Link><span className={clsx("tabular-nums whitespace-nowrap", new D(r.cells[side]).isNegative() && "text-danger")}>{formatINR(r.cells[side])}</span></li>)}</ol>}</Card>;
}

export function Dashboard({ c, d }: { c: Ctx; d: Data }) {
  const g = d.g && `&${d.g}`, tax = d.gst && new D(d.gst.output).minus(d.gst.credit), dmy = (s: string) => s.split("-").reverse().join("-");
  return (
    <div className="space-y-6">
      {d.sales && <form className="flex flex-wrap items-end gap-3" aria-label="Period"><div className="w-full sm:w-52"><PeriodField c={c} /></div><div className="w-full empty:hidden sm:w-52"><GstinField c={c} /></div><button className={`${buttonLink} border border-line bg-card hover:border-brand`}>Show</button></form>}
      {d.sales && <div className="grid gap-4 sm:grid-cols-2">
        <Figure title={`Sales before GST, ${c.span.label}`}><Money big v={d.sales.amount} href={`/reports/sales?${d.q}`} testid="sales" /><Change c={d.sales} g={d.g} />
          {d.year && <div className="mt-3 border-t border-line pt-3"><p className="text-sm text-muted">Financial year {financialYear(d.year.span.from)}</p><p className="text-lg font-semibold"><Link href={`/reports/sales?period=y${d.year.span.from.slice(0, 4)}${g}`} data-testid="year" className="tabular-nums underline-offset-4 hover:underline">Rs {formatINR(d.year.amount)}</Link></p><Change c={d.year} g={d.g} /></div>}</Figure>
        {d.receivable && <Figure title="Customers owe us, today"><Money big v={d.receivable.total} href={`/reports/receivables?${d.g}`} testid="receivable" /><Ages o={d.receivable} base="open-invoices" g={d.g} /><Other v={d.receivable.other} href={`/reports/receivables?${d.g}`} text="Also counted: balances from before the app, less money not yet used on an invoice," /></Figure>}
        {d.payable && <Figure title="We owe vendors, today"><Money big v={d.payable.total} href={`/reports/payables?${d.g}`} testid="payable" />
          <p className="mt-1 text-sm">Due in the next 7 days: <Money v={d.payable.week} href={`/reports/open-bills?late=week${g}`} testid="week" /></p><Ages o={d.payable} base="open-bills" g={d.g} /><Other v={d.payable.other} href={`/reports/payables?${d.g}`} text="Also counted: balances from before the app, less money not yet used on a bill," /></Figure>}
        {tax && d.gst && d.risk && <Figure title={`${tax.isNegative() ? "Estimated GST credit left over" : "Estimated GST to pay"}, ${c.span.label}`}><Money big v={toAmount(tax.abs())} href={`/reports/gst?${d.q}`} testid="gst" />
          <p className="mt-1 text-sm text-muted">Tax Rs {formatINR(d.gst.output)} less credit Rs {formatINR(d.gst.credit)}{c.gstins.length > 1 && !c.gstin && ". Each GSTIN pays its own tax, so choose one to see its figure."}</p>
          <div className="mt-3 border-t border-line pt-3"><p className="text-sm text-muted">Input credit at risk in GSTR-2B</p><p className={clsx("text-lg font-semibold", d.risk.count > 0 && "text-danger")}><Link href={`/reports/credit-risk?${d.g}`} data-testid="risk" className="tabular-nums underline-offset-4 hover:underline">Rs {formatINR(d.risk.total)}</Link></p>
            <p className="text-sm text-muted">{d.risk.uncheckedCount > 0 ? <>Not checked yet: Rs {formatINR(d.risk.unchecked)}. <Link href="/reconcile" className="text-brand underline">Import GSTR-2B</Link></> : "Compared with every imported GSTR-2B."}</p></div></Figure>}
      </div>}
      <div className={clsx("grid gap-4", d.filings && "sm:grid-cols-2")}>
        <Card title="Needs attention" className="min-w-0">{d.attention.length === 0 ? <p className="text-ok">Nothing right now.</p> : <ul className="space-y-1">{d.attention.map((a) => <li key={a.href}><Link href={a.href} className="flex gap-3 rounded-md py-1.5 hover:bg-paper"><span className={clsx("min-w-6 font-semibold tabular-nums", a.urgent && "text-danger")}>{a.count}</span><span className="text-brand underline">{a.text}</span></Link></li>)}</ul>}</Card>
        {d.filings && <Card title="GST filings" className="min-w-0">{d.filings.length === 0 ? <p className="text-muted">None listed. <Link href="/settings" className="text-brand underline">Add your GSTIN</Link> to see due dates.</p> : <ul className="space-y-2">{d.filings.map((f) => { const left = -daysBetween(f.due, c.today); return (
          <li key={f.id} className="flex justify-between gap-3"><span><Link href={`/returns/${f.id}`} className="text-brand underline">{f.name}, {f.period}</Link>{c.gstins.length > 1 && <span className="block text-sm text-muted">{f.gstin}</span>}</span><span className={clsx("text-right text-sm whitespace-nowrap", left < 0 ? "font-semibold text-danger" : "text-muted")}>{left < 0 ? `Late by ${-left} ${left === -1 ? "day" : "days"}` : `Due ${dmy(f.due)}`}</span></li>); })}</ul>}</Card>}
      </div>
      {d.chart && <Card className="min-w-0"><div className="mb-3 flex items-baseline justify-between gap-3"><h2 className="font-semibold">Invoiced and collected</h2><Link href={`/reports/collected?from=${d.chart.from}&to=${d.chart.to}${g}`} className="text-sm text-brand underline">See all</Link></div><CollectedChart months={d.chart.months} gstin={g} /></Card>}
      {d.sales && <div className={clsx("grid gap-4 sm:grid-cols-2", canSeeProjects(d) && "lg:grid-cols-3")}>
        <Top title="Top customers" rows={d.customers} side={2} all={`/reports/customers?${d.q}`} empty={`No sales in ${c.span.label}.`} /><Top title="Top items" rows={d.items} side={4} all={`/reports/items?${d.q}`} empty={`No sales in ${c.span.label}.`} />
        {canSeeProjects(d) && <Top title="Project profit" rows={d.projects} side={7} all="/reports/projects" empty="No open projects." />}</div>}
    </div>
  );
}
const canSeeProjects = (d: Data) => d.payable !== null;
