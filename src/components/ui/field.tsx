import type { ComponentProps, ReactNode } from "react";

export const inputClass = "block min-h-10 w-full rounded-md border border-line bg-card px-3 text-ink aria-invalid:border-danger disabled:bg-paper disabled:text-muted";

export function Field({ label, hint, error, name, children, multiline, idPrefix = "", ...input }:
  { label: string; hint?: string; error?: string; name: string; idPrefix?: string; multiline?: boolean; children?: ReactNode } & ComponentProps<"input">) {
  const id = idPrefix + name;
  const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  const shared = { ...input, id, name, "aria-invalid": error ? true : undefined, "aria-describedby": described, className: inputClass } as object;
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">{label}</label>
      {children ? <select {...shared}>{children}</select>
        : multiline ? <textarea rows={3} {...shared} className={`${inputClass} py-2`} />
        : <input {...shared} className={input.type === "file" ? `${inputClass} py-2` : inputClass} />}
      {hint && <p id={`${id}-hint`} className="mt-1 text-sm text-muted">{hint}</p>}
      {error && <p id={`${id}-error`} className="mt-1 text-sm text-danger">{error}</p>}
    </div>
  );
}
export function Check({ label, error, name, ...input }: { label: string; error?: string; name: string } & ComponentProps<"input">) {
  return (
    <div>
      <label className="flex min-h-10 items-center gap-2 text-sm font-medium"><input type="checkbox" name={name} {...input} className="size-5 accent-brand" />{label}</label>
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}
export const Options = ({ of }: { of: Record<string, string> }) => Object.entries(of).map(([v, l]) => <option key={v} value={v}>{l}</option>);
