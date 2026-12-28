import { expect, test, type BrowserContext, type Page, type Request } from "@playwright/test";
import ExcelJS from "exceljs";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { admin, gstin, people, replay } from "./helpers";

// Named to run last: it needs a month of its own and files returns.
const errors: string[] = [];
const contexts: BrowserContext[] = [];
const ME = gstin("33", "GSTRA"), BUYER = "Kaveri Mills", SELLER = "Bhavani Traders", VENDOR_NO = gstin("33", "BHVRR"), SHOTS = process.env.SHOTS;
let founder: Page, accountant: Page, ca: Page, sales: Page, store: Page;
let id = "", month = "", label = "", g1 = "", g3 = "", invoiceNo = "", billId = "";
const requests: Record<string, Request> = {};
const d = (n: number) => `${month}-${String(n).padStart(2, "0")}`, inDots = (iso: string) => iso.split("-").reverse().join("-");
const pick = async (p: Page | ReturnType<Page["getByRole"]>, name: string, text: string) => { const s = p.getByLabel(name, { exact: true }); await s.selectOption((await s.locator("option", { hasText: text }).first().getAttribute("value"))!); };
const shot = async (p: Page, name: string) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); } };
const press = async (p: Page, name: string, keep?: string) => { const r = p.waitForRequest((x) => x.method() === "POST" && !!x.headers()["next-action"]); await p.getByRole("button", { name, exact: true }).click(); const sent = await r; if (keep) requests[keep] = sent; };
const get = (p: Page, path: string) => p.context().request.get(path);

test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ browser }) => {
  const [t] = await admin`select to_char(app.today() - interval '1 month', 'YYYY-MM') as m, trim(to_char(app.today() - interval '1 month', 'Month')) || to_char(app.today() - interval '1 month', ' YYYY') as label`;
  month = t.m; label = t.label;
  [{ id }] = await admin`insert into gstin_registrations (gstin, address_line1, city, pincode, return_frequency, track_from) values (${ME}, '1 Test Road', 'Chennai', '600001', 'monthly', ${`${month}-01`}) returning id`;
  // A second one, so the choosers show when this file runs alone too.
  if ((await admin`select 1 from gstin_registrations`).length < 2) await admin`insert into gstin_registrations (gstin, address_line1, city, pincode, return_frequency) values (${gstin("33", "TESTA")}, '1 Test Road', 'Chennai', '600001', 'monthly')`;
  const [c] = await admin`insert into customers (name, registration, gstin, credit_days) values (${BUYER}, 'registered', ${gstin("33", "KAVRR")}, 30) returning id`;
  const [v] = await admin`insert into vendors (name, registration, gstin) values (${SELLER}, 'registered', ${VENDOR_NO}) returning id`;
  await admin`insert into addresses (customer_id, kind, line1, city, state_code, pincode) values (${c.id}, 'billing', '7 Mill Road', 'Erode', '33', '638001')`;
  await admin`insert into addresses (vendor_id, kind, line1, city, state_code, pincode) values (${v.id}, 'billing', '9 Bazaar', 'Erode', '33', '638001')`;
  await admin`insert into contacts (vendor_id, name, email, phone) values (${v.id}, 'Desk', 'desk@example.com', '9000000001')`;
  await admin`insert into items (code, name, kind, hsn, unit, sale_price, tax_category_id) select 'RET-T', 'Return test relay', 'goods', '8536', 'NOS', 10000, id from tax_categories where code = 'gst_18'`;
  ({ founder, accountant, ca, sales, store } = await people(browser, ["founder", "accountant", "ca", "sales", "store"], errors, contexts));
  for (const p of [founder, accountant, ca]) p.on("dialog", (x) => void x.accept());
});
test.afterAll(async () => { await Promise.all(contexts.map((c) => c.close())); });

