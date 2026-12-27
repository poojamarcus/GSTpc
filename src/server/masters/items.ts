import "server-only";
import type { ItemInput, ItemValues } from "@/lib/schemas/item";
import type { Sql } from "../db";
import { StaleError } from "./parties";

export type TaxOption = { id: string; name: string; isSplit: boolean; label: string };

/** Tax choices with the rate that applies today. */
export async function taxOptions(sql: Sql): Promise<TaxOption[]> {
  const rows = await sql`select c.id, c.name, c.is_split, r.rate::float8::text as rate, r.goods_share::float8::text as share, r.goods_rate::float8::text as gr, r.service_rate::float8::text as sr
    from tax_categories c left join tax_rates r on r.category_id = c.id and app.today() between r.effective_from and coalesce(r.effective_to, 'infinity')
    where c.is_active order by c.sort_order, c.name`;
  return rows.map((r) => ({
    id: r.id, name: r.name, isSplit: r.is_split,
    label: `${r.name} (${r.share ? `${r.share}% of value at ${r.gr}%, rest at ${r.sr}%` : r.rate ? `${r.rate}% today` : "no rate today"})`,
  }));
}

export async function saveItem(sql: Sql, i: ItemInput): Promise<string> {
  const row = {
    code: i.code, name: i.name, description: i.description, kind: i.kind, hsn: i.hsn, service_hsn: i.serviceHsn as string | null, unit: i.unit,
    sale_price: i.salePrice, purchase_price: i.purchasePrice, tax_category_id: i.taxCategoryId, track_stock: i.trackStock, track_serials: i.trackSerials,
    low_stock_level: i.lowStockLevel, warranty_months: i.warrantyMonths, is_active: i.isActive,
  };
  const [saved] = i.id
    ? await sql`update items set ${sql(row)} where id = ${i.id as string} and updated_at::text = ${i.version} returning id`
    : await sql`insert into items ${sql(row)} returning id`;
  if (!saved) throw new StaleError();
  return saved.id;
}

const trim = (v: string) => (v.includes(".") ? v.replace(/\.?0+$/, "") : v);
export async function loadItem(sql: Sql, id: string): Promise<ItemValues | null> {
  const [i] = await sql`select *, updated_at::text as version from items where id = ${id}`;
  return i ? {
    id: i.id, version: i.version, code: i.code, name: i.name, description: i.description, kind: i.kind, hsn: i.hsn, serviceHsn: i.service_hsn ?? "", unit: i.unit,
    salePrice: trim(i.sale_price), purchasePrice: trim(i.purchase_price), taxCategoryId: i.tax_category_id, trackStock: i.track_stock, trackSerials: i.track_serials,
    lowStockLevel: trim(i.low_stock_level), warrantyMonths: String(i.warranty_months), isActive: i.is_active,
  } : null;
}
export const turnoverBand = async (sql: Sql) => (await sql`select turnover_band from company`)[0].turnover_band as string | null;
