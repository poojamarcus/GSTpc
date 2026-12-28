import { buttonLink, Card, PageHead } from "@/components/ui/page";
import { formatDateTime } from "@/lib/dates";
import { requireScreen } from "@/server/session";

export const metadata = { title: "Copy of all data" };
export default async function Page() {
  const s = await requireScreen("/export");
  const x = await s.db(async (sql) => ({ n: (await sql`select count(*)::int as n, coalesce(ceil(sum(size) / 1048576.0), 0)::int as mb from attachments`)[0], past: await sql`select e.id, e.detail, e.created_at, p.full_name from export_log e left join profiles p on p.id = e.created_by where e.kind = 'full_export' order by e.created_at desc limit 5` }));
  return (
    <>
      <PageHead title="Copy of all data" intro="Everything recorded in the app, in files that open in Excel. Take one whenever you like." />
      <div className="max-w-2xl space-y-6">
        <Card title="Download"><div className="flex flex-wrap gap-3"><a href="/files/export" className={`${buttonLink} bg-brand text-white hover:bg-brand-dark`}>Records only</a><a href="/files/export?files=1" className={`${buttonLink} border border-line bg-card hover:border-brand`}>Records and uploaded files</a></div>
          <p className="mt-3 text-sm text-muted">{x.n.n === 0 ? "No files are uploaded yet." : `There ${x.n.n === 1 ? "is 1 uploaded file" : `are ${x.n.n} uploaded files`}, about ${x.n.mb} MB.`} The copy is a ZIP file and can take a minute.</p>
          <p className="mt-3 text-sm">It holds bank details, customer details and prices. Keep it where only you can open it. Each download is recorded, and you get an alert.</p></Card>
        {x.past.length > 0 && <Card title="Last downloads"><ul className="space-y-1">{x.past.map((p) => <li key={p.id}>{formatDateTime(p.created_at)}, {p.full_name}<span className="block text-sm text-muted">{p.detail}</span></li>)}</ul></Card>}
      </div>
    </>
  );
}
