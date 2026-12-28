import { createHash, timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";
import { daily } from "@/server/jobs";

const hash = (s: string) => createHash("sha256").update(s).digest();

/** Once a day. On Vercel, vercel.json makes this function private: only Vercel's scheduler reaches it, and it sends no password.
 *  Anywhere else the caller must know CRON_SECRET. */
export async function POST(request: Request) {
  const secret = env().CRON_SECRET;
  const known = !!secret && timingSafeEqual(hash(request.headers.get("authorization") ?? ""), hash(`Bearer ${secret}`));
  if (process.env.VERCEL !== "1" && !known) return new Response("Not found", { status: 404 });
  return Response.json(await daily());
}
