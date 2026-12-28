import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admin, as, makeUser, server, type Role, type TestUser } from "./helpers";

const roles: Role[] = ["founder", "accountant", "sales", "store", "ca"];
const u = {} as Record<Role, TestUser>;

beforeAll(async () => {
  for (const r of roles) u[r] = await makeUser(r);
});
afterAll(async () => {
  await Promise.all([admin.end(), server.end()]);
});

describe("every table is protected", () => {
  it("has RLS enabled and forced on every public table", async () => {
    const bad = await admin`select relname from pg_class where relnamespace = 'public'::regnamespace
      and relkind in ('r','p') and not (relrowsecurity and relforcerowsecurity)`;
    expect(bad.map((r) => r.relname)).toEqual([]);
  });

  it("has an audit trigger on every table except the listed logs", async () => {
    const exempt = ["audit_log", "sign_in_events", "notifications", "import_batches",
      "quotation_lines", "delivery_challan_lines", "invoice_lines", "credit_debit_note_lines", "purchase_order_lines", "purchase_bill_lines", "gov_request_log", "gstr2b_lines"];
    const bad = await admin`select relname from pg_class c where relnamespace = 'public'::regnamespace and relkind = 'r'
      and not exists (select from pg_trigger t where t.tgrelid = c.oid and t.tgname = 'z_audit_row')`;
    expect(bad.map((r) => r.relname).filter((n) => !exempt.includes(n))).toEqual([]);
  });

  it("gives the Supabase API keys no rights on any table or app function", async () => {
    const tables = await admin`select r.rolname, c.relname from pg_class c, pg_roles r
      where c.relnamespace in ('public'::regnamespace, 'app'::regnamespace) and c.relkind in ('r','v')
        and r.rolname in ('anon','authenticated','service_role')
        and has_table_privilege(r.oid, c.oid, 'select,insert,update,delete')`;
    expect([...tables]).toEqual([]);
    const fns = await admin`select p.proname from pg_proc p, pg_roles r
      where p.pronamespace = 'app'::regnamespace and r.rolname in ('anon','authenticated')
        and has_function_privilege(r.oid, p.oid, 'execute')`;
    expect([...fns]).toEqual([]);
  });

  it("the server login cannot read tables without becoming a user, nor bypass RLS", async () => {
    await expect(server`select * from profiles`).rejects.toThrow(/permission denied/);
    const [r] = await admin`select rolsuper, rolbypassrls, rolcreaterole from pg_roles where rolname = 'app_server'`;
    expect(r).toEqual({ rolsuper: false, rolbypassrls: false, rolcreaterole: false });
    await expect(server`set role postgres`).rejects.toThrow(/permission denied/);
  });

  it("a transaction with no user sees nothing", async () => {
    const rows = await server.begin(async (sql) => {
      await sql`set local role app_user`;
      return sql`select * from profiles`;
    });
    expect(rows.length).toBe(0);
  });
});

