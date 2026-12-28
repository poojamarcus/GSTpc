import "server-only";
import type { Source } from "@/features/purchases/editor";
import { D } from "@/lib/tax/money";
import type { PurchaseLineValues } from "@/lib/schemas/purchases";
import type { Sql } from "../db";
import { plain } from "../sales/documents";
import { lineValues, type PurchaseLineRow } from "./documents";

const keyOf = (l: { item_id: string | null; name: string }) => l.item_id ?? l.name.trim().toLowerCase();
const LIMIT = 200;

/** Orders and receipts a bill can be compared with, with the lines still to be billed. */
export async function loadSources(sql: Sql, keep: { orderId?: string; receiptId?: string } = {}): Promise<{ orders: Source[]; receipts: Source[] }> {
  const orders = await sql`select id, number, document_date, vendor_id, gstin_id, project_id from purchase_orders where status in ('sent', 'closed') order by (id = ${keep.orderId || null}) desc nulls last, document_date desc limit ${LIMIT}`;
  const receipts = await sql`select id, number, received_on, vendor_id, gstin_id, purchase_order_id, (select project_id from purchase_orders o where o.id = purchase_order_id) as project_id from goods_receipts where status = 'received' order by (id = ${keep.receiptId || null}) desc nulls last, received_on desc limit ${LIMIT}`;
  const orderIds = [...new Set([...orders.map((o) => o.id as string), ...receipts.map((r) => r.purchase_order_id as string).filter(Boolean)])];
  const lines = Map.groupBy(await sql<(PurchaseLineRow & { document_id: string })[]>`select * from purchase_order_lines where document_id = any(${orderIds}::uuid[]) order by position`, (l) => l.document_id);
  const received = Map.groupBy(await sql`select order_id, key, received from order_lines_progress where order_id = any(${orderIds}::uuid[])`, (r) => r.order_id as string);
  const billed = new Map((await sql`select b.purchase_order_id || coalesce(l.item_id::text, lower(trim(l.name))) as k, sum(l.quantity) as q from purchase_bill_lines l join purchase_bills b on b.id = l.document_id
    where b.status = 'approved' and b.document_type = 'bill' and b.purchase_order_id = any(${orderIds}::uuid[]) group by 1`).map((r) => [r.k as string, r.q as string]));
  const got = await sql`select l.*, i.hsn, i.purchase_price from goods_receipt_lines l left join items i on i.id = l.item_id where l.receipt_id = any(${receipts.map((r) => r.id as string)}::uuid[]) order by l.position`;

  const remaining = (id: string): PurchaseLineValues[] => {
    const came = new Map((received.get(id) ?? []).map((r) => [r.key as string, new D(r.received)]));
    const any = [...came.values()].some((q) => q.gt(0));
    const left = new Map<string, InstanceType<typeof D>>();
    return (lines.get(id) ?? []).flatMap((l) => {
      const k = keyOf(l);
      // Once goods have come, a bill should cover what came. Lines that never "arrive", such as freight, are added by hand.
      const free = left.get(k) ?? (any ? came.get(k) ?? new D(0) : (lines.get(id) ?? []).filter((x) => keyOf(x) === k).reduce((a, x) => a.plus(x.quantity), new D(0))).minus(billed.get(id + k) ?? 0);
      const q = D.min(free, l.quantity);
      left.set(k, free.minus(q));
      return q.gt(0) ? [{ ...lineValues(l), quantity: plain(q.toFixed(3)) }] : [];
    });
  };
  return {
    orders: orders.map((o) => ({ id: o.id, number: o.number, date: o.document_date, vendorId: o.vendor_id, gstinId: o.gstin_id, orderId: o.id, projectId: o.project_id ?? "", lines: remaining(o.id) })),
    receipts: receipts.map((r) => ({ id: r.id, number: r.number, date: r.received_on, vendorId: r.vendor_id, gstinId: r.gstin_id, orderId: r.purchase_order_id ?? "", projectId: r.project_id ?? "",
      lines: got.filter((l) => l.receipt_id === r.id).map((l) => {
        const o = (lines.get(r.purchase_order_id) ?? []).find((x) => keyOf(x) === keyOf(l as unknown as PurchaseLineRow));
        const base = o ? lineValues(o) : { itemId: l.item_id ?? "", name: l.name, description: "", hsn: l.hsn ?? "", unit: l.unit, unitPrice: plain(l.purchase_price ?? "0"), discountPercent: "0", rate: "", credit: "eligible" as const };
        return { ...base, quantity: plain(l.quantity) };
      }) })),
  };
}
export type OpenBill = { id: string; vendorId: string; vendor: string; number: string; date: string; due: string; balance: string; msmeDate: string | null; creditDate: string | null };
export const openBills = async (sql: Sql, vendor?: string): Promise<OpenBill[]> => (await sql`select b.id, b.vendor_id, v.name, b.bill_number, b.bill_date, coalesce(b.due_date, b.bill_date) as due, x.balance, x.msme_date, x.credit_date
  from purchase_bills b join bill_balances x on x.id = b.id join vendors v on v.id = b.vendor_id where x.balance > 0 ${vendor ? sql`and b.vendor_id = ${vendor}` : sql``} order by due, b.bill_date`)
  .map((b) => ({ id: b.id, vendorId: b.vendor_id, vendor: b.name, number: b.bill_number, date: b.bill_date, due: b.due, balance: b.balance, msmeDate: b.msme_date, creditDate: b.credit_date }));
