"use client";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/ui/field";
import { signIn } from "@/server/actions/auth";

export function SignInForm() {
  return (
    <ActionForm action={signIn} submit="Sign in" busy="Signing in...">
      {(e) => <>
        <Field label="Email" name="email" type="email" autoComplete="username" autoFocus required error={e.email} />
        <Field label="Password" name="password" type="password" autoComplete="current-password" required error={e.password} />
      </>}
    </ActionForm>
  );
}
