import { z } from "zod";
import { orderPdf } from "@/server/pdf/order";
import { notFound, pdf, routeSession } from "@/server/route";

export async function GET(_: Request, { params }: RouteContext<"/files/orders/[id]">) {
  const { id } = await params;
  const s = await routeSession(["founder", "accountant", "store", "ca"]);
  if (!s || !z.uuid().safeParse(id).success) return notFound();
  const body = await s.db((sql) => orderPdf(sql, id));
  return body ? pdf(body.file, body.name) : notFound();
}
