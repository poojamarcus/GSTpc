import { D } from "@/lib/tax/money";

export type UnpaidInvoice = { id: string; customerId: string; gstinId: string; number: string; date: string; balance: string };

/** Oldest invoice first, until the money is used up. */
export function spread(total: InstanceType<typeof D>, invoices: { id: string; balance: string }[]): Record<string, string> {
  let left = total;
  const out: Record<string, string> = {};
  for (const i of invoices) {
    const use = D.min(left, i.balance);
    if (use.gt(0)) out[i.id] = use.toFixed(2);
    left = left.minus(use);
  }
  return out;
}
