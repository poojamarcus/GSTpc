import { Card, PageHead } from "@/components/ui/page";
import { canEdit } from "@/lib/roles";
import { requireScreen } from "@/server/session";
import { AddRate, AddCategory } from "./controls";

export const metadata = { title: "Tax rates" };
type Rate = { id: string; category_id: string; rate: string | null; goods_share: string | null; goods_rate: string | null; service_rate: string | null; effective_from: string; effective_to: string | null; source: string };
const day = (iso: string) => iso.split("-").reverse().join("-");
const pct = (v: string | null) => `${Number(v)}%`;

export default async function TaxRates() {
  const s = await requireScreen("/tax-rates");
  const [cats, rates] = await s.db(async (sql) => [
    await sql<{ id: string; name: string; is_split: boolean; warning: string }[]>`select id, name, is_split, warning from tax_categories where is_active order by sort_order, name`,
    await sql<Rate[]>`select * from tax_rates order by effective_from desc`,
  ] as const);
  const editor = canEdit(s.role, "taxRates");
  return (
    <>
      <PageHead title="Tax rates" intro="The date on a document decides which rate applies. When a rate changes, add the new one here with its start date. Old documents keep the old rate." />
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_300px]">
        <div className="space-y-4">
          {cats.map((c) => (
            <Card key={c.id} title={c.name}>
              <ul className="space-y-3">
                {rates.filter((r) => r.category_id === c.id).map((r) => (
                  <li key={r.id}>
                    <p><span className="font-medium">{c.is_split ? `${pct(r.goods_share)} of value at ${pct(r.goods_rate)}, the rest at ${pct(r.service_rate)}` : pct(r.rate)}</span>{" "}
                      <span className="text-muted">from {day(r.effective_from)}{r.effective_to ? ` to ${day(r.effective_to)}` : ""}</span></p>
                    <p className="text-sm text-muted">Source: {r.source}</p>
                  </li>
                ))}
              </ul>
              {c.warning && <p className="mt-3 rounded-md border border-sun bg-sun/10 px-3 py-2 text-sm">{c.warning}</p>}
              {editor && <AddRate category={{ id: c.id, name: c.name, isSplit: c.is_split }} />}
            </Card>
          ))}
        </div>
        {editor && <AddCategory />}
      </div>
    </>
  );
}
