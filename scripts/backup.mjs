// A full, encrypted copy of the app's data and files, and the way back.
//   npm run backup -- create <folder>                    make a copy (needs BACKUP_CERT, the public half of the key)
//   npm run backup -- restore <file.cms> <private.pem>   load a copy into an EMPTY project with the same migrations
//   npm run backup -- audit <file.audit.json>            check that the activity log still holds what it held that day
// Settings: SUPABASE_URL, SUPABASE_SECRET_KEY, ADMIN_DATABASE_URL (database owner), DATABASE_CA_CERT (hosted only).
// See docs/RESTORE.md.
import { createClient } from "@supabase/supabase-js";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import postgres from "postgres";

const { SUPABASE_URL, SUPABASE_SECRET_KEY, DATABASE_CA_CERT, BACKUP_CERT } = process.env;
const local = !!SUPABASE_URL?.startsWith("http://127.0.0.1");
const dbUrl = process.env.ADMIN_DATABASE_URL ?? (local ? "postgres://postgres:postgres@127.0.0.1:54322/postgres" : "");
const stop = (m) => { throw new Error(m); };
const log = (m) => console.log(m);
const AUTH = ["users", "identities", "mfa_factors"], BUCKETS = ["company", "purchases"];
const IMAGE = "postgres:17-alpine";
const sha = (b) => createHash("sha256").update(b).digest("hex");
const work = mkdtempSync(join(tmpdir(), "pc-backup-")); // readable only by this user, removed at the end
let sql, store;

/** pg_dump and psql must be at least as new as the server, so they run from the official image when the computer has none. */
function tool(name, args, out) {
  const u = new URL(dbUrl), ca = join(work, "ca.pem");
  if (DATABASE_CA_CERT) writeFileSync(ca, DATABASE_CA_CERT);
  const vars = { PGHOST: u.hostname, PGPORT: u.port || "5432", PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: u.pathname.slice(1), PGSSLMODE: local ? "disable" : "verify-full", ...(!local && { PGSSLROOTCERT: ca }) };
  const own = Number(/(\d+)/.exec(spawnSync(name, ["--version"], { encoding: "utf8" }).stdout ?? "")?.[1] ?? 0) >= 17;
  const fd = out ? openSync(out, "w", 0o600) : "ignore";
  const r = own ? spawnSync(name, args, { env: { ...process.env, ...vars }, stdio: ["ignore", fd, "pipe"], encoding: "utf8" })
    : spawnSync("docker", ["run", "--rm", "--network", "host", "-v", `${work}:${work}`, ...Object.keys(vars).flatMap((k) => ["-e", k]), IMAGE, name, ...args], { env: { ...process.env, ...vars }, stdio: ["ignore", fd, "pipe"], encoding: "utf8" });
  if (out) closeSync(fd);
  if (r.status !== 0) stop(`${name} failed: ${(r.stderr || String(r.error)).split("\n").filter((l) => /error/i.test(l)).slice(0, 5).join(" ")}`);
}
const q = (s) => `"${s.replaceAll('"', '""')}"`;
/** What a copy must still hold after it is loaded: rows in each table, and the money. */
async function figures(tx) {
  const tables = await tx`select n.nspname as s, c.relname as t from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind = 'r' and (n.nspname in ('public', 'app') or (n.nspname = 'auth' and c.relname = any(${AUTH}))) order by 1, 2`;
  const rows = {};
  for (const { s, t } of tables) rows[`${s}.${t}`] = (await tx.unsafe(`select count(*)::int as n from ${q(s)}.${q(t)}`))[0].n;
  const [money] = await tx`select (select coalesce(sum(total), 0)::text from invoices where status = 'issued') as invoices, (select coalesce(sum(balance), 0)::text from invoice_balances) as still_to_collect,
    (select coalesce(sum(total), 0)::text from purchase_bills where status = 'approved') as bills, (select coalesce(sum(amount), 0)::text from payments_received where status = 'received') as received, (select coalesce(sum(quantity), 0)::text from stock_movements) as stock`;
  const [chain] = await tx`select count(*)::int as rows, coalesce(max(id), 0)::text as last_id, (select hash from audit_log order by id desc limit 1) as last_hash,
    (select count(*)::int from (select l.hash = app.audit_hash(l) and l.prev_hash = coalesce(lag(l.hash) over (order by l.id), repeat('0', 64)) as ok from audit_log l) c where not ok) as broken from audit_log`;
  return { rows, money, chain };
}
const migrations = async (tx) => (await tx`select version from supabase_migrations.schema_migrations order by 1`).map((r) => r.version);
async function files() {
  const out = [];
  for (const b of BUCKETS) for (let offset = 0; ; offset += 500) {
    const { data, error } = await store.from(b).list("", { limit: 500, offset, sortBy: { column: "name", order: "asc" } });
    if (error) stop(`The file store did not answer: ${error.message}`);
    out.push(...data.filter((f) => f.id).map((f) => ({ bucket: b, name: f.name, type: f.metadata?.mimetype })));
    if (data.length < 500) break;
  }
  return out;
}
/** A few at a time, so that thousands of files do not take hours. */
async function each(list, fn) { const next = list.entries(); await Promise.all(Array.from({ length: 6 }, async () => { for (const [, x] of next) await fn(x); })); }

