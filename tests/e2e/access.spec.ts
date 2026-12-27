import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { TOTP } from "otpauth";
import postgres from "postgres";

const admin = postgres("postgres://postgres:postgres@127.0.0.1:54322/postgres", { max: 2 });
const stamp = Date.now();
const founderEmail = `founder-${stamp}@example.com`;
const salesEmail = `sales-${stamp}@example.com`;
const PASSWORD = "Bright7Turbine9Hill";
const NEW_PASSWORD = "Quiet4Meadow8Lantern"; // gitleaks:allow (made-up, local test database only)
let founderSecret = "";
const codeFor = (secret: string) => new TOTP({ secret }).generate();

test.describe.configure({ mode: "serial" });
test.afterAll(() => admin.end());

async function choosePassword(page: Page, password: string) {
  await page.getByLabel("New password").fill(password);
  await page.getByLabel("Type it again").fill(password);
  await page.getByRole("button", { name: "Save password" }).click();
}
async function signIn(page: Page, email: string, password: string) {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}
async function founderSignIn(page: Page) {
  await signIn(page, founderEmail, PASSWORD);
  await page.getByLabel("6-digit code").fill(codeFor(founderSecret));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: /^Hello/ })).toBeVisible();
}

test("signed-out visitors reach nothing but sign-in, with security headers", async ({ page, request }) => {
  for (const path of ["/", "/users", "/activity", "/account", "/set-password", "/set-up-2fa", "/sign-in/code"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/sign-in/);
  }
  const h = (await request.get("/sign-in")).headers();
  expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(h["content-security-policy"]).not.toContain("unsafe");
  expect(h["strict-transport-security"]).toBeTruthy();
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["referrer-policy"]).toBe("no-referrer");
});

test("the founder sets a password and authenticator app before seeing anything", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));

  const others = await admin`select 1 from profiles where role_code = 'founder'`;
  test.skip(others.length > 0, "Run npm run db:reset first: a founder already exists.");
  const out = execFileSync("node", ["--env-file=.env.local", "scripts/founder.mjs", "create", "Asha Founder", founderEmail], { encoding: "utf8" });
  const link = new URL(out.match(/http\S+/)![0]);

  await page.goto(link.pathname + link.search);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Choose a password" })).toBeVisible();
  await page.goto("/users");
  await expect(page).toHaveURL(/set-password/);

  await choosePassword(page, "short");
  await expect(page.getByText("Use at least 12 characters.")).toBeVisible();
  await choosePassword(page, "Password12345");
  await expect(page.getByText("appeared in a data leak")).toBeVisible();
  await choosePassword(page, PASSWORD);

  await expect(page.getByRole("heading", { name: "Set up your authenticator app" })).toBeVisible();
  await page.goto("/users");
  await expect(page).toHaveURL(/set-up-2fa/);
  await page.getByRole("button", { name: /show the QR code/ }).click();
  await expect(page.getByAltText("QR code for your authenticator app")).toBeVisible();
  founderSecret = (await page.getByTestId("totp-secret").textContent())!;
  await page.getByLabel("6-digit code from the app").fill("000000");
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByText("That code is not right")).toBeVisible();
  await page.getByLabel("6-digit code from the app").fill(codeFor(founderSecret));
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByRole("heading", { name: "Hello, Asha Founder" })).toBeVisible();

  await page.goto(link.pathname + link.search);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("already used")).toBeVisible();
  expect(errors).toEqual([]);
});

