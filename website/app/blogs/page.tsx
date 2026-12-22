import { posts } from "@/lib/posts";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import type { Metadata } from "next";
import Reveal from "../_components/Reveal";
import PageHeader from "../_components/PageHeader";

export const metadata: Metadata = {
  title: "Blog",
  description:
    "Engineering posts about the AI Trio, benchmarks, and local-first AI infrastructure.",
};

export default function Blog() {
  return (
    <main className="min-h-screen">
      <div className="page-frame">
        <PageHeader
          kicker="blog"
          title="Writing"
          subtitle="Engineering posts about the AI Trio, benchmarks, and local-first AI infrastructure."
        />

        <div className="divide-y divide-white/15 border-y border-white/15">
          {posts.map((p, i) => (
            <Reveal key={p.title} delay={i * 70}>
              <a
                href={p.href}
                {...(p.internal ? {} : { target: "_blank", rel: "noopener noreferrer" })}
                className="post-line group grid items-baseline gap-x-8 gap-y-3 py-7 sm:py-9 lg:grid-cols-[10rem_minmax(0,1fr)_auto]"
              >
                <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs text-zinc-400 lg:flex-col">
                  <span>{p.date}</span>
                  <span>{p.tag}</span>
                </div>
                <div>
                  <h2 className="max-w-[45ch] text-balance font-serif text-2xl font-medium leading-tight text-zinc-50 sm:text-3xl">
                    {p.title}
                  </h2>
                  <p className="mt-3 max-w-[70ch] leading-relaxed text-zinc-300">
                    {p.excerpt}
                  </p>
                </div>
                <span className="arrow-link">
                  Read the post{" "}
                  {p.internal ? <ArrowRight size={14} /> : <ArrowUpRight size={14} />}
                </span>
              </a>
            </Reveal>
          ))}
        </div>
      </div>
    </main>
  );
}
