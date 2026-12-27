"use client";
import { ActionForm } from "@/components/action-form";
import { openInvite } from "@/server/actions/auth";

export function InviteForm({ token, type }: { token: string; type: string }) {
  return (
    <ActionForm action={openInvite} submit="Continue" busy="Opening...">
      {() => <><input type="hidden" name="token" value={token} /><input type="hidden" name="type" value={type} /></>}
    </ActionForm>
  );
}
