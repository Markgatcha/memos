import styles from "./HeroDemo.module.css";

// Parallel traces run between the note labels, the index and the prompt.
// The lower bank is the old guide, mirrored around the center of the drawing.
function Traces({ historical = false }: { historical?: boolean }) {
  return (
    <g transform={historical ? "translate(0 340) scale(1 -1)" : undefined}>
      <g className={historical ? styles.historical : styles.active}>
        {Array.from({ length: 7 }, (_, i) => {
          const y = 43 + i * 14;
          const end = 86 + i * 7;
          const elbow = 158 + i * 17;
          const sink = 119 + i * 8;
          const offset = (i * 43) % 132;
          const route = `M6 ${y} H${elbow - 100} C${elbow - 20} ${y} ${elbow - 20} ${end} ${elbow + 60} ${end} H690 C760 ${end} 760 ${sink} 832 ${sink} H994`;
          return (
            <g key={i}>
              <path className={styles.trace} d={route} />
              <path d={`M0 ${y - 2}h5v5H0z M995 ${sink - 2}h5v5h-5z`} />
              <rect x={25 + offset / 2} y={y - 3} width={i % 2 ? 8 : 16} height="6" />
              <rect x={838 + offset} y={sink - 3} width={i % 3 ? 13 : 6} height="6" />
              {i % 2 === 0 && (
                <rect
                  className={styles.packet}
                  width="18"
                  height="6"
                  style={{
                    offsetPath: `path("${route}")`,
                    animationDelay: `${(historical ? 95 : 0) + 105 * i}ms`,
                  }}
                />
              )}
            </g>
          );
        })}
      </g>
    </g>
  );
}

function Sheet({ y, surface }: { y: number; surface: "lid" | "index" | "archive" }) {
  return (
    <g transform={`translate(500 ${y})`}>
      <g className={styles[surface]}>
        <path d="M-171 0v13L0 86l171-73V0L0 73Z" className={styles.edge} />
        <path d="M0 73v13l171-73V0Z" fill="currentColor" opacity=".45" />
        <path d="M-171 0 0-73 171 0 0 73Z" fill="currentColor" />
        <path d="M-171 0 0-73 171 0 0 73Z M0 73v13" className={styles.seam} />
        <g transform="matrix(1 .427 -1 .427 0 -61)">
          <path
            className={styles.register}
            d="M0 12V0h12 M131 0h12v12 M143 131v12h-12 M12 143H0v-12"
          />
          {surface === "lid" && (
            <g className={styles.print}>
              <path d="M6 10h39v4H6z M6 19h26v3H6z M6 28h17v3H6z" />
              <path d="M6 122h2v15H6z M12 122h5v15h-5z M21 122h3v15h-3z M28 122h2v15h-2z M34 122h6v15h-6z M44 122h2v15h-2z" />
              <path d="M112 6h21v21h-21z M116 10v13h13V10z" fillRule="evenodd" />
              <path d="M119 13h7v7h-7z M88 134h48v2H88z M102 128h34v2h-34z" />
              <circle
                cx="71.5"
                cy="71.5"
                r="27"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
              />
              <circle cx="71.5" cy="71.5" r="17" />
            </g>
          )}
        </g>
      </g>
    </g>
  );
}

export default function MemoryPath() {
  return (
    <svg aria-hidden="true" className={styles.drawing} viewBox="0 0 1000 340">
      <Traces />
      <Traces historical />
      <Sheet surface="archive" y={231} />
      <Sheet surface="index" y={164} />
      <Sheet surface="lid" y={97} />
      <path
        d="M500 3v94m0 84v151"
        stroke="currentColor"
        strokeDasharray="2 6"
        strokeWidth="2"
      />
      <path d="M500 30v61" stroke="var(--bg)" strokeDasharray="2 6" strokeWidth="2" />
      <circle cx="500" cy="6" r="4" fill="currentColor" />
      <circle cx="500" cy="97" r="4" fill="currentColor" />
      <circle cx="500" cy="183" r="4" fill="currentColor" />
      <circle cx="500" cy="250" r="4" fill="currentColor" />
      <circle cx="500" cy="333" r="4" fill="currentColor" />
    </svg>
  );
}
