# Power Crest GST

Billing, purchases and GST compliance for Power Crest Energy Systems. See `PLAN.md` for scope and phases.

**Status: ready to go live, not live yet.** All eight phases are built and tested on a local computer. Going live needs accounts, money and your CA's answers.

| Read this | For |
|---|---|
| [docs/LAUNCH.md](docs/LAUNCH.md) | Costs, steps to go live, what is not done |
| [docs/USER_GUIDE.md](docs/USER_GUIDE.md) | Everyday use, with pictures |
| [docs/GST_RULES.md](docs/GST_RULES.md) | Every GST rule with its source, and the questions for the CA |
| [docs/RESTORE.md](docs/RESTORE.md) | Backups and getting data back |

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

Open the link that the `founder` command printed. It works once and expires in an hour. Emails sent on your computer never leave it: read them at http://127.0.0.1:54324.

## Checks
`test:e2e` also needs `pdftoppm` (package `poppler-utils`) to read the QR code on an invoice.
```bash
npm run typecheck && npm run lint && npm run test:unit && npm run test:db
npm run db:reset && npm run build && npm run check:bundle && npm run test:e2e
```

## Hosted set-up
Follow [docs/LAUNCH.md](docs/LAUNCH.md). In short: two Supabase projects in Mumbai (staging and production), Vercel in Mumbai, and every setting from `.env.example`. Preview deployments get the staging values only.

- `DATABASE_URL` uses the restricted login `app_server`, never `postgres`. Never run `supabase/seed.sql` on a hosted project.
- **Daily job** (reminders, stock alerts, emails): a private Vercel Schedule, set in `vercel.json`. Elsewhere, set `CRON_SECRET` and send `POST /api/jobs/daily` with `Authorization: Bearer <CRON_SECRET>`.
- **Uptime:** `/api/health` answers `ok`, or 503 when the database does not answer.
- **Errors:** set `SENTRY_DSN`. Only the kind of error and its place in the code are sent.
- **Backup:** `npm run backup`, daily through `.github/workflows/backup.yml`.

## Locked out?
- Staff: the founder creates a new password link on the Users screen.
- Founder: someone with the server settings runs `npm run founder -- recover email`, plus `--reset-2fa` when the phone is lost.
