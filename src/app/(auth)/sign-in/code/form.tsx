"use client";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/ui/field";
import { submitCode } from "@/server/actions/auth";

export function CodeForm() {
  return (
    <ActionForm action={submitCode} submit="Continue" busy="Checking...">
      {(e) => <Field label="6-digit code" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} autoFocus required error={e.code} />}
    </ActionForm>
  );
}
