# PLAN: Power Crest Energy Systems - GST Billing and Compliance App

Approved on 27-12-2026. Progress is recorded in README.md.

## 1. Context

Power Crest needs one place to raise GST invoices, purchase orders and e-way bills, keep purchase bills, track GST filing and see the state of the business. The main user is the founder, who is not a developer. The brief is the full build document; this plan records how it will be built, what I found while checking it, and what needs you.

### Your answers and what they change

| Answer | Effect |
|---|---|
| Turnover below 5 crore | E-invoicing is built but **off**. The dashboard warns as turnover nears 5 crore. HSN minimum starts at 4 digits. Both monthly and quarterly (QRMP) filing are supported. |
| Equipment, solar EPC, electrical supply and installation, service/AMC | Four line types: goods, service, solar EPC (70:30 split), electrical works contract. Projects, serial numbers and milestone billing are all needed. No exports for now, but the fields exist. |
| Tally keeps the books | No ledgers, bank reconciliation or balance sheet here. The CA pack gains a Tally import file. |
| Start as soon as ready | Mid-year start: this year's earlier invoices are imported and your number series continues. See section 5. |

### Still blank (placeholders, editable in Settings, never invented)
Business type, GSTIN and state, PAN/CIN, registered address, return frequency, UPI ID, logo, signature, last invoice number and its format, users, domain.

### Defaults I am assuming
- One GSTIN today; the design allows several.
- Roles exactly as in the brief. English only. Rupees only.
- The Vercel address is used until you have a domain.
- Invoices rounded to the nearest rupee, with round-off shown.

## 2. Findings that affect the build

Checked 27 Dec 2026. The government sites are blocked from this workspace, so GST points below come from secondary sources and are **not yet confirmed**.

| Finding | What I will do |
|---|---|
| E-way bill August 2026 changes: reported on hold by GSTN advisory 668 (29 July 2026); no new date found | Optional ship-to GSTIN field; closure behind a flag, off |
| Locking of input credit to GSTR-2B: sources conflict and none cites a GSTN advisory | A setting, off by default; warnings shown either way. CA to confirm |
| Solar 70:30: rate change to 5% is widely reported, but court rulings differ and a Supreme Court decision of 16 Nov 2026 is reported | Split is a user choice with a warning. CA to confirm before first use |
| **Electrical works are not solar.** The 70:30 split must not be offered on them | Separate line type; rate chosen by the user, no default until your CA confirms |
| For work on a building or site, place of supply follows the **site's location**, not the customer's address (IGST Act s.12(3)) | Works and service lines tied to a site ask for the site state; this decides CGST/SGST or IGST |
| TypeScript 7 is current, but the lint tools only support versions below 6.1 | Use TypeScript 6.0.x |
| ExcelJS was last released in 2024 | Wrapped in one module so it can be replaced; security scan decides in Phase 1 |
| Vercel's free plan bars commercial use. Your account is on the free plan | Pro is needed for business use |
| Supabase leaked-password check and session timeouts need the Pro plan | Production needs Pro |
| Your existing Supabase project is in Tokyo and unrelated; your GitHub repositories are all public | Neither is touched. New Mumbai projects and a new **private** repository |

### Two promises in the brief that need honest limits
1. **"Nobody can switch off the audit log."** No app user, including the founder, will be able to. But whoever owns the Supabase account technically controls the database. I will chain each log entry to the previous one so tampering is detectable, and copy the chain daily to separate storage. Ask your CA whether that meets the rule for your business type.
2. **WhatsApp cannot attach a PDF by link.** The button opens a prefilled message; you attach the downloaded PDF. File links stay private and short-lived.

## 3. Architecture

```
Browser -> Next.js on Vercel (Mumbai) -> Supabase (Mumbai): Postgres, Auth, private Storage
                |-> email provider     |-> GSP adapter (off until an account exists)
```

