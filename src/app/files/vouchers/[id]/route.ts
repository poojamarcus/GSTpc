import { z } from "zod";
import { ROLES } from "@/lib/roles";
import { voucherPdf, type PaymentRow } from "@/server/pdf/voucher";
import { notFound, pdf, routeSession } from "@/server/route";

export async function GET(_: Request, { params }: RouteContext<"/files/vouchers/[id]">) {
  const { id } = await params;
  const s = await routeSession(ROLES);
  if (!s || !z.uuid().safeParse(id).success) return notFound();
  const [p] = await s.db((sql) => sql<PaymentRow[]>`select * from payments_received where id = ${id} and voucher is not null`);
  return p ? pdf(await voucherPdf(p), `${p.voucher_number}.pdf`) : notFound();
}
