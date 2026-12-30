import { env, SettingsError } from "@/lib/env";
import { pool } from "@/server/db";

let last = { at: 0, text: "" };
/** For the uptime check: is the app running, and does it reach its database? When not, it gives only the names of
 *  wrong settings or the short error code (28P01 = wrong password, ENOTFOUND = wrong host), never a value. */
export async function GET() {
  if (Date.now() - last.at > 10_000) last = { at: Date.now(), text: await check() };
  return new Response(last.text, { status: last.text === "ok" ? 200 : 503 });
}

async function check(): Promise<string> {
  try { env(); } catch (e) { return e instanceof SettingsError ? `settings missing or invalid: ${e.names.join(", ")}` : "settings not readable"; }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const code = await Promise.race([
    pool()`select 1`.then(() => null, (e) => { const c = String(e?.code ?? ""); return /^[A-Z0-9_]{4,40}$/.test(c) ? c : "unknown"; }),
    new Promise<string>((r) => { timer = setTimeout(() => r("no answer in 5 seconds"), 5000); }),
  ]);
  clearTimeout(timer);
  return code ? `database not reachable (${code})` : "ok";
}
