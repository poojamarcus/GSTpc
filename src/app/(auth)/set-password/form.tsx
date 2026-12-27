"use client";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/ui/field";
import { setPassword } from "@/server/actions/auth";

export function PasswordForm({ askCurrent, email }: { askCurrent: boolean; email: string }) {
  return (
    <ActionForm action={setPassword} submit="Save password" busy="Saving...">
      {(e) => <>
        <input type="email" value={email} autoComplete="username" readOnly hidden />
        {askCurrent && <Field label="Current password" name="current" type="password" autoComplete="current-password" required error={e.current} />}
        <Field label="New password" name="password" type="password" autoComplete="new-password" required error={e.password}
          hint="At least 12 characters, with a small letter, a capital letter and a number." />
        <Field label="Type it again" name="confirm" type="password" autoComplete="new-password" required error={e.confirm} />
      </>}
    </ActionForm>
  );
}
