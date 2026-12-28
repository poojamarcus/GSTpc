import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { admin, as, makeUser, server } from "./helpers";

afterAll(async () => { await admin.end(); await server.end(); });

it("every table of ours has row security, the internal ones too", async () => {
  expect(await admin`select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'app') and relkind in ('r', 'p') and not (relrowsecurity and relforcerowsecurity)`).toEqual([]);
});
it("notices are taken once per person, and stay when the email fails", async () => {
  const a = await makeUser("founder"), b = await makeUser("sales"), off = await makeUser("store");
  await admin`update profiles set is_active = false where id = ${off.id}`;
  await admin`update notifications set read_at = now()`;
  const add = (id: string, title: string, when = "0 days") => admin.begin(async (sql) => { // the usual trigger would stamp it with the time now
    await sql`set local session_replication_role = replica`;
    await sql`insert into notifications (user_id, kind, title, created_at, updated_at) values (${id}, 'test', ${title}, now() - ${when}::interval, now())`;
  });
  await add(a.id, "one", "1 hour"); await add(a.id, "two"); await add(b.id, "three"); await add(b.id, "old", "4 days"); await add(off.id, "gone");
  const take = async (fail = false) => { let r: string[] | undefined; await server.begin(async (sql) => { r = (await sql`select * from app.take_notices()`)[0]?.titles; if (fail) throw new Error("no email"); }).catch(() => {}); return r; };
  expect(await take(true)).toEqual(["one", "two"]);
  expect(await take()).toEqual(["one", "two"]);
  expect(await take()).toEqual(["three"]);
  expect(await take()).toBeUndefined();
  await expect(as(a, (sql) => sql`select app.take_notices()`)).rejects.toThrow(/permission denied/);
  await expect(as(a, (sql) => sql`update notifications set emailed_at = null where user_id = ${a.id}`)).rejects.toThrow(/permission denied/);
});
it("the daily job really sends the email, once", async () => {
  // Supabase's local mailbox takes the message; nothing leaves this computer.
  const box = "http://127.0.0.1:54324/api/v1", base = { APP_URL: "https://app.example", SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_PUBLISHABLE_KEY: "x", SUPABASE_SECRET_KEY: "x", GOV_ADAPTER: "manual",
    DATABASE_URL: `postgres://app_server:local-only@${process.env.TEST_DB_HOST ?? "127.0.0.1:54322"}/postgres`, SMTP_URL: "smtp://127.0.0.1:54325", EMAIL_FROM: "app@app.example" };
  for (const [k, v] of Object.entries(base)) vi.stubEnv(k, v);
  const u = await makeUser("accountant"), title = `GSTR-1 is due ${randomUUID().slice(0, 8)}`;
  await admin`update notifications set read_at = now()`;
  await admin`insert into notifications (user_id, kind, title, body) values (${u.id}, 'test', ${title}, 'Kaveri Mills owes 5,000')`;
  const { emailNotices } = await import("@/server/jobs"), { pool } = await import("@/server/db");
  try {
    expect(await emailNotices()).toBe(1);
    expect(await emailNotices()).toBe(0);
    const { messages } = await (await fetch(`${box}/search?query=${encodeURIComponent(`to:${u.email}`)}`)).json();
    expect(messages).toHaveLength(1);
    const m = await (await fetch(`${box}/message/${messages[0].ID}`)).json();
    expect([m.Subject, m.From.Address]).toEqual(["1 notice from your GST app", "app@app.example"]);
    expect(m.Text).toContain(title); expect(m.Text).not.toContain("Kaveri");
  } finally { await pool().end(); vi.unstubAllEnvs(); }
});
