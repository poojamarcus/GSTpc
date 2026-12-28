import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { Message } from "@/components/ui/message";
import { formatDateTime } from "@/lib/dates";
import { Dashboard } from "@/features/reports/home";
import { canEdit, canOpen } from "@/lib/roles";
import { markAllRead } from "@/server/actions/notifications";
import { contextFrom } from "@/server/reports/context";
import { loadDashboard } from "@/server/reports/dashboard";
import { requireScreen } from "@/server/session";

type Alert = { id: string; title: string; body: string; href: string | null; read_at: Date | null; created_at: Date };
const AlertList = ({ alerts }: { alerts: Alert[] }) => (
  <ul className="mt-3 divide-y divide-line rounded-lg border border-line bg-card">
    {alerts.map((a) => (
      <li key={a.id} className="p-4">
        <p className={a.read_at ? "" : "font-semibold"}>{a.href ? <Link href={a.href} className="text-brand underline-offset-2 hover:underline">{a.title}</Link> : a.title}</p>
        <p className="text-sm text-muted">{a.body}</p>
        <p className="mt-1 text-sm text-muted">{formatDateTime(a.created_at)}</p>
      </li>
    ))}
  </ul>
);

export default async function Home({ searchParams }: PageProps<"/">) {
  const s = await requireScreen("/");
  const q = await searchParams, denied = q.denied;
  // The daily job does this too. Here it means nobody misses a reminder when that job is not set up.
  if (canOpen(s.role, "/returns")) await s.db((sql) => sql`select app.send_filing_reminders()`);
  if (canEdit(s.role, "stock")) await s.db((sql) => sql`select app.send_stock_alerts()`);
  const { c, d } = await s.db(async (sql) => { const c = await contextFrom(sql, q); return { c, d: await loadDashboard(sql, c, s.role) }; });
  const alerts = await s.db((sql) => sql<Alert[]>`
    select id, title, body, href, read_at, created_at from notifications order by created_at desc limit 20`);
  const unread = alerts.filter((a) => !a.read_at).length;
  return (
    <>
      {denied && <div className="mb-4"><Message tone="error">Your role does not allow that screen.</Message></div>}
      <h1 className="text-2xl font-semibold">Hello, {s.fullName}</h1>
      <p className="mt-1 text-muted">You are signed in as {s.roleName}.</p>
      <div className="mt-6"><Dashboard c={c} d={d} /></div>
      <section className="mt-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Alerts{unread > 0 && ` (${unread} new)`}</h2>
          {unread > 0 && <ActionForm action={markAllRead} submit="Mark all as read" busy="Saving..." className="" />}
        </div>
        {alerts.length === 0
          ? <p className="mt-3 rounded-lg border border-line bg-card p-4 text-muted">No alerts. Filing reminders and low stock appear here, and for the founder also new devices, new users and role changes.</p>
          : <>{/* Unread alerts are never folded away: one may be an overdue return. */}
              {unread > 0 ? <AlertList alerts={alerts.filter((a) => !a.read_at)} /> : <p className="mt-3 text-muted">Nothing new.</p>}
              {unread < alerts.length && <details className="mt-3"><summary className="cursor-pointer text-sm text-brand underline underline-offset-2">Alerts already read</summary><AlertList alerts={alerts.filter((a) => a.read_at)} /></details>}</>}
      </section>
    </>
  );
}
