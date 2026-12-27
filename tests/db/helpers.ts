import { randomUUID } from "node:crypto";
import postgres from "postgres";

const host = process.env.TEST_DB_HOST ?? "127.0.0.1:54322";
/** Database owner: only for arranging test data. */
export const admin = postgres(`postgres://postgres:postgres@${host}/postgres`, { max: 25 });
/** The same restricted login the real server uses. */
export const server = postgres(`postgres://app_server:local-only@${host}/postgres`, { max: 25 });

export type Role = "founder" | "accountant" | "sales" | "store" | "ca";
export type TestUser = { id: string; sessionId: string; email: string; role: Role; aal: "aal1" | "aal2" };

export async function makeUser(role: Role, opts: { aal?: "aal1" | "aal2"; passwordSet?: boolean } = {}): Promise<TestUser> {
  const id = randomUUID();
  const sessionId = randomUUID();
  const email = `${role}-${id.slice(0, 8)}@test.local`;
  await admin`insert into auth.users (id, email, aud, role) values (${id}, ${email}, 'authenticated', 'authenticated')`;
  await admin`insert into profiles (id, email, full_name, role_code, password_set_at)
              values (${id}, ${email}, ${"Test " + role}, ${role}, ${opts.passwordSet === false ? null : new Date()})`;
  await admin`insert into auth.sessions (id, user_id, created_at, updated_at) values (${sessionId}, ${id}, now(), now())`;
  await admin`insert into app.session_activity (session_id, user_id) values (${sessionId}, ${id})`;
  return { id, sessionId, email, role, aal: opts.aal ?? "aal2" };
}

/** Run queries exactly as the server does for a signed-in person. */
export function as<T>(user: TestUser, fn: (sql: postgres.TransactionSql) => Promise<T>): Promise<T> {
  const claims = JSON.stringify({ sub: user.id, session_id: user.sessionId, aal: user.aal });
  return server.begin(async (sql) => {
    await sql`select set_config('request.jwt.claims', ${claims}, true)`;
    await sql`set local role app_user`;
    return fn(sql);
  }) as Promise<T>;
}