- **Versions**: Next.js 16.5, React 19.3, TypeScript 6.0, Tailwind 4.3, Zod 4, Vitest 5, Playwright; rechecked at install.
- **Writes** go only through server actions: check session and 2FA -> check role -> validate with Zod -> recalculate tax -> one database transaction.
- **Database access**: the server connects as a restricted role that cannot bypass RLS, and sets the verified user on each transaction, so RLS and the audit log see the real person. Browser accounts have no direct write rights. The service key is used only for user administration and file checks.
- **Issuing** is one transaction: lock the counter row, take the number, save the snapshot, post stock, write the audit entry. If any part fails, no number is used.
- **Database guards** (triggers and constraints): issued documents cannot change or be deleted, filed periods are locked, totals must equal their lines.
- **Money**: Postgres `numeric` and `decimal.js`; ESLint blocks floating-point arithmetic in the tax module. Tax is rounded half-up to the paisa per line and per tax head. In a 70:30 split the services part takes any leftover paisa.
- **Files**: uploaded straight to a private quarantine area, checked for real type and size, then moved. Vercel limits request size, so files do not pass through it.
- **Reminders**: a daily Supabase Cron job calls a protected address; safe to run twice.

### Code layout
```
src/app/            screens            src/lib/tax/      pure tax module
src/server/         actions, queries   src/lib/gst/      returns, 2B matching, filing periods
src/lib/gov/        manual | gsp | mock adapters
src/lib/pdf/        documents          supabase/migrations/  versioned SQL
tests/unit  tests/db (roles, RLS, numbering)  tests/e2e
```

Key files: `src/lib/tax/calculate.ts`, `src/lib/tax/place-of-supply.ts`, `src/server/db.ts`, `src/server/authorize.ts`, `src/lib/gov/adapter.ts`, `supabase/migrations/*_rls.sql`, `*_audit.sql`, `*_number_series.sql`.

## 4. Database

Every table has created/updated by and at, except append-only logs, which only have created. Rates, thresholds and due dates are dated rows, not code.

```mermaid
erDiagram
  company ||--o{ gstin_registrations : has
  profiles }o--|| roles : has
  gstin_registrations ||--o{ number_series : numbers
  gstin_registrations ||--o{ gst_filings : files
  gstin_registrations ||--o{ invoices : issues
  customers ||--o{ addresses : has
  vendors ||--o{ addresses : has
  customers ||--o{ quotations : receives
  customers ||--o{ projects : owns
  projects ||--o{ quotations : groups
  projects ||--o{ invoices : groups
  projects ||--o{ purchase_orders : groups
  projects ||--o{ purchase_bills : groups
  projects ||--o{ expenses : groups
  quotations ||--o{ quotation_lines : has
  quotations |o--o{ invoices : becomes
  customers ||--o{ invoices : billed
  invoices ||--|{ invoice_lines : has
  items ||--o{ invoice_lines : on
  tax_rates ||--o{ items : suggests
  invoices ||--o{ credit_debit_notes : corrected_by
  invoices |o--o{ delivery_challans : linked
  customers ||--o{ payments_received : pays
  payments_received ||--o{ payment_allocations : split
  invoices ||--o{ payment_allocations : settled_by
  invoices |o--o{ einvoice_records : registered
  invoices |o--o{ eway_bills : moved_by
  delivery_challans |o--o{ eway_bills : moved_by
  vendors ||--o{ purchase_orders : receives
  purchase_orders ||--|{ po_lines : has
  purchase_orders ||--o{ goods_receipts : received
  goods_receipts ||--|{ goods_receipt_lines : has
  vendors ||--o{ purchase_bills : sends
  purchase_orders |o--o{ purchase_bills : matched
  purchase_bills ||--|{ purchase_bill_lines : has
  vendors ||--o{ payments_made : paid
  payments_made ||--o{ payment_made_allocations : split
  purchase_bills ||--o{ payment_made_allocations : settled_by
  gstr2b_imports ||--o{ gstr2b_lines : has
  gstr2b_lines ||--o{ reconciliation_matches : in
  purchase_bills ||--o{ reconciliation_matches : in
  items ||--o{ stock_movements : moves
  items ||--o{ serial_numbers : has
  invoice_lines |o--o{ serial_numbers : sold_on
```
Also: `attachments`, `notifications`, `settings`, `audit_log`, `sign_in_events`, `ims_actions`, `gov_request_log`, `milestones`, `state_eway_limits`.

Main uniqueness rules:
- Sales document: GSTIN + financial year + document type + uppercase number.
- Purchase bill: vendor GSTIN + normalised bill number + financial year.

## 5. Mid-year start

1. **Switch at the start of a tax period**: 1st of a month, or of a quarter if you file quarterly. Otherwise one GST return would be split across two systems.
2. Import this year's earlier invoices, notes and purchase bills from Excel. They keep their original numbers, are marked "imported", and their filed periods are locked.
3. Enter the last number issued; the app continues from the next one.
4. Import opening customer and vendor balances, stock and serial numbers.
5. Compare the app's totals with your filed GSTR-1. The switch happens only when they agree.

