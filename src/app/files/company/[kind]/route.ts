import { ROLES } from "@/lib/roles";
import { notFound, routeSession } from "@/server/route";
import { adminClient } from "@/server/supabase";

export async function GET(_: Request, { params }: RouteContext<"/files/company/[kind]">) {
  const { kind } = await params;
  const s = await routeSession(ROLES);
  if (!s || (kind !== "logo" && kind !== "signature")) return notFound();
  // The signature is only for people who prepare or check documents.
  if (kind === "signature" && s.role === "store") return notFound();
  const [c] = await s.db((sql) => sql`select logo_path, signature_path from company`);
  const path = c[`${kind}_path`] as string | null;
  if (!path) return notFound();
  const { data } = await adminClient().storage.from("company").download(path);
  return data ? new Response(data, { headers: { "Content-Type": path.endsWith(".png") ? "image/png" : "image/jpeg" } }) : notFound();
}
