import { addMonths, dmy, lastDay, monthLabel } from "../gst/types";
import { financialYear } from "../tax/dates";

/** A stretch of days. `key` is what a link carries: m2026-12, q2026-10, y2026, or two dates. */
export type Span = { from: string; to: string; label: string; key: string };
const DAY = 86_400_000;
const at = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => iso(at(d) + n * DAY);
const real = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(at(d)) && iso(at(d)) === d;
const quarterStart = (d: string) => addMonths(`${d.slice(0, 7)}-01`, -((Number(d.slice(5, 7)) + 2) % 3));
export const yearStart = (d: string) => `${financialYear(d).slice(0, 4)}-04-01`;

export const monthSpan = (d: string): Span => ({ from: `${d.slice(0, 7)}-01`, to: lastDay(d), label: monthLabel(d), key: `m${d.slice(0, 7)}` });
/** GST quarters: April to June, July to September, October to December, January to March. */
export const quarterSpan = (d: string): Span => { const from = quarterStart(d), end = addMonths(from, 2); return { from, to: lastDay(end), label: `${monthLabel(from).split(" ")[0]} to ${monthLabel(end)}`, key: `q${from.slice(0, 7)}` }; };
export const yearSpan = (d: string): Span => { const from = yearStart(d); return { from, to: lastDay(addMonths(from, 11)), label: `Year ${financialYear(d)}`, key: `y${from.slice(0, 4)}` }; };
export const daysSpan = (from: string, to: string): Span => ({ from, to, label: `${dmy(from)} to ${dmy(to)}`, key: `${from}_${to}` });

/** Anything unreadable becomes this month. */
export function spanFrom(key: string | undefined, today: string): Span {
  const k = key ?? "";
  if (/^m\d{4}-\d{2}$/.test(k) && real(`${k.slice(1)}-01`)) return monthSpan(`${k.slice(1)}-01`);
  if (/^q\d{4}-\d{2}$/.test(k) && real(`${k.slice(1)}-01`)) return quarterSpan(`${k.slice(1)}-01`);
  if (/^y\d{4}$/.test(k)) return yearSpan(`${k.slice(1)}-04-01`);
  const [a, b] = k.split("_");
  if (b && real(a) && real(b) && a <= b) return daysSpan(a, b);
  return monthSpan(today);
}
/** Moves by whole months; the last day of a month stays the last day, and 31 becomes 30 where needed. */
export function shift(d: string, months: number): string {
  const first = addMonths(`${d.slice(0, 7)}-01`, months), last = lastDay(first), day = `${first.slice(0, 8)}${d.slice(8)}`;
  return d === lastDay(d) || day > last ? last : day;
}
/** The period before, cut to the same number of days while the current one is still running, so the comparison is fair. */
export function before(s: Span, today: string): { now: Span; then: Span } {
  const running = today >= s.from && today < s.to, now = running ? { ...daysSpan(s.from, today), key: s.key } : s;
  const back = s.key[0] === "m" ? 1 : s.key[0] === "q" ? 3 : s.key[0] === "y" ? 12 : 0;
  if (!back) { const days = Math.round((at(s.to) - at(s.from)) / DAY) + 1; return { now, then: daysSpan(addDays(s.from, -days), addDays(now.to, -days)) }; }
  const then = daysSpan(addMonths(s.from, -back), shift(now.to, -back));
  if (running) return { now, then };
  return { now, then: s.key[0] === "m" ? monthSpan(then.from) : s.key[0] === "q" ? quarterSpan(then.from) : yearSpan(then.from) };
}
/** What the chooser offers: months of this and last year, their quarters, and three years. */
export function periodChoices(today: string): { group: string; items: Span[] }[] {
  const months = Array.from({ length: 18 }, (_, i) => monthSpan(addMonths(today, -i))), quarters = Array.from({ length: 6 }, (_, i) => quarterSpan(addMonths(quarterStart(today), -3 * i)));
  return [{ group: "Month", items: months }, { group: "Quarter", items: quarters }, { group: "Financial year", items: [0, 1, 2].map((i) => yearSpan(addMonths(yearStart(today), -12 * i))) }];
}
export const monthsIn = (s: Pick<Span, "from" | "to">) => { const out: string[] = []; for (let m = `${s.from.slice(0, 7)}-01`; m <= s.to && out.length < 60; m = addMonths(m, 1)) out.push(m); return out; };
