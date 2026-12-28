import Link from "next/link";
import { monthLabel } from "@/lib/gst/types";
import { D, formatINR } from "@/lib/tax/money";
import type { Month } from "@/server/reports/load";

/** 4,20,000 becomes "4.2 lakh". Only for labels; the exact figure is always one click or hover away. */
export function shortINR(v: string): string {
  const d = new D(v), a = d.abs(), [n, unit] = a.gte("1e7") ? [d.div("1e7"), " crore"] : a.gte("1e5") ? [d.div("1e5"), " lakh"] : [d, ""];
  return unit ? `${n.toDecimalPlaces(2).toFixed()}${unit}` : formatINR(n.toDecimalPlaces(0).toFixed(2)).replace(/\.00$/, "");
}
/** The next round figure above the tallest bar: 1, 2 or 5 followed by zeros. */
function ceiling(v: InstanceType<typeof D>) {
  if (v.lte(0)) return new D(1);
  const p = new D(10).pow(v.log(10).floor());
  return [1, 2, 5, 10].map((n) => p.times(n)).find((x) => x.gte(v))!;
}
/** Two bars for each month, drawn on the server. Hover or focus shows the exact amount. */
export function CollectedChart({ months, gstin }: { months: Month[]; gstin: string }) {
  const top = ceiling(months.reduce((a, m) => D.max(a, m.invoiced, m.collected), new D(0)));
  const height = (v: string) => D.max(new D(v).div(top).times(100), 0).toDecimalPlaces(2).toNumber();
  const bar = (v: string, x: string, fill: string, label: string) => height(v) > 0 && <g className="hover:opacity-80"><title>{label}</title><rect x={x} width="26%" y="0" height="100%" className="fill-transparent" /><rect x={x} width="26%" y={`${100 - height(v)}%`} height={`${height(v) + 5}%`} rx="4" className={fill} /></g>;
  return (
    <figure>
      <figcaption className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
        <span className="flex items-center gap-2"><svg className="size-3" aria-hidden><rect width="100%" height="100%" rx="2" className="fill-invoiced" /></svg>Invoiced, with GST</span>
        <span className="flex items-center gap-2"><svg className="size-3" aria-hidden><rect width="100%" height="100%" rx="2" className="fill-collected" /></svg>Collected</span>
      </figcaption>
      <p className="mb-1 text-xs text-muted">Rs {shortINR(top.toFixed(2))}</p>
      <ul className="flex border-t border-line">{months.map((m) => { const name = monthLabel(m.month); return (
        <li key={m.month} className="min-w-0 flex-1"><Link href={`/reports/collected?period=m${m.month.slice(0, 7)}${gstin}`} aria-label={`${name}: invoiced Rs ${formatINR(m.invoiced)}, collected Rs ${formatINR(m.collected)}`} className="block hover:bg-paper">
          <svg className="block h-40 w-full border-b border-muted" aria-hidden><line x1="0" x2="100%" y1="50%" y2="50%" className="stroke-line" />{bar(m.invoiced, "22%", "fill-invoiced", `${name}, invoiced: Rs ${formatINR(m.invoiced)}`)}{bar(m.collected, "52%", "fill-collected", `${name}, collected: Rs ${formatINR(m.collected)}`)}</svg>
          <span className="block py-1 text-center text-xs text-muted">{name.slice(0, 3)}<span className="block">{m.month.slice(2, 4)}</span></span></Link></li>); })}</ul>
      <details className="mt-2 text-sm"><summary className="cursor-pointer text-brand underline underline-offset-2">Show as a table</summary>
        <table className="mt-2 w-full tabular-nums"><thead><tr className="border-b border-line text-right"><th scope="col" className="py-1 text-left font-medium">Month</th><th scope="col" className="font-medium">Invoiced</th><th scope="col" className="font-medium">Collected</th></tr></thead>
          <tbody>{months.map((m) => <tr key={m.month} className="text-right"><th scope="row" className="py-1 text-left font-normal">{monthLabel(m.month)}</th><td>{formatINR(m.invoiced)}</td><td>{formatINR(m.collected)}</td></tr>)}</tbody></table></details>
    </figure>
  );
}
