import { monthLabel } from "@/lib/gst/types";
import { periodFrom } from "@/server/gst/request";
import { loadTally } from "@/server/gst/tally";
import { notFound, routeSession, zip } from "@/server/route";
import { zipStream } from "@/server/zip";

export async function GET(request: Request) {
  const s = await routeSession(["founder", "accountant", "ca"]);
  const p = s && (await periodFrom(request, s));
  if (!p) return notFound();
  const t = await s.db(async (sql) => { const x = await loadTally(sql, p); await sql`select app.record_export('tally', ${`${p.gstin}, ${monthLabel(p.start)}`}, null, null)`; return x; });
  return zip(zipStream([{ name: "Tally-masters.xml", body: async () => t.masters }, { name: "Tally-vouchers.xml", body: async () => t.vouchers }], () => console.error("Tally file stopped")), `Tally-${p.gstin}-${p.start.slice(0, 7)}.zip`);
}
