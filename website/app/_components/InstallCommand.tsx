"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";

/**
 * One-line install command with a copy affordance. Kept as a client
 * component only because of the clipboard interaction; everything else
 * on the page stays static-export friendly.
 */
export default function InstallCommand({
  command,
  note,
  className = "",
}: {
  command: string;
  note?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const [blocked, setBlocked] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setBlocked(false);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setBlocked(true);
    }
  };

  return (
    <div className={`group inline-flex max-w-full flex-col ${className}`}>
      <div className="flex items-stretch border border-white/[0.1] bg-white/[0.025]">
        <code className="flex min-w-0 items-center gap-2 px-3 py-2 font-mono text-xs text-zinc-300">
          <span className="select-none text-zinc-600">$</span>
          <span className="select-all [overflow-wrap:anywhere]">{command}</span>
        </code>
        <button
          type="button"
          onClick={copy}
          aria-label={copied ? "Copied" : `Copy command: ${command}`}
          className="grid min-h-11 w-11 shrink-0 place-items-center border-l border-white/[0.08] text-zinc-400 transition-colors hover:bg-white/[0.05] hover:text-zinc-200"
        >
          {copied ? <Check size={13} className="text-zinc-100" /> : <Copy size={13} />}
        </button>
        {note && (
          <span className="install-note hidden items-center border-l border-white/[0.08] px-3 font-mono text-xs text-zinc-400 sm:flex">
            {note}
          </span>
        )}
      </div>
      <span role="status" className={blocked ? "mt-2 text-sm text-zinc-300" : "sr-only"}>
        {blocked
          ? "Clipboard unavailable. Select the command to copy it."
          : copied
            ? "Command copied to clipboard"
            : ""}
      </span>
    </div>
  );
}
