# Backups, and how to get the data back

## What is copied

| Copy | What it holds | Kept | Status |
|---|---|---|---|
| Supabase daily backup (Pro plan) | Database only, **not** the uploaded files | 7 days, inside your Supabase account | Starts when you have the paid plan |
| Our own encrypted copy (`.cms` file) | Database, sign-in accounts and all uploaded files | In a separate store in Mumbai: daily copies 90 days, monthly copies for years | Works. The daily job needs accounts, see [LAUNCH.md](LAUNCH.md), step 8 |
| "Copy of all data" screen | Records as CSV files, and uploaded files if you choose. For reading, **not** for restoring | Where you save it | Works |

Our own copy is locked with a key pair. The daily job only has the half that locks. **Without the private key nobody can open a copy, and that includes you.** Keep it in two safe places that are not the same building.

The law's record-keeping period is on the list of questions for your CA. The build brief asks for at least 8 years.

## Restore test

Done on 28-12-2026, on two local Supabase projects, never on a hosted one:

- 1,399 rows in 65 tables and 5 files were copied, loaded into a second, empty project and compared.
- Every row count, every file and the activity log matched. So did the totals: invoices 27,99,412.00, still to collect 25,33,232.00, bills 38,125.80, received 2,16,980.00.
- All 53 protections that guard issued documents and the log were on again.
- A person signed in to the restored copy with their old password.
- It refused a project that already held data, a wrong key and a damaged file.

**Repeat this test on a hosted project before you go live, and then once every six months.** Write the date here:

| Date | Copy used | Result | Who |
|---|---|---|---|
| 28-12-2026 | Local test data | Everything matches | Build |

## Make the key (once)

Your technical person does this on their own computer, not on a server. It asks for a password: choose a long one.

```bash
openssl req -x509 -newkey rsa:4096 -sha256 -days 3650 -subj "/CN=Power Crest backup" -keyout private.pem -out public.pem
```

- `private.pem` and its password: two safe places, such as a password manager and a USB stick in a bank locker. Never in GitHub, Vercel, email or chat.
- `public.pem`: not secret. Its text goes into the setting `BACKUP_CERT`.

The key lasts 10 years. When you make a new one, keep the old one as long as copies made with it exist.

## Get the data back

Use this when data is lost or damaged. **Never load a copy over the live project.** You load it into a new, empty one and then point the app at it, so nothing is made worse.

First stop and write down the time and what went wrong. If something was only deleted or typed wrongly inside the app, you do not need a restore: the activity log shows the old values.

If the damage is less than 7 days old and no files are lost, Supabase's own backup may be quicker: Supabase, your project, Database, Backups. It replaces the whole database, so everything entered after that backup is gone.

Otherwise:

1. **Get the copy.** Download the newest good `.cms` file from the store in Mumbai. If you suspect that someone changed data, choose one from before that day.
2. **Create a new Supabase project** in Mumbai, as in [LAUNCH.md](LAUNCH.md), step 2. This costs money while both projects exist.
3. **Use the same version of the app** as on the day of the copy, and create the tables. The address is the *Session pooler* one from the Connect button, with the `postgres` user.

```bash
npm ci
npx supabase db push --remote="$ADMIN_DATABASE_URL"
```

4. **Put the new project's values in the shell**: `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `ADMIN_DATABASE_URL` (the same address) and `DATABASE_CA_CERT`.
5. **Load the copy.** It asks for the password of the private key.

```bash
npm run backup -- restore power-crest-20261228-201700.cms private.pem
```

6. It must end with **"Everything matches"**. If it does not, stop: it lists what differs. When loading the database fails, nothing is stored. When storing a file fails, delete the new project and start again with step 2.
7. Give the restricted login a new password, as in LAUNCH.md, step 2.
8. In Vercel, change the Production settings to the new project and redeploy.
9. Everybody signs in again. Passwords and authenticator apps are the same as before.
10. Compare the last invoice number in the app with the last PDF you sent. **Enter anything made after the copy again, before new invoices are issued**, so that numbers are not used twice.
11. Keep the old project until your CA agrees that nothing is missing.

## Check that nobody changed the activity log

Beside every copy is a small `.audit.json` file. It holds no business data, only a fingerprint of the log on that day. Once a month, compare an older one with the live database:

```bash
npm run backup -- audit power-crest-20261228-201700.audit.json
```

If it says the log was **changed**, keep that file and copy safe and find out who had the database password.
