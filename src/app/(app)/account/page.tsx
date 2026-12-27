import type { Metadata } from "next";
import Link from "next/link";
import { formatDateTime } from "@/lib/dates";
import { signOutEverywhere } from "@/server/actions/auth";
import { requireScreen } from "@/server/session";
import { SignOutAll } from "./controls";

export const metadata: Metadata = { title: "My account" };

const KIND: Record<string, string> = {
  password_ok: "Password accepted", password_failed: "Wrong password", mfa_ok: "Code accepted", mfa_failed: "Wrong code",
  locked: "Blocked: too many attempts", new_device: "New device", signed_out: "Signed out", signed_out_all: "Signed out everywhere",
};
const device = (ua: string) => {
  const os = /iPhone|iPad/.test(ua) ? "iPhone or iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "Unknown device";
  const app = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "browser";
  return `${app}, ${os}`;
};

export default async function Account() {
  const s = await requireScreen("/account");
  const events = await s.db((sql) => sql<{ id: string; kind: string; ip: string | null; user_agent: string | null; created_at: Date }[]>`
    select id, kind, ip, user_agent, created_at from sign_in_events where user_id = ${s.id} order by id desc limit 30`);
  return (
    <>
      <h1 className="text-2xl font-semibold">My account</h1>
      <p className="mt-1 text-muted">{s.fullName}, {s.email}, {s.roleName}</p>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Link href="/set-password" className="inline-flex min-h-10 items-center rounded-md border border-line bg-card px-4 text-sm font-medium hover:border-brand">Change password</Link>
        {s.claims.aal !== "aal2" && <Link href="/set-up-2fa" className="inline-flex min-h-10 items-center rounded-md border border-line bg-card px-4 text-sm font-medium hover:border-brand">Add an authenticator app</Link>}
        <SignOutAll action={signOutEverywhere} />
      </div>
      <h2 className="mt-8 font-semibold">Recent sign-in activity</h2>
      <p className="text-sm text-muted">If something here was not you, change your password and sign out all devices.</p>
      <ul className="mt-3 divide-y divide-line rounded-lg border border-line bg-card">
        {events.map((e) => (
          <li key={e.id} className="flex flex-wrap justify-between gap-x-4 p-3 text-sm">
            <span className="font-medium">{KIND[e.kind]}</span>
            <span className="text-muted">{device(e.user_agent ?? "")}{e.ip && `, ${e.ip}`}, {formatDateTime(e.created_at)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}
