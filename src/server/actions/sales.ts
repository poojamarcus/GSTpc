"use server";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ROLES } from "@/lib/roles";
import { CONVERT, DOCS, type DocType } from "@/lib/sales/types";
import { cancelSchema, draftSchema, paymentSchema, stockSchema, useAdvanceSchema } from "@/lib/schemas/sales";
import { treatmentOf } from "@/lib/sales/compute";
import { taxInsideAdvance } from "@/lib/tax/advance";
import { D } from "@/lib/tax/money";
import { isState } from "@/lib/tax/states";
import { fail, failField, protectedAction, protectedCall, type ActionResult } from "../action";
import { copyAs, issueDraft, saveDraft as save } from "../sales/documents";
import { loadCategories, loadCustomers, loadGstins } from "../sales/lists";

type Prev = ActionResult | null;
const WRITE = ROLES.filter((r) => r !== "ca"); // the database decides per document
const docType = z.enum(Object.keys(DOCS) as [DocType, ...DocType[]]);

const draft = protectedCall(WRITE, draftSchema, (s, d) => s.db(async (sql) => {
  return save(sql, d);
}));
export async function saveDraft(input: unknown) { return draft(input); }

const issue = protectedCall(WRITE, z.object({ type: docType, id: z.uuid(), version: z.string().max(60) }), async (s, d): Promise<ActionResult<{ number: string }>> => {
  const number = await s.db((sql) => issueDraft(sql, d.type, d.id, d.version));
  return { ok: true, data: { number } };
});
export async function issueDocument(input: unknown) { return issue(input); }

const discard = protectedCall(WRITE, z.object({ type: docType, id: z.uuid() }), async (s, d): Promise<ActionResult> => {
  const r = await s.db((sql) => sql`delete from ${sql(DOCS[d.type].table)} where id = ${d.id} and status = 'draft'`);
  return r.count ? { ok: true } : fail("This draft can no longer be discarded. Refresh the page.");
});
export async function discardDraft(input: unknown) { return discard(input); }

const copy = protectedAction(WRITE, z.object({ from: docType, id: z.uuid(), to: docType }), async (s, c): Promise<ActionResult> => {
  if (c.to !== c.from && !CONVERT[c.from].includes(c.to)) return fail("This cannot be converted.");
  const r = await s.db((sql) => copyAs(sql, c.from, c.id, c.to));
  if (!r.ok) return fail([r.error, ...Object.values(r.fields ?? {})].join(" "));
  return { ok: true, data: `/${DOCS[c.to].section}/${r.data!.id}` };
});
export async function copyDocument(p: Prev, f: FormData): Promise<ActionResult> {
  const r = await copy(p, f);
  if (r.ok) redirect(r.data as string);
  return r;
}

const cancel = protectedAction(WRITE, cancelSchema, async (s, c): Promise<ActionResult> => {
  await s.db((sql) => sql`select app.cancel_document(${c.type}, ${c.id}, ${c.reason})`);
  refresh();
  return { ok: true, message: "Cancelled. The number stays in the list and is not used again." };
});
export async function cancelDocument(p: Prev, f: FormData) { return cancel(p, f); }

const OFFICE = ["founder", "accountant"] as const;
const payment = protectedCall(OFFICE, paymentSchema, (s, p) => s.db(async (sql): Promise<ActionResult<{ id: string }>> => {
  const total = new D(p.amount).plus(p.tdsAmount);
  const used = p.allocations.filter((a) => !new D(a.amount).isZero());
  if (used.reduce((a, b) => a.plus(b.amount), new D(0)).gt(total)) return failField("allocations", "You have used more than was received.");
  let voucher = null;
  if (p.advance) {
    const gstin = (await loadGstins(sql)).find((g) => g.id === p.gstinId);
    const [customer] = await loadCustomers(sql, [p.customerId]);
    const known = p.advancePlace === "" || isState(p.advancePlace) || p.advancePlace === "96";
    if (!gstin || !customer || !known) return failField("advancePlace", "Choose a state.");
    // Rule 50: when the kind of supply is not known, it is treated as inter-state.
    const interState = customer.registration === "sez" || customer.registration === "overseas" || p.advancePlace !== gstin.stateCode;
    let tax = { parts: [] as unknown[], taxable: total.toFixed(2), cgst: "0.00", sgst: "0.00", igst: "0.00" };
    if (p.advanceCategoryId) {
      const c = (await loadCategories(sql)).find((x) => x.id === p.advanceCategoryId);
      const t = c && treatmentOf("service", "", null, c, p.receivedOn);
      if (!t) return failField("advanceCategoryId", "No tax rate is recorded for this date.");
      tax = taxInsideAdvance(total.toFixed(2), t, interState);
    }
    voucher = { ...tax, description: p.advanceFor, place_of_supply: p.advancePlace };
  }
  const [r] = await sql`select app.record_payment(${p.requestId}, ${p.gstinId}, ${p.customerId}, ${p.receivedOn}, ${p.amount}, ${p.tdsAmount}, ${p.mode}, ${p.reference}, ${p.notes},
    ${sql.json(used.map((a) => ({ invoice_id: a.invoiceId, amount: a.amount })))}, ${voucher ? sql.json(voucher as never) : null}) as id`;
  return { ok: true, data: { id: r.id } };
}));
export async function recordPayment(input: unknown) { return payment(input); }

const applying = protectedAction(OFFICE, useAdvanceSchema, async (s, a): Promise<ActionResult> => {
  await s.db((sql) => sql`select app.allocate_payment(${a.paymentId}, ${a.invoiceId}, ${a.amount})`);
  refresh();
  return { ok: true, message: "Used against the invoice." };
});
export async function applyPayment(p: Prev, f: FormData) { return applying(p, f); }

const bounce = protectedAction(OFFICE, cancelSchema, async (s, c): Promise<ActionResult> => {
  await s.db((sql) => sql`select app.cancel_payment(${c.id}, ${c.reason})`);
  refresh();
  return { ok: true, message: "Payment cancelled. The invoices it covered are due again." };
});
export async function cancelPayment(p: Prev, f: FormData) { return bounce(p, f); }

const stock = protectedAction(["founder", "accountant", "store"], stockSchema, async (s, x): Promise<ActionResult> => {
  const q = x.direction === "out" && x.reason === "adjustment" ? `-${x.quantity}` : x.quantity;
  await s.db((sql) => sql`select app.adjust_stock(${x.itemId}, ${x.date}, ${q}, ${x.reason}, ${x.note}, ${x.serials}::text[])`);
  refresh();
  return { ok: true, message: "Stock saved." };
});
export async function adjustStock(p: Prev, f: FormData) { return stock(p, f); }
