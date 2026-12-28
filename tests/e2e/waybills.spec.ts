import { expect, test, type BrowserContext, type Page, type Request } from "@playwright/test";
import ExcelJS from "exceljs";
import { mkdirSync, writeFileSync } from "node:fs";
import { einvoiceSchema } from "../../src/lib/gov/einvoice";
import { ewayFileSchema } from "../../src/lib/gov/eway";
import { forInput, validUntil } from "../../src/lib/gov/time";
import { admin, gstin, people, replay } from "./helpers";

const errors: string[] = [];
const contexts: BrowserContext[] = [];
let founder: Page, sales: Page, store: Page, ca: Page;
let invoice = "", invoiceNo = "", bill = "", challanNo = "";
const FAR = "Tungabhadra Power Works", OUT = process.env.PDF_OUT, SHOTS = process.env.SHOTS;

test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ browser }) => {
  await admin`update company set turnover_band = 'upto_5cr'`;
  if (!(await admin`select 1 from gstin_registrations`).length)
    await admin`insert into gstin_registrations (gstin, address_line1, city, pincode, return_frequency) values (${gstin("33", "TESTA")}, '1 Test Road', 'Chennai', '600001', 'monthly')`;
  const [c] = await admin`insert into customers (name, registration, gstin, credit_days) values (${FAR}, 'registered', ${gstin("29", "TUNGA")}, 30) returning id`;
  await admin`insert into addresses (customer_id, kind, line1, city, state_code, pincode) values (${c.id}, 'billing', '7 Dam Road', 'Hosapete', '29', '583201')`;
  await admin`insert into items (code, name, kind, hsn, unit, sale_price, tax_category_id) select 'GOV-T', 'Test transformer', 'goods', '8504', 'NOS', 60000, id from tax_categories where code = 'gst_18'`;
  ({ founder, sales, store, ca } = await people(browser, ["founder", "sales", "store", "ca"], errors, contexts));
  for (const p of [founder, sales, store, ca]) p.on("dialog", (d) => void d.accept());
});
test.afterAll(async () => { await admin`update company set turnover_band = 'upto_5cr'`; await Promise.all(contexts.map((c) => c.close())); });

const pick = async (p: Page | ReturnType<Page["getByRole"]>, label: string, text: string) => { const s = p.getByLabel(label, { exact: true }); await s.selectOption((await s.locator("option", { hasText: text }).first().getAttribute("value"))!); };
const idIn = (p: Page) => new URL(p.url()).pathname.split("/")[2];
const shot = async (p: Page, name: string) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); } };
const catchAction = (p: Page) => p.waitForRequest((r) => r.method() === "POST" && !!r.headers()["next-action"]);
const nowText = () => forInput(new Date(Date.now() - 60_000));
const portalText = (d: Date) => { const [y, m, day, h, min] = forInput(d).split(/[-T:]/); return `${day}/${m}/${y} ${String(Number(h) % 12 || 12).padStart(2, "0")}:${min}:00 ${Number(h) < 12 ? "AM" : "PM"}`; };
async function make(p: Page, section: string, name: string) {
  await p.goto(`/${section}/new`);
  await pick(p, "Customer", FAR);
  await pick(p.getByRole("listitem", { name: "Line 1" }), "Item", "GOV-T");
  await expect(p.getByTestId("totals")).toContainText("70,800.00");
  await p.getByRole("button", { name: `Issue ${name}` }).click();
  await expect(p.getByText(/^Issued as /)).toBeVisible();
  return { id: idIn(p), number: (await p.getByRole("heading", { level: 1 }).textContent())! };
}
async function savePdf(p: Page, path: string, name: string) {
  const r = await p.context().request.get(path);
  expect(r.headers()["content-type"]).toBe("application/pdf");
  if (OUT) { mkdirSync(OUT, { recursive: true }); writeFileSync(`${OUT}/${name}.pdf`, await r.body()); }
}
let prepareRequest: Request, recordRequest: Request, irnRequest: Request;

