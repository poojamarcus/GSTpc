import type { ComponentProps, ReactNode } from "react";

export const inputClass = "block min-h-10 w-full rounded-md border border-line bg-card px-3 text-ink aria-invalid:border-danger";

export function Field({ label, hint, error, name, children, ...input }:
  { label: string; hint?: string; error?: string; name: string; children?: ReactNode } & ComponentProps<"input">) {
  const described = [hint && `${name}-hint`, error && `${name}-error`].filter(Boolean).join(" ") || undefined;
  const shared = { id: name, name, "aria-invalid": error ? true : undefined, "aria-describedby": described, className: inputClass };
  return (
    <div>
      <label htmlFor={name} className="mb-1 block text-sm font-medium">{label}</label>
      {children
        ? <select {...shared} required={input.required} defaultValue={input.defaultValue}>{children}</select>
        : <input {...shared} {...input} />}
      {hint && <p id={`${name}-hint`} className="mt-1 text-sm text-muted">{hint}</p>}
      {error && <p id={`${name}-error`} className="mt-1 text-sm text-danger">{error}</p>}
    </div>
  );
}
