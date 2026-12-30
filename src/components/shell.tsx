"use client";

// The frame of every page after login: the sidebar with the lists and their counts, and the header
// above the content. Up to 860px wide the sidebar is a menu that opens from the header's button.

import Link from "next/link";
import { createContext, use, useEffect, useRef, useState, type ReactNode } from "react";
import { logout } from "@/app/actions";
import { pageTitle, type ListKey, type PageKey } from "@/lib/database/lists";
import { Brand, Icon } from "./icons";

export type Counts = Record<ListKey, number | null>;

const GROUPS: readonly { title?: string; pages: readonly PageKey[] }[] = [
  { pages: ["overview", "enrichment", "fit", "all"] },
  { title: "Investors", pages: ["firms", "angels"] },
  { title: "Companies", pages: ["companies"] },
  { title: "Funding", pages: ["grants", "accelerators", "loans", "perks"] },
];
export const number = (n: number | null): string => (n === null ? "–" : n.toLocaleString("en-US"));

const Menu = createContext<{ open: boolean; show: () => void }>({ open: false, show: () => {} });

export function Shell({ current, counts, children }: { current: PageKey | null; counts: Promise<Counts> | null; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const side = useRef<HTMLElement>(null);
  // The last known numbers stay until the new ones arrive. Not use(): opening another list would then wait for them.
  const [known, setKnown] = useState<Counts | null>(null);
  useEffect(() => {
    let current = true;
    // React passes an object whose then() returns nothing, so no .catch() after it.
    counts?.then((c) => { if (current) setKnown(c); }, () => {});
    return () => {
      current = false;
    };
  }, [counts]);

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement;
    const links = side.current?.querySelector("nav");
    (links?.querySelector<HTMLElement>("[aria-current]") ?? links?.querySelector("a"))?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    // On a wider screen the sidebar is always there, so there is nothing left to close.
    const wide = window.matchMedia("(min-width: 861px)");
    const onWide = () => wide.matches && setOpen(false);
    document.addEventListener("keydown", onKey);
    wide.addEventListener("change", onWide);
    return () => {
      document.removeEventListener("keydown", onKey);
      wide.removeEventListener("change", onWide);
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, [open]);

  return (
    <div className="shell">
      <a href="#content" className="skip btn">Skip to the content</a>
      <aside ref={side} id="side" className={`side ${open ? "open" : ""}`}>
        <Brand />
        <nav aria-label="Lists">
          {GROUPS.map(({ title, pages }) => (
            <div key={pages[0]}>
              {title && <h2>{title}</h2>}
              {pages.map((page) => (
                <Link key={page} href={page === "overview" ? "/" : `/?tab=${page}`} scroll={false} onClick={() => setOpen(false)} aria-current={page === current ? "page" : undefined} className="nav-item">
                  <Icon name={page} />{pageTitle(page)}
                  {page !== "overview" && known && <span>{number(known[page])}</span>}
                </Link>
              ))}
            </div>
          ))}
        </nav>
        <form action={logout}><button type="submit" className="nav-item"><Icon name="logout" />Log out</button></form>
      </aside>
      <div className="shade" onClick={() => setOpen(false)} />
      <main id="content" tabIndex={-1} inert={open}>
        <Menu value={{ open, show: () => setOpen(true) }}>{children}</Menu>
      </main>
    </div>
  );
}

/** The title of the page, a number next to it, and its buttons. */
export function Header({ title, count, children }: { title: string; count?: number; children?: ReactNode }) {
  const menu = use(Menu);
  return (
    <header className="top">
      <button type="button" className="burger" aria-label="Open menu" aria-expanded={menu.open} aria-controls="side" onClick={menu.show}><Icon name="menu" /></button>
      <h1>{title}</h1>
      {count !== undefined && <small>{number(count)}</small>}
      {children && <div className="end">{children}</div>}
    </header>
  );
}
