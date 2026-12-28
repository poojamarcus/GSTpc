import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Message } from "@/components/ui/message";
import { PageHead, RowList, Search } from "@/components/ui/page";
import { canEdit } from "@/lib/roles";
import { emptyItem, hsnDigits, ITEM_KINDS, type ItemKind } from "@/lib/schemas/item";
import { formatINR } from "@/lib/tax/money";
import type { Sql } from "@/server/db";
import { loadItem, taxOptions, turnoverBand } from "@/server/masters/items";
import { requireScreen } from "@/server/session";
import { ItemForm } from "./form";

const LIMIT = 200;

export async function ItemList({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requireScreen("/items");
  const p = await searchParams;
  const q = typeof p.q === "string" ? p.q.trim().slice(0, 100) : "";
  const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  const [rows, short, digits] = await s.db(async (sql) => {
    const d = hsnDigits(await turnoverBand(sql));
    return [
      await sql`select i.*, c.name as tax from items i join tax_categories c on c.id = i.tax_category_id
        where i.name ilike ${like} or i.code ilike ${like} or i.hsn like ${like} order by i.is_active desc, lower(i.name) limit ${LIMIT + 1}`,
      (await sql`select count(*)::int as n from items where is_active and length(hsn) < ${d}`)[0].n as number, d] as const;
  });
  const editor = canEdit(s.role, "items");
  return (
    <>
      <PageHead title="Items and services" action={editor ? { href: "/items/new", label: "Add item" } : undefined} />
      {p.saved && <div className="mb-4"><Message tone="ok">Saved.</Message></div>}
      {short > 0 && <div className="mb-4"><Message tone="error">{short} item(s) have an HSN code shorter than the {digits} digits your turnover needs. Open each one and complete it.</Message></div>}
      <Search q={q} label="Search by name, code or HSN" />
      <RowList empty={q ? `Nothing matches "${q}".` : `No items yet.${editor ? " Add your first item, or bring in a list with Import from Excel." : ""}`}
        rows={rows.slice(0, LIMIT).map((r) => ({ id: r.id, href: `/items/${r.id}`, title: `${r.code}  ${r.name}`, off: !r.is_active,
          detail: `${ITEM_KINDS[r.kind as ItemKind]}, ${r.kind === "goods" || r.kind === "solar_epc" ? "HSN" : "SAC"} ${r.hsn}, ${r.tax}`, side: `Rs ${formatINR(r.sale_price)} per ${r.unit}` }))} />
      {rows.length > LIMIT && <p className="mt-3 text-sm text-muted">Showing the first {LIMIT}. Search to find others.</p>}
    </>
  );
}

const lists = async (sql: Sql) => ({
  taxes: await taxOptions(sql),
  units: (await sql<{ code: string; name: string }[]>`select code, name from units order by code <> 'NOS', name`).map((x) => ({ ...x })),
  minDigits: hsnDigits(await turnoverBand(sql)),
});
export async function ItemNew() {
  const s = await requireScreen("/items");
  if (!canEdit(s.role, "items")) notFound();
  return <><PageHead title="Add item" /><ItemForm values={emptyItem()} readOnly={false} {...await s.db(lists)} /></>;
}
export async function ItemEdit({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireScreen("/items");
  const { id } = await params;
  const values = z.uuid().safeParse(id).success ? await s.db((sql) => loadItem(sql, id)) : null;
  if (!values) notFound();
  return <><PageHead title={values.name} />{values.trackStock && <p className="-mt-4 mb-4"><Link href={`/stock/${id}`} className="text-brand underline">Stock of this item</Link></p>}<ItemForm key={values.version} values={values} readOnly={!canEdit(s.role, "items")} {...await s.db(lists)} /></>;
}
