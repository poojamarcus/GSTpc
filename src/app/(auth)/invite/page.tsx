import type { Metadata } from "next";
import { Message } from "@/components/ui/message";
import { InviteForm } from "./form";

export const metadata: Metadata = { title: "Set up your account" };

export default async function Invite({ searchParams }: PageProps<"/invite">) {
  const { token, type } = await searchParams;
  const ok = typeof token === "string" && (type === "invite" || type === "recovery");
  return (
    <>
      <h1 className="mb-1 text-lg font-semibold">{type === "recovery" ? "Set a new password" : "Set up your account"}</h1>
      {ok ? <>
        <p className="mb-4 text-sm text-muted">This link works once. Continue when you are ready to choose a password.</p>
        <InviteForm token={token} type={type} />
      </> : <Message tone="error">This link is incomplete. Copy the whole link and try again.</Message>}
    </>
  );
}
