"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import GithubIcon from "./GithubIcon";
import Wordmark from "./Wordmark";

const links = [
  { href: "/memos", label: "MemOS", group: "product" },
  { href: "/desktop", label: "Desktop", group: "product" },
  { href: "/umt", label: "UMT", group: "product" },
  { href: "/guardian", label: "Guardian", group: "product" },
  { href: "/benchmarks", label: "Benchmarks", group: "resource" },
  { href: "/docs", label: "Docs", group: "resource" },
  { href: "/playground", label: "Playground", group: "resource" },
  { href: "/blogs", label: "Blog", group: "resource" },
];

const secondary = [
  { href: "/support", label: "Support" },
  { href: "/compare/memos-vs-mem0", label: "Compare" },
];

export default function Navbar() {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const pathname = usePathname() || "/";

  useEffect(() => {
    const wide = window.matchMedia("(min-width: 64rem)");
    const close = () => setOpen(false);
    wide.addEventListener("change", close);
    return () => wide.removeEventListener("change", close);
  }, []);

  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  return (
    <header
      className="site-header sticky top-0 z-50 border-b border-white/10 bg-canvas"
      onKeyDown={(e) => {
        if (open && e.key === "Escape") {
          setOpen(false);
          trigger.current?.focus();
        }
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <nav
        aria-label="Primary"
        className="site-frame flex min-h-16 items-center justify-between gap-2 lg:gap-10 xl:gap-16"
      >
        <Wordmark />

        <div className="site-links mr-auto hidden flex-wrap items-center gap-x-4 lg:flex xl:gap-x-7 2xl:gap-x-8">
          {links.map((l) => {
            const active = isActive(l.href);
            return (
              <a
                key={l.href}
                href={l.href}
                aria-current={active ? "page" : undefined}
                className={`relative py-3 text-sm transition-colors xl:text-[0.9375rem] ${
                  active ? "text-zinc-100" : "text-zinc-300 hover:text-zinc-100"
                }`}
              >
                {l.label}
              </a>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <div className="hidden sm:block">
            <a
              href="https://github.com/Markgatcha/memos"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-secondary !px-3 !py-2"
              aria-label="ContextCore on GitHub"
            >
              <GithubIcon size={14} />
              <span>GitHub</span>
            </a>
          </div>

          <button
            ref={trigger}
            type="button"
            aria-label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
            aria-controls="mobile-menu"
            onClick={() => setOpen((v) => !v)}
            className="grid size-11 place-items-center border border-white/12 text-zinc-300 transition-colors hover:border-white/25 hover:text-white lg:hidden"
          >
            {open ? <X size={16} /> : <Menu size={16} />}
          </button>
        </div>
      </nav>

      <nav
        id="mobile-menu"
        aria-label="Site menu"
        hidden={!open}
        className="absolute inset-x-0 top-full max-h-[calc(100dvh-4.1rem)] overflow-y-auto overscroll-contain border-y border-white/15 bg-canvas lg:hidden"
      >
        <div className="site-frame flex flex-col py-4">
          <div className="mono-label pb-2 pt-1">Products</div>
          {links
            .filter((l) => l.group === "product")
            .map((l) => (
              <a
                key={l.href}
                href={l.href}
                aria-current={isActive(l.href) ? "page" : undefined}
                onClick={() => setOpen(false)}
                className="border-b border-white/[0.05] py-3 text-sm text-zinc-300 hover:text-white aria-[current=page]:text-accent"
              >
                {l.label}
              </a>
            ))}
          <div className="mono-label pb-2 pt-5">Resources</div>
          {[...links.filter((l) => l.group === "resource"), ...secondary].map((l) => (
            <a
              key={l.href}
              href={l.href}
              aria-current={isActive(l.href) ? "page" : undefined}
              onClick={() => setOpen(false)}
              className="border-b border-white/[0.05] py-3 text-sm text-zinc-300 hover:text-white aria-[current=page]:text-accent"
            >
              {l.label}
            </a>
          ))}
          <a
            href="https://github.com/Markgatcha/memos"
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setOpen(false)}
            className="btn btn-secondary mt-5 w-fit"
          >
            <GithubIcon size={14} />
            GitHub
          </a>
        </div>
      </nav>
    </header>
  );
}
