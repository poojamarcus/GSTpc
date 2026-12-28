import type { DocRow } from "@/server/sales/documents";

/** Worked out from the payments each time, so it cannot be out of date. */
export function statusOf(d: Pick<DocRow, "status" | "due_date" | "document_type">, today: string, balance?: string | null, paid?: string | null): { text: string; tone: "muted" | "ok" | "danger" | "ink" } {
  if (d.status === "draft") return { text: "Draft", tone: "muted" };
  if (d.status === "cancelled") return { text: "Cancelled", tone: "danger" };
  if (balance != null) {
    if (Number(balance) <= 0) return { text: "Paid", tone: "ok" };
    if (d.due_date && d.due_date < today) return { text: "Overdue", tone: "danger" };
    return Number(paid) > 0 ? { text: "Partly paid", tone: "ink" } : { text: "Issued", tone: "ink" };
  }
  if (d.document_type === "quotation" && d.due_date && d.due_date < today) return { text: "Expired", tone: "muted" };
  return { text: "Issued", tone: "ink" };
}
export const TONE = { muted: "text-muted", ok: "text-ok", danger: "text-danger", ink: "text-ink" };
