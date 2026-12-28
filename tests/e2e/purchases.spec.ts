import { expect, test, type BrowserContext, type Page, type Request } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { admin, gstin, people, replay } from "./helpers";

const errors: string[] = [];
const contexts: BrowserContext[] = [];
let founder: Page, sales: Page, store: Page;
let order = "", bill = "", billFile = "";
const VENDOR = "Vaigai Solar Supplies", SMALL = "Palar Cables";
const OUT = process.env.PDF_OUT;
const SHOTS = process.env.SHOTS; // set to keep pictures for looking at

test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ browser }) => {
  if (!(await admin`select 1 from gstin_registrations`).length)
    await admin`insert into gstin_registrations (gstin, address_line1, city, pincode, return_frequency) values (${gstin("33", "TESTA")}, '1 Test Road', 'Chennai', '600001', 'monthly')`;
  for (const [name, letters, msme] of [[VENDOR, "VAIGA", "not_msme"], [SMALL, "PALAR", "small"]]) {
    const [v] = await admin`insert into vendors (name, registration, gstin, credit_days, msme_status) values (${name}, 'registered', ${gstin("33", letters)}, 30, ${msme}) returning id`;
    await admin`insert into addresses (vendor_id, kind, line1, city, state_code, pincode) values (${v.id}, 'billing', '5 Mill Lane', 'Madurai', '33', '625001')`;
    await admin`insert into contacts (vendor_id, name, phone, email) values (${v.id}, 'Seller', '9876501234', 'seller@example.com')`;
  }
  const item = (code: string, name: string, serials: boolean) => admin`insert into items (code, name, kind, hsn, unit, purchase_price, tax_category_id, track_stock, track_serials) select ${code}, ${name}, 'goods', '8504', 'NOS', 1000, id, true, ${serials} from tax_categories where code = 'gst_18'`;
  await item("BUY-S", "Bought inverter", true);
  await item("BUY-C", "Bought cable roll", false);
  ({ founder, sales, store } = await people(browser, ["founder", "sales", "store"], errors, contexts));
  for (const p of [founder, sales, store]) p.on("dialog", (d) => void d.accept());
});
test.afterAll(async () => { await Promise.all(contexts.map((c) => c.close())); });

const pick = async (p: Page | ReturnType<Page["getByRole"]>, label: string, text: string) => { const s = p.getByLabel(label, { exact: true }); await s.selectOption((await s.locator("option", { hasText: text }).first().getAttribute("value"))!); };
const lineOf = (p: Page, n = 1) => p.getByRole("listitem", { name: `Line ${n}` });
const idIn = (p: Page) => new URL(p.url()).pathname.split("/")[2];
const shot = async (p: Page, name: string) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); } };
const catchAction = (p: Page) => p.waitForRequest((r) => r.method() === "POST" && !!r.headers()["next-action"]);
/** The smallest real PDF. */
const pdfFile = (text: string) => {
  const parts = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>", `<</Length ${text.length + 32}>>stream\nBT /F 14 Tf 20 100 Td (${text}) Tj ET\nendstream`, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"];
  let out = "%PDF-1.4\n";
  const at = parts.map((x, i) => { const n = out.length; out += `${i + 1} 0 obj${x}endobj\n`; return n; });
  const xref = out.length;
  return Buffer.from(`${out}xref\n0 6\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`);
};
let sendRequest: Request, payRequest: Request, approveRequest: Request, uploadRequest: Request;

