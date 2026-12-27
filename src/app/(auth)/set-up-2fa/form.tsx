"use client";
import { useState, useTransition } from "react";
import { ActionForm } from "@/components/action-form";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Message } from "@/components/ui/message";
import { finishEnrolment, startEnrolment } from "@/server/actions/auth";

type Setup = Awaited<ReturnType<typeof startEnrolment>>;

export function EnrolForm() {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [pending, start] = useTransition();
  if (!setup?.ok || !setup.data) {
    return (
      <div className="space-y-4">
        {setup && !setup.ok && <Message tone="error">{setup.error}</Message>}
        <Button className="w-full" disabled={pending} onClick={() => start(async () => setSetup(await startEnrolment()))}>
          {pending ? "Preparing..." : "The app is installed, show the QR code"}
        </Button>
      </div>
    );
  }
  const { qr, secret, factorId } = setup.data;
  return (
    <div className="space-y-4">
      {/* eslint-disable-next-line @next/next/no-img-element -- generated data image */}
      <img src={qr} width={220} height={220} alt="QR code for your authenticator app" className="mx-auto rounded border border-line" />
      <p className="text-sm text-muted">Scan this in the app. If you cannot scan it, type this key instead:</p>
      <code data-testid="totp-secret" className="block break-all rounded bg-paper px-3 py-2 text-sm">{secret}</code>
      <ActionForm action={finishEnrolment} submit="Finish" busy="Checking...">
        {(e) => <>
          <input type="hidden" name="factorId" value={factorId} />
          <Field label="6-digit code from the app" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required error={e.code} />
        </>}
      </ActionForm>
    </div>
  );
}