test("an invoice above the limit warns before dispatch, and its e-way bill is prepared", async () => {
  const p = founder;
  ({ id: invoice, number: invoiceNo } = await make(p, "invoices", "invoice"));
  await expect(p.getByText(/Do not send the goods yet\. They are worth Rs 70,800\.00 with tax/)).toBeVisible();
  await expect(p.getByText("E-invoicing applies")).toHaveCount(0);
  await sales.goto(`/invoices/${invoice}`);
  await expect(sales.getByText(/Ask the accountant or founder to make it/)).toBeVisible();
  await expect(sales.getByRole("link", { name: "Prepare e-way bill" })).toHaveCount(0);
  await p.goto("/eway-bills");
  await expect(p.getByRole("region", { name: "Needs an e-way bill" })).toContainText(invoiceNo);
  await p.goto(`/invoices/${invoice}`);
  await p.getByRole("link", { name: "Prepare e-way bill" }).click();
  await p.getByRole("button", { name: "Prepare e-way bill" }).click();
  await expect(p.getByText("Enter the distance in km.")).toBeVisible();
  await expect(p.getByText("Enter the vehicle number.")).toBeVisible();
  for (const [km, days] of [["180", "1 day"], ["620", "4 days"], ["350", "2 days"]]) { await p.getByLabel("Distance in km").fill(km); await expect(p.getByText(`Valid for ${days} once made.`)).toBeVisible(); }
  await p.getByLabel("Vehicle number").fill("tn 01 ab 1234");
  await shot(p, "eway-new");
  const sent = catchAction(p);
  await p.getByRole("button", { name: "Prepare e-way bill" }).click();
  prepareRequest = await sent;
  await expect(p.getByTestId("status")).toHaveText("Prepared, no number yet");
  bill = idIn(p);
  await shot(p, "eway-prepared");
});

test("the file for the portal is complete, and the number from the portal is recorded", async () => {
  const p = founder;
  const r = await p.context().request.get(`/files/eway?id=${bill}`);
  expect(r.headers()["content-disposition"]).toContain("attachment");
  const file = ewayFileSchema.parse(await r.json());
  expect(file.billLists[0]).toMatchObject({ docNo: invoiceNo, vehicleNo: "TN01AB1234", transDistance: 350, igstValue: 10800, totInvValue: 70800, toPincode: 583201 });
  await p.getByLabel("E-way bill number").fill("12345");
  await p.getByRole("button", { name: "Record e-way bill" }).click();
  await expect(p.getByText("An e-way bill number has 12 digits.")).toBeVisible();
  await p.getByLabel("E-way bill number").fill("3310 0000 0001");
  await p.getByLabel("Made on").fill(nowText());
  await p.getByLabel("Valid until").fill(forInput(validUntil(new Date(), 350, 200)));
  const sent = catchAction(p);
  await p.getByRole("button", { name: "Record e-way bill" }).click();
  recordRequest = await sent;
  await expect(p.getByRole("heading", { name: "E-way bill 331000000001" })).toBeVisible();
  await expect(p.getByTestId("status")).toHaveText(/^2 days .*left$/);
  await savePdf(p, `/files/documents/tax_invoice/${invoice}`, "invoice-eway");
  await p.goto(`/invoices/${invoice}`);
  await expect(p.getByText(/Do not send the goods yet/)).toHaveCount(0);
  await expect(p.getByText("331000000001")).toBeVisible();
});

test("the vehicle is changed; extending waits for the 8 hours; then extended", async () => {
  const p = founder;
  await p.goto(`/eway-bills/${bill}`);
  await p.getByText("Change the vehicle").click();
  await p.getByLabel("Vehicle number").fill("KA35XY9999");
  await p.getByLabel("Where are the goods now?").fill("Vellore");
  await pick(p, "State", "Tamil Nadu");
  await p.getByRole("button", { name: "Save vehicle" }).click();
  await expect(p.getByText("Vehicle KA35XY9999")).toBeVisible();
  await expect(p.getByText(/It can be extended from/)).toBeVisible();
  await expect(p.getByText("Extend the validity")).toHaveCount(0);
  await admin.begin(async (sql) => { await sql`set local session_replication_role = replica`; await sql`update eway_bills set generated_at = now() - interval '2 days', valid_until = now() + interval '3 hours' where id = ${bill}`; });
  await p.reload();
  await expect(p.getByText(/It can no longer be cancelled/)).toBeVisible();
  await p.getByText("Extend the validity").click();
  await p.getByLabel("Distance still to go, in km").fill("120");
  await p.getByLabel("Where are the goods now?").last().fill("Bengaluru");
  await p.getByLabel("PIN code there").fill("560001");
  await p.getByLabel("State", { exact: true }).last().selectOption("29");
  await p.getByLabel("Reason").last().selectOption("accident");
  await p.getByLabel("New valid until").fill(forInput(new Date(Date.now() + 30 * 3_600_000)));
  await p.getByRole("button", { name: "Save extension" }).click();
  await expect(p.getByText(/^Extended to/)).toBeVisible();
  await expect(p.getByTestId("status")).toHaveText(/^1 day .*left$/);
  await shot(p, "eway-active");
  await p.goto(`/invoices/${invoice}`);
  await p.getByText("Cancel this invoice").click();
  await p.getByLabel("Reason").last().fill("Wrong order");
  await p.getByRole("button", { name: /^Cancel/ }).last().click();
  await expect(p.getByText(/E-way bill 331000000001 is in force/)).toBeVisible();
});

