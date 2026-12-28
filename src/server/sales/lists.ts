import "server-only";
import type { SaleAddress, SaleCategory, SaleCustomer, SaleGstin, SaleItem } from "@/lib/sales/types";
import type { Sql } from "../db";

const none = "00000000-0000-0000-0000-000000000000";
/** With ids: just those records, active or not. Without: everything in use, for the pickers. */
export async function loadCustomers(sql: Sql, ids?: string[]): Promise<SaleCustomer[]> {
  const rows = await sql`select id, name, gstin, registration, credit_days from customers where ${ids ? sql`id = any(${ids.length ? ids : [none]}::uuid[])` : sql`is_active`} order by lower(name)`;
  const addresses = await sql`select a.id, a.customer_id, a.kind, a.label, a.line1, a.city, a.state_code from addresses a join customers c on c.id = a.customer_id
    where a.is_active and ${ids ? sql`c.id = any(${ids.length ? ids : [none]}::uuid[])` : sql`c.is_active`} order by a.kind, a.created_at`;
  const by = Map.groupBy(addresses, (a) => a.customer_id as string);
  return rows.map((c) => ({ id: c.id, name: c.name, gstin: c.gstin, registration: c.registration, creditDays: c.credit_days,
    addresses: (by.get(c.id) ?? []).map((a): SaleAddress => ({ id: a.id, kind: a.kind, stateCode: a.state_code, text: [a.label, a.line1, a.city].filter(Boolean).join(", ") })) }));
}
export async function loadItems(sql: Sql, ids: string[], all: boolean): Promise<SaleItem[]> {
  const rows = await sql`select i.*, coalesce(s.quantity, 0)::float8::text as on_hand from items i left join stock_on_hand s on s.item_id = i.id
    where i.id = any(${ids.length ? ids : [none]}::uuid[]) or (${all} and i.is_active) order by lower(i.name)`;
  return rows.map((i) => ({ id: i.id, code: i.code, name: i.name, description: i.description, kind: i.kind, hsn: i.hsn, serviceHsn: i.service_hsn, unit: i.unit,
    salePrice: i.sale_price.replace(/\.?0+$/, "") || "0", taxCategoryId: i.tax_category_id, trackStock: i.track_stock, trackSerials: i.track_serials, onHand: i.on_hand }));
}
export async function loadCategories(sql: Sql): Promise<SaleCategory[]> {
  const cats = await sql`select id, name, is_exempt from tax_categories order by sort_order, name`;
  const rates = Map.groupBy(await sql`select * from tax_rates order by effective_from desc`, (r) => r.category_id as string);
  return cats.map((c) => ({ id: c.id, name: c.name, isExempt: c.is_exempt, rates: (rates.get(c.id) ?? []).map((r) => ({
    from: r.effective_from, to: r.effective_to, rate: r.rate, goodsShare: r.goods_share, goodsRate: r.goods_rate, serviceRate: r.service_rate })) }));
}
export async function loadGstins(sql: Sql): Promise<SaleGstin[]> {
  return (await sql`select id, gstin, state_code from gstin_registrations where is_active order by created_at`).map((g) => ({ id: g.id, gstin: g.gstin, stateCode: g.state_code }));
}
export const byId = <T extends { id: string }>(list: T[]) => new Map(list.map((x) => [x.id, x]));
