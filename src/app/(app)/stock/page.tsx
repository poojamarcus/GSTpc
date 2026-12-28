import { clsx } from "clsx";
import { Card, PageHead } from "@/components/ui/page";
import { canEdit } from "@/lib/roles";
import { todayInIndia } from "@/lib/tax/dates";
import { plain } from "@/server/sales/documents";
import { requireScreen } from "@/server/session";
import { StockForm } from "./controls";

export const metadata = { title: "Stock" };
export default async function Stock() {
  const s = await requireScreen("/stock");
  const rows = await s.db((sql) => sql`select i.id, i.code, i.name, i.unit, i.track_serials, i.low_stock_level, h.quantity, h.quantity <= i.low_stock_level and (i.low_stock_level > 0 or h.quantity < 0) as low
    from stock_on_hand h join items i on i.id = h.item_id where i.is_active order by lower(i.name)`);
  return (
    <>
      <PageHead title="Stock" intro="Invoices and delivery challans take goods out of stock. Returned goods come back with a credit note." />
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_320px]">
        {rows.length ? (
          <ul className="divide-y divide-line rounded-lg border border-line bg-card">
            {rows.map((r) => <li key={r.id} className="flex justify-between gap-4 px-4 py-3"><span><span className="font-medium">{r.name}</span><span className="block text-sm text-muted">{r.code}{r.track_serials && ", with serial numbers"}</span></span>
              <span className={clsx("text-right tabular-nums", r.low && "text-danger")}>{plain(r.quantity)} {r.unit}{r.low && <span className="block text-sm">{Number(r.quantity) < 0 ? "Below zero" : "Low"}</span>}</span></li>)}
          </ul>
        ) : <Card><p className="text-muted">No items with stock. Open an item and turn on &quot;Keep stock of this item&quot;.</p></Card>}
        {rows.length > 0 && canEdit(s.role, "stock") && <Card title="Enter opening stock or a correction"><StockForm today={todayInIndia()} items={rows.map((r) => ({ id: r.id, label: `${r.code}  ${r.name}`, serials: r.track_serials }))} /></Card>}
      </div>
    </>
  );
}
