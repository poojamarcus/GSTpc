"use client";
import { startTransition, useActionState, type ReactNode } from "react";
import type { ActionResult } from "@/server/action";
import { Button } from "./ui/button";
import { Message } from "./ui/message";

/** A form that shows progress, errors beside fields, and the result.
 *  Entries stay in place after an error; they are cleared only after success. */
export function ActionForm<T>({ action, submit, busy, children, className = "space-y-4", keep = false, variant = "primary", result }: {
  action: (prev: ActionResult<T> | null, form: FormData) => Promise<ActionResult<T>>;
  submit: string;
  busy: string;
  className?: string;
  variant?: "primary" | "secondary" | "danger";
  /** Keep the entries after saving, for settings. */
  keep?: boolean;
  children?: (fields: Record<string, string>) => ReactNode;
  result?: (data: T) => ReactNode;
}) {
  const [state, run, pending] = useActionState(async (prev: ActionResult<T> | null, form: HTMLFormElement) => {
    const r = await action(prev, new FormData(form));
    if (r?.ok && !keep) form.reset();
    return r;
  }, null);
  return (
    <form method="post" className={className} noValidate onSubmit={(e) => { e.preventDefault(); const form = e.currentTarget; startTransition(() => run(form)); }}>
      {state && !state.ok && <Message tone="error">{state.error}</Message>}
      {state?.ok && state.message && <Message tone="ok">{state.message}</Message>}
      {children?.(state && !state.ok ? (state.fields ?? {}) : {})}
      <Button type="submit" variant={variant} disabled={pending} className="w-full">{pending ? busy : submit}</Button>
      {state?.ok && state.data !== undefined && result?.(state.data)}
    </form>
  );
}
