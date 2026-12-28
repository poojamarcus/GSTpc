"use server";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { CANCEL_REASONS, EWAY_CANCEL_CODE, EXTEND_REASON_CODE, IRN_CANCEL_CODE, MODE_CODE, VEHICLE_REASON_CODE } from "@/lib/gov/types";
import { readPortalJson, readPortalRows, type Found } from "@/lib/gov/response";
import { portalDate } from "@/lib/gov/time";
import { ROLES } from "@/lib/roles";
import { endSchema, extendSchema, irnSchema, irnTargetSchema, prepareEwaySchema, recordEwaySchema, sentSchema, skipEwaySchema, stateLimitSchema, vehicleSchema } from "@/lib/schemas/gov";
import { explain, fail, failField, protectedAction, type ActionResult } from "../action";
import type { Sql } from "../db";
import { readForeignSheet, SheetError } from "../excel";
import { realType } from "../files";
import { einvoiceOf, ewayOf, loadEway, pendingIrn } from "../gov/documents";
import { govAdapter, sendToGov } from "../gov/load";

type Prev = ActionResult | null;
const done = (message: string): ActionResult => { refresh(); return { ok: true, message }; };
const DISPATCH = ["founder", "accountant", "store"] as const, OFFICE = ["founder", "accountant"] as const;
const json = (sql: Sql, v: object) => sql.json(v as never);
const source = async () => ((await govAdapter()).name === "test" ? "test" : "provider");
/** The portal has already said yes, so a failure to save must not hide the number it gave. */
async function keep(what: string, save: () => Promise<unknown>): Promise<ActionResult | null> {
  try { await save(); return null; } catch (e) { const x = explain(e); return fail(`The portal made ${what}, but it could not be saved here. Write it down and record it by hand. ${x.ok ? "" : x.error}`); }
}
const gone = fail("This e-way bill was not found. Refresh the page.");

const prepare = protectedAction(DISPATCH, prepareEwaySchema, (s, d) => s.db(async (sql): Promise<ActionResult> => {
  const [{ id }] = await sql`select app.prepare_eway(${d.table}, ${d.documentId}, ${json(sql, { mode: d.mode ?? "", vehicle_type: d.vehicleType, vehicle_number: d.mode ? d.vehicle : "", transporter_id: d.transporterId, transporter_name: d.transporterName,
    transport_document: d.document, transport_document_date: d.document ? d.documentDate : null, distance_km: d.km, from_pincode: d.fromPin, to_pincode: d.toPin, ship_to_gstin: d.shipToGstin, purpose_note: d.purposeNote })}) as id`;
  const built = await ewayOf(sql, (await loadEway(sql, id))!);
  if (!built.ok) throw Object.assign(new Error(`The portal would refuse this. ${built.problems.join(" ")}`), { code: "P0001" }); // nothing is kept
  return { ok: true, data: id };
}));
export async function prepareEway(p: Prev, f: FormData): Promise<ActionResult> {
  const r = await prepare(p, f);
  if (r.ok) redirect(`/eway-bills/${r.data}`);
  return r;
}
const skip = protectedAction(DISPATCH, skipEwaySchema, async (s, d): Promise<ActionResult> => {
  await s.db((sql) => sql`select app.skip_eway(${d.table}, ${d.documentId}, ${d.reason})`);
  return done("Noted. The reason is kept in the record.");
});
export async function skipEway(p: Prev, f: FormData) { return skip(p, f); }
const discard = protectedAction(DISPATCH, z.object({ id: z.uuid() }), async (s, d): Promise<ActionResult> => {
  await s.db((sql) => sql`select app.discard_eway(${d.id})`);
  return { ok: true };
});
export async function discardEway(p: Prev, f: FormData): Promise<ActionResult> { const r = await discard(p, f); if (r.ok) redirect("/eway-bills"); return r; }

const record = protectedAction(DISPATCH, recordEwaySchema, async (s, d): Promise<ActionResult> => {
  await s.db((sql) => sql`select app.record_eway(${d.id}, ${d.number}, ${d.generatedAt}, ${d.validUntil}, 'typed')`);
  return done("E-way bill recorded.");
});
export async function recordEway(p: Prev, f: FormData) { return record(p, f); }

