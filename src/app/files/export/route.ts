import { todayInIndia } from "@/lib/tax/dates";
import { allFiles, allTables } from "@/server/reports/export";
import { notFound, routeSession, zip } from "@/server/route";
import { zipStream } from "@/server/zip";

export const maxDuration = 300;
export async function GET(request: Request) {
  const s = await routeSession(["founder"]), files = new URL(request.url).searchParams.get("files") === "1";
  if (!s) return notFound();
  const parts = await s.db(async (sql) => {
    const list = [...(await allTables(sql)), ...(files ? await allFiles(sql) : [])];
    await sql`select app.record_export('full_export', ${files ? "All tables and uploaded files" : "All tables"}, null, null)`;
    return list;
  });
  return zip(zipStream(parts, (name, e) => console.error("full export stopped at", name, e)), `power-crest-all-data-${todayInIndia()}.zip`);
}
