import { clsx } from "clsx";
import Link from "next/link";
import { Message } from "@/components/ui/message";
import { Card, PageHead } from "@/components/ui/page";
import { loadComparison } from "@/server/gst/compare";
import { HEADS, monthLabel, periodLabel } from "@/lib/gst/types";
import { formatINR } from "@/lib/tax/money";
import { requireScreen } from "@/server/session";
import { FiledTotals } from "../controls";

export const metadata = { title: "Compare with filed returns" };
const NAMES = { taxable: "Before tax", igst: "IGST", cgst: "CGST", sgst: "SGST" } as const;
export default async function Compare() {
  const s = await requireScreen("/import"), rows = (await s.db(loadComparison)).filter((r) => r.over);
  const asked = rows.filter((r) => r.status === "open" || r.filed), wrong = asked.filter((r) => r.differs), open = asked.filter((r) => !r.filed);
  return (
    <>
      <PageHead title="Compare with filed returns" intro="For each GSTR-1 you filed before using this app, type the totals from the portal. Start using the app for real only when every period agrees." />
      <div className="mb-6 space-y-3">
        <Message tone="info">On the GST portal: Services, Returns, View filed returns, choose the period, then GSTR-1, View. Use the total before tax and the three taxes, after credit notes.</Message>
        {asked.length > 0 && (wrong.length ? <Message tone="error">{wrong.length} {wrong.length === 1 ? "period does" : "periods do"} not agree. Look for a missing invoice, a wrong date or a wrong tax rate in your file.</Message>
          : open.length ? <Message tone="info">{open.length} {open.length === 1 ? "period is" : "periods are"} still to compare.</Message> : <Message tone="ok">Every finished period agrees with what you filed.</Message>)}
      </div>
      {rows.length === 0 ? <Card><p className="text-muted">No finished period is tracked yet. In <Link href="/settings" className="text-brand underline">Company settings</Link>, open your GSTIN and set the first month to track to April, or to the first month you imported.</p></Card> : <div className="space-y-4">
        {rows.map((r) => (
          <Card key={r.gstinId + r.start} title={`${periodLabel(r.start, r.end)}${r.many ? `, ${r.gstin}` : ""}`}>
            <p className={clsx("mb-2 font-medium", r.differs ? "text-danger" : r.filed ? "text-ok" : "text-muted")} data-testid={`agree-${r.start.slice(0, 7)}`}>{!r.filed ? (r.status === "filed" ? "Marked as filed" : "Not compared yet") : r.differs ? "Does not agree" : "Agrees"}</p>
            <table className="w-full max-w-2xl text-right text-sm tabular-nums"><thead><tr className="text-muted"><th className="text-left font-normal">Rs</th>{HEADS.map((h) => <th key={h} className="font-normal">{NAMES[h]}</th>)}</tr></thead>
              <tbody><tr><th scope="row" className="text-left font-normal">This app, {r.count} {r.count === 1 ? "document" : "documents"}</th>{HEADS.map((h) => <td key={h}>{formatINR(r.app[h])}</td>)}</tr>
                {r.filed && <><tr><th scope="row" className="text-left font-normal">Filed</th>{HEADS.map((h) => <td key={h}>{formatINR(r.filed![h])}</td>)}</tr>
                  {r.differs && <tr className="font-semibold text-danger"><th scope="row" className="text-left">Difference</th>{HEADS.map((h) => <td key={h}>{formatINR(r.gap[h])}</td>)}</tr>}</>}</tbody></table>
            {r.status === "open" && <FiledTotals gstinId={r.gstinId} start={r.start} end={r.end} value={r.filed} />}
            {r.filed && !r.differs && r.status === "open" && <p className="mt-3 text-sm">Next: <Link href={`/returns/${r.id}`} className="text-brand underline">mark GSTR-1 of {monthLabel(r.start)} as filed</Link>, with the number from the portal. That locks the period.</p>}
            {r.status === "filed" && <p className="mt-3 text-sm text-muted">The period is locked.</p>}
          </Card>))}
      </div>}
    </>
  );
}
