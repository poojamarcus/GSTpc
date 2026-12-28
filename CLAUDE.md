@AGENTS.md

# Power Crest GST

GST billing and compliance app for an Indian energy company. The main user is the founder, who is not a developer: explain in plain English, one step at a time. `PLAN.md` is the approved plan. All eight phases are built; `docs/LAUNCH.md` lists what is open. Never create paid services, delete data or touch production without the founder's clear yes.

## Commands
| | |
|---|---|
| `npm run db:start`, `npm run db:reset` | Local Supabase (needs Docker); reset reapplies all migrations and wipes local data |
| `npm run env:local` | Write `.env.local` for the local database |
| `npm run founder -- create "Name" email` | First founder; `recover email [--reset-2fa]` when locked out |
| `npm run typecheck`, `lint`, `test:unit`, `test:db`, `build`, `test:e2e` | All must pass before a phase is done. `test:e2e` needs a fresh `db:reset` and a build |
| `npm run backup -- create`, `restore`, `audit` | Encrypted copy of data and files, and the way back |
| `npm run check:bundle` | Fails if a server secret name or value is in browser files |

## Stack
Next.js 16 App Router, TypeScript 6 (7 is not supported by typescript-eslint yet), Tailwind 4, Supabase, `postgres` driver, Zod. Playwright is pinned to the preinstalled browser's version. UI parts in `src/components/ui` are small and hand-written in the shadcn style.

## Conventions
- Writes: server action -> `protectedAction(roles, zodSchema, run)` -> `session.db(sql => ...)`. Never query outside `session.db`.
- Long forms use `RecordForm` with the shared schemas in `src/lib/schemas` and `protectedCall`; short ones use `ActionForm`. Master screens live in `src/features`.
- Sales documents: `src/lib/sales/compute.ts` works out totals for both browser and server; `src/server/sales/documents.ts` saves; only `app.issue_document` gives a number, and it checks every total again. Payments and stock change only through `app.*` functions.
- Purchases: `src/lib/purchases/compute.ts` and `src/server/purchases/documents.ts`, same pattern as sales. The database flags bill differences in `app.match_bill`; approval needs a note when there are any. Input credit is a status on each bill line.
- E-way bills and e-invoices: `src/lib/gov` builds and reads portal files; `src/server/gov` has the manual, GSP and test adapters behind one interface; `app.*` functions check every limit. Test numbers need the row in `app.environment` that only `seed.sql` adds.
- GST returns: `src/lib/gst` works out GSTR-1, 3B, 2B matching and the Tally file; `src/server/gst` loads and exports. Marking a return as filed goes through `app.file_return`, which keeps a snapshot and locks its period by trigger. The credit month of a bill line is `credit_period`. Reminders: `app.send_filing_reminders()`, run by Home and by `POST /api/jobs/daily`.
- Old records: `src/server/masters/old-records.ts` and `app.import_sale`/`app.import_bill`. Imported documents have `import_id`, keep their numbers, have no PDF, stock or e-way bill, and are undone only as a whole import (`withdrawn`).
- Daily work goes in `src/server/jobs.ts`. On Vercel it is a private Schedule (`vercel.json`); do not add the `@vercel/schedules` package (it brought a vulnerable dependency).
- Errors go to `reportError`: never put a message, name or amount in a report. Emails carry titles only.
- Backup: `scripts/backup.mjs`. A new storage bucket must be added to its `BUCKETS`. See `docs/RESTORE.md`.
- `src/server/db.ts` keeps `max_pipeline: 1`, and queries in one transaction are awaited one by one (no `Promise.all`): the hosted pooler can mix up rows otherwise. `tests/db/pooler.test.ts` checks it.
- In views, avoid calling a function for each row that reads a table: its row security runs again every time. Try changes with 20,000 invoices.
- Drafts save themselves through `src/components/use-draft.ts`.
- Uploaded files: `uploadFile` checks the real type; they are served only by `/files/attachments/[id]`, the one path our own pages may frame.
- PDFs: `src/server/pdf`, drawn from the snapshot saved at issue. Place fixed footers from the top of the page, not the bottom.
- Projects: the `project_id` label is the only thing that may change on an issued document, through `app.set_project`. Contract value is the sum of the billing stages. Profit comes from the `project_figures` view.
- Reports: `src/lib/reports/types.ts` lists them with their roles; `src/server/reports/load.ts` has one loader each, used by the page, Excel, PDF and the Home page. A Home figure must come from the same loader as the report it links to; `tests/db/reports.test.ts` proves they agree. Charts are small server-drawn SVGs (no Recharts), with percentages instead of inline styles.
- Every download is recorded with `app.record_export`. New tables join the full copy by themselves.
- Excel goes only through `src/server/excel.ts`.
- Pages start with `requireScreen(path)`. Add screens to `src/lib/roles.ts`.
- Raise user-facing database errors with `errcode = 'P0001'`; the text is shown as is.
- Schema changes only through new files in `supabase/migrations`. Never edit one that has reached a hosted database.
- Every new table: call `app.protect_table('public.x')`, add RLS policies for `app_user`, grant only what is needed, and add role tests in `tests/db`.
- Dates in Indian time as DD-MM-YYYY, amounts as 1,00,000.00.
- Inline `style` attributes are blocked by the Content-Security-Policy.

## GST rules (section 4 of the brief)
- Confirm each rule at an official source before coding it; record source and date in `docs/GST_RULES.md`; list doubts for the CA.
- Rates, thresholds and due dates are dated database rows, never code. The document date picks the row.
- Never invent a GSTIN, PAN, bank account, HSN code or rate. Never generate or imitate an IRN or signed QR.
- 70:30 split is for solar EPC only, never for other electrical works. Inverter, battery, structure and electrical-works rates have no default.
- Never use floating point for money. The server recalculates every total.
- Issued documents are immutable. Numbers come from a locked counter row, inside the issuing transaction.
- The app prepares and tracks returns. It never logs in to or files on the GST portal.

## Security rules (section 7 of the brief)
- Permissions are enforced three times: RLS, server action, screen. Test the first two directly.
- The browser holds no Supabase key and never talks to Supabase. API keys have no rights on business tables.
- 2FA is part of `app.current_role_code()`, so every policy requires it.
- Service key: user administration and file checks only. No secrets in code, logs or Git.
- Audit log and sign-in history are append-only.
- Files stay in private buckets with short-lived links. Escape `= + - @` in exports.
- No fake buttons, dead links or "coming soon" screens. Never say something works without running it.
