import { Card, PageHead, RowList, Search } from "@/components/ui/page";
import { searchAll } from "@/server/reports/search";
import { requireStage } from "@/server/session";

export const metadata = { title: "Search" };
export default async function Page({ searchParams }: PageProps<"/search">) {
  // Open to every role: the search itself leaves out what a role may not see.
  const s = await requireStage("ready"), v = (await searchParams).q, q = typeof v === "string" ? v.trim().slice(0, 100) : "";
  const hits = q.length < 2 ? [] : await s.db((sql) => searchAll(sql, q, s.role));
  return (
    <>
      <PageHead title="Search" intro="Finds document numbers, names, GSTINs, phone numbers, serial numbers and payment references." />
      <Search q={q} label="Search everything" />
      {q.length < 2 ? <Card><p className="text-muted">Type at least 2 characters.</p></Card> : hits.length === 0 ? <Card><p className="text-muted">Nothing matches &quot;{q}&quot;.</p></Card>
        : <div className="space-y-6">{hits.map((h) => <section key={h.name} aria-label={h.name}><h2 className="mb-2 font-semibold">{h.name}</h2><RowList empty="" rows={h.rows.map((r) => ({ id: r.id, href: r.href, title: r.title, detail: r.detail, side: r.date ? r.date.split("-").reverse().join("-") : undefined }))} />
          {h.rows.length === 20 && <p className="mt-2 text-sm text-muted">Showing the first 20. Type more to narrow it down.</p>}</section>)}</div>}
    </>
  );
}
