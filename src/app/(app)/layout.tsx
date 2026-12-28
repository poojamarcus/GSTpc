import { Nav } from "@/components/nav";
import { canOpen, SCREENS } from "@/lib/roles";
import { signOut } from "@/server/actions/auth";
import { requireStage } from "@/server/session";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await requireStage("ready");
  return (
    <div className="md:grid md:min-h-dvh md:grid-cols-[230px_1fr]">
      <header className="flex flex-col gap-3 bg-brand-dark p-3 text-white md:sticky md:top-0 md:h-dvh md:overflow-y-auto md:p-4">
        <div className="flex items-center gap-2 md:mb-1">
          <svg viewBox="0 0 32 32" className="size-7" aria-hidden><path d="M2 25l10-15 6 9 4-6 8 12z" className="fill-sun" /></svg>
          <span className="font-semibold">Power Crest</span>
        </div>
        <form action="/search" role="search" className="flex gap-1">
          <input name="q" type="search" required minLength={2} maxLength={100} aria-label="Search everything" placeholder="Search" className="min-h-9 w-full min-w-0 rounded-md bg-white/10 px-3 text-sm text-white placeholder:text-white/70 outline-offset-0" />
          <button className="min-h-9 rounded-md border border-white/30 px-3 text-sm hover:bg-white/10">Find</button>
        </form>
        <Nav items={SCREENS.filter((x) => canOpen(s.role, x.href)).map(({ href, label, group }) => ({ href, label, group }))} />
        <div className="flex items-center justify-between gap-2 text-sm md:mt-auto md:block md:space-y-2">
          <p className="leading-tight">{s.fullName}<span className="block text-white/70">{s.roleName}</span></p>
          <form action={signOut}><button className="min-h-9 rounded-md border border-white/30 px-3 hover:bg-white/10">Sign out</button></form>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl px-4 py-6 md:px-8 md:py-8">{children}</main>
    </div>
  );
}
