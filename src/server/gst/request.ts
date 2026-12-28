import "server-only";
import { lastDay } from "@/lib/gst/types";
import { monthParams } from "@/lib/schemas/gst";
import { todayInIndia } from "@/lib/tax/dates";
import type { Session } from "../session";
import { loadRegistrations, type Period } from "./load";

/** "?gstin=...&month=2026-11" from a download link. */
export async function periodFrom(request: Request, s: Session): Promise<Period | null> {
  const q = monthParams.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!q.success || q.data.month > todayInIndia().slice(0, 7)) return null;
  const g = (await s.db(loadRegistrations)).find((x) => x.id === q.data.gstin), start = `${q.data.month}-01`;
  return g ? { gstinId: g.id, gstin: g.gstin, state: g.state_code, start, end: lastDay(start) } : null;
}
