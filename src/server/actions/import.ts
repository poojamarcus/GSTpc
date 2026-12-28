"use server";
import { refresh } from "next/cache";
import { z } from "zod";
import { EDITORS } from "@/lib/roles";
import { failField, fail, protectedAction, type ActionResult } from "../action";
import { readSheet, SheetError } from "../excel";
import { realType } from "../files";
import { COLUMNS, prepare, type RowError } from "../masters/import";

const kind = z.enum(["customers", "vendors", "items", "stock"], "Choose what to import.");
export type Preview = { id: string; kind: string; total: number; ready: number; errors: RowError[] };

const upload = protectedAction(EDITORS.import, z.object({ kind, file: z.instanceof(File) }), async (s, { kind, file }): Promise<ActionResult<Preview>> => {
  if (!file.size) return failField("file", "Choose the filled template.");
  if (file.size > 2 * 1024 * 1024) return failField("file", "The file must be smaller than 2 MB.");
  const bytes = await file.arrayBuffer();
  if (realType(new Uint8Array(bytes)) !== "application/zip") return failField("file", "Choose an Excel workbook (.xlsx).");
  let rows;
  try { rows = await readSheet(bytes, COLUMNS[kind]); } catch (e) {
    if (e instanceof SheetError) return failField("file", e.message);
    throw e;
  }
  return s.db(async (sql) => {
    const { ready, errors } = await prepare(sql, kind, rows);
    const [b] = await sql`insert into import_batches (kind, file_name, rows, errors)
      values (${kind}, ${file.name.slice(0, 200)}, ${sql.json(rows)}, ${sql.json(errors)}) returning id`;
    return { ok: true, data: { id: b.id, kind, total: rows.length, ready: ready.length, errors } };
  });
});

const confirm = protectedAction(EDITORS.import, z.object({ id: z.uuid(), expected: z.coerce.number().int() }), async (s, { id, expected }) => s.db(async (sql): Promise<ActionResult> => {
  const [b] = await sql`select * from import_batches where id = ${id} for update`;
  if (!b) return fail("This upload was not found. Upload the file again.");
  if (b.status !== "preview") return fail("This file has already been imported.");
  // Checked again from the stored rows: something may have changed since the preview.
  const { ready } = await prepare(sql, b.kind, b.rows);
  if (ready.length !== expected) return fail("Records changed since the preview. Upload the file again.");
  for (const r of ready) await r.save(sql);
  await sql`update import_batches set status = 'imported', imported_count = ${ready.length} where id = ${id}`;
  refresh();
  return { ok: true, message: b.kind === "stock" ? `Opening stock of ${ready.length} ${ready.length === 1 ? "item" : "items"} imported.` : `${ready.length} ${b.kind} imported.` };
}));

export async function uploadImport(p: ActionResult<Preview> | null, f: FormData) { return upload(p, f); }
export async function confirmImport(p: ActionResult | null, f: FormData) { return confirm(p, f); }
