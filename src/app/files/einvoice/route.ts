import { z } from "zod";
import type { Einvoice } from "@/lib/gov/einvoice";
import type { DocType } from "@/lib/sales/types";
import { einvoiceOf, pendingIrn } from "@/server/gov/documents";
import { json, notFound, plainText, routeSession } from "@/server/route";

/** The e-invoice portal's upload file: one document, or everything still waiting for an IRN. */
export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("id");
  const s = await routeSession(["founder", "accountant"]);
  if (!s || (id && !z.uuid().safeParse(id).success)) return notFound();
  const built = await s.db(async (sql) => {
    const out = [];
    for (const d of (await pendingIrn(sql)).filter((x) => !id || x.id === id)) out.push(await einvoiceOf(sql, d.document_type as DocType, d.id));
    return out;
  });
  if (!built.length) return notFound();
  const problems = built.flatMap((b) => (b.ok ? [] : b.problems));
  if (problems.length) return plainText(`The portal would refuse this file.\n\n${problems.join("\n")}`);
  const all = built.map((b) => (b as { data: Einvoice }).data);
  return json(all, `einvoice-${id ? all[0].DocDtls.No : `${all.length}-documents`}.json`);
}
