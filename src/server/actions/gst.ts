"use server";
import { createHash } from "node:crypto";
import { refresh } from "next/cache";
import { z } from "zod";
import { File2bError, read2bJson, read2bSheets, type File2b } from "@/lib/gst/gstr2b";
import { amountsOf, lineKey, type PortalLine } from "@/lib/gst/match";
import { monthLabel, RETURNS, taxOf } from "@/lib/gst/types";
import { EDITORS } from "@/lib/roles";
import { acceptSchema, figureSchema, fileReturnSchema, imsLineSchema, imsTypedSchema, planSchema, reasonSchema } from "@/lib/schemas/gst";
import { financialYear } from "@/lib/tax/dates";
import { toAmount } from "@/lib/tax/money";
import { fail, failField, protectedAction, type ActionResult } from "../action";
import type { Sql } from "../db";
import { readGrids, SheetError } from "../excel";
import { realType } from "../files";
import { loadFiling, loadMatching, prepare, snapshotOf } from "../gst/load";
import { readUpload, storeUpload } from "../uploads";

type Prev = ActionResult | null;
const done = (message: string): ActionResult => { refresh(); return { ok: true, message }; };
const json = (sql: Sql, v: unknown) => sql.json(v as never);
const gone = fail("This was not found. Refresh the page.");

const filing = protectedAction(EDITORS.filing, fileReturnSchema, async (s, d) => s.db(async (sql): Promise<ActionResult> => {
  // From here nobody can issue or cancel anything in this GSTIN until the return is marked.
  await sql`select app.lock_returns(${d.id})`;
  const f = await loadFiling(sql, d.id);
  if (!f) return gone;
  const p = await prepare(sql, f);
  if (p && p.digest !== d.digest) return fail("The figures changed after you opened this page. Refresh it, and compare them with the portal again.");
  const stop = p?.kind === "3b" && p.data.problems.find((x) => x.level === "error");
  if (stop) return fail(stop.text);
  if (f.return_type === "pmt06" && d.amount === null) return failField("amount", "Enter the amount you paid.");
  await sql`select app.file_return(${d.id}, ${d.reference}, ${d.filedOn}, ${d.amount as string | null}, ${d.note}, ${p ? json(sql, snapshotOf(p)) : null}, ${p?.kind === "3b" ? p.data.carry : []}::uuid[])`;
  return done(`${RETURNS[f.return_type]} is marked as filed.${f.return_type === "gstr1" || f.return_type === "iff" ? " Its documents are now locked." : ""}`);
}));
export async function fileReturn(p: Prev, f: FormData) { return filing(p, f); }

const reopen = protectedAction(["founder"], reasonSchema, async (s, d) => {
  await s.db((sql) => sql`select app.reopen_return(${d.id}, ${d.reason})`);
  return done("The return is open again.");
});
export async function reopenReturn(p: Prev, f: FormData) { return reopen(p, f); }
const skip = protectedAction(EDITORS.filing, reasonSchema, async (s, d) => {
  await s.db((sql) => sql`select app.skip_return(${d.id}, ${d.reason})`);
  return done("Marked as not needed.");
});
export async function skipReturn(p: Prev, f: FormData) { return skip(p, f); }
const plan = protectedAction(EDITORS.returns, planSchema, async (s, d) => {
  await s.db((sql) => sql`select app.plan_return(${d.id}, ${d.responsible as string | null}, ${d.due as string | null}, ${d.dueNote})`);
  return done("Saved.");
});
export async function planReturn(p: Prev, f: FormData) { return plan(p, f); }
const figure = protectedAction(EDITORS.returns, figureSchema, async (s, d) => {
  await s.db((sql) => sql`select app.set_3b_figure(${d.id}, ${d.kind}, ${d.igst}, ${d.cgst}, ${d.sgst}, ${d.note})`);
  return done("Saved.");
});
export async function setFigure(p: Prev, f: FormData) { return figure(p, f); }

const acknowledge = protectedAction(EDITORS.filing, z.object({ id: z.uuid(), file: z.instanceof(File) }), async (s, d): Promise<ActionResult> => {
  const f = await readUpload(d.file);
  if ("error" in f) return failField("file", f.error);
  return storeUpload(f, async () => {
    await s.db((sql) => sql`select app.attach_acknowledgement(${d.id}, ${f.name}, ${f.type}, ${f.bytes.length}, ${f.path}, ${f.sha256})`);
    return done("File saved.");
  });
});
export async function uploadAcknowledgement(p: Prev, f: FormData) { return acknowledge(p, f); }

