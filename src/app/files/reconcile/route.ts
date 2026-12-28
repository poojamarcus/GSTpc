import { forMonth } from "@/lib/gst/match";
import { writeBook } from "@/server/excel";
import { loadMatching } from "@/server/gst/load";
import { periodFrom } from "@/server/gst/request";
import { matchSheet } from "@/server/gst/sheets";
import { notFound, routeSession, xlsx } from "@/server/route";

export async function GET(request: Request) {
  const s = await routeSession(["founder", "accountant", "ca"]);
  const p = s && (await periodFrom(request, s));
  if (!p) return notFound();
  const m = await s.db(async (sql) => { await sql`select app.record_export('match_sheet', ${`${p.gstin}, ${p.start.slice(0, 7)}`}, null, null)`; return loadMatching(sql, p.gstinId, p.end); });
  return xlsx(await writeBook([matchSheet(forMonth(m.pairs, p.start, p.end), m.ims)]), `GSTR-2B-matching-${p.gstin}-${p.start.slice(0, 7)}.xlsx`);
}