const send = protectedAction(DISPATCH, z.object({ id: z.uuid() }), async (s, d): Promise<ActionResult> => {
  const x = await s.db(async (sql) => { const e = await loadEway(sql, d.id); return e?.status === "prepared" ? ewayOf(sql, e) : null; });
  if (!x) return gone;
  if (!x.ok) return fail(x.problems.join(" "));
  const r = await sendToGov(s, d.id, { action: "eway.generate", gstin: x.data.userGstin, bill: x.data });
  if (!r) return fail("No provider is connected. Download the file and upload it on the portal.");
  if ("error" in r) return fail(r.error);
  const from = await source();
  const lost = await keep(`e-way bill ${r.answer.number}`, () => s.db((sql) => sql`select app.record_eway(${d.id}, ${r.answer.number}, ${r.answer.generatedAt}, ${r.answer.validUntil}, ${from})`));
  return lost ?? done(`E-way bill ${r.answer.number} made.`);
});
export async function sendEway(p: Prev, f: FormData) { return send(p, f); }

/** The store may act only on e-way bills of challans. Checked here too, because a provider is called before the database is. */
const active = (sql: Sql, id: string, role: string) => sql`select e.number, e.valid_until, coalesce(i.snapshot, c.snapshot)->'seller'->>'gstin' as gstin from eway_bills e left join invoices i on i.id = e.invoice_id left join delivery_challans c on c.id = e.challan_id where e.id = ${id} and e.status = 'active' and ${role === "store" ? sql`e.invoice_id is null` : sql`true`}`.then((r) => r[0]);
const needTimes = (at: Date | null, valid?: Date | null) => (!at ? failField("at", "Enter when you did this on the portal.") : valid === null ? failField("validUntil", "Enter the new date shown on the portal.") : null);

const vehicle = protectedAction(DISPATCH, vehicleSchema, async (s, d): Promise<ActionResult> => {
  const e = await s.db((sql) => active(sql, d.id, s.role));
  if (!e) return gone;
  const r = await sendToGov(s, d.id, { action: "eway.vehicle", gstin: e.gstin ?? "", body: { ewbNo: Number(e.number) || e.number, vehicleNo: d.vehicle, fromPlace: d.place, fromState: Number(d.stateCode), reasonCode: VEHICLE_REASON_CODE[d.reason], reasonRem: d.note || "Vehicle change", transDocNo: d.document, transDocDate: d.documentDate ? portalDate(d.documentDate as string) : "", transMode: String(MODE_CODE[d.mode]) } });
  if (r && "error" in r) return fail(r.error);
  const at = r ? r.answer.at : (d.at as Date | null), valid = r ? r.answer.validUntil : (d.validUntil as Date | null);
  if (!r) { const p = needTimes(at, e.valid_until ? undefined : valid); if (p) return p; }
  await s.db((sql) => sql`select app.change_eway_vehicle(${d.id}, ${json(sql, { mode: d.mode, vehicle_number: d.vehicle, transport_document: d.document, transport_document_date: d.document ? d.documentDate : null, place: d.place, state_code: d.stateCode, reason: d.reason, note: d.note })}, ${at}, ${valid})`);
  return done("Vehicle updated.");
});
export async function changeVehicle(p: Prev, f: FormData) { return vehicle(p, f); }

const extend = protectedAction(DISPATCH, extendSchema, async (s, d): Promise<ActionResult> => {
  const e = await s.db((sql) => active(sql, d.id, s.role));
  if (!e) return gone;
  const r = await sendToGov(s, d.id, { action: "eway.extend", gstin: e.gstin ?? "", body: { ewbNo: Number(e.number) || e.number, vehicleNo: d.vehicle, fromPlace: d.place, fromState: Number(d.stateCode), fromPincode: Number(d.pin), remainingDistance: d.km, transDocNo: d.document, transMode: String(MODE_CODE[d.mode]), consignmentStatus: "M", transitType: "", extnRsnCode: EXTEND_REASON_CODE[d.reason], extnRemarks: d.note || "Delay in transit" } });
  if (r && "error" in r) return fail(r.error);
  const at = r ? r.answer.at : (d.at as Date | null), valid = r ? r.answer.validUntil : (d.validUntil as Date | null);
  if (!r) { const p = needTimes(at, valid); if (p) return p; }
  await s.db((sql) => sql`select app.extend_eway(${d.id}, ${json(sql, { mode: d.mode, vehicle_number: d.vehicle, transport_document: d.document, place: d.place, state_code: d.stateCode, pincode: d.pin, remaining_km: d.km, reason: d.reason, note: d.note })}, ${at}, ${valid})`);
  return done("Extension recorded.");
});
export async function extendEway(p: Prev, f: FormData) { return extend(p, f); }

