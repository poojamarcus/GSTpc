"use client";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { FormProvider, useForm, useFormContext, type DefaultValues, type FieldValues, type Path, type Resolver } from "react-hook-form";
import type { ActionResult } from "@/server/action";
import { Button } from "./ui/button";
import { Message } from "./ui/message";

/** A long form checked in the browser and again on the server with the same rules. */
export function RecordForm<V extends FieldValues>({ values, resolver, save, listPath, readOnly, children }: {
  values: V; resolver: Resolver<V>; save: (v: unknown) => Promise<ActionResult<{ id: string }>>; listPath: string; readOnly: boolean; children: ReactNode;
}) {
  const router = useRouter();
  const [failure, setFailure] = useState("");
  const form = useForm<V>({ defaultValues: values as DefaultValues<V>, resolver: async (v, c, o) => {
    const r = await resolver(v, c, o);
    // Send what was typed; the server applies the clean-up itself.
    return Object.keys(r.errors).length ? r : { values: v, errors: {} };
  }, mode: "onTouched" });
  const { isSubmitting, isDirty } = form.formState;
  const submit = form.handleSubmit(async (v) => {
    setFailure("");
    const r = await save(v).catch((): ActionResult<{ id: string }> => ({ ok: false, error: "No connection. Your entries are still here, so try again." }));
    if (r.ok) return router.push(`${listPath}?saved=1`);
    setFailure(r.error);
    for (const [k, message] of Object.entries(r.fields ?? {})) form.setError(k as Path<V>, { message });
  }, () => setFailure("Please correct the highlighted fields."));
  return (
    <FormProvider {...form}>
      <form onSubmit={submit} noValidate>
        <fieldset disabled={readOnly || isSubmitting} className="space-y-6">{children}</fieldset>
        <div className="sticky bottom-0 mt-6 space-y-3 border-t border-line bg-paper py-4">
          {failure && <Message tone="error">{failure}</Message>}
          {readOnly
            ? <p className="text-sm text-muted">Your role can view this record but not change it.</p>
            : <div className="flex gap-3">
                <Button type="submit" disabled={isSubmitting}>{isSubmitting ? "Saving..." : "Save"}</Button>
                <Button variant="secondary" onClick={() => { if (!isDirty || window.confirm("Leave without saving your changes?")) router.push(listPath); }}>Cancel</Button>
              </div>}
        </div>
      </form>
    </FormProvider>
  );
}

/** Connects a field to the form by name, including its error. */
export function useBind() {
  const { register, getFieldState, formState } = useFormContext();
  return (name: string) => {
    const e = getFieldState(name, formState).error;
    return { ...register(name), error: e?.message ?? (e as { root?: { message?: string } } | undefined)?.root?.message };
  };
}
