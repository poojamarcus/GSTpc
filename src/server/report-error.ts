import { describe, envelope } from "@/lib/error-report";

/** Tells Sentry that something broke, when SENTRY_DSN is set. Never throws and never holds up the person waiting. */
export async function reportError(e: unknown, where: string, route = "") {
  const r = describe(e, where, route);
  console.error("Error", { type: r.type, code: r.code, where: r.where, route: r.route, digest: r.digest });
  const dsn = process.env.SENTRY_DSN;
  if (!dsn) return;
  try {
    const x = envelope(dsn, r, new Date(), crypto.randomUUID().replaceAll("-", ""), process.env.VERCEL_ENV ?? "local");
    if (!x) return console.error("SENTRY_DSN is not a valid address");
    const res = await fetch(x.url, { method: "POST", body: x.body, cache: "no-store", signal: AbortSignal.timeout(3000),
      headers: { "Content-Type": "application/x-sentry-envelope", "X-Sentry-Auth": `Sentry sentry_version=7, sentry_client=power-crest/1, sentry_key=${x.key}` } });
    if (!res.ok) console.error("Error report refused", res.status);
  } catch { console.error("Error report could not be sent"); }
}
