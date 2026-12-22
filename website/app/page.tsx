import {
  ArrowRight,
  ArrowUpRight,
  Brain,
  Cable,
  Code2,
  Database,
  Gauge,
  Monitor,
  ShieldCheck,
} from "lucide-react";
import Reveal from "./_components/Reveal";
import Terminal from "./_components/Terminal";
import HeroDemo from "./_components/HeroDemo";
import StackDiagram from "./_components/StackDiagram";
import InstallCommand from "./_components/InstallCommand";
import StarButton from "./_components/StarButton";
import { posts } from "../lib/posts";

const integrations = [
  "Hermes Agent",
  "Claude Code",
  "Kilo Code",
  "Codex",
  "Cline",
  "Cursor",
  "Zed",
  "MCP",
];

const principles = [
  {
    icon: Database,
    title: "One SQLite file",
    text: "The notes, their sources and the links between them live in a database you can inspect with SQLite.",
  },
  {
    icon: ShieldCheck,
    title: "Offline recall",
    text: "Run retrieval, reranking and compression on your own hardware without an API key.",
  },
  {
    icon: Code2,
    title: "MIT licensed",
    text: "Read the implementation, adapt it to your project and ship it with your own software.",
  },
];

const products = [
  {
    name: "MemOS",
    role: "persistent memory",
    icon: Brain,
    copy: "Trace a recalled note back to its source, see when it was valid and check which notes replaced it.",
    meta: "99.4% LongMemEval Hit@20",
    href: "/memos",
    visual: (
      <div className="space-y-[1px] border border-white/10 bg-panel font-mono text-xs">
        {[
          ["#848", "prefers dark mode", "0.92"],
          ["#847", "deploys on Fridays", "0.88"],
          ["#812", "package manager: pnpm", "0.81"],
        ].map(([id, text, trust]) => (
          <div
            key={id}
            className="flex items-center gap-2 border-b border-white/[0.05] px-2.5 py-1.5 last:border-b-0"
          >
            <span className="text-zinc-500">{id}</span>
            <span className="truncate text-zinc-400">{text}</span>
            <span className="ml-auto text-zinc-500">{trust}</span>
          </div>
        ))}
      </div>
    ),
  },
  {
    name: "Universal MCP Toolkit",
    role: "tool transport",
    icon: Cable,
    copy: "Configure your MCP servers once and route requests from different clients over stdio or HTTP.",
    meta: "28 servers · stdio + HTTP/SSE",
    href: "/umt",
    visual: (
      <div className="space-y-1.5 border border-white/10 bg-panel px-2.5 py-2 font-mono text-xs">
        {[
          ["ollama", "connected"],
          ["github", "ready"],
          ["postgres", "ready"],
        ].map(([name, state]) => (
          <div key={name} className="flex items-center justify-between">
            <span className="text-zinc-500">{name}</span>
            <span className="flex items-center gap-1.5 text-zinc-400">
              <span className="h-1 w-1 rounded-full bg-zinc-300" />
              {state}
            </span>
          </div>
        ))}
      </div>
    ),
  },
  {
    name: "LLM Guardian",
    role: "token control",
    icon: Gauge,
    copy: "Set a token budget for memory and trim the prompt before your app sends it to the model.",
    meta: "80–95% prompt compression",
    href: "/guardian",
    visual: (
      <div className="space-y-2 border border-white/10 bg-panel px-2.5 py-2.5 font-mono text-xs">
        <div>
          <div className="mb-1 flex justify-between text-zinc-500">
            <span>raw</span>
            <span>12,408</span>
          </div>
          <div className="h-[3px] w-full bg-zinc-700">
            <div className="h-full w-full bg-zinc-600" />
          </div>
        </div>
        <div>
          <div className="mb-1 flex justify-between text-zinc-400">
            <span>compressed</span>
            <span>2,767</span>
          </div>
          <div className="h-[3px] w-full bg-zinc-800">
            <div className="h-full w-[22%] bg-zinc-200" />
          </div>
        </div>
      </div>
    ),
  },
];

const evidence = [
  {
    metric: "LongMemEval-S · Hit@20",
    value: "99.4%",
    note: "500 questions · retrieval-only · nomic 768d",
  },
  {
    metric: "LoCoMo · Hit@10",
    value: "65.0%",
    note: "1,986 questions · local bge-small · repeatable",
  },
  {
    metric: "ConvoMem · Hit@10",
    value: "91.0%",
    note: "387 questions · all-MiniLM · local",
  },
  {
    metric: "End-to-end QA · 50q",
    value: "78.0%",
    note: "independent GLM-5.3 judge · 95% CI 66–88%",
  },
];

