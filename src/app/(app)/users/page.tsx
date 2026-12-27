import type { Metadata } from "next";
import type { Role } from "@/lib/roles";
import { requireScreen } from "@/server/session";
import { InvitePanel, UserRow, type UserInfo } from "./controls";

export const metadata: Metadata = { title: "Users" };

export default async function Users() {
  const s = await requireScreen("/users");
  const [users, roles] = await s.db(async (sql) => [
    await sql<UserInfo[]>`select id, full_name as "fullName", email, role_code as role, is_active as active,
      password_set_at is not null as "hasPassword" from profiles order by is_active desc, full_name`,
    await sql<{ code: Role; name: string; description: string }[]>`select code, name, description from roles order by sort_order`,
  ] as const);
  const options = roles.map((r) => ({ ...r }));
  return (
    <>
      <h1 className="text-2xl font-semibold">Users</h1>
      <p className="mt-1 text-muted">Only people you add here can sign in.</p>
      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_300px]">
        <ul className="divide-y divide-line self-start rounded-lg border border-line bg-card">
          {users.map((u) => <UserRow key={u.id} user={{ ...u }} roles={options} self={u.id === s.id} />)}
        </ul>
        <InvitePanel roles={options} />
      </div>
    </>
  );
}