async function invoice(p: Page, day: string) {
  await p.goto("/invoices/new");
  await pick(p, "Your GSTIN", ME); await pick(p, "Customer", BUYER);
  await p.getByLabel("Date", { exact: true }).fill(day);
  await pick(p.getByRole("listitem", { name: "Line 1" }), "Item", "RET-T");
  await expect(p.getByTestId("totals")).toContainText("11,800.00");
}
async function bill(p: Page, number: string, price: string, total: string) {
  await p.goto("/bills/new");
  await pick(p, "Your GSTIN", ME); await pick(p, "Vendor", SELLER);
  await p.getByLabel("Bill number").fill(number); await p.getByLabel("Bill date").fill(d(6)); await p.getByLabel("Goods or work accepted on").fill(d(6));
  await pick(p.getByRole("listitem", { name: "Line 1" }), "Item", "RET-T");
  await p.getByRole("listitem", { name: "Line 1" }).getByLabel("Price (Rs)").fill(price);
  await p.getByLabel("Total to pay (Rs)").fill(total);
  await p.getByRole("button", { name: "Check and approve" }).click();
  await p.getByRole("button", { name: "Approve" }).click();
  await expect(p.getByText("Input credit counted in")).toBeVisible();
  return new URL(p.url()).pathname.split("/")[2];
}

test("the list shows what to file, and says who files", async () => {
  await invoice(founder, d(5));
  await founder.getByRole("button", { name: "Issue invoice" }).click();
  await expect(founder.getByText(/^Issued as /)).toBeVisible();
  invoiceNo = (await founder.getByRole("heading", { level: 1 }).textContent())!;
  await founder.goto("/");
  await expect(founder.getByText(`GSTR-1 for ${label} is overdue`).first()).toBeVisible();
  const p = accountant;
  await p.goto("/returns");
  await expect(p.getByText("This app prepares and tracks returns. Filing happens on")).toBeVisible();
  await shot(p, "returns");
  const row = p.getByRole("region", { name: "Overdue" }).getByRole("link", { name: new RegExp(`GSTR-1, ${label}.*${ME}|GSTR-1, ${label}`) });
  await expect(row.first()).toBeVisible();
  const f = await admin`select id, return_type from gst_filings where gstin_id = ${id} and period_start = ${d(1)}`;
  g1 = f.find((x) => x.return_type === "gstr1")!.id; g3 = f.find((x) => x.return_type === "gstr3b")!.id;
});

test("GSTR-1: every figure opens its documents; both downloads carry the same totals", async () => {
  const p = accountant;
  await p.goto(`/returns/${g1}`);
  await expect(p.getByRole("row", { name: /Sales register/ })).toContainText("10,000.00");
  await shot(p, "gstr1");
  await p.getByRole("link", { name: /^4A.*\(1\)$/ }).click();
  await expect(p.getByRole("link", { name: invoiceNo })).toBeVisible();
  await p.goto(`/returns/${g1}`);
  const json = await (await get(p, `/files/returns/${g1}?as=json`)).json();
  expect(json).toMatchObject({ gstin: ME, fp: month.slice(5) + month.slice(0, 4), b2b: [{ inv: [{ inum: invoiceNo, val: 11800, itms: [{ itm_det: { txval: 10000, rt: 18, camt: 900, samt: 900 } }] }] }] });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await (await get(p, `/files/returns/${g1}?as=excel`)).body()) as unknown as ArrayBuffer);
  expect(JSON.stringify(wb.worksheets.map((w) => w.getSheetValues()))).toContain(invoiceNo);
});

