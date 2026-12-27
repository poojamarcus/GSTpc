import { clsx } from "clsx";
import type { ComponentProps } from "react";

const styles = {
  primary: "bg-brand text-white hover:bg-brand-dark",
  secondary: "border border-line bg-card text-ink hover:border-brand",
  danger: "border border-danger/40 bg-card text-danger hover:bg-danger hover:text-white",
};

export function Button({ variant = "primary", className, type = "button", ...props }:
  ComponentProps<"button"> & { variant?: keyof typeof styles }) {
  return (
    <button type={type} {...props}
      className={clsx("inline-flex min-h-10 items-center justify-center rounded-md px-4 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60", styles[variant], className)} />
  );
}
