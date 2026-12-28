import { createClient } from "@supabase/supabase-js";
import { expect, type Browser, type BrowserContext, type Page, type Request } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { TOTP } from "otpauth";
import postgres from "postgres";
import { gstinCheckDigit } from "../../src/lib/tax/gstin";

// Shared by files that may run in the same worker, so it is left to close when idle.
export const admin = postgres("postgres://postgres:postgres@127.0.0.1:54322/postgres", { max: 2, idle_timeout: 2 });
const env = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^"|"$/g, "")]));
const PASSWORD = "Bright7Turbine9Hill";
/** Made-up but well-formed. */
export const gstin = (state: string, letters: string) => { const b = `${state}${letters}1234K1Z`; return b + gstinCheckDigit(b); };

async function signIn(page: Page, role: string) {
  const email = `m-${role}-${randomUUID().slice(0, 8)}@example.com`;
  const auth = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
  const { data, error } = await auth.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  if (error) throw error;
  await admin`insert into profiles (id, email, full_name, role_code, password_set_at) values (${data.user.id}, ${email}, ${`Test ${role}`}, ${role}, now())`;
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  if (["founder", "accountant", "ca"].includes(role)) {
    await page.getByRole("button", { name: /show the QR code/ }).click();
    const secret = (await page.getByTestId("totp-secret").textContent())!;
    await page.getByLabel("6-digit code from the app").fill(new TOTP({ secret }).generate());
    await page.getByRole("button", { name: "Finish" }).click();
  }
  await expect(page.getByRole("heading", { name: `Hello, Test ${role}` })).toBeVisible();
}

/** One signed-in browser per role. Every console error ends up in `errors`. */
export async function people<R extends string>(browser: Browser, roles: R[], errors: string[], contexts: BrowserContext[]): Promise<Record<R, Page>> {
  const out = {} as Record<R, Page>;
  for (const role of roles) {
    const c = await browser.newContext({ baseURL: "http://127.0.0.1:3100" });
    contexts.push(c);
    const p = await c.newPage();
    p.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    p.on("pageerror", (e) => errors.push(e.message));
    await signIn(p, role);
    out[role] = p;
  }
  return out;
}

/** Someone else's request, sent with this person's session. */
export async function replay(r: Request, page: Page) {
  const h = await r.allHeaders();
  const res = await page.context().request.post(new URL(r.url()).pathname, {
    headers: { "next-action": h["next-action"], "content-type": h["content-type"], accept: "text/x-component", origin: "http://127.0.0.1:3100" }, data: r.postDataBuffer()! });
  return res.text();
}
