import { pool } from "@/server/db";

let last = { at: 0, ok: false };
/** For the uptime check: is the app running, and does it reach its database? Says nothing else. */
export async function GET() {
  if (Date.now() - last.at > 10_000) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ok = await Promise.race([pool()`select 1`.then(() => true, () => false), new Promise<boolean>((r) => { timer = setTimeout(() => r(false), 5000); })]);
    clearTimeout(timer);
    last = { at: Date.now(), ok };
  }
  return new Response(last.ok ? "ok" : "database not reachable", { status: last.ok ? 200 : 503 });
}
