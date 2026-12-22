import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import { recallLabPost as post } from "@/lib/posts";
import HeroDemo from "../../_components/HeroDemo";

const repo = "https://github.com/Markgatcha/memos/blob/dev";

export const metadata: Metadata = {
  title: post.title,
  description: post.excerpt,
  alternates: { canonical: `${post.href}/` },
  openGraph: {
    type: "article",
    title: post.title,
    description: post.excerpt,
    url: `${post.href}/`,
    images: ["/desktop/recall-comparison.webp"],
  },
};

export default function InsideRecallLab() {
  return (
    <main className="mx-auto max-w-3xl px-5 py-10 sm:px-8 sm:py-16">
      <article>
        <header className="mb-8">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/15 pb-4 font-mono text-xs text-zinc-400">
            <a className="inline-flex items-center gap-2 hover:text-ink" href="/blogs">
              <ArrowLeft size={14} /> All writing
            </a>
            <time dateTime="2026-12-16">{post.date}</time>
          </div>
          <h1 className="display page-title mt-8">{post.title}</h1>
          <p className="mt-6 font-serif text-xl leading-relaxed text-zinc-200 sm:text-2xl">
            Your team switched to pnpm three weeks ago. The lockfile is right. CI is green. You
            ask your agent how to set up the repo and it tells you to run{" "}
            <code className="inline-block">npm install</code>.
          </p>
        </header>
        <div className="docs-prose">
          <p>
            Before changing the prompt or the model, I want to answer a smaller question: did
            we hand the agent two different instructions?
          </p>
          <p>
            That is the first case you can try in the MemOS Desktop 0.0.1 preview. Atlas is a
            fictional project with 16 notes. Its old README records a decision that made sense
            at the time. The newer team note explains why the team switched. Both contain the
            words <em>install dependencies</em>, so a search can succeed and still leave the
            agent with a bad choice.
          </p>

          <h2>Change one thing</h2>
          <p>
            Try <strong>Mute old guide</strong> in this replay of the two sample runs. The
            source stays in the store. Only its place in the simulated prompt changes.
          </p>
          <HeroDemo showLink={false} />
          <p>
            The baseline includes both notes, at an estimated 68 tokens. Excluding{" "}
            <code>atlas-npm</code> leaves just the pnpm decision, at 35. The useful result is
            the missing instruction. Saving 33 tokens would mean very little if we had dropped
            the new decision.
          </p>
          <p>
            In the app, start with <strong>Try Recall Lab</strong> or press <kbd>R</kbd> in the
            sample. Set a baseline, mute the old note, and compare. Now restore it and try a
            smaller budget. A note can match the query but fail to fit. The comparison shows
            which whole notes entered, left or moved in the prompt.
          </p>
          <figure>
            <a href="/desktop/recall-comparison.webp">
              <img
                src="/desktop/recall-comparison.webp"
                width={783}
                height={397}
                loading="lazy"
                alt="Recall Lab reports one removed instruction, minus 33 estimated tokens, after muting the old npm note."
              />
            </a>
            <figcaption className="mt-3 text-sm text-zinc-400">
              The Windows preview showing the removed note. Open the image for full size.
            </figcaption>
          </figure>
          <p>
            This is a local simulation, not a recording of a provider request. It can show how
            a conflicting note could enter context. It cannot prove which instructions a
            particular model followed. You need the actual request trace for that first
            question about a live run.
          </p>

          <h2>Why keep the reader separate?</h2>
          <p>
            Imagine trying to reproduce that mistake after a tool has silently updated the
            last-read time or edited a note. The evidence has changed. The Rust viewer opens
            your SQLite store read-only and sets <code>query_only</code>. Browsing and this
            comparison need neither a Node process nor a model key.
          </p>
          <p>
            If the README really is wrong, the lasting fix belongs in the source. In MemOS,
            writes take a separate path through an opt-in MCP writer. A desktop capture goes to
            Review first. Muting a note in this experiment never calls the writer.
          </p>

          <h2>What takes 102 milliseconds?</h2>
          <p>
            On my Windows x64 test machine, the preview reached its first frame in a median{" "}
            <strong>102.1 ms</strong> across seven warm launches on a 50,000-note synthetic
            store. The earlier build took 152.7 ms in the same alternating run. This clock
            starts inside the process. It excludes the time Windows spends starting the
            executable, and says nothing about a cold launch on your Mac.
          </p>
          <p>
            The reader starts fetching the first page while GPUI initializes. It renders
            visible rows and waits for a selection before preparing the full inspector. In a
            separate 10,000-note search test, 95% of queries finished within{" "}
            <strong>2.64 ms</strong>, before typing debounce or drawing. The new binary grew
            from 15.3 to 16.8 MiB. The{" "}
            <a href={`${repo}/docs/desktop-perf.md`}>measurements and commands</a> include both
            the costs and the gains.
          </p>

          <h2>Try to break the example</h2>
          <p>
            From the <a href={`${repo}/apps/desktop-gpui/README.md`}>dev checkout</a> with Rust
            installed:
          </p>
          <pre>
            <code>{`cd apps/desktop-gpui
cargo run --locked --release -- --sample`}</code>
          </pre>
          <p>
            Or run the two queries with the portable reader. Inspect the IDs and estimated
            token counts in the JSON, then try muting the
            <em> new</em> note instead.
          </p>
          <pre>
            <code>{`./memos-read --sample --json recall-lab "install dependencies"
./memos-read --sample --json recall-lab "install dependencies" --exclude atlas-npm`}</code>
          </pre>
          <p>
            <a href="/desktop">Explore the desktop preview</a> or{" "}
            <a href={`${repo}/apps/desktop-gpui/src/core/sample.sql`}>read the fixture</a>. If
            your results differ, <a href="/support">tell us</a> which step changed. The sample
            is enough to reproduce this case. Please keep your personal database private.
          </p>
        </div>
      </article>
    </main>
  );
}
