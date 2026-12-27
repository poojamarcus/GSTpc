"use client";
import { Button } from "@/components/ui/button";

export function SignOutAll({ action }: { action: () => Promise<void> }) {
  return (
    <form action={action} onSubmit={(e) => { if (!window.confirm("Sign out on every device, including this one?")) e.preventDefault(); }}>
      <Button type="submit" variant="danger">Sign out all devices</Button>
    </form>
  );
}
