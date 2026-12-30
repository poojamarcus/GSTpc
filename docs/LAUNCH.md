# Going live

Nothing here has been bought, created or put online yet. **Do not issue real invoices until every box in "Before the first real invoice" is ticked.**

## What it costs

Looked up on 28-12-2026 in the providers' own documentation. The pricing pages themselves could not be opened from the build workspace, so **check each price before you pay**. Prices are before tax, in US dollars.

| Service | Why | Per month | Source |
|---|---|---|---|
| Vercel Pro | Runs the app. The free plan is for personal, non-commercial use only | $20, with $20 of usage included | [Pro plan](https://vercel.com/docs/plans/pro-plan), [fair use](https://vercel.com/docs/limits/fair-use-guidelines) |
| Supabase Pro | Database in Mumbai, 7 days of daily backups, check for leaked passwords | $25, with $10 of computing included, enough for one small project | [Billing](https://supabase.com/docs/guides/platform/your-monthly-invoice), [backups](https://supabase.com/docs/guides/platform/backups) |
| Second Supabase project (staging) | A place for trials, so they never touch real data | about $10 | [Compute](https://supabase.com/docs/guides/platform/manage-your-usage/compute) |
| **Needed in all** | | **about $55** | |
| Sentry | Tells you when something breaks | Free plan for one person, limits not confirmed | [Pricing](https://sentry.io/pricing/) |
| Storage in Mumbai (Amazon S3) | Separate encrypted copy | Small, not confirmed | [S3 pricing](https://aws.amazon.com/s3/pricing/) |
| Domain, email provider, uptime check | Your own address, reminders by email, a warning when the app is down | Not looked up. Depends on your choice | |
| Optional: restore to any minute of the last 7 days | Less lost after an accident | about $100 | [Point-in-time recovery](https://supabase.com/docs/guides/platform/manage-your-usage/point-in-time-recovery) |

Open every account with a **company** email address and a company card, turn on two-step sign-in, and add a second person who can get in.

## Steps

**You** means the founder. **Tech** means Claude or a technical person, after you say yes. Tech never needs your card, and passwords and keys never go into chat, email or GitHub.

### 1. Save the code (done on 28-12-2026)
The code is at [poojamarcus/GSTpc](https://github.com/poojamarcus/GSTpc). The checks run there by themselves at every change. The repository is **public**, by the founder's choice: never put real data, passwords or keys in it. It can be made private under Settings, Danger Zone.

### 2. Two databases (You approve, Tech does it)
Progress on 28-12-2026: `power-crest-staging` exists in Mumbai on the free plan and has all its tables. The `app_server` password is set and sign-ups are off (both checked). Not checked: minimum password length 12, TOTP, Enforce SSL, and the downloaded certificate. `power-crest-production` has not been created. A free database is paused after about a week with little use; resume it in the Supabase dashboard.

1. You: sign up at supabase.com, create an organisation for the company, and choose the **Pro** plan.
2. Create two projects in the region **Mumbai (ap-south-1)**: `power-crest-staging` and `power-crest-production`. Save each database password in your password manager.
3. For each project, press **Connect** and take the *Session pooler* address (user `postgres.PROJECTREF`, port 5432). Save it in GitHub under Settings, Secrets and variables, Actions: `STAGING_DATABASE_URL` for staging, `ADMIN_DATABASE_URL` for production. Then create the tables under Actions, **Database**, Run workflow. `supabase/seed.sql` must **never** be run there. The same from a computer:

```bash
npx supabase db push --remote="$ADMIN_DATABASE_URL"
```

4. In the SQL Editor, give the app's restricted login a long random password. Use a different one for each project: `alter role app_server password '...';`
5. In Authentication: turn off new sign-ups, turn on authenticator apps (TOTP), set the minimum password length to 12, and turn on leaked-password protection.
6. Under Settings, API Keys: use the *publishable* and *secret* keys, and disable the old `anon` and `service_role` keys.
7. In Database settings: download the certificate and turn on "Enforce SSL".
8. Open Advisors, Security. Read every warning.

### 3. The app on Vercel (You approve, Tech does it)
Since 30-12-2026 a trial copy is being set up as the project `power-crest-trial` on Vercel's free plan, only to look at the app with invented customers. That plan is not for business use, so the company needs Pro before real work. No real invoice before the tax questions are answered. The Pro trial is free for 14 days, then $20 a month unless cancelled, so start it when people have time to test. Netlify's free plan was tried and rejected: its servers are in the USA, far from the database, and pages took 1 to 4 seconds, Home much longer.

1. You: create a team for the company at vercel.com and choose **Pro**.
2. Import the GitHub repository. The region (Mumbai) and the daily job are set in `vercel.json`.
3. Add every setting from `.env.example`, twice:
   - environment **Production** only: the values of `power-crest-production`;
   - environment **Preview** only: the values of `power-crest-staging`. **Never tick both boxes for one value.** This is what keeps trials away from real data.
4. `DATABASE_URL` is the *Transaction pooler* address, port 6543, with the user `app_server.PROJECTREF`. Mark keys and passwords as sensitive.
5. Under Deployment Protection, keep previews closed to outsiders.
6. Deploy, then open `https://your-address/api/health`. It must say `ok`.

The daily job uses Vercel Schedules, which is a beta. If a deployment is refused because of it, remove `functions` and `schedules` from `vercel.json`, set `CRON_SECRET`, and let another scheduler send `POST /api/jobs/daily` once a day. Until then reminders are still made when someone opens Home.

### 4. Your own address (You)
In Vercel: Project, Settings, Domains, add for example `gst.yourcompany.in`. Vercel shows one line to add where you bought the domain. HTTPS comes by itself. Then set `APP_URL` in Production to this address and redeploy.

### 5. First sign-in (You and Tech)
Tech runs this with the production values, and gives you the link privately. It works once, within an hour.

```bash
npm run founder -- create "Your Name" you@company.in
```

Choose a password, then add the authenticator app on your phone.

### 6. Reminders by email (You)
Open an account with any email provider that offers SMTP. Add your domain there and follow its instructions, so that mails do not land in spam. Put `SMTP_URL` and `EMAIL_FROM` in Production. The mails contain titles only, no names or amounts.

### 7. Know when it breaks (You)
- **Errors:** create a project for Next.js at sentry.io and put its DSN in `SENTRY_DSN`. The app sends only the kind of error and its place in the code. Turn on the email alert for new issues.
- **Down:** in any uptime service, check `https://your-address/api/health` every 5 minutes and expect the word `ok`.

### 8. The separate daily copy (You and Tech)
1. Tech makes the key as described in [RESTORE.md](RESTORE.md). You keep the private half.
2. You: create an Amazon AWS account for the company. Tech creates a private storage bucket in **Mumbai (ap-south-1)** with versioning and Object Lock, deletes files under `daily/` after 90 days, and keeps `monthly/` for the period your CA confirms. The key given to the job may only **add** files, never read or delete them.
3. In GitHub: Settings, Secrets and variables, Actions. Secrets: `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `ADMIN_DATABASE_URL` (Session pooler), `DATABASE_CA_CERT`, `BACKUP_AWS_KEY_ID`, `BACKUP_AWS_SECRET`. Variables: `BACKUP_CERT`, `BACKUP_BUCKET`.
4. Run "Backup" once by hand under Actions, then restore that copy into an empty project. Write the result in RESTORE.md.

The job runs on a GitHub computer, which is usually **outside India**. For a few minutes that computer holds the data before it is encrypted. If that is not acceptable, run the same command daily on a computer in India.

### 9. Trial week on staging (You and your staff)
Follow [USER_GUIDE.md](USER_GUIDE.md) with invented customers. Upload one file of each kind on the government portals as a trial, compare the totals and **do not submit it**: e-way bill, GSTR-1, and e-invoice if you need it. Ask your CA to import one month's Tally files into a copy of the company.

### 10. The switch
1. Choose the 1st of a month, or of a quarter if you file quarterly.
2. Fill in Company settings (list below).
3. Import customers, vendors, items and opening stock, then this financial year's old invoices and bills.
4. Open "Compare with the returns you filed". Every month must agree.
5. Set the next invoice number.
6. Issue the first invoice and compare it with an old one before you send it.

## Values only you can fill in
Business type. GSTIN and state. PAN and CIN. Registered address. Monthly or quarterly filing. Bank account (type it in the app only, never in chat). UPI ID. Logo and signature. Last invoice number and its format. The people who will use the app. Your domain.

## Before the first real invoice
- [ ] The CA has answered the questions at the end of [GST_RULES.md](GST_RULES.md) and checked one PDF of each document
- [ ] Every value above is filled in on the production address
- [ ] Trial files were accepted by the e-way bill and GST portals
- [ ] A hosted copy was restored and matched
- [ ] Old returns agree on the Compare page
- [ ] Production holds no sample data
- [ ] The health check, one test error and one reminder email arrived

## What "finished" meant, and where it stands
Checked on 28-12-2026 on the build machine.

| Item from the brief | Status |
|---|---|
| Fresh set-up from the README | Done: a clean copy was set up from the README on an empty database, up to the founder's Home page, and all checks were run there |
| One test runs the whole story, from new customer to locked month and matching dashboard | Done, passes |
| Calculation tests and role tests | Done, all pass: 138 calculation and logic tests, 179 database and role tests, 68 browser tests |
| Dashboard = sales register = GSTR-1 for the same period | Done, tested |
| No table without row security; no secret in browser files or Git history | Done, tested |
| Speed with 20,000 invoices and 8,000 bills | Done: Home about 1 second, most screens under half a second, on the build machine |
| Restore from a backup | Done on local projects. **Open** on a hosted one |
| Live on your address, without sample data | **Open.** Needs your accounts and approval |
| Checks on GitHub | Done, all pass |
| Daily backup job | Written, **never run** |
| Email and error alerts | Email reached a local test mailbox. Error reports were checked without a real Sentry account |

## Not done
- **Government files were never uploaded to a portal.** The official file descriptions could not be opened from here.
- The provider (GSP) connection was never run against a real account. The app does not check the government's signature on a signed QR code.
- Tally files were never imported in Tally.
- Not prepared: amendments of earlier returns, refund vouchers, GSTR-1A, the figures of GSTR-9 and 9C, and your own invoice for reverse-charge purchases.
- Errors that happen only inside someone's browser are not reported to Sentry.
- The check for leaked passwords was tested against a stand-in, not the real service.
- WhatsApp and email buttons open a ready message. You attach the PDF yourself.
- Stock value does not go down with a vendor's credit note. Goods sent back to a vendor are entered as a stock correction.
- Payments made before the switch are shown as "Paid before this app was in use", without their dates.

## One honest limit
Nobody using the app, including the founder, can change or switch off the activity log. But the person who holds the Supabase account and database password controls the database itself. A change there can be **detected** with the check in RESTORE.md, not prevented. Ask your CA whether that is enough for your kind of company.
