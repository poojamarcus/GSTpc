import { z } from "zod";
import { EDITORS } from "@/lib/roles";
import { writeSheet } from "@/server/excel";
import { COLUMNS, type ImportKind, type RowError } from "@/server/masters/import";
import { notFound, routeSession, xlsx } from "@/server/route";

/** The rows that failed, with the reason, ready to correct and upload again. */
export async function GET(_: Request, { params }: RouteContext<"/files/import-errors/[id]">) {
  const { id } = await params;
  const s = await routeSession(EDITORS.import);
  if (!s || !z.uuid().safeParse(id).success) return notFound();
  const [b] = await s.db((sql) => sql`select kind, rows, errors from import_batches where id = ${id}`);
  if (!b) return notFound();
  const why = new Map((b.errors as RowError[]).map((e) => [e.line, e.problems.join(" ")]));
  const headers = COLUMNS[b.kind as ImportKind];
  const rows = (b.rows as { line: number; cells: Record<string, string> }[]).filter((r) => why.has(r.line));
  return xlsx(await writeSheet("To correct", [...headers, "What to correct"], rows.map((r) => [...headers.map((h) => r.cells[h] ?? ""), why.get(r.line)!])), `${b.kind}-to-correct.xlsx`);
}
