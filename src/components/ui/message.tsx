import { clsx } from "clsx";
import type { ReactNode } from "react";

export function Message({ tone, children }: { tone: "error" | "ok" | "info"; children: ReactNode }) {
  return (
    <div role={tone === "error" ? "alert" : "status"}
      className={clsx("rounded-md border px-3 py-2 text-sm",
        tone === "error" && "border-danger/40 bg-danger/5 text-danger",
        tone === "ok" && "border-ok/40 bg-ok/5 text-ok",
        tone === "info" && "border-line bg-card text-muted")}>
      {children}
    </div>
  );
}
