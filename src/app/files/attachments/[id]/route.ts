import { z } from "zod";
import { notFound, routeSession } from "@/server/route";
import { adminClient } from "@/server/supabase";

/** Row Level Security decides who can see the file. It is passed through, so no storage link ever reaches the browser. */
export async function GET(_: Request, { params }: RouteContext<"/files/attachments/[id]">) {
  const { id } = await params;
  const s = await routeSession(["founder", "accountant", "store", "ca"]);
  if (!s || !z.uuid().safeParse(id).success) return notFound();
  const [a] = await s.db((sql) => sql`select path, content_type, file_name from attachments where id = ${id}`);
  if (!a) return notFound();
  const { data } = await adminClient().storage.from("purchases").download(a.path);
  return data ? new Response(data, { headers: { "Content-Type": a.content_type, "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(a.file_name)}` } }) : notFound();
}