async function create(folder) {
  if (!BACKUP_CERT) stop("BACKUP_CERT is missing. See docs/RESTORE.md, step 'Make the key'.");
  const cert = join(work, "cert.pem"); writeFileSync(cert, BACKUP_CERT.replaceAll("\\n", "\n"));
  if (new Date(new X509Certificate(readFileSync(cert)).validTo) < new Date()) stop("The backup key has expired.");
  const dir = join(work, "copy"); mkdirSync(join(dir, "files"), { recursive: true });
  // One frozen view of the database for both the counts and the dump.
  const facts = await sql.begin("isolation level repeatable read read only", async (tx) => {
    const [{ id }] = await tx`select pg_export_snapshot() as id`;
    const base = ["--data-only", "--no-owner", "--no-privileges", `--snapshot=${id}`];
    tool("pg_dump", [...base, "-n", "public", "-n", "app"], join(dir, "data.sql"));
    tool("pg_dump", [...base, ...AUTH.flatMap((t) => ["-t", `auth.${t}`])], join(dir, "auth.sql"));
    return { ...(await figures(tx)), migrations: await migrations(tx) };
  });
  if (facts.chain.broken) log(`WARNING: ${facts.chain.broken} entries of the activity log do not match their chain. Find out why.`);
  const list = await files();
  await each(list, async (f) => {
    const { data, error } = await store.from(f.bucket).download(f.name);
    if (error) stop(`A file could not be read: ${f.bucket}/${f.name}`);
    const b = Buffer.from(await data.arrayBuffer()); f.sha256 = sha(b);
    mkdirSync(join(dir, "files", f.bucket), { recursive: true }); writeFileSync(join(dir, "files", f.bucket, basename(f.name)), b);
  });
  const at = new Date().toISOString();
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ version: 1, at, ...facts, files: list }));
  const name = `power-crest-${at.slice(0, 19).replace(/[-:]/g, "").replace("T", "-")}`, tar = join(work, "copy.tar.gz"), part = join(folder, `${name}.cms.part`);
  mkdirSync(folder, { recursive: true });
  execFileSync("tar", ["-czf", tar, "-C", dir, "."]);
  // A standard format: OpenSSL alone can open it, without this script.
  execFileSync("openssl", ["cms", "-encrypt", "-binary", "-stream", "-aes-256-gcm", "-outform", "DER", "-in", tar, "-out", part, "-recip", cert, "-keyopt", "rsa_padding_mode:oaep", "-keyopt", "rsa_oaep_md:sha256"]);
  renameSync(part, join(folder, `${name}.cms`));
  writeFileSync(join(folder, `${name}.audit.json`), JSON.stringify({ at, ...facts.chain }));
  log(`Copied ${Object.values(facts.rows).reduce((a, b) => a + b, 0)} rows and ${list.length} files, encrypted: ${join(folder, `${name}.cms`)}`);
}

