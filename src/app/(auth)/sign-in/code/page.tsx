import type { Metadata } from "next";
import { signOut } from "@/server/actions/auth";
import { requireStage } from "@/server/session";
import { CodeForm } from "./form";

export const metadata: Metadata = { title: "Enter code" };

export default async function Code() {
  await requireStage("needs_code");
  return (
    <>
      <h1 className="mb-1 text-lg font-semibold">Enter your code</h1>
      <p className="mb-4 text-sm text-muted">Open your authenticator app and type the 6-digit code for Power Crest GST.</p>
      <CodeForm />
      <form action={signOut} className="mt-4"><button className="text-sm font-medium text-brand underline">Use a different account</button></form>
    </>
  );
}
