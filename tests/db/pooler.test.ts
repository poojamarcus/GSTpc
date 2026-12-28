import net from "node:net";
import { afterAll, expect, it, vi } from "vitest";
import { REPORTS, reportFor, type ReportName } from "@/lib/reports/types";
import { admin, makeUser, server } from "./helpers";

afterAll(async () => { await admin.end(); await server.end(); });

/** Stands between the app and the database, and counts queries sent before the last one was answered. */
async function relay() {
  const seen = { queries: 0, overlaps: 0 }, [host, port] = (process.env.TEST_DB_HOST ?? "127.0.0.1:54322").split(":");
  const srv = net.createServer((app) => {
    const db = net.connect(Number(port), host);
    let waiting = 0, first = true, out = Buffer.alloc(0), back = Buffer.alloc(0);
    app.on("data", (x) => {
      db.write(x); out = Buffer.concat([out, x]);
      for (;;) {
        const n = out.length < (first ? 4 : 5) ? Infinity : first ? out.readInt32BE(0) : out.readInt32BE(1) + 1;
        if (out.length < n) break;
        if (!first && "SQ".includes(String.fromCharCode(out[0]))) { seen.queries++; if (++waiting > 1) seen.overlaps++; }
        first = false; out = out.subarray(n);
      }
    });
    db.on("data", (x) => {
      app.write(x); back = Buffer.concat([back, x]);
      while (back.length >= 5 && back.length >= back.readInt32BE(1) + 1) { if (back[0] === 90) waiting = Math.max(0, waiting - 1); back = back.subarray(back.readInt32BE(1) + 1); }
    });
    for (const [a, b] of [[app, db], [db, app]]) { a.on("error", () => {}); a.on("close", () => b.destroy()); }
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  return { seen, srv, port: (srv.address() as net.AddressInfo).port };
}

// Supabase's transaction pooler can hang or mix up rows when queries overlap on one connection.
it("many people at once never make two queries overlap on one connection", async () => {
  const r = await relay();
  for (const [k, v] of Object.entries({ APP_URL: "https://app.example", SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_PUBLISHABLE_KEY: "x", SUPABASE_SECRET_KEY: "x", GOV_ADAPTER: "manual", DATABASE_URL: `postgres://app_server:local-only@127.0.0.1:${r.port}/postgres` })) vi.stubEnv(k, v);
  const { pool, withUser } = await import("@/server/db"), { contextFrom } = await import("@/server/reports/context"), { loadDashboard } = await import("@/server/reports/dashboard"), { loadReport } = await import("@/server/reports/load");
  const u = await makeUser("founder"), claims = { sub: u.id, session_id: u.sessionId, aal: "aal2" };
  try {
    await Promise.all([
      // Without values, like the health check: the kind this driver sends ahead by itself.
      ...Array.from({ length: 40 }, async () => { expect((await pool()`select 1 as n, pg_sleep(0.002)`)[0].n).toBe(1); }),
      withUser(claims, null, async (sql) => loadDashboard(sql, await contextFrom(sql, {}), "founder")),
      ...(Object.keys(REPORTS) as ReportName[]).filter((n) => reportFor(n, "founder")).map((n) => withUser(claims, null, async (sql) => loadReport(sql, n, await contextFrom(sql, {})))),
    ]);
    expect(r.seen.queries).toBeGreaterThan(100);
    expect(r.seen.overlaps).toBe(0);
  } finally { await pool().end(); r.srv.close(); vi.unstubAllEnvs(); }
}, 60_000);
