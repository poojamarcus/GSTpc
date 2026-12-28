import "server-only";
import { z } from "zod";
import { spanFrom } from "@/lib/reports/period";
import { filtersOf, type ReportName } from "@/lib/reports/types";
import { todayInIndia } from "@/lib/tax/dates";
import type { Sql } from "../db";
import { LATE, loadAllGstins, type Ctx } from "./load";

export type Query = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
const uuid = (v: string) => (z.uuid().safeParse(v).success ? v : null);
/** Reads the filters of a link. Anything unknown is ignored, and each table still applies its own access rules. */
export async function contextFrom(sql: Sql, q: Query, name?: ReportName): Promise<Ctx> {
  const today = todayInIndia(), gstins = await loadAllGstins(sql), filters = name ? filtersOf(name) : [];
  const side = filters.includes("customer") ? "customers" : filters.includes("vendor") ? "vendors" : null, id = uuid(one(q.party));
  const [party] = side && id ? await sql`select id, name from ${sql(side)} where id = ${id}` : [];
  const own = /^\d{4}-\d{2}-\d{2}$/;
  const key = own.test(one(q.from)) && own.test(one(q.to)) ? `${one(q.from)}_${one(q.to)}` : one(q.period);
  return { span: spanFrom(key, today), today, gstins, gstin: gstins.find((g) => g.id === one(q.gstin)) ?? null, party: party ? { id: party.id, name: party.name } : null, late: filters.includes("late") && one(q.late) in LATE ? one(q.late) : "" };
}
export const contextQuery = (c: Ctx, change: Record<string, string> = {}) => new URLSearchParams(Object.entries({ period: c.span.key, gstin: c.gstin && c.gstins.length > 1 ? c.gstin.id : "", party: c.party?.id ?? "", late: c.late, ...change }).filter(([, v]) => v)).toString();
