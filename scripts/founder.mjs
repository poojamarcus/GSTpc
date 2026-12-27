// Creates the first founder, or a recovery link when the founder is locked out.
//   npm run founder -- create "Full Name" name@example.com
//   npm run founder -- recover name@example.com            (new password link)
//   npm run founder -- recover name@example.com --reset-2fa (lost phone)
// Needs ADMIN_DATABASE_URL (database owner) in the shell for hosted projects.
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";

const { SUPABASE_URL, SUPABASE_SECRET_KEY, APP_URL, DATABASE_CA_CERT } = process.env;
const local = SUPABASE_URL?.startsWith("http://127.0.0.1");
const dbUrl = process.env.ADMIN_DATABASE_URL ?? (local ? "postgres://postgres:postgres@127.0.0.1:54322/postgres" : null);
if (!SUPABASE_URL || !SUPABASE_SECRET_KEY || !APP_URL || !dbUrl) {
  console.error("Missing settings: SUPABASE_URL, SUPABASE_SECRET_KEY, APP_URL, ADMIN_DATABASE_URL");
  process.exit(1);
}
const [cmd, ...args] = process.argv.slice(2);
const sql = postgres(dbUrl, { max: 1, prepare: false, ssl: local ? false : { ca: DATABASE_CA_CERT, rejectUnauthorized: true } });
const { auth } = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const link = (d, type) => console.log(`\nOpen this link once, within an hour:\n${APP_URL}/invite?type=${type}&token=${d.properties.hashed_token}\n`);
const must = ({ data, error }) => { if (error) throw error; return data; };

try {
  if (cmd === "create" && args.length === 2) {
    const [name, email] = [args[0], args[1].toLowerCase()];
    const [{ n }] = await sql`select count(*)::int n from profiles where role_code = 'founder'`;
    if (n > 0) throw new Error("A founder already exists. Add more people on the Users screen.");
    const d = must(await auth.admin.generateLink({ type: "invite", email }));
    try {
      await sql`insert into profiles (id, email, full_name, role_code) values (${d.user.id}, ${email}, ${name}, 'founder')`;
    } catch (e) { await auth.admin.deleteUser(d.user.id); throw e; }
    link(d, "invite");
  } else if (cmd === "recover" && args[0]) {
    const email = args[0].toLowerCase();
    const [p] = await sql`update profiles set password_set_at = null where email = ${email} and role_code = 'founder' returning id`;
    if (!p) throw new Error("No founder with that email.");
    if (args.includes("--reset-2fa")) {
      for (const f of must(await auth.admin.mfa.listFactors({ userId: p.id })).factors) must(await auth.admin.mfa.deleteFactor({ id: f.id, userId: p.id }));
    }
    link(must(await auth.admin.generateLink({ type: "recovery", email })), "recovery");
  } else {
    console.error('Usage: npm run founder -- create "Full Name" email | recover email [--reset-2fa]');
    process.exitCode = 1;
  }
} catch (e) { console.error(e.message); process.exitCode = 1; } finally { await sql.end(); }
