"use server";
import { createHash, randomUUID } from "node:crypto";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { MAX_FILE, type StoredFile } from "@/lib/purchases/types";
import { cancelSchema } from "@/lib/schemas/sales";
import { approveSchema, expenseSchema, limitSchema, purchaseSchema, receiptSchema, useBillPaymentSchema, vendorPaymentSchema } from "@/lib/schemas/purchases";
import { D } from "@/lib/tax/money";
import { fail, failField, protectedAction, protectedCall, type ActionResult } from "../action";
import { realType } from "../files";
import { savePurchase as save } from "../purchases/documents";
import { adminClient } from "../supabase";

type Prev = ActionResult | null;
const OFFICE = ["founder", "accountant"] as const;
const GOODS = ["founder", "accountant", "store"] as const;
const isZero = (v: string) => new D(v).isZero();
const done = (message: string): ActionResult => { refresh(); return { ok: true, message }; };

// The database refuses duplicates and mismatches again, whatever arrives here.
const draft = protectedCall(OFFICE, purchaseSchema, (s, d) => s.db((sql) => save(sql, d)));
export async function savePurchase(input: unknown) { return draft(input); }

const send = protectedCall(OFFICE, z.object({ id: z.uuid(), version: z.string().max(60) }), async (s, d): Promise<ActionResult> => {
  await s.db((sql) => sql`select app.send_order(${d.id}, ${d.version})`);
  return { ok: true };
});
export async function sendOrder(input: unknown) { return send(input); }

const discard = protectedCall(OFFICE, z.object({ kind: z.enum(["order", "bill"]), id: z.uuid() }), async (s, d): Promise<ActionResult> => {
  const r = await s.db((sql) => (d.kind === "order" ? sql`delete from purchase_orders where id = ${d.id} and status = 'draft'` : sql`delete from purchase_bills where id = ${d.id} and status = 'draft'`));
  return r.count ? { ok: true } : fail("This draft can no longer be discarded. Refresh the page.");
});
export async function discardPurchase(input: unknown) { return discard(input); }

const end = protectedAction(OFFICE, z.object({ id: z.uuid(), how: z.enum(["closed", "cancelled"]), reason: z.string().trim().min(5, "Write a short reason.").max(300) }), async (s, x) => {
  await s.db((sql) => sql`select app.end_order(${x.id}, ${x.how}, ${x.reason})`);
  return done(x.how === "closed" ? "Order closed." : "Order cancelled.");
});
export async function endOrder(p: Prev, f: FormData) { return end(p, f); }

const receive = protectedCall(GOODS, receiptSchema, async (s, r): Promise<ActionResult<{ id: string }>> => {
  const lines = r.lines.filter((l) => !isZero(l.quantity)).map((l) => ({ item_id: l.itemId as string | null, name: l.name, unit: l.unit, quantity: l.quantity, serials: l.serials }));
  const [x] = await s.db((sql) => sql`select app.receive_goods(${r.requestId}, ${r.gstinId}, ${r.vendorId}, ${r.orderId as string | null}, ${r.date}, ${r.challan}, ${r.vehicle}, ${r.notes}, ${sql.json(lines)}) as id`);
  return { ok: true, data: { id: x.id } };
});
export async function receiveGoods(input: unknown) { return receive(input); }
const unreceive = protectedAction(GOODS, cancelSchema, async (s, c) => {
  await s.db((sql) => sql`select app.cancel_receipt(${c.id}, ${c.reason})`);
  return done("Receipt cancelled. The goods are out of stock again.");
});
export async function cancelReceipt(p: Prev, f: FormData) { return unreceive(p, f); }

const approve = protectedAction(OFFICE, approveSchema, async (s, b): Promise<ActionResult> => {
  await s.db((sql) => sql`select app.approve_bill(${b.id}, ${b.version}, ${b.note})`);
  return { ok: true, data: b.id };
});
export async function approveBill(p: Prev, f: FormData): Promise<ActionResult> {
  const r = await approve(p, f);
  if (r.ok) redirect(`/bills/${r.data}?approved=1`);
  return r;
}
const cancelB = protectedAction(OFFICE, cancelSchema, async (s, c) => {
  await s.db((sql) => sql`select app.cancel_bill(${c.id}, ${c.reason})`);
  return done("Cancelled.");
});
export async function cancelBill(p: Prev, f: FormData) { return cancelB(p, f); }

const decide = protectedAction(OFFICE, z.object({ id: z.uuid(), claim: z.enum(["yes", "no"]) }), async (s, c) => {
  await s.db((sql) => sql`select app.decide_credit(${c.id}, ${c.claim === "yes"})`);
  return done("Saved.");
});
export async function decideCredit(p: Prev, f: FormData) { return decide(p, f); }

