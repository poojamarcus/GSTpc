"use server";
import { randomUUID } from "node:crypto";
import { refresh } from "next/cache";
import { z } from "zod";
import { EDITORS } from "@/lib/roles";
import { bankSchema, companySchema, gstinSchema, seriesSchema } from "@/lib/schemas/company";
import { panOfGstin } from "@/lib/tax/gstin";
import { fail, failField, protectedAction, type ActionResult } from "../action";
import { realType } from "../files";
import { adminClient } from "../supabase";

type Prev = ActionResult | null;
const done = (message: string): ActionResult => { refresh(); return { ok: true, message }; };

const company = protectedAction(EDITORS.settings, companySchema, async (s, c) => s.db(async (sql): Promise<ActionResult> => {
  if (c.pan) {
    const others = await sql`select gstin from gstin_registrations where is_active`;
    if (others.some((g) => panOfGstin(g.gstin) !== c.pan)) return failField("pan", `This does not match your GSTIN, which contains ${panOfGstin(others[0].gstin)}.`);
  }
  await sql`update company set ${sql({ legal_name: c.legalName, trade_name: c.tradeName as string | null, business_type: c.businessType as string | null, pan: c.pan as string | null, cin: c.cin as string | null,
    email: c.email, phone: c.phone, turnover_band: c.turnoverBand, upi_id: c.upiId as string | null, invoice_terms: c.invoiceTerms })}`;
  return done("Company details saved.");
}));
const gstin = protectedAction(EDITORS.settings, gstinSchema, async (s, g) => s.db(async (sql): Promise<ActionResult> => {
  const [c] = await sql`select pan from company`;
  if (c.pan && c.pan !== panOfGstin(g.gstin)) return failField("gstin", `The company PAN is ${c.pan}, but this GSTIN contains ${panOfGstin(g.gstin)}.`);
  const row = { address_line1: g.line1, address_line2: g.line2, city: g.city, pincode: g.pincode, return_frequency: g.returnFrequency, track_from: `${g.trackFrom}-01` };
  if (g.id) {
    const r = await sql`update gstin_registrations set ${sql(row)} where id = ${g.id as string} and gstin = ${g.gstin}`;
    if (!r.count) return failField("gstin", "A saved GSTIN cannot be changed. Add the new one separately.");
  } else {
    await sql`insert into gstin_registrations ${sql({ ...row, gstin: g.gstin })}`;
    if (!c.pan) await sql`update company set pan = ${panOfGstin(g.gstin)}`;
  }
  return done("GSTIN saved.");
}));
const bank = protectedAction(EDITORS.settings, bankSchema, async (s, b) => s.db(async (sql): Promise<ActionResult> => {
  await sql`update company_bank_accounts set is_active = false where is_active`;
  await sql`insert into company_bank_accounts ${sql({ account_name: b.accountName, bank_name: b.bankName, branch: b.branch as string | null, account_number: b.accountNumber, ifsc: b.ifsc })}`;
  return done("Bank account saved. It will be printed on invoices.");
}));
const series = protectedAction(EDITORS.settings, seriesSchema, async (s, x) => s.db(async (sql): Promise<ActionResult> => {
  const r = await sql`update number_series set prefix = ${x.prefix}, digits = ${x.digits}, next_number = ${x.nextNumber} where id = ${x.id}`;
  return r.count ? done("Numbering saved.") : fail("This series no longer exists.");
}));
const image = protectedAction(EDITORS.settings, z.object({ kind: z.enum(["logo", "signature"]), file: z.instanceof(File) }), async (s, { kind, file }): Promise<ActionResult> => {
  if (!file.size) return failField("file", "Choose an image first.");
  if (file.size > 1024 * 1024) return failField("file", "The image must be smaller than 1 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = realType(bytes);
  if (type !== "image/png" && type !== "image/jpeg") return failField("file", "Choose a PNG or JPG image.");
  const path = `${kind}/${randomUUID()}.${type === "image/png" ? "png" : "jpg"}`;
  const store = adminClient().storage.from("company");
  const { error } = await store.upload(path, bytes, { contentType: type });
  if (error) return fail("The image could not be stored. Please try again.");
  try {
    await s.db((sql) => sql`update company set ${sql({ [`${kind}_path`]: path })}`);
  } catch (e) { await store.remove([path]); throw e; }
  return done(kind === "logo" ? "Logo saved." : "Signature saved.");
});
export async function saveCompany(p: Prev, f: FormData) { return company(p, f); }
export async function saveGstin(p: Prev, f: FormData) { return gstin(p, f); }
export async function saveBank(p: Prev, f: FormData) { return bank(p, f); }
export async function saveSeries(p: Prev, f: FormData) { return series(p, f); }
export async function saveImage(p: Prev, f: FormData) { return image(p, f); }
