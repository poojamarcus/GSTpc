import Link from "next/link";
import type { ReactNode } from "react";

export const buttonLink = "inline-flex min-h-10 items-center rounded-md px-4 text-sm font-medium";
export function PageHead({ title, intro, action }: { title: string; intro?: string; action?: { href: string; label: string } }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div><h1 className="text-2xl font-semibold">{title}</h1>{intro && <p className="mt-1 max-w-prose text-muted">{intro}</p>}</div>
      {action && <Link href={action.href} className={`${buttonLink} bg-brand text-white hover:bg-brand-dark`}>{action.label}</Link>}
    </div>
  );
}
export function Card({ title, children, className = "" }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-lg border border-line bg-card p-4 md:p-5 ${className}`}>
      {title && <h2 className="mb-4 font-semibold">{title}</h2>}
      {children}
    </section>
  );
}
export function Search({ q, label }: { q: string; label: string }) {
  return (
    <form role="search" className="mb-4 flex max-w-lg gap-2">
      <input name="q" type="search" defaultValue={q} aria-label={label} placeholder={label} className="min-h-10 w-full rounded-md border border-line bg-card px-3" />
      <button className={`${buttonLink} border border-line bg-card hover:border-brand`}>Search</button>
    </form>
  );
}
/** A list that stays readable on a phone: each row is a link. */
export function RowList({ rows, empty }: { rows: { id: string; href: string; title: string; detail: string; side?: string; off?: boolean }[]; empty: ReactNode }) {
  if (!rows.length) return <Card><div className="text-muted">{empty}</div></Card>;
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-card">
      {rows.map((r) => (
        <li key={r.id}>
          <Link href={r.href} className="flex flex-wrap items-baseline justify-between gap-x-4 px-4 py-3 hover:bg-paper">
            <span><span className="font-medium">{r.title}</span>{r.off && <span className="ml-2 text-sm text-danger">Not in use</span>}<span className="block text-sm text-muted">{r.detail}</span></span>
            {r.side && <span className="text-sm tabular-nums">{r.side}</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}
