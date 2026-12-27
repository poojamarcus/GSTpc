import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { sessionCookie } from "@/lib/session-cookie";

export async function requestInfo() {
  const h = await headers();
  // Vercel sets x-real-ip itself; a value sent by the visitor is overwritten.
  return { ip: h.get("x-real-ip"), userAgent: h.get("user-agent") ?? "" };
}

const DEVICE = "pc_device";

/** Stable, random identifier for this browser. Only its hash is stored. */
export async function deviceHash() {
  const jar = await cookies();
  const id = jar.get(DEVICE)?.value ?? randomBytes(32).toString("base64url");
  jar.set(DEVICE, id, { ...sessionCookie, maxAge: 60 * 60 * 24 * 365 });
  return createHash("sha256").update(id).digest("hex");
}
