"use server";
import { refresh } from "next/cache";
import { z } from "zod";
import { EDITORS } from "@/lib/roles";
import { hsnDigits, itemSchema } from "@/lib/schemas/item";
import { customerSchema, vendorSchema } from "@/lib/schemas/party";
import { newCategorySchema, newRateSchema } from "@/lib/schemas/company";
import { check, fail, failField, protectedAction, protectedCall, STALE, type ActionResult } from "../action";
import { saveItem, turnoverBand } from "../masters/items";
import { saveParty, StaleError } from "../masters/parties";

type Saved = ActionResult<{ id: string }>;
async function saving(run: () => Promise<string>, message: string): Promise<Saved> {
  try {
    const id = await run();
    refresh();
    return { ok: true, message, data: { id } };
  } catch (e) {
    if (e instanceof StaleError) return fail(STALE);
    throw e;
  }
}

const customer = protectedCall(EDITORS.customers, customerSchema, (s, p) => saving(() => s.db((sql) => saveParty(sql, "customers", p)), "Customer saved."));
const vendor = protectedCall(EDITORS.vendors, vendorSchema, (s, p) => saving(() => s.db((sql) => saveParty(sql, "vendors", p)), "Vendor saved."));
// The HSN rule depends on turnover, which must come from the database, so the input is checked inside.
const item = protectedCall(EDITORS.items, z.record(z.string(), z.unknown()), async (s, raw): Promise<Saved> => {
  const band = await s.db(turnoverBand);
  const { data, problem } = check(itemSchema(hsnDigits(band)), raw);
  return problem ?? saving(() => s.db((sql) => saveItem(sql, data)), "Item saved.");
});
export async function saveCustomer(input: unknown) { return customer(input); }
export async function saveVendor(input: unknown) { return vendor(input); }
export async function saveItemAction(input: unknown) { return item(input); }

const rate = protectedAction(EDITORS.taxRates, newRateSchema, async (s, r) => s.db(async (sql): Promise<ActionResult> => {
  const [c] = await sql`select is_split from tax_categories where id = ${r.categoryId}`;
  if (!c) return fail("This tax rate no longer exists.");
  for (const f of (c.is_split ? ["goodsShare", "goodsRate", "serviceRate"] : ["rate"]) as (keyof typeof r)[]) if (r[f] === null) return failField(f, "Enter a percentage.");
  const [open] = await sql`select id, effective_from from tax_rates where category_id = ${r.categoryId} and effective_to is null for update`;
  if (open && r.effectiveFrom <= open.effective_from) return failField("effectiveFrom", "Choose a date after the start of the current rate.");
  if (open) await sql`update tax_rates set effective_to = ${r.effectiveFrom}::date - 1 where id = ${open.id}`;
  await sql`insert into tax_rates ${sql({ category_id: r.categoryId, effective_from: r.effectiveFrom, source: r.source, ...(c.is_split
    ? { goods_share: r.goodsShare as string, goods_rate: r.goodsRate as string, service_rate: r.serviceRate as string } : { rate: r.rate as string }) })}`;
  refresh();
  return { ok: true, message: "New rate saved. Documents dated before it keep the old rate." };
}));
const category = protectedAction(EDITORS.taxRates, newCategorySchema, async (s, c) => s.db(async (sql): Promise<ActionResult> => {
  const code = `${c.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 30)}_${Date.now().toString(36)}`;
  const [row] = await sql`insert into tax_categories (code, name) values (${code}, ${c.name}) returning id`;
  await sql`insert into tax_rates ${sql({ category_id: row.id, rate: c.rate, effective_from: c.effectiveFrom, source: c.source })}`;
  refresh();
  return { ok: true, message: `${c.name} was added.` };
}));
type Prev = ActionResult | null;
export async function addRate(p: Prev, f: FormData) { return rate(p, f); }
export async function addCategory(p: Prev, f: FormData) { return category(p, f); }
