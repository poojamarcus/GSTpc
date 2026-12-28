import { monthLabel } from "@/lib/gst/types";
import { caPack } from "@/server/gst/pack";
import { periodFrom } from "@/server/gst/request";
import { notFound, routeSession, zip } from "@/server/route";

export const maxDuration = 300; // a busy month holds hundreds of PDFs

export async function GET(request: Request) {
  const s = await routeSession(["founder", "accountant", "ca"]);
  const p = s && (await periodFrom(request, s));
  if (!p) return notFound();
  const pack = await caPack(s, p);
  await s.db((sql) => sql`select app.record_export('ca_pack', ${`${p.gstin}, ${monthLabel(p.start)}`}, null, null)`);
  return zip(pack, `CA-pack-${p.gstin}-${p.start.slice(0, 7)}.zip`);
}