describe("roles cannot do what they should not", () => {
  const notFounder = roles.filter((r) => r !== "founder");

  it.each(notFounder)("%s sees only their own profile", async (r) => {
    const rows = await as(u[r], (sql) => sql`select id from profiles`);
    expect(rows.map((x) => x.id)).toEqual([u[r].id]);
  });

  it.each(notFounder)("%s cannot promote themselves or anyone else", async (r) => {
    for (const target of [u[r].id, u.store.id]) {
      const res = await as(u[r], (sql) => sql`update profiles set role_code = 'founder' where id = ${target}`);
      expect(res.count).toBe(0);
    }
  });

  it.each(notFounder)("%s cannot add users or change settings", async (r) => {
    await expect(as(u[r], (sql) =>
      sql`insert into profiles (id, email, full_name, role_code) values (${u[r].id}, 'x@test.local', 'X', 'founder')`,
    )).rejects.toThrow(/row-level security/);
    const res = await as(u[r], (sql) => sql`update settings set value = '9999' where key = 'session_idle_minutes'`);
    expect(res.count).toBe(0);
  });

  it.each(["accountant", "sales", "store"] as Role[])("%s cannot read the audit log", async (r) => {
    expect((await as(u[r], (sql) => sql`select 1 from audit_log limit 1`)).length).toBe(0);
    await expect(as(u[r], (sql) => sql`select app.audit_chain_break()`)).rejects.toThrow(/Not allowed/);
  });

  it.each(["founder", "ca"] as Role[])("%s can read the audit log", async (r) => {
    expect((await as(u[r], (sql) => sql`select 1 from audit_log limit 1`)).length).toBe(1);
  });

  it("no role can delete a user, or change an email", async () => {
    await expect(as(u.founder, (sql) => sql`delete from profiles where id = ${u.store.id}`)).rejects.toThrow(/permission denied/);
    await expect(as(u.founder, (sql) => sql`update profiles set email = 'z@test.local' where id = ${u.store.id}`)).rejects.toThrow(/permission denied/);
  });

  it("nobody can read or mark another person's notifications", async () => {
    const [n] = await admin`insert into notifications (user_id, kind, title) values (${u.founder.id}, 'test', 'Private') returning id`;
    expect((await as(u.sales, (sql) => sql`select 1 from notifications where id = ${n.id}`)).length).toBe(0);
    expect((await as(u.sales, (sql) => sql`update notifications set read_at = now() where id = ${n.id}`)).count).toBe(0);
  });

  it("users cannot reach internal functions or tables", async () => {
    await expect(as(u.sales, (sql) => sql`select app.notify_founders('x','x','x','/x')`)).rejects.toThrow(/permission denied/);
    await expect(as(u.sales, (sql) => sql`select app.record_sign_in('x','password_ok','','')`)).rejects.toThrow(/permission denied/);
    await expect(as(u.sales, (sql) => sql`update app.session_activity set ended_at = null`)).rejects.toThrow(/permission denied/);
    await expect(as(u.sales, (sql) => sql`select * from auth.users`)).rejects.toThrow(/permission denied/);
  });
});

describe("second factor and sessions are enforced by the database", () => {
  it.each(["founder", "accountant", "ca"] as Role[])("%s without the second factor sees nothing", async (r) => {
    const weak = await makeUser(r, { aal: "aal1" });
    expect((await as(weak, (sql) => sql`select 1 from profiles`)).length).toBe(0);
    expect((await as(weak, (sql) => sql`select 1 from audit_log`)).length).toBe(0);
    expect((await as(weak, (sql) => sql`update settings set value = '1'`)).count).toBe(0);
  });

  it("sales without a second factor works, until they enrol one", async () => {
    const s = await makeUser("sales", { aal: "aal1" });
    expect((await as(s, (sql) => sql`select 1 from profiles`)).length).toBe(1);
    await admin`insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at, secret)
                values (gen_random_uuid(), ${s.id}, 'totp', 'verified', now(), now(), 'x')`;
    expect((await as(s, (sql) => sql`select 1 from profiles`)).length).toBe(0);
  });

  it("blocks access until the password has been set", async () => {
    const s = await makeUser("sales", { passwordSet: false });
    expect((await as(s, (sql) => sql`select 1 from profiles`)).length).toBe(0);
  });

  it("cuts off a deactivated user at once, and reactivation does not revive the old session", async () => {
    const s = await makeUser("sales");
    await as(u.founder, (sql) => sql`update profiles set is_active = false where id = ${s.id}`);
    expect((await as(s, (sql) => sql`select 1 from profiles`)).length).toBe(0);
    await as(u.founder, (sql) => sql`update profiles set is_active = true where id = ${s.id}`);
    expect((await as(s, (sql) => sql`select 1 from profiles`)).length).toBe(0);
  });

  it("ends idle, over-long and signed-out sessions", async () => {
    const idle = await makeUser("sales");
    await admin`update app.session_activity set last_seen_at = now() - interval '31 minutes' where session_id = ${idle.sessionId}`;
    expect((await as(idle, (sql) => sql`select 1 from profiles`)).length).toBe(0);
    expect((await as(idle, (sql) => sql`select app.touch_session() as s`))[0].s.status).toBe("timed_out");
    expect((await as(idle, (sql) => sql`select app.touch_session() as s`))[0].s.status).toBe("ended");

    const old = await makeUser("sales");
    await admin`update auth.sessions set created_at = now() - interval '13 hours' where id = ${old.sessionId}`;
    expect((await as(old, (sql) => sql`select 1 from profiles`)).length).toBe(0);

    const out = await makeUser("sales");
    await as(out, (sql) => sql`select app.end_session(true)`);
    expect((await as(out, (sql) => sql`select 1 from profiles`)).length).toBe(0);
  });

  it("a session cannot be used with another person's identity", async () => {
    const fake = { ...u.founder, sessionId: u.sales.sessionId };
    expect((await as(fake, (sql) => sql`select 1 from profiles`)).length).toBe(0);
  });
});

