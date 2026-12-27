"use client";
import { clsx } from "clsx";
import Link from "next/link";
import { usePathname } from "next/navigation";

export function Nav({ items }: { items: { href: string; label: string }[] }) {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="flex gap-1 overflow-x-auto md:flex-col">
      {items.map((i) => {
        const on = path === i.href || (i.href !== "/" && path.startsWith(`${i.href}/`));
        return (
          <Link key={i.href} href={i.href} aria-current={on ? "page" : undefined}
            className={clsx("whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium outline-offset-0", on ? "bg-white/15 text-white" : "text-white/75 hover:bg-white/10 hover:text-white")}>
            {i.label}
          </Link>
        );
      })}
    </nav>
  );
}
