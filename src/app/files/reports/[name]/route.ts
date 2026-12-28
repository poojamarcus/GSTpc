import { formatDateTime } from "@/lib/dates";
import { reportFor, type Report } from "@/lib/reports/types";
import { amt, quantity, writeBook } from "@/server/excel";
import { PDF_ROWS, reportPdf } from "@/server/pdf/report";
import { contextFrom } from "@/server/reports/context";
import { loadReport } from "@/server/reports/load";
import { notFound, pdf, plainText, routeSession, xlsx } from "@/server/route";

export const maxDuration = 120;
const dmy = (iso: string) => iso.split("-").reverse().join("-");
const sheets = (r: Report) => {
  const cells = (x: string[], total = false) => r.columns.map((c, i) => (x[i] === "" ? "" : c.kind === "money" ? amt(x[i]) : c.kind === "qty" ? quantity(x[i]) : c.kind === "date" && !total ? dmy(x[i]) : x[i]));
  return [{ name: r.title, headers: r.columns.map((c) => c.label), rows: [...r.rows.map((x) => cells(x.cells)), ...(r.totals ? [cells(r.totals, true)] : [])] },
    { name: "About", headers: [r.title], rows: [[r.about], ...r.notes.map((n) => [n])] }];
};

export async function GET(request: Request, { params }: RouteContext<"/files/reports/[name]">) {
  const s = await routeSession(["founder", "accountant", "sales", "ca"]), name = s && reportFor((await params).name, s.role), q = Object.fromEntries(new URL(request.url).searchParams);
  if (!s || !name || !["xlsx", "pdf"].includes(q.format)) return notFound();
  const { r, company } = await s.db(async (sql) => ({ r: await loadReport(sql, name, await contextFrom(sql, q, name)), company: (await sql`select coalesce(trade_name, legal_name) as name from company`)[0].name as string }));
  if (q.format === "pdf" && r.rows.length > PDF_ROWS) return plainText(`This report has ${r.rows.length} lines, which is too long for a PDF. Choose a shorter period, or download the Excel file.`);
  const body = q.format === "pdf" ? await reportPdf(r, company, formatDateTime(new Date())) : await writeBook(sheets(r));
  await s.db((sql) => sql`select app.record_export('report', ${`${r.title}, ${r.about}, ${q.format === "pdf" ? "PDF" : "Excel"}`}, null, null)`);
  const file = `${r.title} ${r.about}`.replace(/[^\w.-]+/g, "-").replace(/-+$/, "").slice(0, 90);
  return q.format === "pdf" ? pdf(body, `${file}.pdf`) : xlsx(body, `${file}.xlsx`);
}
