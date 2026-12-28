import { z } from "zod";
import { ROLES } from "@/lib/roles";
import { DOCS, type DocType } from "@/lib/sales/types";
import type { Copy } from "@/server/pdf/document";
import { loadForPdf, renderPdf } from "@/server/pdf/load";
import { notFound, pdf, routeSession } from "@/server/route";

/** Row Level Security decides who can read the document; anything else is "not found". */
export async function GET(request: Request, { params }: RouteContext<"/files/documents/[type]/[id]">) {
  const { type, id } = await params;
  const s = await routeSession(ROLES);
  if (!s || !Object.hasOwn(DOCS, type) || !z.uuid().safeParse(id).success) return notFound();
  const wanted = new URL(request.url).searchParams.get("copy");
  const copy = (["original", "duplicate", "triplicate", "all"].includes(wanted ?? "") ? wanted : "original") as Copy;
  const found = await s.db((sql) => loadForPdf(sql, type as DocType, id));
  return found ? pdf(await renderPdf(found, copy), `${found.doc.number ?? `draft-${type}`}.pdf`) : notFound();
}
