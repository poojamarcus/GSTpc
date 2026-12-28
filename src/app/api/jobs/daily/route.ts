import { createHash, timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";
import { pool } from "@/server/db";

const hash = (s: string) => createHash("sha256").update(s).digest();

/** Called once a day by the scheduler, with the shared secret. Running it twice sends nothing twice. */
export async function POST(request: Request) {
  const secret = env().CRON_SECRET;
  if (!secret || !timingSafeEqual(hash(request.headers.get("authorization") ?? ""), hash(`Bearer ${secret}`))) return new Response("Not found", { status: 404 });
  const [r] = await pool()`select app.send_filing_reminders() as sent, app.send_stock_alerts() as stock`;
  return Response.json({ sent: r.sent, stock: r.stock });
}