test("a purchase order is drafted, finalised and has a PDF", async () => {
  const p = founder;
  await p.goto("/orders");
  await p.getByRole("link", { name: "New purchase order" }).click();
  await p.getByRole("button", { name: "Finalise order" }).click();
  await expect(p.getByText("Please correct the highlighted fields.")).toBeVisible();
  await pick(p, "Vendor", VENDOR);
  await pick(lineOf(p), "Item", "BUY-S");
  await expect(lineOf(p).getByLabel("GST %")).toHaveValue("18");
  await lineOf(p).getByLabel(/Quantity/).fill("3");
  await p.getByRole("button", { name: "Add line" }).click();
  await pick(lineOf(p, 2), "Item", "BUY-C");
  await lineOf(p, 2).getByLabel(/Quantity/).fill("10");
  await lineOf(p, 2).getByLabel("Price (Rs)").fill("200");
  await expect(p.getByTestId("totals")).toContainText("5,900.00");
  await expect(p.getByText(/Draft saved at/)).toBeVisible();
  await p.reload(); // the draft survived
  await expect(lineOf(p, 2).getByLabel("Price (Rs)")).toHaveValue("200");
  await shot(p, "order-editor");
  const sent = p.waitForRequest((r) => r.method() === "POST" && !!r.headers()["next-action"] && (r.postData() ?? "").length < 300);
  await p.getByRole("button", { name: "Finalise order" }).click();
  sendRequest = await sent;
  await expect(p.getByText(/Order finalised as PO\//)).toBeVisible();
  await expect(p.getByTestId("status")).toHaveText("Finalised");
  order = idIn(p);
  await expect(p.getByRole("link", { name: "Write email" })).toHaveAttribute("href", /^mailto:seller@example\.com\?subject=Purchase%20order/);
  const r = await p.context().request.get(`/files/orders/${order}`);
  expect(r.headers()["content-type"]).toBe("application/pdf");
  if (OUT) { mkdirSync(OUT, { recursive: true }); writeFileSync(`${OUT}/order.pdf`, await r.body()); }
  await shot(p, "order");
});

test("the store receives part of it, then the rest", async () => {
  const p = store;
  await p.goto("/receipts");
  await p.getByRole("link", { name: /Receive goods for PO\// }).click();
  await expect(lineOf(p).getByLabel(/Quantity received/)).toHaveValue("3");
  await lineOf(p).getByLabel(/Quantity received/).fill("2");
  await lineOf(p).getByLabel("Serial numbers").fill("BS1");
  await lineOf(p, 2).getByLabel(/Quantity received/).fill("4");
  await p.getByRole("button", { name: "Save receipt" }).click();
  await expect(p.getByText("Enter 2 serial numbers. You have entered 1.")).toBeVisible();
  await lineOf(p).getByLabel("Serial numbers").fill("BS1 BS2");
  await p.getByRole("button", { name: "Save receipt" }).click();
  await expect(p.getByText("Receipt saved. The goods are in stock.")).toBeVisible();
  await p.goto(`/orders/${order}`);
  await expect(p.getByTestId("status")).toHaveText("Partly received");
  await expect(p.getByText("4 of 10 NOS")).toBeVisible();
  await expect(p.getByRole("link", { name: "Enter the bill" })).toHaveCount(0);
  await p.getByRole("link", { name: "Goods have arrived" }).click();
  await expect(lineOf(p, 2).getByLabel(/Quantity received/)).toHaveValue("6");
  await lineOf(p).getByLabel("Serial numbers").fill("BS3");
  await lineOf(p, 2).getByLabel(/Quantity received/).fill("5"); // one cable roll never comes
  await shot(p, "receive");
  await p.getByRole("button", { name: "Save receipt" }).click();
  await expect(p.getByText("Receipt saved. The goods are in stock.")).toBeVisible();
  await p.goto("/stock");
  await expect(p.getByRole("listitem").filter({ hasText: "Bought cable roll" })).toContainText("9 NOS");
});

test("the store photographs a bill on a phone; a fake file is refused", async () => {
  const p = store;
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto("/bill-inbox");
  const input = p.locator("input[type=file]");
  await input.setInputFiles({ name: "bill.pdf", mimeType: "application/pdf", buffer: Buffer.from("<html><script>alert(1)</script></html>") });
  await expect(p.getByText("Choose a PDF, JPG or PNG file.")).toBeVisible();
  // A noisy 3000 pixel picture stands in for a phone photo: about 4 MB before the app makes it smaller.
  const photo = Buffer.from(await p.evaluate(async () => {
    const c = document.createElement("canvas"); c.width = 3000; c.height = 1500;
    const x = c.getContext("2d")!; const d = x.createImageData(3000, 1500);
    for (let i = 0; i < d.data.length; i += 4) { const n = 200 + Math.floor(Math.random() * 56); d.data[i] = d.data[i + 1] = d.data[i + 2] = n; d.data[i + 3] = 255; }
    x.putImageData(d, 0, 0); x.font = "120px sans-serif"; x.fillText("Vendor bill 101", 200, 400);
    const b = await new Promise<Blob>((r) => c.toBlob((v) => r(v!), "image/jpeg", 0.95));
    return Array.from(new Uint8Array(await b.arrayBuffer()));
  }));
  expect(photo.length).toBeGreaterThan(2_000_000);
  const up = catchAction(p);
  await input.setInputFiles({ name: "IMG_20261228.jpg", mimeType: "image/jpeg", buffer: photo });
  uploadRequest = await up;
  await expect(p.getByRole("link", { name: "IMG_20261228.jpg" })).toBeVisible();
  const [a] = await admin`select id, size, content_type from attachments where file_name = 'IMG_20261228.jpg'`;
  expect(a.size).toBeLessThan(photo.length);
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  billFile = a.id;
  await shot(p, "phone-inbox");
  await p.setViewportSize({ width: 1280, height: 800 });
});

test("the bill is typed beside its photo, and its differences are found", async () => {
  const p = founder;
  await p.goto(`/bills/new?order=${order}`);
  await expect(lineOf(p, 2).getByLabel(/Quantity/)).toHaveValue("9"); // what came, not what was ordered
  await p.goto("/bill-inbox");
  await p.getByRole("link", { name: "Enter this bill" }).click();
  const photo = p.getByRole("img", { name: "IMG_20261228.jpg" });
  await expect(photo).toBeVisible();
  expect(await photo.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(2200);
  await pick(p, "Vendor", VENDOR);
  await pick(p, "Purchase order", "PO/");
  await expect(lineOf(p).getByLabel(/Quantity/)).toHaveValue("3");
  await p.getByLabel("Bill number").fill("VS/00101");
  await lineOf(p, 2).getByLabel(/Quantity/).fill("10"); // billed for all ten, at a higher price
  await lineOf(p, 2).getByLabel("Price (Rs)").fill("210");
  await p.getByLabel("Total to pay (Rs)").fill("5000");
  await p.getByRole("button", { name: "Check and approve" }).click();
  await expect(p.getByText("The lines add up to Rs 6,018.00. Check them against the bill.")).toBeVisible();
  await p.getByLabel("Total to pay (Rs)").fill("6018");
  await lineOf(p, 2).getByLabel("Input credit").selectOption("pending");
  await expect(p.getByText(/Draft saved at/)).toBeVisible();
  await shot(p, "bill-editor");
  await p.getByRole("button", { name: "Check and approve" }).click();
  await expect(p.getByText("This bill does not match the order or the goods received.")).toBeVisible();
  const cable = p.getByRole("listitem", { name: "Compare Bought cable roll" });
  await expect(cable).toContainText("More than received. Price differs from the order");
  await expect(p.getByRole("listitem", { name: "Compare Bought inverter" })).toContainText("Matches");
  bill = idIn(p);
  await shot(p, "bill-check");
  await p.getByRole("button", { name: "Approve" }).click();
  await expect(p.getByText(/Write why you accept it/)).toBeVisible();
  await p.getByLabel("Why do you accept the differences?").fill("Last roll comes next week, price agreed");
  const req = catchAction(p);
  await p.getByRole("button", { name: "Approve" }).click();
  approveRequest = await req;
  await expect(p.getByText("Approved.", { exact: true })).toBeVisible();
  await p.getByRole("button", { name: "Claim credit" }).click();
  await expect(p.getByRole("button", { name: "Claim credit" })).toHaveCount(0);
  await expect(p.getByText("Input credit: claim it")).toHaveCount(2);
});

test("the same bill typed again is refused, and so is the same file", async () => {
  const p = founder;
  await p.goto("/bills/new");
  await pick(p, "Vendor", VENDOR);
  await p.getByLabel("Bill number").fill("vs-101");
  await pick(lineOf(p), "Item", "BUY-C");
  await p.getByLabel("Total to pay (Rs)").fill("1180");
  await p.getByRole("button", { name: "Save draft" }).click();
  await expect(p.getByText(/This looks like a duplicate. Number VS\/00101/)).toBeVisible();
  const file = { name: "scan.pdf", mimeType: "application/pdf", buffer: pdfFile("Vendor bill 102") };
  await p.locator("input[type=file]").setInputFiles(file);
  await expect(p.getByTitle("scan.pdf")).toBeVisible();
  await p.locator("input[type=file]").setInputFiles(file);
  await expect(p.getByText('This same file is already here as "scan.pdf".')).toBeVisible();
  await p.getByRole("button", { name: "Discard draft" }).click();
  await expect(p.getByRole("heading", { name: "Vendor bills" })).toBeVisible();
});

test("part payment, then the rest; then a vendor credit note", async () => {
  const p = founder;
  await p.goto(`/bills/${bill}`);
  await p.getByRole("link", { name: "Record payment" }).click();
  await expect(p.getByLabel("Amount paid (Rs)")).toHaveValue("6018.00");
  await p.getByLabel("Amount paid (Rs)").fill("2000");
  await expect(p.getByLabel(/VS\/00101/)).toHaveValue("2000.00");
  await p.getByRole("button", { name: "Save payment" }).click();
  await expect(p.getByText("Payment saved.")).toBeVisible();
  await p.goto(`/bills/${bill}`);
  await expect(p.getByTestId("status")).toHaveText("Partly paid");
  await expect(p.getByTestId("balance")).toHaveText("4,018.00");
  await p.getByRole("link", { name: "Enter vendor credit note" }).click();
  await p.getByLabel("Credit note number").fill("CN-1");
  await p.getByRole("button", { name: "Remove line 1" }).click();
  await lineOf(p).getByLabel(/Quantity/).fill("1");
  await p.getByLabel("Total credited (Rs)").fill("247.80");
  await p.getByRole("button", { name: "Check and approve" }).click();
  await p.getByRole("button", { name: "Approve" }).click();
  await expect(p.getByText("Approved.", { exact: true })).toBeVisible();
  await p.goto(`/vendor-payments/new?bill=${bill}`);
  await expect(p.getByLabel("Amount paid (Rs)")).toHaveValue("3770.20");
  const req = catchAction(p);
  await p.getByRole("button", { name: "Save payment" }).click();
  payRequest = await req;
  await expect(p.getByText("Payment saved.")).toBeVisible();
  await p.goto(`/bills/${bill}`);
  await expect(p.getByTestId("status")).toHaveText("Paid");
});

test("what we owe shows late bills and small vendors first", async () => {
  const p = founder;
  const [d] = await admin`select (app.today() - 40)::text as old, app.today()::text as today`;
  await p.goto("/bills/new");
  await pick(p, "Vendor", SMALL);
  await p.getByLabel("Bill number").fill("PC-9");
  await p.getByLabel("Bill date").fill(d.old);
  await p.getByLabel("Goods or work accepted on").fill(d.old);
  await pick(lineOf(p), "Item", "BUY-C");
  await p.getByLabel("Total to pay (Rs)").fill("1180");
  await p.getByRole("button", { name: "Check and approve" }).click();
  await p.getByRole("button", { name: "Approve" }).click();
  await expect(p.getByText(/25 days past the legal limit/)).toBeVisible();
  await p.goto("/payables");
  await expect(p.getByRole("heading", { name: "Micro and small vendors: pay these first" })).toBeVisible();
  await expect(p.getByRole("row", { name: new RegExp(SMALL) })).toContainText("1,180.00");
  const [{ owed }] = await admin`select sum(balance) as owed from bill_balances where balance > 0`;
  expect((await p.getByTestId("owed").textContent())!.replace(/,/g, "")).toBe(owed);
  await shot(p, "payables");
});

test("a written agreement gives a small vendor's bill more time; a new law applies only from its date", async () => {
  const p = founder;
  const [b] = await admin`select b.id, b.vendor_id from purchase_bills b where b.bill_number = 'PC-9'`;
  await p.goto(`/vendors/${b.vendor_id}`);
  await p.getByLabel("We have a written agreement on the credit period").check();
  await p.getByRole("button", { name: /^Save/ }).click();
  await expect.poll(async () => (await admin`select msme_agreement from vendors where id = ${b.vendor_id}`)[0].msme_agreement).toBe(true);
  await p.goto(`/bills/${b.id}`);
  await expect(p.getByText(/10 days past the legal limit/)).toBeVisible(); // 30 days agreed instead of 15
  await p.goto("/settings");
  const row = p.getByRole("listitem").filter({ hasText: "longest period a written agreement" });
  await row.getByText("The law changed").click();
  await row.getByLabel("Days").fill("20");
  await row.getByLabel("Where this comes from").fill("Test notification");
  await row.getByRole("button", { name: "Save new limit" }).click();
  await expect(p.getByText("20 days", { exact: true })).toBeVisible();
  await p.goto(`/bills/${b.id}`);
  await expect(p.getByText(/10 days past the legal limit/)).toBeVisible(); // the older bill keeps its old limit
});

test("an expense with its receipt", async () => {
  const p = founder;
  await p.goto("/expenses");
  await p.getByRole("link", { name: "Add expense" }).click();
  await p.getByRole("button", { name: "Save expense" }).click();
  await expect(p.getByText("Choose what it was for.")).toBeVisible();
  await p.getByLabel("What for").selectOption("fuel");
  await p.getByLabel("Paid to").fill("Highway Fuels");
  await p.getByLabel("Amount (Rs)").fill("1,500");
  await p.locator("input[type=file]").setInputFiles({ name: "fuel.pdf", mimeType: "application/pdf", buffer: pdfFile("Fuel 1500") });
  await expect(p.getByTitle("fuel.pdf")).toBeVisible();
  await p.getByRole("button", { name: "Save expense" }).click();
  await expect(p.getByText("Expense saved.")).toBeVisible();
  await expect(p.getByTitle("fuel.pdf")).toBeVisible();
  await shot(p, "expense");
});

test("sales gets nothing here, and the store cannot approve or pay, even by replaying requests", async () => {
  await expect(sales.getByRole("link", { name: "Purchase orders" })).toHaveCount(0);
  await expect(store.getByRole("link", { name: "Vendor payments" })).toHaveCount(0);
  for (const path of ["/orders", `/orders/${order}`, "/receipts", "/bill-inbox", "/bills", `/bills/${bill}`, "/payables", "/vendor-payments", "/expenses"]) {
    const html = await (await sales.context().request.get(path)).text();
    expect(html, path).not.toContain(VENDOR);
  }
  for (const path of [`/files/orders/${order}`, `/files/attachments/${billFile}`]) expect((await sales.context().request.get(path)).status(), path).toBe(404);
  expect((await store.context().request.get(`/bills/${bill}`)).url()).not.toContain("/bills/");
  // The store sees its own photo, not files from the office.
  expect((await store.context().request.get(`/files/attachments/${billFile}`)).status()).toBe(200);
  const [other] = await admin`select id from attachments where file_name = 'fuel.pdf'`;
  expect((await store.context().request.get(`/files/attachments/${other.id}`)).status()).toBe(404);
  const before = await admin`select (select count(*) from payments_made) as p, (select count(*) from attachments) as a`;
  for (const [r, who] of [[sendRequest, store], [approveRequest, store], [payRequest, store], [sendRequest, sales], [payRequest, sales]] as const) expect(await replay(r, who)).toContain("Your role does not allow this.");
  // A file upload cannot be replayed as recorded, so it is built again. The store's own attempt proves the request is well formed.
  const form = new FormData(); // the file must come before the part that refers to it
  form.append("_1_file", new File([new Uint8Array(pdfFile("Fuel 1500"))], "x.pdf", { type: "application/pdf" }));
  form.append("0", '["$K1"]');
  const send = (who: Page) => who.context().request.post("/bill-inbox", { headers: { "next-action": uploadRequest.headers()["next-action"], accept: "text/x-component", origin: "http://127.0.0.1:3100" }, multipart: form }).then((r) => r.text());
  expect(await send(sales)).toContain("Your role does not allow this.");
  expect(await admin`select (select count(*) from payments_made) as p, (select count(*) from attachments) as a`).toEqual(before);
  expect(await send(store)).toContain('"ok":true');
  expect(await send(store)).toContain("This same file is already here");
});

test("files cannot be framed by other sites, and other pages cannot be framed at all", async () => {
  const get = async (path: string) => (await founder.context().request.get(path)).headers();
  const file = await get(`/files/attachments/${billFile}`);
  expect(file["content-security-policy"]).toContain("frame-ancestors 'self'");
  expect(file["x-frame-options"]).toBe("SAMEORIGIN");
  expect(file["x-content-type-options"]).toBe("nosniff");
  const page = await get("/bills");
  expect(page["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(page["x-frame-options"]).toBe("DENY");
});

test("everything fits a phone, with no errors in the browser", async () => {
  await founder.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/orders", "/orders/new", `/orders/${order}`, "/receipts", "/receipts/new", "/bill-inbox", "/bills", "/bills/new", `/bills/${bill}`, "/payables", "/vendor-payments", "/vendor-payments/new", "/expenses", "/expenses/new", "/settings"]) {
    await founder.goto(path);
    expect(await founder.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(390);
  }
  await founder.goto("/bills/new");
  await shot(founder, "phone-bill");
  expect(errors).toEqual([]);
});
