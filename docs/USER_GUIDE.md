# User guide

For everyone who uses the app. The pictures show invented test data.

**Jump to:** [Signing in](#signing-in) · [Who can do what](#who-can-do-what) · [Set-up](#set-up-once) · [Selling](#selling) · [E-way bill](#e-way-bill) · [Buying](#buying) · [Stock and projects](#stock-and-projects) · [GST every month](#gst-every-month) · [Reports](#reports) · [When something goes wrong](#when-something-goes-wrong)

## Three things to know first
1. **Drafts can be changed. Issued documents cannot.** Once an invoice has a number, you correct it with a credit or debit note, or cancel it. The number stays used.
2. **The app does not file returns and does not move money.** You file on the GST portal and pay through your bank, then record it here.
3. **Everything is logged:** who did what, and when.

## Signing in
1. The founder adds you on the **Users** screen and sends you a private link. It works once, within an hour.
2. Choose a password of at least 12 characters.
3. Founder, accountant and CA also need an authenticator app, such as Google Authenticator. Scan the QR code and type the 6 digits.

You are signed out after 30 minutes without activity, and after 12 hours in any case. After 5 wrong passwords the account is locked for 15 minutes. Under **My account** you see your recent sign-ins and can press **Sign out all devices**.

## Who can do what

| | Founder | Accountant | Sales | Store | CA |
|---|---|---|---|---|---|
| Quotations, invoices, customers | Yes | Yes | Yes | Customers: look only | Look only |
| Payments from customers | Yes | Yes | Look only | | Look only |
| Vendor bills, vendor payments, expenses | Yes | Yes | | Photos of bills only | Look only |
| Goods receipts, stock | Yes | Yes | Stock: look only | Yes | Look only |
| E-way bills | Yes | Yes | Look only | Yes | Look only |
| GST returns, matching, CA pack | Yes | Yes | | | Look, download, mark as filed |
| Company settings | Yes | Look only | | | Look only |
| Users, copy of all data | Yes | | | | |

## Home
Every figure can be pressed. It opens the records that add up to it. **Needs attention** is your daily to-do list.

![Home page](images/home.png)

## Set-up (once)
Founder: open **Company settings** and fill in the company, your GSTIN, bank account, UPI ID, logo and signature. The bank account is typed here only, never in a chat or email.

![Company settings](images/settings.png)

**Bring in your old records** under **Import from Excel**, in this order: customers, vendors, items, opening stock, old invoices, old vendor bills.
1. Download the template. Its second sheet explains each column.
2. Fill it in, choose what is in the file and press **Check the file**. Nothing is saved yet.
3. Rows with a mistake are listed with the reason. Correct them, then press **Import**.

![Checking an import](images/import.png)

Then open **Compare with the returns you filed** and type the totals from the GST portal. Each month must agree. If you imported a wrong file of invoices or bills, press **Undo the import**. That works until its month is marked as filed.

![Compare with filed returns](images/import-compare.png)

## Selling
**Quotation.** Quotations, **New quotation**. Choose the customer and the items. The total and the kind of GST appear by themselves. The app saves your work as a draft while you type. **Preview PDF** shows it before you issue it.

![New quotation](images/quotation.png)

**Invoice.** Open the quotation and create the invoice from it, or start under Invoices. Check the draft, then press **Issue**. Only now does it get its number.

On the invoice you can open the PDF (one copy, or all three), record a payment, prepare the e-way bill, or create a credit note. **Write email** and **Write WhatsApp message** open a ready message. **Attach the PDF yourself.**

![An issued invoice](images/invoice.png)

- **Solar EPC** items split the price 70:30 into goods and service. Use it only for solar jobs with supply and installation, never for other electrical work.
- **Electrical works** have no preset rate. Ask your CA once, then save it on the item.
- **Place of supply** decides CGST and SGST, or IGST. For work on a site it is the state of the site.

**Payment.** Press **Record payment** on the invoice. Type what arrived in the bank, and any TDS the customer kept back. A payment can cover several invoices. Money without an invoice is kept as an advance.

**A mistake on an issued invoice?**
- Price or quantity too high, or goods returned: **Create credit note**.
- Too low: **Create debit note**.
- Completely wrong and not yet used: **Cancel this invoice**. The founder gets an alert.

**Goods leaving without an invoice**, for example to your own site: make a **Delivery challan**.

## E-way bill
A red message tells you when an invoice needs one. **Do not send the goods before you have the number.**
1. On the invoice press **Prepare e-way bill**. Fill in the distance and the vehicle.
2. Download the file and upload it on the e-way bill portal.
3. Type the 12-digit number you get into the app, with its valid-until time.

![E-way bill steps](images/eway-bill.png)

The app shows how long it is still valid. If the vehicle changes or the trip takes longer, do it **on the portal first**, then record it here.

## Buying
1. **Purchase order.** Purchase orders, **New purchase order**, then **Finalise order**.
2. **Goods arrive.** Open the order and press **Goods have arrived**. Type what really came, and the serial numbers.

![Receiving goods](images/receive-goods.png)

3. **The bill arrives.** Take a photo with your phone under **Bills to enter**. Anyone in the store can do this. The accountant enters the bill from the photo.

![Bill photo on a phone](images/phone-bill-photo.png)

4. **Check and approve.** The app compares the bill with the order and the goods. If something differs, find out why. You must write a reason to approve it anyway.

![Checking a vendor bill](images/bill-check.png)

5. **Pay it** through your bank, then press **Record payment**. **What we owe** shows what is due, and puts small vendors with a legal time limit first.

![What we owe](images/what-we-owe.png)

For each line you choose whether the GST can be claimed. When in doubt, leave it on "not decided" and ask your CA.

Rent, fuel and small costs go under **Expenses**. If you have a GST bill in the company's name, enter it as a vendor bill instead. Only then can the GST be claimed.

## Stock and projects
Invoices and challans take goods out of stock. Receipts bring them in. You correct stock only after counting. Under **Serial numbers** you find who bought a piece and whether it is under warranty.

![Stock of one item](images/stock.png)

A **project** collects everything for one job. Add a billing stage for each payment in the contract, and create each invoice from its stage. The profit is an estimate: it knows only what was entered.

![A project](images/project.png)

## GST every month
Do this at the start of each month, for the month before.

1. **Finish the month.** Issue all invoices and notes, and approve all vendor bills.
2. **GSTR-2B matching.** Download GSTR-2B from the GST portal and import it. Look at *Does not match* and *Missing in GSTR-2B*. Call those vendors now.

![GSTR-2B matching](images/gstr2b.png)

3. **GSTR-1.** Open **GST returns** and the month. Correct what is under **Checks**. Download the file for the portal and upload it there. **Compare the totals before you submit.**

![GSTR-1](images/gstr1.png)

4. After filing, type the ARN from the portal and press **Mark as filed**. This locks the month. Nothing in it can change any more.
5. **GSTR-3B.** Do the same. The sheet shows what to pay. You type it on the portal.
6. **CA pack.** Download the ZIP for your CA. It has registers, PDFs, bills and the Tally files.

Reminders come 7, 3 and 1 day before each date, and every day after it. If the government moves a date, change it on that return.

Opened by mistake or filed wrongly? The founder can **open it again** with a reason. Ask your CA first.

## Reports
Choose a period and open any row to see the document behind it. **Excel** and **PDF** are at the top. Every download is recorded.

## Copy of all data
Founder only. Download it whenever you like, for example every quarter. It holds everything about your business, so keep it somewhere safe. The daily backup is separate, see [RESTORE.md](RESTORE.md).

![Copy of all data](images/copy-of-data.png)

## When something goes wrong

| What you see | What to do |
|---|---|
| Forgot the password | Ask the founder: Users, **New password link** |
| New or lost phone | Ask the founder: Users, **Reset authenticator app** |
| The founder is locked out | A technical person makes a recovery link, see the README |
| "Your role does not allow that screen" | Ask the founder whether your role should change |
| "This period is filed" or locked | Make a credit or debit note with today's date |
| A sign-in you do not recognise | My account: change your password, then **Sign out all devices**. Tell the founder |
| Someone leaves the company | Founder: Users, deactivate them the same day |
| The app does not open | Wait five minutes and try again. Then call your technical person |

Never give your password or a 6-digit code to anyone. The app never asks for them by email or phone.
