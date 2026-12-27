import type { Metadata } from "next";
import { requireStage } from "@/server/session";
import { EnrolForm } from "./form";

export const metadata: Metadata = { title: "Set up your authenticator app" };

export default async function SetUp2fa() {
  const s = await requireStage("needs_enrolment", "ready");
  return (
    <>
      <h1 className="mb-1 text-lg font-semibold">Set up your authenticator app</h1>
      <p className="mb-4 text-sm text-muted">
        {s.status === "needs_enrolment" ? `Your role (${s.roleName}) needs a code from your phone at every sign-in.` : "Adds a code from your phone at every sign-in."} First install Google Authenticator or Microsoft Authenticator.
      </p>
      <EnrolForm />
    </>
  );
}