test("the store does a challan on a phone and imports the portal's Excel file", async () => {
  const p = store;
  await p.setViewportSize({ width: 390, height: 844 });
  ({ number: challanNo } = await make(p, "challans", "delivery challan"));
  await p.getByRole("link", { name: "Prepare e-way bill" }).click();
  await p.getByLabel("Distance in km").fill("180");
  await p.getByLabel("Vehicle number").fill("TN09ZZ0001");
  await shot(p, "eway-new-phone");
  await p.getByRole("button", { name: "Prepare e-way bill" }).click();
  await expect(p.getByTestId("status")).toHaveText("Prepared, no number yet");
  const file = await (await p.context().request.get("/files/eway")).json();
  expect(file.billLists).toHaveLength(1);
  expect(file.billLists[0]).toMatchObject({ docType: "CHL", docNo: challanNo });
  await p.goto("/eway-bills");
  expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(p, "eway-list-phone");
  const input = p.getByLabel("File from the portal");
  await input.setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from("not json") });
  await p.getByRole("button", { name: "Read the file" }).click();
  await expect(p.getByText(/Choose the JSON or Excel file that the portal gave you/)).toBeVisible();
  const book = new ExcelJS.Workbook(), sheet = book.addWorksheet("Result"), now = new Date(Date.now() - 60_000);
  sheet.addRow(["E-Way Bills generated"]); sheet.addRow(["Sl No", "Doc.No", "EWB No", "EWB Date", "Valid Till"]);
  sheet.addRow([1, challanNo, 331000000002, portalText(now), portalText(validUntil(now, 180, 200))]);
  sheet.addRow([2, "UNKNOWN-1", 331000000003, portalText(now), portalText(validUntil(now, 180, 200))]);
  await input.setInputFiles({ name: "result.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(await book.xlsx.writeBuffer()) });
  await p.getByRole("button", { name: "Read the file" }).click();
  await expect(p.getByText("1 recorded", { exact: true })).toBeVisible();
  await expect(p.getByText(/UNKNOWN-1: no prepared e-way bill is waiting/)).toBeVisible();
  await expect(p.getByRole("region", { name: "On the road" })).toContainText("331000000002");
  await p.getByRole("link", { name: /331000000002/ }).click();
  await p.getByText("Cancel this e-way bill").click();
  await p.getByLabel("Reason").last().selectOption("order_cancelled");
  await p.getByRole("button", { name: "Record cancellation" }).click();
  await expect(p.getByTestId("status")).toHaveText("Cancelled");
  // The store must not touch the invoice's e-way bill, or see its invoice.
  await p.goto(`/eway-bills/${bill}`);
  await expect(p.getByRole("heading", { name: "Actions" })).toHaveCount(0);
  await expect(p.getByText(FAR)).toHaveCount(0);
  expect((await p.context().request.get(`/eway-bills/new?from=invoices&id=${invoice}`)).status()).toBe(404);
  await p.setViewportSize({ width: 1280, height: 800 });
});

test("other roles are refused when they send the same requests", async () => {
  const before = await admin`select count(*)::int as n, max(updated_at) as t from eway_bills`;
  for (const p of [sales, ca]) for (const r of [prepareRequest, recordRequest]) expect(await replay(r, p)).toContain("Your role does not allow this.");
  expect(await replay(prepareRequest, store)).not.toContain(`/eway-bills/`);
  expect(await admin`select count(*)::int as n, max(updated_at) as t from eway_bills`).toEqual(before);
  for (const p of [sales, ca]) { expect((await p.context().request.get("/files/eway")).status()).toBe(404); expect((await p.context().request.get("/files/einvoice")).status()).toBe(404); }
  expect((await store.context().request.get("/files/einvoice")).status()).toBe(404);
  await ca.goto("/eway-bills");
  await expect(ca.getByRole("region", { name: "On the road" })).toContainText("331000000001");
});

