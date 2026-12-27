import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Message } from "@/components/ui/message";
import { loadSession, STAGE_PATH } from "@/server/session";
import { SignInForm } from "./form";

export const metadata: Metadata = { title: "Sign in" };

const REASONS: Record<string, string> = {
  timed_out: "You were signed out because of inactivity. Please sign in again.",
  ended: "You were signed out. Please sign in again.",
  inactive: "This account is not active. Contact the founder.",
};

export default async function SignIn({ searchParams }: PageProps<"/sign-in">) {
  const s = await loadSession();
  if ("id" in s) redirect(STAGE_PATH[s.status]);
  const reason = REASONS[String((await searchParams).reason)];
  return (
    <>
      <h1 className="mb-4 text-lg font-semibold">Sign in</h1>
      {reason && <div className="mb-4"><Message tone="info">{reason}</Message></div>}
      <SignInForm />
      <p className="mt-4 text-sm text-muted">Forgot your password? Ask the founder for a new password link.</p>
    </>
  );
}
