import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { passwordProblem } from "@/server/passwords";

const good = "Bright7Turbine9Hill";
const sha = createHash("sha1").update(good).digest("hex").toUpperCase();

beforeEach(() => {
  for (const [k, v] of Object.entries({ APP_URL: "http://a.test", SUPABASE_URL: "http://a.test", SUPABASE_PUBLISHABLE_KEY: "x", SUPABASE_SECRET_KEY: "x", DATABASE_URL: "postgres://x" })) vi.stubEnv(k, v);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it("sends only five characters of the hash, and accepts a password that is not leaked", async () => {
  const f = vi.fn<typeof fetch>(async () => new Response("ABC:1\r\n" + sha.slice(5) + ":0"));
  vi.stubGlobal("fetch", f);
  expect(await passwordProblem(good, "a@b.in")).toBeNull();
  expect(String(f.mock.calls[0][0])).toBe(`https://api.pwnedpasswords.com/range/${sha.slice(0, 5)}`);
});
it("rejects a leaked password", async () => {
  vi.stubGlobal("fetch", async () => new Response(sha.slice(5) + ":12"));
  expect(await passwordProblem(good, "a@b.in")).toMatch(/data leak/);
});
it("refuses rather than skips the check when the service is down", async () => {
  vi.stubGlobal("fetch", async () => { throw new Error("offline"); });
  expect(await passwordProblem(good, "a@b.in")).toMatch(/not responding/);
});
it("rejects weak passwords", async () => {
  expect(await passwordProblem("Short1", "a@b.in")).toMatch(/12/);
  expect(await passwordProblem("alllowercase123", "a@b.in")).toMatch(/capital/);
  expect(await passwordProblem("Ravikumar12345", "ravikumar@b.in")).toMatch(/email name/);
});
