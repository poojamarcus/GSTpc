# Power Crest GST

Billing, purchases and GST compliance for Power Crest Energy Systems. See `PLAN.md` for scope and phases.

**Status: Phase 3 (sales).** Everything from Phases 1 and 2, plus quotations, proforma invoices, invoices, bills of supply, delivery challans, credit and debit notes, payments with TDS, receipt vouchers, PDFs with a UPI payment code, and stock balances. Do not issue real invoices before Phase 8. GST rules and their sources are in `docs/GST_RULES.md`.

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

## Locked out?
- Staff: the founder creates a new password link on the Users screen.
- Founder: someone with the server settings runs `npm run founder -- recover email --reset-2fa`.
