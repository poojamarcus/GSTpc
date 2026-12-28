# Power Crest GST

Billing, purchases and GST compliance for Power Crest Energy Systems. See `PLAN.md` for scope and phases.

**Status: Phase 7 (dashboard, stock, projects, reports).** Sign-in and roles, records and tax rates, sales documents and payments, plus purchase orders, goods receipts, vendor bills checked against both, vendor payments, what we owe, and expenses. E-way bills and e-invoices are made by file upload on the government portals and recorded here. The provider (GSP) route is written but has never been run against a real account. GSTR-1, a GSTR-3B sheet, GSTR-2B matching, an IMS record, filing dates with reminders, and the monthly CA pack with Tally files are prepared here; filing itself happens on the GST portal. The Home page shows the state of the business, and each figure opens a report with the same total. Projects with billing stages and profit, a stock ledger with value and serial numbers, 20 reports in Excel and PDF, search, opening stock import and a full copy of the data are in place. Do not issue real invoices before Phase 8. GST rules and their sources are in `docs/GST_RULES.md`.

## Run it on your own computer
You need [Node.js 22 or later](https://nodejs.org) and [Docker Desktop](https://www.docker.com/products/docker-desktop/), with Docker running.

```bash
npm ci
npm run db:start
npm run db:reset
npm run env:local
npm run founder -- create "Your Name" you@example.com
npm run dev
```

Open the link that the `founder` command printed. It works once and expires in an hour.

## Checks
```bash
npm run typecheck && npm run lint && npm run test:unit && npm run test:db
npm run db:reset && npm run build && npm run check:bundle && npm run test:e2e
```

## Hosted set-up
1. Create a Supabase project in **Mumbai (ap-south-1)**. Apply `supabase/migrations`.
2. As the database owner, give the restricted login a long random password: `alter role app_server password '...';`
3. In Supabase Auth: turn off new sign-ups, turn on TOTP verification, set the minimum password length to 12. On a paid plan also turn on leaked-password protection.
4. Add every setting from `.env.example` to Vercel. `DATABASE_URL` must use `app_server`, never `postgres`.
5. Set the Vercel function region to `bom1` (already in `vercel.json`).

**Daily reminders:** set `CRON_SECRET` (32 characters or more) and have a scheduler send `POST /api/jobs/daily` once a day with the header `Authorization: Bearer <CRON_SECRET>`. Until then, reminders are made when someone opens the Home page.

## Locked out?
- Staff: the founder creates a new password link on the Users screen.
- Founder: someone with the server settings runs `npm run founder -- recover email --reset-2fa`.
