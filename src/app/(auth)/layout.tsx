export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4 py-10">
      <div className="mb-6 flex items-center gap-3">
        <svg viewBox="0 0 32 32" className="size-9" aria-hidden><rect width="32" height="32" rx="6" className="fill-brand-dark" /><path d="M4 23l8-12 5 7 4-5 7 10z" className="fill-sun" /></svg>
        <div className="leading-tight"><p className="font-semibold">Power Crest Energy Systems</p><p className="text-sm text-muted">GST billing and compliance</p></div>
      </div>
      <div className="rounded-lg border border-line bg-card p-6">{children}</div>
    </main>
  );
}
