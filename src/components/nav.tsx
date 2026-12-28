"use client";
import { clsx } from "clsx";
import Link from "next/link";
import { Fragment } from "react";
import { usePathname } from "next/navigation";

export function Nav({ items }: { items: { href: string; label: string; group: string }[] }) {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="flex gap-1 overflow-x-auto md:shrink-0 md:flex-col md:gap-0">
      {items.map((i, n) => {
        const on = path === i.href || (i.href !== "/" && path.startsWith(`${i.href}/`));
        return (
          <Fragment key={i.href}>
          {i.group && i.group !== items[n - 1]?.group && <p className="hidden px-3 pt-3 pb-1 text-xs text-white/60 md:block">{i.group}</p>}
          <Link href={i.href} aria-current={on ? "page" : undefined}
            className={clsx("whitespace-nowrap rounded-md px-3 py-2 text-sm md:py-1.5 font-medium outline-offset-0", on ? "bg-white/15 text-white" : "text-white/75 hover:bg-white/10 hover:text-white")}>
            {i.label}
          </Link>
          </Fragment>
        );
      })}
    </nav>
  );
}
