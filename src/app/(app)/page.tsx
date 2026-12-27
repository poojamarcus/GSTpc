import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { Message } from "@/components/ui/message";
import { formatDateTime } from "@/lib/dates";
import { markAllRead } from "@/server/actions/notifications";
import { requireScreen } from "@/server/session";

export default async function Home({ searchParams }: PageProps<"/">) {
  const s = await requireScreen("/");
  const denied = (await searchParams).denied;
  const alerts = await s.db((sql) => sql<{ id: string; title: string; body: string; href: string | null; read_at: Date | null; created_at: Date }[]>`
    select id, title, body, href, read_at, created_at from notifications order by created_at desc limit 20`);
  const unread = alerts.filter((a) => !a.read_at).length;
  return (
    <>
      {denied && <div className="mb-4"><Message tone="error">Your role does not allow that screen.</Message></div>}
      <h1 className="text-2xl font-semibold">Hello, {s.fullName}</h1>
      <p className="mt-1 text-muted">You are signed in as {s.roleName}.</p>
      <section className="mt-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Alerts{unread > 0 && ` (${unread} new)`}</h2>
          {unread > 0 && <ActionForm action={markAllRead} submit="Mark all as read" busy="Saving..." className="" />}
        </div>
        {alerts.length === 0
          ? <p className="mt-3 rounded-lg border border-line bg-card p-4 text-muted">No alerts. New devices, new users and role changes will appear here for the founder.</p>
          : <ul className="mt-3 divide-y divide-line rounded-lg border border-line bg-card">
              {alerts.map((a) => (
                <li key={a.id} className="p-4">
                  <p className={a.read_at ? "" : "font-semibold"}>{a.href ? <Link href={a.href} className="text-brand underline-offset-2 hover:underline">{a.title}</Link> : a.title}</p>
                  <p className="text-sm text-muted">{a.body}</p>
                  <p className="mt-1 text-sm text-muted">{formatDateTime(a.created_at)}</p>
                </li>
              ))}
            </ul>}
      </section>
    </>
  );
}