describe("user safeguards", () => {
  it("a founder cannot demote or deactivate themselves", async () => {
    await expect(as(u.founder, (sql) => sql`update profiles set role_code = 'sales' where id = ${u.founder.id}`)).rejects.toThrow(/own role/);
    await expect(as(u.founder, (sql) => sql`update profiles set is_active = false where id = ${u.founder.id}`)).rejects.toThrow(/own role/);
  });

  it("alerts founders when a role changes", async () => {
    const s = await makeUser("sales");
    await as(u.founder, (sql) => sql`update profiles set role_code = 'store' where id = ${s.id}`);
    const n = await as(u.founder, (sql) => sql`select title from notifications where kind = 'role_changed' and body = ${s.email}`);
    expect(n[0].title).toContain("from sales to store");
  });

  it("locks an account after five wrong passwords, and only that account", async () => {
    const email = `lock-${Date.now()}@test.local`;
    const blocked = async (e: string) => (await server`select app.sign_in_blocked(${e}, null, 'password') as b`)[0].b;
    for (let i = 0; i < 4; i++) await server`select app.record_sign_in(${email}, 'password_failed', null, null)`;
    expect(await blocked(email)).toBe(false);
    await server`select app.record_sign_in(${email.toUpperCase()}, 'password_failed', null, null)`;
    expect(await blocked(email)).toBe(true);
    expect(await blocked("someone-else@test.local")).toBe(false);
  });
});

describe("audit log", () => {
  it("records who changed what, with old and new values", async () => {
    const s = await makeUser("sales");
    await as(u.founder, (sql) => sql`update profiles set full_name = 'New Name' where id = ${s.id}`);
    const [e] = await admin`select * from audit_log where row_id = ${s.id} order by id desc limit 1`;
    expect(e).toMatchObject({ action: "UPDATE", table_name: "profiles", created_by: u.founder.id, actor_email: u.founder.email, changed_fields: ["full_name"] });
    expect(e.old_values.full_name).toBe("Test sales");
    expect(e.new_values.full_name).toBe("New Name");
  });

  it("cannot be written, changed or deleted by the founder", async () => {
    for (const q of [
      "update audit_log set actor_email = 'x'",
      "delete from audit_log",
      "truncate audit_log",
      "insert into audit_log (actor_email, action, table_name, row_id, prev_hash, hash) values ('x','INSERT','x','x','','')",
      "alter table audit_log disable trigger all",
      "alter table profiles disable trigger z_audit_row",
      "set local session_replication_role = replica",
    ]) {
      await expect(as(u.founder, (sql) => sql.unsafe(q)), q).rejects.toThrow(/permission denied|must be owner/);
    }
  });

  it("refuses edits even from the database owner, and even in replica mode", async () => {
    await expect(admin`update audit_log set actor_email = 'x'`).rejects.toThrow(/append-only/);
    await expect(admin`delete from audit_log`).rejects.toThrow(/append-only/);
    await expect(admin`truncate audit_log`).rejects.toThrow(/append-only/);
    await expect(admin`delete from sign_in_events`).rejects.toThrow(/append-only/);
  });

  it("keeps one unbroken chain under simultaneous writes", async () => {
    const people = await Promise.all(Array.from({ length: 12 }, () => makeUser("sales")));
    await Promise.all(people.map((p, i) =>
      as(u.founder, (sql) => sql`update profiles set full_name = ${"Person " + i} where id = ${p.id}`)));
    const [r] = await as(u.founder, (sql) => sql`select app.audit_chain_break() as bad`);
    expect(r.bad).toBeNull();
  });

  it("detects an entry altered by someone with full database control", async () => {
    // Rolled back at the end, so the real chain stays intact.
    await expect(admin.begin(async (sql) => {
      const [row] = await sql`select id from audit_log order by id desc offset 2 limit 1`;
      await sql`alter table audit_log disable trigger append_only`;
      await sql`update audit_log set actor_email = 'forged' where id = ${row.id}`;
      const claims = JSON.stringify({ sub: u.founder.id, session_id: u.founder.sessionId, aal: "aal2" });
      await sql`select set_config('request.jwt.claims', ${claims}, true)`;
      const [r] = await sql`select app.audit_chain_break() as bad`;
      expect(r.bad).toBe(row.id);
      throw new Error("rollback");
    })).rejects.toThrow("rollback");
  });
});