**No real invoice is issued before Phase 8 is complete.** You can try it with sample data from Phase 3 onwards.

## 6. Phases

Each phase ends with typecheck, lint, tests, build, a click-through, a commit, a plain-language report, and your go-ahead.

| # | Delivers | Done when |
|---|---|---|
| 1 Foundation | `CLAUDE.md`, app shell, schema base, invited sign-in, 2FA, roles, RLS, audit log, CI with secret and dependency scans, preview | Role tests prove what each role cannot do; an audit entry cannot be edited |
| 2 Masters and tax | Settings, customers, vendors, items, rates, Excel import, tax module, `docs/GST_RULES.md` | All calculation cases in the brief give the exact answers |
| 3 Sales | Quotation, proforma, invoice, challan, notes, receipts, payments, PDFs, UPI QR | 20 users issuing together get 20 consecutive numbers; year change test passes |
| 4 Purchases | PO, receipts, bill upload, three-way match, duplicates, payments, MSME alerts, expenses | Part receipt and mismatch flow works |
| 5 E-way bill, e-invoice | Portal JSON export and response import, validity, extension; GSP adapter; mock impossible in production | JSON validates against the official schema |
| 6 GST centre | GSTR-1, 3B sheet, 2B matching, IMS, filing tracker, reminders, period lock, CA pack, Tally export | Register totals equal GSTR-1 totals |
| 7 Dashboard and rest | Founder dashboard, stock, serials, projects, reports, search, full export | Every dashboard figure opens records adding up to it |
| 8 Launch | Security review, speed, restore test, old-data import, production, user guide | Every item in section 11 of the brief is ticked |

Stock tables arrive in Phase 3 because invoices and receipts post stock; their screens come in Phase 7.

## 7. Testing

- **Unit**: every tax case in the brief, place of supply, GSTIN check digit, amount in words, financial year in Indian time.
- **Database**: each role attacks the database and server directly, not through screens; every table is checked for RLS; simultaneous numbering.
- **End to end**: the full story in section 11 of the brief, run against the built app.
- **Restore**: a real backup restored to an empty project, with row counts and totals compared.
- GSP calls cannot be tested for real without a provider account, and the Tally file needs one trial import by your CA. I will not call either "working" before that.

## 8. Risks

| Risk | Handling |
|---|---|
| A GST rule or rate is wrong | Dated settings, source recorded, CA sign-off list before launch |
| Portal file formats change or I cannot reach them | Schemas kept by version; official files required before Phase 5 and 6 are called done |
| Large scope | Each phase is usable by itself; nothing half-finished is shown |
| Accounts in a personal name | Company-owned accounts before launch |
| Data outside India (error reports, email) | Error reports stripped of personal and financial data; email holds only what is sent |
| Local database cannot run here (Docker is stopped) | Try to start it in Phase 1; otherwise use the staging project |

## 9. What I need from you

**To start Phase 1**
1. A new **private** GitHub repository. Work here is lost if it is not saved there. I will show you a form.
2. Permission for this workspace to open gst.gov.in, einvoice and e-way bill portals, and cbic.gov.in. You will see an approval card.
3. Permission before I create the staging database, with its cost shown first.

**Before Phase 3**: the blanks in section 1, logo and signature.

**Before launch**: company-owned accounts, an email provider and domain, paid plans.

| Service | Published price found | Needed |
|---|---|---|
| Vercel Pro | $20/month, one deploying seat | At launch |
| Supabase Pro | From $25/month, 7 days of daily backups | At launch |
| Second Supabase project (staging) | To confirm | From Phase 1 or 2 |
| Point-in-time recovery | About $100/month for 7 days | Optional |
| Domain, email, GSP | To confirm | Email at launch; GSP optional |

I will recheck every price on the official sites before you pay anything.

**For your CA**
1. Rates and SAC for electrical works, AMC, inverters, batteries and structures.
2. When the solar 70:30 split applies, and its contract wording.
3. Tax on advances for goods, services and mixed contracts.
4. Whether input credit is now locked to GSTR-2B.
5. HSN digits required, and whether filing is monthly or quarterly.
6. How long to keep records, and whether the audit log design is sufficient.
7. Which vendors the 15/45-day MSME limit covers.