test("e-invoicing is off below 5 crore, then on: file, wrong QR, import, printed QR, mark as sent, cancel", async () => {
  const p = founder;
  await p.goto("/e-invoices");
  await expect(p.getByText("Not needed at your turnover")).toBeVisible();
  await admin`update company set turnover_band = 'above_10cr'`;
  const doc = await make(p, "invoices", "invoice");
  await expect(p.getByText(/not a valid invoice until it has an IRN.*30 days left to register it/)).toBeVisible();
  await expect(p.getByRole("button", { name: "Mark as sent" })).toHaveCount(0);
  await expect(p.getByRole("link", { name: "Write email" })).toHaveCount(0);
  await shot(p, "invoice-needs-irn");
  const [file] = einvoiceSchema.array().parse(await (await p.context().request.get(`/files/einvoice?id=${doc.id}`)).json());
  expect(file).toMatchObject({ DocDtls: { No: doc.number }, ValDtls: { TotInvVal: 70800, IgstVal: 10800 } });
  // Stands in for the portal's answer. The app reads such text; it has no code that writes it.
  const irn = "0f".repeat(32), answer = (n: string) => ({ Irn: irn, AckNo: 112010000011474, AckDt: `${forInput(new Date(Date.now() - 60_000)).replace("T", " ")}:00`, SignedQRCode: `${"e30".padEnd(120, "A")}.${Buffer.from(JSON.stringify({ data: JSON.stringify({ SellerGstin: file.SellerDtls.Gstin, BuyerGstin: file.BuyerDtls.Gstin, DocNo: n, DocTyp: "INV", DocDt: file.DocDtls.Dt, TotInvVal: 70800, ItemCnt: 1, MainHsnCode: "8504", Irn: irn, IrnDt: "2026-12-28 10:00:00" }), iss: "NIC" })).toString("base64url")}.${"A".repeat(342)}` });
  await p.getByText("Type in what the portal gave").click();
  await p.getByLabel("IRN", { exact: true }).fill(irn);
  await p.getByLabel("Acknowledgement number").fill("112010000011474");
  await p.getByLabel("Acknowledgement date and time").fill(nowText());
  await p.getByLabel("Signed QR text").fill(answer("OTHER-1").SignedQRCode);
  const sent = catchAction(p);
  await p.getByRole("button", { name: "Record IRN" }).click();
  irnRequest = await sent;
  await expect(p.getByText(/The signed QR is for document OTHER-1/)).toBeVisible();
  for (const x of [sales, store, ca]) expect(await replay(irnRequest, x)).toContain("Your role does not allow this.");
  await p.goto("/e-invoices");
  await expect(p.getByRole("region", { name: "Waiting for an IRN" })).toContainText("30 days left");
  await p.getByLabel("File from the portal").setInputFiles({ name: "result.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify([answer(doc.number)])) });
  await p.getByRole("button", { name: "Read the file" }).click();
  await expect(p.getByText(`${doc.number}: IRN recorded`)).toBeVisible();
  await shot(p, "e-invoices");
  await savePdf(p, `/files/documents/tax_invoice/${doc.id}`, "invoice-irn");
  await p.goto(`/invoices/${doc.id}`);
  await expect(p.getByText(/until it has an IRN/)).toHaveCount(0);
  await p.getByRole("button", { name: "Mark as sent" }).click();
  await expect(p.getByText(/, Email$/)).toBeVisible();
  await shot(p, "invoice-irn");
  await p.getByText("Cancel this IRN").click();
  await p.locator("#c-reason").selectOption("mistake");
  await p.getByRole("button", { name: "Record IRN cancellation" }).click();
  await expect(p.getByText(/The IRN of this document is cancelled/)).toBeVisible();
  await admin`update company set turnover_band = 'upto_5cr'`;
});

test("settings show the limits, and a state's own limit is added with its source", async () => {
  const p = founder;
  await p.goto("/settings");
  await expect(p.getByText("Oldest invoice or challan an e-way bill can be made for")).toBeVisible();
  const card = p.locator("section, div").filter({ has: p.getByRole("heading", { name: "When an e-way bill is needed" }) }).last();
  await p.getByText("Add or change a limit").click();
  await pick(p, "Where", "Inside Tamil Nadu");
  await p.getByLabel("Limit (Rs)").fill("1,00,000");
  await p.getByRole("button", { name: "Save limit" }).last().click();
  await expect(p.getByText("Say where this comes from.")).toBeVisible();
  await p.locator("#s-source").fill("Test notification 1/2026");
  await p.getByRole("button", { name: "Save limit" }).last().click();
  await expect(card).toContainText("Test notification 1/2026");
  await shot(p, "settings-limits");
  await admin.begin(async (sql) => { await sql`set local session_replication_role = replica`; await sql`delete from state_eway_limits where state_code <> 'ALL'`; });
});

test("no errors in the browser console", () => { expect(errors.filter((e) => !/status of 404/.test(e))).toEqual([]); });
