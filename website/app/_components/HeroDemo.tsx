"use client";

import { useState } from "react";
import { ArrowUpRight, FileText, Minus, RotateCcw, Terminal } from "lucide-react";
import MemoryPath from "./MemoryPath";
import styles from "./HeroDemo.module.css";

function Sources() {
  return (
    <div className={styles.sources}>
      <div className={styles.source}>
        <span>
          <FileText size={16} /> Team notes
        </span>
        <code>pnpm install</code>
      </div>
      <div className={`${styles.source} ${styles.previous}`}>
        <span>
          <FileText size={16} /> Old README
        </span>
        <code>npm install</code>
      </div>
    </div>
  );
}

// Two recorded states of `memos-read --sample recall-lab "install dependencies"`.
// No store, agent or network connection is needed for this illustration.
export default function HeroDemo({ showLink = true }: { showLink?: boolean }) {
  const [muted, setMuted] = useState(false);

  return (
    <figure className={styles.demo} data-muted={muted}>
      <div className={styles.flow}>
        <Sources />
        <MemoryPath />
        <div className={styles.controls}>
          <span>
            <Terminal size={17} /> Agent prompt
          </span>
          <div role="status" className={styles.readout}>
            {muted ? "1 note / 35 est. tokens" : "2 notes / 68 est. tokens"}
            <span className="sr-only">
              {muted ? "Old README muted." : "Both instructions included."}
            </span>
            <span aria-hidden className={styles.meter} />
          </div>
          <button type="button" className="btn btn-secondary" onClick={() => setMuted(!muted)}>
            {muted ? <RotateCcw size={15} /> : <Minus size={15} />}
            {muted ? "Restore old guide" : "Mute old guide"}
          </button>
        </div>
      </div>
      <figcaption className={styles.caption}>
        <span>Recall Lab</span>
        {showLink ? (
          <a href="/blogs/inside-recall-lab">
            Why does my agent still suggest npm? <ArrowUpRight size={14} />
          </a>
        ) : (
          <span>Atlas sample / install dependencies</span>
        )}
      </figcaption>
    </figure>
  );
}
