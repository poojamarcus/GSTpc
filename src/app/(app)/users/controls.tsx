"use client";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { Message } from "@/components/ui/message";
import type { Role } from "@/lib/roles";
import type { ActionResult } from "@/server/action";
import { changeUserRole, createPasswordLink, inviteUser, resetUser2fa, setUserActive } from "@/server/actions/users";

export type UserInfo = { id: string; fullName: string; email: string; role: Role; active: boolean; hasPassword: boolean };
type RoleOption = { code: Role; name: string; description: string };
type Result = ActionResult<{ link: string }> | null;

function Outcome({ state }: { state: Result }) {
  const [copied, setCopied] = useState(false);
  if (!state) return null;
  if (!state.ok) return <Message tone="error">{state.error}</Message>;
  return (
    <Message tone="ok">
      {state.message}
      {state.data?.link && (
        <div className="mt-2 space-y-2 text-ink">
          <p>Send this link privately. It works once and expires in an hour.</p>
          <code data-testid="link" className="block break-all rounded bg-paper p-2 text-xs">{state.data.link}</code>
          <Button variant="secondary" onClick={async () => { await navigator.clipboard.writeText(state.data!.link); setCopied(true); }}>
            {copied ? "Copied" : "Copy link"}
          </Button>
        </div>
      )}
    </Message>
  );
}

export function InvitePanel({ roles }: { roles: RoleOption[] }) {
  const [state, run, pending] = useActionState(inviteUser, null);
  const e = state && !state.ok ? (state.fields ?? {}) : {};
  return (
    <section className="self-start rounded-lg border border-line bg-card p-4">
      <h2 className="mb-3 font-semibold">Add a user</h2>
      <form action={run} className="space-y-4" noValidate>
        <Field label="Full name" name="fullName" required error={e.fullName} autoComplete="off" />
        <Field label="Email" name="email" type="email" required error={e.email} autoComplete="off" />
        <Field label="Role" name="role" required error={e.role} defaultValue="">
          <option value="" disabled>Choose a role</option>
          {roles.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}
        </Field>
        <Button type="submit" className="w-full" disabled={pending}>{pending ? "Adding..." : "Add user"}</Button>
        <Outcome state={state} />
      </form>
      <dl className="mt-5 space-y-2 border-t border-line pt-4 text-sm">
        {roles.map((r) => <div key={r.code}><dt className="font-medium">{r.name}</dt><dd className="text-muted">{r.description}</dd></div>)}
      </dl>
    </section>
  );
}

export function UserRow({ user, roles, self }: { user: UserInfo; roles: RoleOption[]; self: boolean }) {
  const [role, runRole, p1] = useActionState(changeUserRole, null);
  const [active, runActive, p2] = useActionState(setUserActive, null);
  const [link, runLink, p3] = useActionState(createPasswordLink, null);
  const [mfa, runMfa, p4] = useActionState(resetUser2fa, null);
  const busy = p1 || p2 || p3 || p4;
  const ask = (text: string) => (e: React.FormEvent) => { if (!window.confirm(text)) e.preventDefault(); };
  const id = <input type="hidden" name="id" value={user.id} />;
  return (
    <li className="space-y-3 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div><p className="font-medium">{user.fullName}{self && " (you)"}</p><p className="break-all text-sm text-muted">{user.email}</p></div>
        <p className="text-sm text-muted">{!user.active ? "Deactivated" : user.hasPassword ? "Active" : "Waiting for them to use the link"}</p>
      </div>
      {self ? <p className="text-sm text-muted">Role: {roles.find((r) => r.code === user.role)?.name}. Another founder must change your own access.</p> : <>
        {user.active && (
          <form action={runRole} className="flex gap-2" onSubmit={ask(`Change ${user.fullName}'s role?`)}>
            {id}
            <select key={user.role} name="role" defaultValue={user.role} aria-label={`Role for ${user.fullName}`} className={inputClass}>
              {roles.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}
            </select>
            <Button type="submit" variant="secondary" disabled={busy} className="shrink-0">Change role</Button>
          </form>
        )}
        <div className="flex flex-wrap gap-2">
          {user.active && <>
            <form action={runLink} onSubmit={ask(`Create a new password link for ${user.fullName}? They will be signed out now.`)}>{id}<Button type="submit" variant="secondary" disabled={busy}>New password link</Button></form>
            <form action={runMfa} onSubmit={ask(`Reset ${user.fullName}'s authenticator app? Do this only if they asked you in person or by phone.`)}>{id}<Button type="submit" variant="secondary" disabled={busy}>Reset authenticator app</Button></form>
          </>}
          <form action={runActive} onSubmit={ask(user.active ? `Deactivate ${user.fullName}? They will be signed out now.` : `Let ${user.fullName} sign in again?`)}>
            {id}<input type="hidden" name="active" value={String(!user.active)} />
            <Button type="submit" variant={user.active ? "danger" : "secondary"} disabled={busy}>{user.active ? "Deactivate" : "Reactivate"}</Button>
          </form>
        </div>
      </>}
      {[role, active, link, mfa].map((s, i) => <Outcome key={i} state={s} />)}
    </li>
  );
}