export default function Home() {
  return (
    <main className="min-h-screen">
      {/* ---------------- Hero ---------------- */}
      <section className="relative border-b border-white/[0.07]">
        <div className="site-frame home-lead">
          <h1 className="display home-title">
            Shared memory for your coding agents.
          </h1>
          <p className="intro-copy">
            MemOS keeps project decisions in a local SQLite file.
            Switch from Claude Code to Cursor without explaining the project again.
          </p>
          <div className="intro-actions">
            <a href="/desktop" className="btn btn-primary">
              <Monitor size={17} aria-hidden />
              Try MemOS Desktop
            </a>
            <a href="/docs" className="btn btn-secondary">
              Read the docs <ArrowRight size={15} aria-hidden />
            </a>
            <InstallCommand command="npm install @mem-os/sdk" className="intro-install" />
          </div>
          <HeroDemo />
        </div>

        <div className="border-t border-white/[0.07]">
          <div className="site-frame grid grid-cols-[1fr_auto] items-center gap-y-4 py-5 lg:grid-cols-[auto_1fr_auto] lg:gap-x-7">
            <span className="mono-label shrink-0">Works with</span>
            <div className="col-span-2 row-start-2 flex flex-wrap items-center justify-between gap-x-5 gap-y-2 text-sm text-zinc-300 max-sm:justify-start lg:col-span-1 lg:row-start-1 lg:col-start-2 xl:text-base">
              {integrations.map((name) => (
                <span key={name}>{name}</span>
              ))}
            </div>
            <a
              href="/docs/install"
              className="mono-label w-fit shrink-0 transition-colors hover:text-zinc-200"
            >
              All integrations →
            </a>
          </div>
        </div>
      </section>

      {/* ---------------- The stack ---------------- */}
      <section id="stack" className="scroll-mt-16">
        <div className="site-frame home-section">
          <Reveal className="mb-10 grid gap-5 md:grid-cols-2 md:items-end">
            <div>
              <h2 className="display text-4xl text-zinc-50 md:text-5xl">
                How the tools fit together
              </h2>
            </div>
            <p className="max-w-[53ch] text-base leading-relaxed text-zinc-300 md:justify-self-end lg:text-lg">
              Use MemOS on its own, or add UMT to connect your tools and
              Guardian to limit how much context reaches the model.
            </p>
          </Reveal>

          <div className="border-t border-white/[0.08]">
            {products.map((p, i) => (
              <Reveal key={p.name} delay={i * 70}>
                <div className="product-row grid gap-5 border-b border-white/10 py-8 md:grid-cols-[1.35fr_1fr_auto] md:items-center md:gap-8 xl:gap-16">
                  <div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                      <p.icon
                        size={15}
                        strokeWidth={1.7}
                        className="text-zinc-400"
                      />
                      <h3 className="text-xl font-medium tracking-[-0.02em] text-zinc-100 lg:text-2xl">
                        {p.name}
                      </h3>
                      <span className="mono-label">{p.role}</span>
                    </div>
                    <p className="mt-2.5 max-w-[56ch] leading-relaxed text-zinc-400">
                      {p.copy}
                    </p>
                  </div>
                  <div className="w-full max-w-sm">{p.visual}</div>
                  <div className="flex items-center justify-between gap-6 md:flex-col md:items-end md:gap-3">
                    <span className="font-mono text-xs tracking-[0.02em] text-zinc-400">
                      {p.meta}
                    </span>
                    <a
                      href={p.href}
                      className="arrow-link"
                      aria-label={`Explore ${p.name}`}
                    >
                      Explore
                      <ArrowRight size={14} />
                    </a>
                  </div>
                </div>
              </Reveal>
            ))}
          </div>
          <details className="mt-5">
            <summary className="w-fit cursor-pointer py-3 text-sm text-zinc-300 underline-offset-4 hover:underline">
              Trace an MCP request through the stack
            </summary>
            <StackDiagram />
          </details>
        </div>
      </section>

      {/* ---------------- Local mode ---------------- */}
      <section className="invert-focus bg-zinc-100 text-zinc-950">
        <div className="site-frame home-section">
          <div className="grid gap-8 md:grid-cols-[1.2fr_1fr] md:items-end">
            <h2 className="display text-4xl text-zinc-950 md:text-6xl">
              What stays on your machine?
            </h2>
            <p className="max-w-[50ch] text-base leading-relaxed text-black/70 md:justify-self-end lg:text-lg">
              MemOS can run entirely offline. If you connect a hosted model,
              the context you send it leaves your machine.
            </p>
          </div>

          <div className="mt-14 grid border-t border-black/20 sm:grid-cols-3">
            {principles.map((p) => (
              <div
                key={p.title}
                className="border-b border-black/15 py-6 sm:border-b-0 sm:border-r sm:px-7 sm:first:pl-0 sm:last:border-r-0 sm:last:pr-0"
              >
                <h3 className="flex items-center gap-3 text-lg font-medium">
                  <p.icon size={18} strokeWidth={1.6} />{p.title}
                </h3>
                <p className="mt-3 max-w-[44ch] leading-relaxed text-black/70">
                  {p.text}
                </p>
              </div>
            ))}
          </div>

          <div className="mt-10 flex flex-col gap-3 font-mono text-xs tracking-[0.02em] text-black/70 sm:flex-row sm:items-center sm:justify-between">
            <span>Local mode requires no account or API key.</span>
            <a
              href="/docs/architecture"
              className="link-underline w-fit text-black/70 hover:text-black"
            >
              read the architecture →
            </a>
          </div>
        </div>
      </section>

      {/* ---------------- Evidence ---------------- */}
      <section className="border-b border-white/[0.07]">
        <div className="site-frame home-section">
          <Reveal className="grid gap-10 lg:grid-cols-[0.85fr_1.15fr] lg:items-start">
            <div>
              <h2 className="display text-4xl text-zinc-50 md:text-5xl">
                Retrieval benchmarks
              </h2>
              <p className="mt-5 max-w-[48ch] leading-relaxed text-zinc-300 lg:text-lg">
                Hit@20 measures how often the top 20 results contain the
                evidence needed to answer a question. An independent judge
                scores the answers in the separate QA test.
              </p>
              <a href="/benchmarks#methodology" className="btn btn-secondary mt-7">
                All benchmarks &amp; methodology
                <ArrowRight size={14} />
              </a>
            </div>

            <div className="border-y border-white/15">
              {evidence.map((row, i) => (
                <div
                  key={row.metric}
                  className={`grid grid-cols-[1fr_auto] items-baseline gap-x-6 gap-y-1 px-5 py-4 ${
                    i !== evidence.length - 1
                      ? "border-b border-white/[0.07]"
                      : ""
                  }`}
                >
                  <div className="font-mono text-sm text-zinc-200">
                    {row.metric}
                  </div>
                  <div className="font-serif text-2xl tabular-nums tracking-[-0.02em] text-zinc-50">
                    {row.value}
                  </div>
                  <div className="col-span-2 text-sm text-zinc-400">
                    {row.note}
                  </div>
                </div>
              ))}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 px-5 py-3 font-mono text-xs text-zinc-400">
                <span>raw artifacts in repo</span>
                <span className="text-zinc-500">updated oct 2026</span>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      {/* ---------------- Writing ---------------- */}
      <section>
        <div className="site-frame home-section">
          <Reveal className="mb-9 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="display text-4xl text-zinc-50 md:text-5xl">
                Engineering notes
              </h2>
            </div>
            <a
              href="/blogs"
              className="arrow-link mb-1"
            >
              All posts
              <ArrowRight size={13} />
            </a>
          </Reveal>

          <div className="border-t border-white/[0.08]">
            {posts.slice(0, 3).map((p, i) => (
              <Reveal key={p.href} delay={i * 60}>
                <a
                  href={p.href}
                  {...(p.internal
                    ? {}
                    : { target: "_blank", rel: "noopener noreferrer" })}
                  className="post-line group grid gap-3 border-b border-white/10 py-7 transition-colors hover:bg-white/[0.015] md:grid-cols-[15%_1fr_24px] md:items-start md:gap-8"
                >
                  <div className="pt-0.5 font-mono text-xs tracking-[0.02em] text-zinc-400">
                    <div>{p.date}</div>
                    <div className="mt-1 text-zinc-500">{p.tag}</div>
                  </div>
                  <div>
                    <h3 className="max-w-[50ch] text-balance font-serif text-2xl font-medium leading-tight text-zinc-100 lg:text-3xl">
                      {p.title}
                    </h3>
                    <p className="mt-3 line-clamp-2 max-w-[72ch] leading-relaxed text-zinc-400">
                      {p.excerpt}
                    </p>
                  </div>
                  <ArrowUpRight
                    size={16}
                    aria-hidden
                    className="hidden text-zinc-500 transition-colors group-hover:text-zinc-200 md:mt-1 md:block"
                  />
                </a>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ---------------- Get started ---------------- */}
      <section className="border-t border-white/[0.07]">
        <div className="site-frame home-section">
          <div className="grid gap-12 lg:grid-cols-2 lg:items-center">
            <Reveal className="min-w-0">
              <h2 className="display text-4xl text-zinc-50 md:text-6xl">
                Run MemOS locally
              </h2>
              <p className="mt-6 max-w-md text-sm leading-relaxed text-zinc-400 md:text-[15px]">
                Install the SDK, then initialize a local store in your project.
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-3">
                <a href="/docs" className="btn btn-primary">
                  Read the docs
                  <ArrowRight size={14} />
                </a>
                <StarButton repo="Markgatcha/memos" label="Star on GitHub" />
              </div>
              <div className="mt-5">
                <InstallCommand
                  command="npx memos init --local"
                  note="after install"
                />
              </div>
            </Reveal>

            <Reveal delay={100} className="min-w-0">
              <Terminal />
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 font-mono text-xs text-zinc-400">
                <span>fig. 2 / first run</span>
                <span>local only</span>
              </div>
            </Reveal>
          </div>
        </div>
      </section>
    </main>
  );
}
