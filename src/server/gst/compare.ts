import "server-only";
import { HEADS, type Money } from "@/lib/gst/types";
import { todayInIndia } from "@/lib/tax/dates";
import { D, toAmount } from "@/lib/tax/money";
import type { Sql } from "../db";
import { loadGstr1 } from "./load";

export type Compared = { id: string; gstinId: string; gstin: string; many: boolean; start: string; end: string; status: string; over: boolean; count: number; app: Money; filed: Money | null; gap: Money; differs: boolean };
/** Each GSTR-1 of the app beside the totals the person copied from the portal. */
export async function loadComparison(sql: Sql): Promise<Compared[]> {
  await sql`select app.ensure_filings()`;
  const today = todayInIndia(), out: Compared[] = [];
  const rows = await sql`select f.id, f.gstin_id, f.period_start, f.period_end, f.status, g.gstin, g.state_code, t.taxable, t.igst, t.cgst, t.sgst, (select count(*) from gstin_registrations where is_active) > 1 as many
    from gst_filings f join gstin_registrations g on g.id = f.gstin_id left join filed_totals t on (t.gstin_id, t.period_start, t.period_end) = (f.gstin_id, f.period_start, f.period_end)
    where f.return_type = 'gstr1' and g.is_active order by g.created_at, f.period_start`;
  for (const f of rows) {
    const g = await loadGstr1(sql, { gstinId: f.gstin_id, gstin: f.gstin, state: f.state_code, start: f.period_start, end: f.period_end });
    const filed = f.taxable === null ? null : (Object.fromEntries(HEADS.map((h) => [h, f[h]])) as Money);
    const gap = Object.fromEntries(HEADS.map((h) => [h, toAmount(new D(g.register[h]).minus(filed?.[h] ?? 0))])) as Money;
    out.push({ id: f.id, gstinId: f.gstin_id, gstin: f.gstin, many: f.many, start: f.period_start, end: f.period_end, status: f.status, over: f.period_end < today, count: new Set(g.entries.filter((e) => e.source !== "advance").map((e) => e.id)).size,
      app: g.register, filed, gap, differs: !!filed && HEADS.some((h) => new D(gap[h]).abs().gte(1)) });
  }
  return out;
}