const pay = protectedCall(OFFICE, vendorPaymentSchema, async (s, p): Promise<ActionResult<{ id: string }>> => {
  const used = p.allocations.filter((a) => !isZero(a.amount));
  if (used.reduce((a, b) => a.plus(b.amount), new D(0)).gt(new D(p.amount).plus(p.tdsAmount))) return failField("allocations", "You have used more than was paid.");
  const [r] = await s.db((sql) => sql`select app.pay_vendor(${p.requestId}, ${p.vendorId}, ${p.paidOn}, ${p.amount}, ${p.tdsAmount}, ${p.mode}, ${p.reference}, ${p.notes}, ${sql.json(used.map((a) => ({ bill_id: a.billId, amount: a.amount })))}) as id`);
  return { ok: true, data: { id: r.id } };
});
export async function payVendor(input: unknown) { return pay(input); }
const applying = protectedAction(OFFICE, useBillPaymentSchema, async (s, a) => {
  await s.db((sql) => sql`select app.allocate_payment_made(${a.paymentId}, ${a.billId}, ${a.amount})`);
  return done("Used against the bill.");
});
export async function applyVendorPayment(p: Prev, f: FormData) { return applying(p, f); }
const unpay = protectedAction(OFFICE, cancelSchema, async (s, c) => {
  await s.db((sql) => sql`select app.cancel_payment_made(${c.id}, ${c.reason})`);
  return done("Payment cancelled. The bills it covered are due again.");
});
export async function cancelVendorPayment(p: Prev, f: FormData) { return unpay(p, f); }

const expense = protectedCall(OFFICE, expenseSchema, async (s, e): Promise<ActionResult<{ id: string }>> => {
  const [r] = await s.db((sql) => sql`select app.record_expense(${e.requestId}, ${e.date}, ${e.category}, ${e.paidTo}, ${e.description}, ${e.amount}, ${e.mode}, ${e.reference}, ${e.fileId ? [e.fileId as string] : []}::uuid[]) as id`);
  return { ok: true, data: { id: r.id } };
});
export async function recordExpense(input: unknown) { return expense(input); }
const unspend = protectedAction(OFFICE, cancelSchema, async (s, c) => {
  await s.db((sql) => sql`select app.cancel_expense(${c.id}, ${c.reason})`);
  return done("Expense cancelled.");
});
export async function cancelExpense(p: Prev, f: FormData) { return unspend(p, f); }

const limit = protectedAction(["founder"], limitSchema, async (s, l) => {
  await s.db((sql) => sql`select app.set_limit(${l.code}, ${l.days}, ${l.from}, ${l.source})`);
  return done("Saved. The old limit still applies to earlier dates.");
});
export async function setLimit(p: Prev, f: FormData) { return limit(p, f); }

const EXT = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg" } as const;
const upload = protectedAction(GOODS, z.object({ file: z.instanceof(File) }), async (s, { file }): Promise<ActionResult<StoredFile>> => {
  if (!file.size) return fail("Choose a file first.");
  if (file.size > MAX_FILE) return fail("The file must be smaller than 4 MB. Scan it in black and white, or take a photo instead.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = realType(bytes);
  if (type !== "application/pdf" && type !== "image/png" && type !== "image/jpeg") return fail("Choose a PDF, JPG or PNG file.");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const [same] = await s.db((sql) => sql`select a.file_name from attachments a left join purchase_bills b on b.id = a.bill_id left join expenses e on e.id = a.expense_id
    where a.sha256 = ${sha256} and coalesce(b.status, e.status, '') <> 'cancelled' limit 1`);
  if (same) return fail(`This same file is already here as "${same.file_name}".`);
  const path = `${randomUUID()}.${EXT[type]}`;
  const store = adminClient().storage.from("purchases");
  const { error } = await store.upload(path, bytes, { contentType: type });
  if (error) return fail("The file could not be stored. Please try again.");
  const name = file.name.replace(/[^\p{L}\p{N}._ ()-]/gu, "_").slice(-120).trim() || `file.${EXT[type]}`;
  try {
    const [a] = await s.db((sql) => sql`insert into attachments ${sql({ file_name: name, content_type: type, size: bytes.length, path, sha256 })} returning id`);
    return { ok: true, data: { id: a.id, name, type } };
  } catch (e) { await store.remove([path]); throw e; }
});
export async function uploadFile(f: FormData) { return upload(null, f); }

const removeFile = protectedAction(GOODS, z.object({ id: z.uuid() }), async (s, { id }) => {
  const [a] = await s.db((sql) => sql`delete from attachments where id = ${id} returning path`);
  if (!a) return fail("This file can no longer be deleted. Refresh the page.");
  await adminClient().storage.from("purchases").remove([a.path]);
  return done("File deleted.");
});
export async function deleteFile(p: Prev, f: FormData) { return removeFile(p, f); }
