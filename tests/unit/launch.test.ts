import { existsSync, readFileSync } from "node:fs";
import { describe as group, expect, it, vi } from "vitest";
import { describe, envelope } from "@/lib/error-report";
import { noticeText } from "@/lib/notice";
import { reportError } from "@/server/report-error";

group("error reports", () => {
  const e = Object.assign(new TypeError("Asha Traders 33ABCDE1234F1Z5 owes 1,20,000.00"), { code: "23505", detail: "Key (gstin)=(33ABCDE1234F1Z5)", query: "select secret" });
  it("say what broke and where, and nothing about people or money", () => {
    const r = describe(e, "action", "/invoices/3f0c2c1e-8a55-4a55-9f0d-0f5a1b2c3d4e?q=Asha"), x = envelope("https://abc123@o1.ingest.de.sentry.io/42", r, new Date(0), "f".repeat(32), "production")!;
    expect([r.type, r.code, r.route]).toEqual(["TypeError", "23505", "/invoices/[id]"]);
    expect(r.frames.at(-1)!.filename).toMatch(/launch\.test\.ts$/);
    expect(x.url).toBe("https://o1.ingest.de.sentry.io/api/42/envelope/");
    expect(x.body).not.toMatch(/Asha|33ABCDE|1,20,000|secret|3f0c2c1e/);
    expect(x.body.split("\n").map((l) => JSON.parse(l))).toHaveLength(3);
  });
  it("cope with anything thrown, and refuse a wrong address", () => {
    for (const odd of [null, "33ABCDE1234F1Z5 text", { name: "Mr. O'Neil <x@y.z>", code: 5 }]) expect(describe(odd, "render").type).toBe("Error");
    expect(envelope("http://evil", describe(e, "x"), new Date(), "a", "b")).toBeNull();
  });
  it("are sent when an address is set, and never break the app when that fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {}), net = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 200 }));
    await reportError(e, "action", "/invoices");
    expect(net).not.toHaveBeenCalled();
    vi.stubEnv("SENTRY_DSN", "https://abc123@o1.ingest.de.sentry.io/42");
    await reportError(e, "action", "/invoices");
    expect(net.mock.calls[0][0]).toBe("https://o1.ingest.de.sentry.io/api/42/envelope/");
    expect(String(net.mock.calls[0][1]!.body)).toContain('"type":"TypeError"');
    net.mockRejectedValue(new Error("no network"));
    await expect(reportError(e, "action")).resolves.toBeUndefined();
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/Asha|33ABCDE/);
    vi.unstubAllEnvs(); vi.restoreAllMocks();
  });
});
group("the daily job", () => {
  const v = JSON.parse(readFileSync("vercel.json", "utf8"));
  it("is a private function on Vercel, once a day in Indian time, and the only one scheduled", () => {
    const [file] = Object.keys(v.functions);
    expect(existsSync(file)).toBe(true);
    expect(v.functions[file].experimentalTriggers).toEqual([{ type: "schedule/v1beta" }]);
    expect(Object.values(v.schedules)).toEqual([{ schedule: "0 7 * * *", timezone: "Asia/Kolkata", function: file.replace("src/app/", "").replace("/route.ts", "") }]);
    expect(v.crons).toBeUndefined();
  });
  it("emails titles only", () => {
    const t = noticeText("Asha", ["GSTR-1 is due\nBcc: x", ...Array(31).fill("a")], "https://x.example");
    expect(t).toContain("- GSTR-1 is due Bcc: x\n"); expect(t).toContain("and 2 more");
  });
});

group("the web address", () => {
  const base = { SUPABASE_URL: "https://x.supabase.co", SUPABASE_PUBLISHABLE_KEY: "x", SUPABASE_SECRET_KEY: "x", DATABASE_URL: "postgres://x", APP_URL: "", GOV_ADAPTER: "manual", VERCEL_PROJECT_PRODUCTION_URL: "live.vercel.app" };
  const read = async (more: object) => {
    vi.resetModules(); vi.unstubAllEnvs();
    for (const [k, v] of Object.entries({ ...base, ...more })) vi.stubEnv(k, v);
    return (await import("@/lib/env")).env().APP_URL;
  };
  it("comes from Vercel only for the live app, never for a preview", async () => {
    expect(await read({ VERCEL_ENV: "production" })).toBe("https://live.vercel.app");
    expect(await read({ VERCEL_ENV: "production", APP_URL: "https://gst.example.in" })).toBe("https://gst.example.in");
    await expect(read({ VERCEL_ENV: "preview" })).rejects.toThrow("APP_URL");
    vi.unstubAllEnvs();
  });
  it("and the health page names a wrong setting without showing its value", async () => {
    vi.resetModules(); vi.unstubAllEnvs();
    for (const [k, v] of Object.entries({ ...base, APP_URL: "https://x.in", SUPABASE_SECRET_KEY: "", DATABASE_URL: "postgres://u:hidden#word@h:x/y" })) vi.stubEnv(k, v);
    const r = await (await import("@/app/api/health/route")).GET(), text = await r.text();
    expect([r.status, text]).toEqual([503, "settings missing or invalid: SUPABASE_SECRET_KEY, DATABASE_URL"]);
    vi.unstubAllEnvs();
  });
});
