"use client";
import { useActionState, type ReactNode } from "react";
import type { ActionResult } from "@/server/action";
import { Button } from "./ui/button";
import { Message } from "./ui/message";

/** A form that shows progress, errors beside fields, and the result. */
export function ActionForm<T>({ action, submit, busy, children, className = "space-y-4" }: {
  action: (prev: ActionResult<T> | null, form: FormData) => Promise<ActionResult<T>>;
  submit: string;
  busy: string;
  className?: string;
  children?: (fields: Record<string, string>) => ReactNode;
}) {
  const [state, run, pending] = useActionState(action, null);
  return (
    <form action={run} className={className} noValidate>
      {state && !state.ok && <Message tone="error">{state.error}</Message>}
      {children?.(state && !state.ok ? (state.fields ?? {}) : {})}
      <Button type="submit" disabled={pending} className="w-full">{pending ? busy : submit}</Button>
    </form>
  );
}