async function restore(file, key) {
  const [{ n }] = await sql`select (select count(*) from auth.users) + (select count(*) from profiles) + (select count(*) from invoices) as n`;
  if (Number(n) > 0 || (await files()).length) stop("This project is not empty, so nothing was changed. A copy is only ever loaded into a new, empty project.");
  const tar = join(work, "copy.tar.gz"), dir = join(work, "copy"); mkdirSync(dir);
  const opened = spawnSync("openssl", ["cms", "-decrypt", "-binary", "-inform", "DER", "-in", resolve(file), "-out", tar, "-inkey", resolve(key), ...(process.env.BACKUP_KEY_PASSWORD ? ["-passin", "env:BACKUP_KEY_PASSWORD"] : [])], { stdio: "inherit" }); // asks for the key's password
  if (opened.status !== 0) stop("The copy could not be opened: the key or its password is wrong, or the file is damaged. Nothing was changed.");
  execFileSync("tar", ["-xzf", tar, "-C", dir, "--no-same-owner"]);
  const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")), have = await migrations(sql);
  if (JSON.stringify(have) !== JSON.stringify(m.migrations)) stop(`The copy was made with version ${m.migrations.at(-1)} of the app, this project has ${have.at(-1) ?? "none"}. Apply the same migrations first.`);
  log(`Copy of ${m.at}. Loading...`);
  const always = await sql`select format('%I.%I', n.nspname, c.relname) as t, g.tgname from pg_trigger g join pg_class c on c.oid = g.tgrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'app') and g.tgenabled = 'A' and not g.tgisinternal`;
  const all = await sql`select format('%I.%I', schemaname, tablename) as t from pg_tables where schemaname in ('public', 'app')`;
  // The rows arrive finished, so the app's own rules must not run on them again. All of it in one transaction.
  writeFileSync(join(work, "load.sql"), ["\\set ON_ERROR_STOP on", "begin;", "set local session_replication_role = replica;",
    ...always.map((x) => `alter table ${x.t} disable trigger ${q(x.tgname)};`), `truncate ${all.map((x) => x.t).join(", ")};`,
    `\\i ${join(dir, "auth.sql")}`, `\\i ${join(dir, "data.sql")}`, ...always.map((x) => `alter table ${x.t} enable always trigger ${q(x.tgname)};`), "commit;"].join("\n"));
  tool("psql", ["-X", "-q", "-f", join(work, "load.sql")]);
  await each(m.files, async (f) => {
    const { error } = await store.from(f.bucket).upload(f.name, readFileSync(join(dir, "files", f.bucket, basename(f.name))), { contentType: f.type });
    if (error) stop(`A file could not be stored: ${f.bucket}/${f.name}`);
  });
  log("Loaded. Comparing with the copy...");
  const now = await figures(sql), wrong = [];
  for (const [t, c] of Object.entries(m.rows)) if (now.rows[t] !== c) wrong.push(`${t}: ${c} rows in the copy, ${now.rows[t]} here`);
  for (const [k, v] of Object.entries(m.money)) if (now.money[k] !== v) wrong.push(`${k}: ${v} in the copy, ${now.money[k]} here`);
  if (now.chain.last_hash !== m.chain.last_hash || now.chain.broken !== m.chain.broken) wrong.push("the activity log differs");
  await each(m.files, async (f) => { const { data } = await store.from(f.bucket).download(f.name); if (!data || sha(Buffer.from(await data.arrayBuffer())) !== f.sha256) wrong.push(`file ${f.name} differs`); });
  const [{ off }] = await sql`select count(*)::int as off from pg_trigger g join pg_class c on c.oid = g.tgrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'app') and g.tgenabled = 'D'`;
  if (off) wrong.push(`${off} protections are switched off`);
  if (wrong.length) stop(`The project does NOT match the copy:\n${wrong.join("\n")}`);
  log(`Everything matches: ${Object.keys(m.rows).length} tables, ${Object.values(m.rows).reduce((a, b) => a + b, 0)} rows, ${m.files.length} files, the activity log, and these totals: ${JSON.stringify(m.money)}`);
}

async function audit(file) {
  const then = JSON.parse(readFileSync(file, "utf8")), now = (await figures(sql)).chain;
  const [r] = await sql`select hash, (select count(*)::int from audit_log where id <= ${then.last_id}) as rows from audit_log where id = ${then.last_id}`;
  if (now.broken || (then.rows && (r?.hash !== then.last_hash || r.rows !== then.rows))) stop(`The activity log was CHANGED since ${then.at}. Keep this copy safe and find out who had the database password.`);
  log(`The activity log still holds everything it held on ${then.at}, and ${now.rows - then.rows} later entries.`);
}

const [cmd, ...args] = process.argv.slice(2), run = { create: [create, 1], restore: [restore, 2], audit: [audit, 1] }[cmd];
try {
  if (!run || args.length !== run[1]) stop("Use: create <folder> | restore <file.cms> <private.pem> | audit <file.audit.json>");
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY || !dbUrl) stop("Missing settings: SUPABASE_URL, SUPABASE_SECRET_KEY, ADMIN_DATABASE_URL");
  if (cmd !== "create" && !existsSync(args[0])) stop(`There is no file ${args[0]}`);
  sql = postgres(dbUrl, { max: 2, prepare: false, onnotice: () => {}, ssl: local ? false : { ca: DATABASE_CA_CERT, rejectUnauthorized: true } });
  store = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false } }).storage;
  await run[0](...args);
} catch (e) { console.error(e.message); process.exitCode = 1; } finally { await sql?.end(); rmSync(work, { recursive: true, force: true }); }
