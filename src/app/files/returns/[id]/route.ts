import { z } from "zod";
import { periodLabel, RETURNS } from "@/lib/gst/types";
import { writeBook } from "@/server/excel";
import { loadFiling, loadSales, periodOf, prepare } from "@/server/gst/load";
import { gstr1Sheets, gstr3bSheets, salesRegister } from "@/server/gst/sheets";
import { json, notFound, plainText, routeSession, xlsx } from "@/server/route";

/** The working sheet as Excel, or the GSTR-1 file for the portal. */
export async function GET(request: Request, { params }: RouteContext<"/files/returns/[id]">) {
  const { id } = await params, as = new URL(request.url).searchParams.get("as");
  const s = await routeSession(["founder", "accountant", "ca"]);
  if (!s || !z.uuid().safeParse(id).success || (as !== "json" && as !== "excel")) return notFound();
  return s.db(async (sql) => {
    const f = await loadFiling(sql, id), p = f && (await prepare(sql, f));
    if (!f || !p || (as === "json" && p.kind !== "sales")) return notFound();
    const label = `${RETURNS[f.return_type]} ${periodLabel(f.period_start, f.period_end)}, ${f.gstin}`, name = `${RETURNS[f.return_type]}-${f.gstin}-${f.period_end.slice(0, 7)}`;
    if (as === "json" && p.kind === "sales") {
      const errors = p.data.problems.filter((x) => x.level === "error");
      if (errors.length) return plainText(`Correct these first. The file is made only when nothing is wrong.\n\n${errors.map((e) => e.text).join("\n")}`);
      await sql`select app.record_export('gstr1_file', ${label}, ${id}, ${p.digest})`;
      return json(p.data.json, `${name}.json`);
    }
    const sheets = p.kind === "3b" ? gstr3bSheets(p.data) : [...gstr1Sheets(p.data), salesRegister((await loadSales(sql, periodOf(f))).filter((d) => f.return_type === "gstr1" || d.buyerGstin))];
    await sql`select app.record_export(${p.kind === "3b" ? "gstr3b_sheet" : "gstr1_sheet"}, ${label}, null, null)`;
    return xlsx(await writeBook(sheets), `${name}.xlsx`);
  });
}
