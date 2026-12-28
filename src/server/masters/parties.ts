import "server-only";
import type { CustomerInput, PartyKind, PartyValues, VendorInput } from "@/lib/schemas/party";
import { panOfGstin } from "@/lib/tax/gstin";
import type { Sql } from "../db";

export class StaleError extends Error {}

/** Saves a customer or vendor with addresses and contacts. Used by the form and the Excel import. */
export async function saveParty(sql: Sql, kind: PartyKind, p: CustomerInput | VendorInput): Promise<string> {
  const row: Record<string, string | number | boolean | null> = {
    name: p.name, registration: p.registration, gstin: p.gstin || null, pan: p.gstin ? panOfGstin(p.gstin) : (p.pan as string | null),
    credit_days: p.creditDays, opening_balance: p.openingBalance, opening_date: p.openingDate as string | null, notes: p.notes, is_active: p.isActive,
  };
  if ("msmeStatus" in p) Object.assign(row, { msme_status: p.msmeStatus, msme_agreement: p.msmeAgreement, udyam_number: p.udyamNumber });

  const id = p.id as string | null;
  const [saved] = id
    ? await sql`update ${sql(kind)} set ${sql(row)} where id = ${id} and updated_at::text = ${p.version} returning id`
    : await sql`insert into ${sql(kind)} ${sql(row)} returning id`;
  if (!saved) throw new StaleError();
  const owner = kind === "customers" ? "customer_id" : "vendor_id";

  // Removed rows are switched off, not deleted: old documents may point to them.
  const kept = (list: { id: unknown }[]) => list.map((x) => x.id as string | null).filter((x) => x !== null);
  if (id) {
    await sql`update addresses set is_active = false where ${sql(owner)} = ${id} and is_active and not (id = any(${kept(p.addresses)}::uuid[]))`;
    await sql`update contacts set is_active = false where ${sql(owner)} = ${id} and is_active and not (id = any(${kept(p.contacts)}::uuid[]))`;
  }
  for (const a of p.addresses) {
    const v = { kind: a.kind, label: a.label, line1: a.line1, line2: a.line2, city: a.city, state_code: a.stateCode, pincode: a.pincode, country: a.country };
    if (a.id) await sql`update addresses set ${sql(v)} where id = ${a.id as string} and ${sql(owner)} = ${saved.id}`;
    else await sql`insert into addresses ${sql({ ...v, [owner]: saved.id as string })}`;
  }
  for (const c of p.contacts) {
    const v = { name: c.name, phone: c.phone, email: c.email };
    if (c.id) await sql`update contacts set ${sql(v)} where id = ${c.id as string} and ${sql(owner)} = ${saved.id}`;
    else await sql`insert into contacts ${sql({ ...v, [owner]: saved.id as string })}`;
  }
  return saved.id;
}

export async function loadParty(sql: Sql, kind: PartyKind, id: string): Promise<PartyValues | null> {
  const [p] = await sql`select *, updated_at::text as version from ${sql(kind)} where id = ${id}`;
  if (!p) return null;
  const owner = kind === "customers" ? "customer_id" : "vendor_id";
  const addresses = await sql`select * from addresses where ${sql(owner)} = ${id} and is_active order by kind, created_at, id`;
  const contacts = await sql`select * from contacts where ${sql(owner)} = ${id} and is_active order by created_at, id`;
  return {
    id: p.id, version: p.version, name: p.name, registration: p.registration, gstin: p.gstin ?? "", pan: p.pan ?? "", creditDays: String(p.credit_days),
    openingBalance: p.opening_balance, openingDate: p.opening_date ?? "", notes: p.notes, isActive: p.is_active,
    msmeStatus: p.msme_status ?? "not_msme", msmeAgreement: p.msme_agreement ?? false, udyamNumber: p.udyam_number ?? "",
    addresses: addresses.map((a) => ({ id: a.id, kind: a.kind, label: a.label, line1: a.line1, line2: a.line2, city: a.city, stateCode: a.state_code, pincode: a.pincode, country: a.country })),
    contacts: contacts.map((c) => ({ id: c.id, name: c.name, phone: c.phone, email: c.email })),
  };
}