const MAX = 4 * 1024 * 1024, MOST = 20_000;
const import2b = protectedAction(EDITORS.returns, z.object({ gstinId: z.uuid(), file: z.instanceof(File) }), async (s, { gstinId, file }): Promise<ActionResult> => {
  if (!file.size) return failField("file", "Choose the file from the portal.");
  if (file.size > MAX) return failField("file", "The file must be smaller than 4 MB. Ask your CA to split it, or use the JSON file.");
  const bytes = await file.arrayBuffer();
  let found: File2b;
  try {
    if (realType(new Uint8Array(bytes)) === "application/zip") found = read2bSheets(await readGrids(bytes, MOST));
    else { let t: string; try { t = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return failField("file", "Choose the JSON or Excel file of GSTR-2B."); } found = read2bJson(t); }
  } catch (e) { if (e instanceof File2bError || e instanceof SheetError) return failField("file", e.message); throw e; }
  if (found.lines.length > MOST) return failField("file", "This file has too many entries.");
  return s.db(async (sql) => {
    const [g] = await sql`select gstin from gstin_registrations where id = ${gstinId}`;
    if (g?.gstin !== found.gstin) return failField("file", `This file is for GSTIN ${found.gstin}, not for ${g?.gstin ?? "yours"}.`);
    await sql`select app.import_2b(${gstinId}, ${found.period}, ${found.generatedOn}, ${file.name.slice(-120)}, ${createHash("sha256").update(Buffer.from(bytes)).digest("hex")}, ${json(sql, found.lines)})`;
    return done(`GSTR-2B for ${monthLabel(found.period)} imported: ${found.lines.length} ${found.lines.length === 1 ? "entry" : "entries"}.`);
  });
});
export async function importGstr2b(p: Prev, f: FormData) { return import2b(p, f); }

const accept = protectedAction(EDITORS.returns, acceptSchema, async (s, d) => s.db(async (sql): Promise<ActionResult> => {
  const [l] = await sql<PortalLine[]>`select l.supplier_gstin as "supplierGstin", l.kind, l.normalised_number as normalised, l.document_date as date, l.taxable, l.igst, l.cgst, l.sgst from gstr2b_lines l join gstr2b_imports i on i.id = l.import_id where l.id = ${d.lineId} and i.gstin_id = ${d.gstinId} and i.is_current`;
  if (!l) return gone;
  await sql`select app.accept_match(${d.gstinId}, ${lineKey(l)}, ${amountsOf(l)}, ${d.billId}, ${d.note})`;
  return done("Saved. This pair now counts as matched.");
}));
export async function acceptMatch(p: Prev, f: FormData) { return accept(p, f); }
const undo = protectedAction(EDITORS.returns, z.object({ id: z.uuid() }), async (s, d) => { await s.db((sql) => sql`select app.undo_match(${d.id})`); return done("Undone."); });
export async function undoMatch(p: Prev, f: FormData) { return undo(p, f); }

const recordLine = (sql: Sql, gstinId: string, l: PortalLine, action: string, note: string) =>
  sql`select app.record_ims(${gstinId}, ${lineKey(l)}, ${l.supplierGstin}, ${l.supplierName}, ${l.kind}, ${l.number}, ${l.date}, ${toAmount(taxOf({ ...l, taxable: "0" }))}, ${action}, ${note})`;
const ims = protectedAction(EDITORS.returns, imsLineSchema, async (s, d) => s.db(async (sql): Promise<ActionResult> => {
  if (d.action !== "accepted" && d.note.length < 3) return failField("note", "Write why.");
  const [l] = await sql<(PortalLine & { gstin_id: string })[]>`select i.gstin_id, l.supplier_gstin as "supplierGstin", l.supplier_name as "supplierName", l.kind, l.number, l.normalised_number as normalised, l.document_date as date, l.igst, l.cgst, l.sgst from gstr2b_lines l join gstr2b_imports i on i.id = l.import_id where l.id = ${d.lineId} and i.is_current`;
  if (!l) return gone;
  await recordLine(sql, l.gstin_id, l, d.action, d.note);
  return done("Recorded.");
}));
export async function recordIms(p: Prev, f: FormData) { return ims(p, f); }
const typed = protectedAction(EDITORS.returns, imsTypedSchema, async (s, d) => s.db(async (sql): Promise<ActionResult> => {
  if (d.action !== "accepted" && d.note.length < 3) return failField("note", "Write why.");
  const [n] = await sql`select app.normalise_bill(${d.number}) as n`;
  await sql`select app.record_ims(${d.gstinId}, ${[d.supplier, d.kind === "credit_note" ? "credit" : "bill", n.n, financialYear(d.date)].join("|")}, ${d.supplier}, ${d.name}, ${d.kind}, ${d.number}, ${d.date}, ${d.tax}, ${d.action}, ${d.note})`;
  return done("Recorded.");
}));
export async function recordImsTyped(p: Prev, f: FormData) { return typed(p, f); }
const allMatched = protectedAction(EDITORS.returns, z.object({ gstinId: z.uuid(), period: z.iso.date() }), async (s, d) => s.db(async (sql): Promise<ActionResult> => {
  const m = await loadMatching(sql, d.gstinId, d.period);
  const list = m.pairs.filter((p) => p.result === "matched" && p.line?.period === d.period && !m.ims.has(lineKey(p.line)));
  for (const p of list) await recordLine(sql, d.gstinId, p.line!, "accepted", "");
  return done(`${list.length} recorded as accepted.`);
}));
export async function acceptAllMatched(p: Prev, f: FormData) { return allMatched(p, f); }

const rule = protectedAction(["founder"], z.object({ on: z.string().optional() }), async (s, d) => {
  await s.db((sql) => sql`update settings set value = ${json(sql, d.on === "on")} where key = 'credit_only_in_2b'`);
  return done("Saved.");
});
export async function setCreditRule(p: Prev, f: FormData) { return rule(p, f); }
