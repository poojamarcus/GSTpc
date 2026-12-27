import type { Metadata } from "next";
import { requireStage } from "@/server/session";
import { PasswordForm } from "./form";

export const metadata: Metadata = { title: "Choose a password" };

export default async function SetPassword() {
  const s = await requireStage("needs_password", "ready");
  return (
    <>
      <h1 className="mb-1 text-lg font-semibold">Choose a password</h1>
      <p className="mb-4 text-sm text-muted">For {s.email}</p>
      <PasswordForm askCurrent={s.status === "ready"} email={s.email} />
    </>
  );
}
