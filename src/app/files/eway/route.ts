import { z } from "zod";
import { ewayFile, type EwayBill } from "@/lib/gov/eway";
import type { EwayRow } from "@/lib/gov/types";
import { ewayOf } from "@/server/gov/documents";
import { json, notFound, plainText, routeSession } from "@/server/route";

/** The portal's bulk upload file: one prepared e-way bill, or all of them. */
export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("id");
  const s = await routeSession(["founder", "accountant", "store"]);
  if (!s || (id && !z.uuid().safeParse(id).success)) return notFound();
  const built = await s.db(async (sql) => {
    // The store sees its own challans; invoices are left to the office.
    const rows = await sql<EwayRow[]>`select * from eway_bills where status = 'prepared' and ${id ? sql`id = ${id}` : sql`true`} and ${s.role === "store" ? sql`invoice_id is null` : sql`true`} order by created_at limit 200`;
    const out = [];
    for (const e of rows) out.push(await ewayOf(sql, e));
    return out;
  });
  if (!built.length) return notFound();
  const problems = built.flatMap((b) => (b.ok ? [] : b.problems));
  if (problems.length) return plainText(`The portal would refuse this file.\n\n${problems.join("\n")}`);
  const bills = built.map((b) => (b as { data: EwayBill }).data);
  return json(ewayFile(bills), `eway-${id ? bills[0].docNo : `${bills.length}-bills`}.json`);
}