test("a salesperson is invited, cannot reach founder screens or replay founder requests", async ({ page, browser }) => {
  await founderSignIn(page);
  await page.goto("/users");
  await page.getByLabel("Full name").fill("Ravi Sales");
  await page.getByLabel("Email").fill(salesEmail);
  await page.getByLabel("Role", { exact: true }).selectOption("sales");
  const captured = page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith("/users"));
  await page.getByRole("button", { name: "Add user" }).click();
  const link = new URL((await page.getByTestId("link").textContent())!);
  const request = await captured;

  const ctx = await browser.newContext();
  const sales = await ctx.newPage();
  await sales.goto(link.pathname + link.search);
  await sales.getByRole("button", { name: "Continue" }).click();
  await choosePassword(sales, PASSWORD);
  await expect(sales.getByRole("heading", { name: "Hello, Ravi Sales" })).toBeVisible();
  await expect(sales.getByRole("link", { name: "Users" })).toHaveCount(0);
  for (const path of ["/users", "/activity"]) {
    await sales.goto(path);
    await expect(sales.getByText("Your role does not allow that screen.")).toBeVisible();
  }

  // The founder's own "add user" request, sent with the salesperson's session.
  const h = await request.allHeaders();
  const res = await ctx.request.post("/users", {
    headers: { "next-action": h["next-action"], "content-type": h["content-type"], accept: "text/x-component", origin: "http://127.0.0.1:3100" },
    data: request.postDataBuffer()!.toString().replaceAll(salesEmail, `evil-${stamp}@example.com`),
  });
  expect(await res.text()).toContain("Your role does not allow this.");
  expect((await admin`select 1 from auth.users where email = ${`evil-${stamp}@example.com`}`).length).toBe(0);

  // Deactivation takes effect on the very next page.
  page.on("dialog", (d) => d.accept());
  const row = page.getByRole("listitem").filter({ hasText: salesEmail });
  await row.getByRole("button", { name: "Deactivate" }).click();
  await expect(row.getByText("Deactivated", { exact: true })).toBeVisible();
  await sales.goto("/");
  await expect(sales.getByText("This account is not active")).toBeVisible();
  await row.getByRole("button", { name: "Reactivate" }).click();
  await expect(row.getByText("Active", { exact: true })).toBeVisible();

  // Role change needs a second factor from the next page on.
  await signIn(sales, salesEmail, PASSWORD);
  await expect(sales.getByRole("heading", { name: "Hello, Ravi Sales" })).toBeVisible();
  await row.getByLabel("Role for Ravi Sales").selectOption("accountant");
  await row.getByRole("button", { name: "Change role" }).click();
  await expect(row.getByText("role was changed")).toBeVisible();
  await sales.goto("/account");
  await expect(sales).toHaveURL(/set-up-2fa/);
  await ctx.close();
});

test("a new password link signs the person out and replaces the password", async ({ page, browser }) => {
  await founderSignIn(page);
  await page.goto("/users");
  page.on("dialog", (d) => d.accept());
  const row = page.getByRole("listitem").filter({ hasText: salesEmail });
  await row.getByRole("button", { name: "New password link" }).click();
  const link = new URL((await row.getByTestId("link").textContent())!);
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await p.goto(link.pathname + link.search);
  await p.getByRole("button", { name: "Continue" }).click();
  await choosePassword(p, NEW_PASSWORD);
  await expect(p).toHaveURL(/set-up-2fa/);
  const fresh = await (await browser.newContext()).newPage();
  await signIn(fresh, salesEmail, PASSWORD);
  await expect(fresh.getByText("Email or password is wrong.")).toBeVisible();
  await ctx.close();
});

test("the activity log shows the changes, and the founder is alerted", async ({ page }) => {
  await founderSignIn(page);
  await expect(page.getByText("Ravi Sales changed from sales to accountant")).toBeVisible();
  await page.getByRole("button", { name: "Mark all as read" }).click();
  await expect(page.getByRole("button", { name: "Mark all as read" })).toHaveCount(0);
  await page.getByRole("link", { name: "Activity log" }).click();
  await expect(page.getByText("Log check passed")).toBeVisible();
  await expect(page.getByText("sales → accountant")).toBeVisible();
});

test("an account locks after five wrong passwords, even for the right one", async ({ page }) => {
  // The previous test already used the old password once, so four more make five.
  for (let i = 0; i < 4; i++) {
    await signIn(page, salesEmail, "Wrong1Password2Here");
    await expect(page.getByText("Email or password is wrong.")).toBeVisible();
  }
  await signIn(page, salesEmail, NEW_PASSWORD);
  await expect(page.getByText("Too many wrong attempts")).toBeVisible();
});

test("signing out all devices ends other sessions", async ({ page, browser }) => {
  await founderSignIn(page);
  const ctx = await browser.newContext();
  const other = await ctx.newPage();
  await founderSignIn(other);
  page.on("dialog", (d) => d.accept());
  await page.goto("/account");
  await page.getByRole("button", { name: "Sign out all devices" }).click();
  await expect(page).toHaveURL(/sign-in/);
  await other.goto("/users");
  await expect(other).toHaveURL(/sign-in/);
  await ctx.close();
});
