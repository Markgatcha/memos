import Reveal from "./Reveal";

export default function PageHeader({
  kicker,
  title,
  subtitle,
}: {
  kicker: string;
  title: string;
  subtitle: string;
}) {
  return (
    <Reveal className="mb-9 sm:mb-12">
      <div className="flex items-baseline justify-between gap-4 border-b border-white/[0.08] pb-3">
        <span className="kicker">{kicker}</span>
        <span className="mono-label hidden sm:inline">local-first / MIT</span>
      </div>
      <div className="page-intro">
        <h1 className="display page-title text-zinc-50">{title}</h1>
        <p className="max-w-[62ch] text-base leading-relaxed text-zinc-300 lg:text-lg">
          {subtitle}
        </p>
      </div>
    </Reveal>
  );
}