test("an error stops the portal file until it is corrected", async () => {
  // The app does not let anyone issue this, so the test breaks the saved line and mends it again.
  await admin.begin(async (sql) => { await sql`set local session_replication_role = replica`; await sql`update invoice_lines set parts = jsonb_set(parts, '{0,hsn}', '"85"') where document_id = (select id from invoices where number = ${invoiceNo} and gstin_id = ${id})`; });
  await accountant.goto(`/returns/${g1}`);
  await expect(accountant.getByText("Correct these before filing")).toBeVisible();
  await expect(accountant.getByRole("link", { name: /JSON/ })).toHaveCount(0);
  expect((await get(accountant, `/files/returns/${g1}?as=json`)).status()).toBe(422);
  await admin.begin(async (sql) => { await sql`set local session_replication_role = replica`; await sql`update invoice_lines set parts = jsonb_set(parts, '{0,hsn}', '"8536"') where document_id = (select id from invoices where number = ${invoiceNo} and gstin_id = ${id})`; });
});

test("GSTR-2B: import, see the four results, accept a difference, write to the vendor", async () => {
  const p = accountant;
  await bill(p, "BT/001", "1000", "1180"); billId = await bill(p, "BT/002", "2000", "2360"); await bill(p, "BT/003", "3000", "3540");
  await p.goto(`/reconcile?gstin=${id}&month=${month}`);
  await expect(p.getByText(`GSTR-2B for ${label} is not imported yet`)).toBeVisible();
  const inv = (inum: string, txval: number, tax: number) => ({ inum, typ: "R", dt: inDots(d(6)), val: txval + 2 * tax, pos: "33", rev: "N", itcavl: "Y", rsn: "", txval, igst: 0, cgst: tax, sgst: tax, cess: 0 });
  const file = (rtnprd: string, g = ME) => ({ name: "2b.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ data: { gstin: g, rtnprd, version: "4.0", gendt: "14-12-2026", docdata: { b2b: [{ ctin: VENDOR_NO, trdnm: "BHAVANI TRADERS", supprd: rtnprd, supfildt: "10-12-2026", inv: [inv("BT-1", 1000, 90), inv("BT/2", 2000, 170), inv("BT/9", 500, 45)] }] } } })) });
  const box = p.getByLabel("GSTR-2B file");
  await box.setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from("<html>") });
  await p.getByRole("button", { name: "Import GSTR-2B" }).click();
  await expect(p.getByRole("alert").filter({ hasText: /\S/ }).first()).toBeVisible();
  await p.goto(`/reconcile?gstin=${id}&month=${month}`);
  await box.setInputFiles(file(month.slice(5) + month.slice(0, 4), gstin("33", "OTHER")));
  await p.getByRole("button", { name: "Import GSTR-2B" }).click();
  await expect(p.getByText(/another GSTIN|for GSTIN|not for/i).first()).toBeVisible();
  await box.setInputFiles(file(month.slice(5) + month.slice(0, 4)));
  await press(p, "Import GSTR-2B");
  for (const t of ["Matched (1)", "Does not match (1)", "Missing in GSTR-2B (1)", "Missing in your books (1)"]) await expect(p.getByRole("link", { name: t })).toBeVisible();
  await expect(p.getByText("Your bill", { exact: true })).toBeVisible();
  await shot(p, "reconcile-mismatch");
  await p.getByRole("link", { name: "Missing in GSTR-2B (1)" }).click();
  await p.getByText("Write to the vendor").click();
  await expect(p.getByLabel("Message to the vendor")).toHaveValue(/BT\/003/);
  await expect(p.getByRole("link", { name: "Open in email" })).toHaveAttribute("href", /^mailto:desk(@|%40)example\.com\?.*BT%2F003/);
  await expect(p.getByRole("link", { name: "Open in WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/919000000001\?text=.*BT%2F003/);
  await shot(p, "reconcile-missing");
  await p.getByRole("link", { name: "Does not match (1)" }).click();
  await p.getByText("This difference is all right").click();
  await p.getByLabel("Why?").fill("Vendor will correct it next month");
  await press(p, "Count as matched", "accept");
  await expect(p.getByRole("link", { name: "Matched (2)" })).toBeVisible();
  expect((await get(p, `/files/reconcile?gstin=${id}&month=${month}`)).headers()["content-disposition"]).toContain(".xlsx");
});

test("IMS: decisions are recorded one by one and all at once", async () => {
  const p = accountant;
  await p.goto(`/ims?gstin=${id}&month=${month}`);
  await expect(p.getByText("3 of 3 not recorded")).toBeVisible();
  const odd = p.getByRole("listitem").filter({ hasText: "BT/9" });
  await odd.getByText("Record", { exact: true }).click();
  await odd.getByLabel("What did you choose in IMS?").selectOption("rejected");
  await odd.getByLabel("Why?").fill("Not our purchase");
  await odd.getByRole("button", { name: "Save" }).click();
  await expect(p.getByText("2 of 3 not recorded")).toBeVisible();
  await press(p, "Record all 2 matched as accepted", "ims");
  await expect(p.getByText("0 of 3 not recorded")).toBeVisible();
  await shot(p, "ims");
});

test("GSTR-3B works out the cash; credit can move to another month; a typed figure counts", async () => {
  const p = accountant;
  await p.goto(`/returns/${g3}`);
  // Tax 1,800 less credit 1,080 on the three bills.
  await expect(p.getByTestId("cash")).toHaveText("Cash to pay: Rs 720.00");
  await expect(p.getByText(/BT\/003.*GSTR-2B|not in GSTR-2B/).first()).toBeVisible();
  await p.goto(`/bills/${billId}`);
  await p.getByText("Claim its credit in another month").click();
  await p.getByLabel("Claim in").fill((await admin`select to_char(app.today(), 'YYYY-MM') as m`)[0].m);
  await press(p, "Move the credit", "move");
  await expect(p.getByText(/credit is now|moved|Saved/i).first()).toBeVisible();
  await p.goto(`/returns/${g3}`);
  await expect(p.getByTestId("cash")).toHaveText("Cash to pay: Rs 1,080.00");
  await p.locator("summary").filter({ hasText: "Interest" }).click();
  const form = p.locator("details[open]");
  await form.getByLabel("CGST").fill("10"); await form.getByLabel("SGST").fill("10"); await form.getByLabel("Where does it come from?").fill("Shown on the portal");
  const sent = p.waitForRequest((x) => x.method() === "POST" && !!x.headers()["next-action"]);
  await form.getByRole("button").click(); requests.figure = await sent;
  await expect(p.getByTestId("cash")).toHaveText("Cash to pay: Rs 1,100.00");
  await shot(p, "gstr3b");
  // With the stricter rule, the bill missing in GSTR-2B (540) no longer counts.
  const rule = founder.getByLabel("Count credit only when the bill is in GSTR-2B");
  for (const [on, cash] of [[true, "1,640.00"], [false, "1,100.00"]] as const) {
    await founder.goto("/settings");
    await rule.setChecked(on);
    const card = founder.locator("form").filter({ has: rule });
    await card.getByRole("button", { name: "Save" }).click();
    await expect(card.getByText("Saved.")).toBeVisible();
    await p.reload();
    await expect(p.getByTestId("cash")).toHaveText(`Cash to pay: Rs ${cash}`);
  }
});

test("filing GSTR-1 locks its period; the founder can open it again", async () => {
  const p = accountant;
  await invoice(founder, d(20));
  await founder.getByRole("button", { name: "Save draft" }).click();
  await expect(founder).toHaveURL(/invoices\/[0-9a-f-]{36}/);
  const draft = founder.url();
  await p.goto(`/returns/${g3}`);
  await expect(p.getByText("Enter the credit balance from the portal's electronic credit ledger, even if it is zero.")).toBeVisible();
  await p.locator("summary").filter({ hasText: "Credit balance on the portal at the start" }).click();
  const start = p.locator("details[open]");
  for (const h of ["IGST", "CGST", "SGST"]) await start.getByLabel(h).fill("0");
  await start.getByLabel("Where does it come from?").fill("Portal ledger"); await start.getByRole("button").click();
  await expect(p.getByText("Correct these before filing")).toHaveCount(0);
  await p.getByLabel("ARN from the portal").fill("AA330112345678X"); await p.getByLabel("The figures on the portal are the same as here").check();
  await p.getByRole("button", { name: "Mark as filed" }).click();
  await expect(p.getByText(`Mark GSTR-1 for ${label} as filed first`)).toBeVisible();
  await ca.goto(`/returns/${g1}`);
  await expect(ca.getByText("Change person or due date")).toHaveCount(0);
  await ca.getByLabel("ARN from the portal").fill("aa330112345678x");
  await ca.getByRole("button", { name: "Mark as filed" }).click();
  await expect(ca.getByTestId("status")).not.toHaveText("Filed");
  await ca.getByLabel("The figures on the portal are the same as here").check();
  await press(ca, "Mark as filed", "file");
  await expect(ca.getByTestId("status")).toHaveText("Filed");
  await ca.getByLabel("Acknowledgement from the portal").setInputFiles({ name: "ack.png", mimeType: "image/png", buffer: Buffer.from("not a picture") });
  await ca.getByRole("button", { name: "Upload" }).click();
  await expect(ca.getByRole("link", { name: "ack.png" })).toHaveCount(0);
  await ca.getByLabel("Acknowledgement from the portal").setInputFiles({ name: "ack.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") });
  await ca.getByRole("button", { name: "Upload" }).click();
  await expect(ca.getByRole("link", { name: "ack.png" })).toBeVisible();
  await shot(ca, "gstr1-filed");
  await founder.goto(draft);
  await founder.getByRole("button", { name: "Issue invoice" }).click();
  await expect(founder.getByText(/has been filed, so nothing more can be dated in it/)).toBeVisible();
  const path = (await ca.getByRole("link", { name: "ack.png" }).getAttribute("href"))!;
  expect((await get(ca, path)).status()).toBe(200);
  for (const x of [sales, store]) expect((await get(x, path)).status()).toBe(404);
  await expect(p.getByText("Marked by mistake?")).toHaveCount(0);
  await founder.goto(`/returns/${g1}`);
  await founder.getByText("Marked by mistake?").click();
  await founder.getByLabel("Reason").fill("Pressed too early");
  await press(founder, "Open it again", "reopen");
  await expect(founder.getByTestId("status")).toHaveText(/Late by|Due/);
  await founder.goto("/");
  await expect(founder.getByText(/GSTR-1.*opened again|opened.*GSTR-1/).first()).toBeVisible();
});

test("a figure that changed while the page was open must be looked at again", async () => {
  const p = accountant;
  await p.goto(`/returns/${g1}`);
  await p.getByLabel("ARN from the portal").fill("AA330112345678X"); await p.getByLabel("The figures on the portal are the same as here").check();
  await invoice(founder, d(21));
  await founder.getByRole("button", { name: "Issue invoice" }).click();
  await expect(founder.getByText(/^Issued as /)).toBeVisible();
  await p.getByRole("button", { name: "Mark as filed" }).click();
  await expect(p.getByText(/figures (have )?changed/i).first()).toBeVisible();
  expect((await admin`select status from gst_filings where id = ${g1}`)[0].status).toBe("open");
});

test("the CA pack opens in a real unzip and holds everything; the founder is told", async () => {
  await ca.goto(`/ca-pack?gstin=${id}&month=${month}`);
  await shot(ca, "ca-pack");
  const r = await get(ca, `/files/ca-pack?gstin=${id}&month=${month}`);
  expect(r.headers()["content-disposition"]).toContain(".zip");
  const dir = mkdtempSync(`${tmpdir()}/pack-`);
  writeFileSync(`${dir}/pack.zip`, await r.body());
  expect(execFileSync("unzip", ["-t", `${dir}/pack.zip`]).toString()).toContain("No errors detected");
  const names = execFileSync("unzip", ["-Z1", `${dir}/pack.zip`]).toString();
  for (const n of ["Read me.txt", `Books ${month}.xlsx`, "Tally/Tally-masters.xml", "Tally/Tally-vouchers.xml", "Returns/GSTR1.png"]) expect(names).toContain(n);
  expect(names.match(/^Sales\/.*\.pdf$/gm)?.length).toBe(2);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(execFileSync("unzip", ["-p", `${dir}/pack.zip`, `Books ${month}.xlsx`]) as unknown as ArrayBuffer);
  for (const n of ["Sales register", "Purchase register", "HSN"]) expect(wb.worksheets.some((w) => w.name.startsWith(n)), `${n} in ${wb.worksheets.map((w) => w.name)}`).toBe(true);
  expect(execFileSync("unzip", ["-p", `${dir}/pack.zip`, "Sales/*.pdf"]).subarray(0, 5).toString()).toBe("%PDF-");
  await founder.goto("/");
  await expect(founder.getByText(/Test ca downloaded the CA pack/).first()).toBeVisible();
});

test("sales and store reach none of it, on screen, by address or by sending the request themselves", async () => {
  for (const x of [sales, store]) {
    for (const path of ["/returns", `/returns/${g1}`, "/reconcile", "/ims", "/ca-pack"]) { await x.goto(path); await expect(x.getByText("Your role does not allow that screen.")).toBeVisible(); await expect(x.getByRole("heading", { name: /GSTR|GST returns|IMS|CA pack/ })).toHaveCount(0); }
    const q = `gstin=${id}&month=${month}`;
    for (const path of [`/files/returns/${g1}?as=json`, `/files/returns/${g1}?as=excel`, `/files/reconcile?${q}`, `/files/ca-pack?${q}`, `/files/tally?${q}`]) expect((await get(x, path)).status(), path).toBeGreaterThanOrEqual(400);
    for (const [k, r] of Object.entries(requests)) expect(await replay(r, x), k).toContain("Your role does not allow this.");
  }
  for (const k of ["accept", "ims", "move", "figure", "reopen"]) expect(await replay(requests[k], ca), k).toContain("Your role does not allow this.");
  expect(await replay(requests.reopen, accountant)).toContain("Your role does not allow this.");
});

test("the uptime address says only whether the app and its database work", async ({ request }) => {
  const r = await request.get("/api/health");
  expect([r.status(), await r.text()]).toEqual([200, "ok"]);
});

test("the daily address answers only to its secret", async ({ request }) => {
  const url = "/api/jobs/daily", good = { authorization: "Bearer end-to-end-test-secret-000000000001" };
  expect((await request.post(url)).status()).toBe(404);
  expect((await request.post(url, { headers: { authorization: "Bearer wrong" } })).status()).toBe(404);
  expect((await request.get(url, { headers: good })).status()).toBeGreaterThanOrEqual(400);
  expect((await request.post(url, { headers: good })).status()).toBe(200);
  expect(await (await request.post(url, { headers: good })).json()).toEqual({ sent: 0, stock: 0, emailed: 0 });
});

test("fits a phone, and no page logged an error", async () => {
  const p = accountant;
  await p.setViewportSize({ width: 375, height: 800 });
  for (const path of ["/returns", `/returns/${g1}`, `/returns/${g3}`, `/reconcile?gstin=${id}&month=${month}`, `/ims?gstin=${id}&month=${month}`, `/ca-pack?gstin=${id}`]) {
    await p.goto(path);
    expect(await p.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(375);
    await shot(p, `phone${path.split("?")[0].replace(/\/[0-9a-f-]{36}/, path.includes(g3) ? "-3b" : "-one").replaceAll("/", "-")}`);
  }
  expect(errors.filter((e) => !/status of 4\d\d/.test(e))).toEqual([]);
});