const why = (d: { reason: keyof typeof CANCEL_REASONS; note: string }) => [CANCEL_REASONS[d.reason], d.note].filter(Boolean).join(": ");
const cancel = protectedAction(DISPATCH, endSchema, async (s, d): Promise<ActionResult> => {
  const e = await s.db((sql) => active(sql, d.id, s.role));
  if (!e) return gone;
  const r = await sendToGov(s, d.id, { action: "eway.cancel", gstin: e.gstin ?? "", body: { ewbNo: Number(e.number) || e.number, cancelRsnCode: EWAY_CANCEL_CODE[d.reason], cancelRmrk: d.note || CANCEL_REASONS[d.reason] } });
  if (r && "error" in r) return fail(r.error);
  const at = r ? r.answer.at : (d.at as Date | null);
  if (!at) return needTimes(at)!;
  await s.db((sql) => sql`select app.cancel_eway(${d.id}, ${why(d)}, ${at})`);
  return done("E-way bill cancelled.");
});
export async function cancelEway(p: Prev, f: FormData) { return cancel(p, f); }
const close = protectedAction(DISPATCH, z.object({ id: z.uuid() }), async (s, d): Promise<ActionResult> => {
  await s.db((sql) => sql`select app.close_eway(${d.id}, now())`);
  return done("E-way bill closed.");
});
export async function closeEway(p: Prev, f: FormData) { return close(p, f); }

const irn = protectedAction(OFFICE, irnSchema, async (s, d): Promise<ActionResult> => {
  await s.db((sql) => sql`select app.record_einvoice(${d.type}, ${d.id}, ${d.irn}, ${d.ackNumber}, ${d.ackAt}, ${d.signedQr}, 'typed')`);
  return done("IRN recorded. The signed QR is now printed on the PDF.");
});
export async function recordIrn(p: Prev, f: FormData) { return irn(p, f); }
const register = protectedAction(OFFICE, irnTargetSchema, async (s, d): Promise<ActionResult> => {
  const x = await s.db(async (sql) => ((await pendingIrn(sql)).some((p) => p.id === d.id) ? einvoiceOf(sql, d.type, d.id) : null));
  if (!x) return fail("This document is not waiting for an IRN. Refresh the page.");
  if (!x.ok) return fail(x.problems.join(" "));
  const r = await sendToGov(s, d.id, { action: "irn.generate", gstin: x.data.SellerDtls.Gstin, invoice: x.data });
  if (!r) return fail("No provider is connected. Download the file and upload it on the portal.");
  if ("error" in r) return fail(r.error);
  const from = await source();
  const lost = await keep(`IRN ${r.answer.irn}, acknowledgement ${r.answer.ackNumber}`, () => s.db((sql) => sql`select app.record_einvoice(${d.type}, ${d.id}, ${r.answer.irn}, ${r.answer.ackNumber}, ${r.answer.ackAt}, ${r.answer.signedQr}, ${from})`));
  return lost ?? done("Registered. The signed QR is now printed on the PDF.");
});
export async function registerIrn(p: Prev, f: FormData) { return register(p, f); }
const unregister = protectedAction(OFFICE, endSchema, async (s, d): Promise<ActionResult> => {
  const [e] = await s.db((sql) => sql`select r.irn, coalesce(i.snapshot, n.snapshot)->'seller'->>'gstin' as gstin from einvoice_records r left join invoices i on i.id = r.invoice_id left join credit_debit_notes n on n.id = r.note_id where r.id = ${d.id} and r.status = 'active'`);
  if (!e) return fail("This IRN was not found. Refresh the page.");
  const r = await sendToGov(s, d.id, { action: "irn.cancel", gstin: e.gstin, body: { Irn: e.irn, CnlRsn: IRN_CANCEL_CODE[d.reason], CnlRem: d.note || CANCEL_REASONS[d.reason] } });
  if (r && "error" in r) return fail(r.error);
  const at = r ? r.answer.at : (d.at as Date | null);
  if (!at) return needTimes(at)!;
  await s.db((sql) => sql`select app.cancel_einvoice(${d.id}, ${why(d)}, ${at})`);
  return done("IRN cancelled. Now cancel the document here too. Its number cannot be registered again.");
});
export async function cancelIrn(p: Prev, f: FormData) { return unregister(p, f); }

