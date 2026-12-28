import { D, sum, type Dec } from "../tax/money";

const DAY = 86_400_000;
const at = (d: string) => Date.parse(`${d}T00:00:00Z`);
export const daysBetween = (from: string, to: string) => Math.round((at(to) - at(from)) / DAY);

export const BUCKETS = ["Not due yet", "1-30 days late", "31-60", "61-90", "Over 90"] as const;
/** Position in BUCKETS. A bill due today is not late. */
export function bucketOf(due: string, today: string): number {
  const late = daysBetween(due, today);
  return late <= 0 ? 0 : late <= 30 ? 1 : late <= 60 ? 2 : late <= 90 ? 3 : 4;
}
export type Owed = { vendorId: string; vendor: string; due: string; balance: string };
export type AgeRow = { vendorId: string; vendor: string; buckets: Dec[]; total: Dec };
export function ageing(bills: Owed[], today: string): { rows: AgeRow[]; totals: Dec[]; total: Dec } {
  const rows = new Map<string, AgeRow>();
  for (const b of bills) {
    const r = rows.get(b.vendorId) ?? { vendorId: b.vendorId, vendor: b.vendor, buckets: BUCKETS.map(() => new D(0)), total: new D(0) };
    const i = bucketOf(b.due, today);
    r.buckets[i] = r.buckets[i].plus(b.balance);
    r.total = r.total.plus(b.balance);
    rows.set(b.vendorId, r);
  }
  const list = [...rows.values()].sort((a, b) => b.total.cmp(a.total));
  return { rows: list, totals: BUCKETS.map((_, i) => sum(list.map((r) => r.buckets[i]))), total: sum(list.map((r) => r.total)) };
}
/** Warn a week before a legal date, and after it. */
export function legalNotice(date: string | null, today: string): { late: boolean; text: string } | null {
  if (!date) return null;
  const left = daysBetween(today, date);
  if (left > 7) return null;
  return left < 0 ? { late: true, text: `${-left} day${left === -1 ? "" : "s"} past the legal limit` } : { late: false, text: left === 0 ? "Legal limit is today" : `${left} day${left === 1 ? "" : "s"} left by law` };
}
