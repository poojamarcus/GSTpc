import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-md px-4 py-24">
      <h1 className="text-xl font-semibold">Page not found</h1>
      <p className="mt-2 text-muted">The address may be mistyped, or the record may not be yours to view.</p>
      <Link href="/" className="mt-6 inline-block font-medium text-brand underline">Go to Home</Link>
    </main>
  );
}
