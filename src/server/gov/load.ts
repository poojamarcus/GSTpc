import "server-only";
import { env } from "@/lib/env";
import type { Session } from "../session";
import { manual, type GovAdapter, type GovAnswer, type GovRequest } from "./adapter";
import { gsp } from "./gsp";

let provider: GovAdapter | undefined; // kept, so the sign-in is reused
export async function govAdapter(): Promise<GovAdapter> {
  const e = env();
  // The build fixes NODE_ENV, so in production this branch and the file behind it are cut out.
  if (process.env.NODE_ENV !== "production") { if (e.GOV_ADAPTER === "mock") return (await import("./mock")).mock; }
  if (e.GOV_ADAPTER !== "gsp") return manual;
  return (provider ??= gsp({ baseUrl: e.GSP_BASE_URL!, clientId: e.GSP_CLIENT_ID!, clientSecret: e.GSP_CLIENT_SECRET!, username: e.GSP_USERNAME!, password: e.GSP_PASSWORD! }));
}
export const usesProvider = () => env().GOV_ADAPTER !== "manual";

/** Logs the request, sends it, logs the answer. Returns null when the person does it on the portal. */
export async function sendToGov<R extends GovRequest>(s: Session, subject: string, request: R): Promise<{ answer: GovAnswer[R["action"]] } | { error: string } | null> {
  const adapter = await govAdapter();
  if (adapter.name === "manual") return null;
  const logged = "bill" in request ? request.bill : "invoice" in request ? request.invoice : request.body;
  // Saved before sending, in its own transaction: the log survives whatever happens next, and nobody else can send the same thing meanwhile.
  const [{ id }] = await s.db((sql) => sql`select app.start_gov_request(${adapter.name}, ${request.action}, ${subject}, ${sql.json(logged as never)}) as id`);
  const r = await adapter.send(request, id);
  if (r.by === "person") return null;
  await s.db((sql) => sql`select app.finish_gov_request(${id}, ${r.ok}, ${r.trace.http}, ${r.trace.attempts}, ${sql.json((r.trace.response ?? null) as never)}, ${r.ok ? null : r.error})`);
  return r.ok ? { answer: r.answer } : { error: r.error };
}