const sent = protectedAction(ROLES.filter((r) => r !== "ca" && r !== "store"), sentSchema, async (s, d): Promise<ActionResult> => {
  await s.db((sql) => sql`select app.mark_sent(${d.type}, ${d.id}, ${d.how})`);
  return done("Marked as sent.");
});
export async function markSent(p: Prev, f: FormData) { return sent(p, f); }

const limit = protectedAction(["founder"], stateLimitSchema, async (s, l): Promise<ActionResult> => {
  await s.db((sql) => sql`select app.set_state_limit(${l.state}, ${l.amount}, ${l.from}, ${l.source})`);
  return done("Saved.");
});
export async function setStateLimit(p: Prev, f: FormData) { return limit(p, f); }
const flag = protectedAction(["founder"], z.object({ on: z.string().optional() }), async (s, d): Promise<ActionResult> => {
  await s.db((sql) => sql`update settings set value = ${json(sql, (d.on === "on") as never)} where key = 'eway_ship_to_and_closure'`);
  return done("Saved.");
});
export async function setOnHoldChanges(p: Prev, f: FormData) { return flag(p, f); }

const MAX = 4 * 1024 * 1024;
export type ImportReport = { saved: string[]; skipped: string[] };
const importing = protectedAction(DISPATCH, z.object({ file: z.instanceof(File) }), async (s, { file }): Promise<ActionResult<ImportReport>> => {
  if (!file.size) return failField("file", "Choose the file from the portal.");
  if (file.size > MAX) return failField("file", "The file must be smaller than 4 MB.");
  const bytes = await file.arrayBuffer();
  let found: Found;
  if (realType(new Uint8Array(bytes)) === "application/zip") {
    try { found = readPortalRows(await readForeignSheet(bytes, (cells) => cells.some((c) => /^(irn|ewb ?no|e-?way ?bill ?(no|number))\.?$/i.test(c.trim())))); }
    catch (e) { if (e instanceof SheetError) return failField("file", e.message); throw e; }
  } else {
    try { found = readPortalJson(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))); }
    catch { return failField("file", "Choose the JSON or Excel file that the portal gave you."); }
  }
  if (!found.records.length && !found.unread.length) return failField("file", "No e-way bill or IRN was found in this file.");
  if (found.records.length > 500) return failField("file", "Import at most 500 at a time.");
  const report: ImportReport = { saved: [], skipped: [...found.unread] };
  const office = s.role !== "store";
  const [bills, invoices] = await s.db(async (sql) => [
    await sql`select e.id, coalesce(i.number, c.number) as number from eway_bills e left join invoices i on i.id = e.invoice_id left join delivery_challans c on c.id = e.challan_id where e.status = 'prepared'`,
    office ? await pendingIrn(sql) : [],
  ] as const);
  const same = (a: string, b: string) => a.toUpperCase() === b.toUpperCase();
  for (const r of found.records) {
    // Each in its own transaction, so one bad row does not undo the good ones.
    try {
      if (r.kind === "eway") {
        const hit = bills.filter((b) => b.number && same(b.number, r.docNo));
        if (hit.length !== 1) { report.skipped.push(`${r.docNo}: ${hit.length ? "more than one prepared e-way bill has this document number. Record it by hand." : "no prepared e-way bill is waiting for this document."}`); continue; }
        await s.db((sql) => sql`select app.record_eway(${hit[0].id}, ${r.number}, ${r.generatedAt}, ${r.validUntil}, 'imported')`);
        report.saved.push(`${r.docNo}: e-way bill ${r.number}`);
      } else {
        const hit = invoices.filter((i) => same(i.number, r.docNo));
        if (hit.length !== 1) { report.skipped.push(`${r.docNo}: ${hit.length ? "more than one document has this number. Record it by hand." : "no document is waiting for this IRN."}`); continue; }
        await s.db((sql) => sql`select app.record_einvoice(${hit[0].document_type}, ${hit[0].id}, ${r.irn}, ${r.ackNumber}, ${r.ackAt}, ${r.signedQr}, 'imported')`);
        report.saved.push(`${r.docNo}: IRN recorded`);
      }
    } catch (e) { const x = explain(e); report.skipped.push(`${r.docNo}: ${x.ok ? "" : x.error}`); }
  }
  refresh();
  return { ok: true, data: report };
});
export async function importPortalFile(p: ActionResult<ImportReport> | null, f: FormData) { return importing(p, f); }
