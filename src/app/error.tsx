"use client";
import { Button } from "@/components/ui/button";

export default function ErrorPage({ error }: { error: Error & { digest?: string } }) {
  return (
    <main className="mx-auto max-w-md px-4 py-24">
      <h1 className="text-xl font-semibold">This page could not be loaded</h1>
      <p className="mt-2 text-muted">Check your internet connection and try again. Nothing was changed.</p>
      {error.digest && <p className="mt-2 text-sm text-muted">Reference: {error.digest}</p>}
      <Button className="mt-6" onClick={() => window.location.reload()}>Try again</Button>
    </main>
  );
}
