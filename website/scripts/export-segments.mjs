import { copyFileSync, existsSync, readdirSync } from "node:fs";
import { join, sep } from "node:path";

// Next 16.5 on Windows can export __next.docs/__PAGE__.txt while the
// client prefetches __next.docs.__PAGE__.txt. Leave flat exports alone.
const out = "out";
for (const entry of readdirSync(out, { recursive: true })) {
  if (!entry.endsWith(".txt")) continue;
  const parts = entry.split(sep);
  const start = parts.findIndex((part) => part.startsWith("__next."));
  if (start < 0 || start === parts.length - 1) continue;

  const flat = join(out, ...parts.slice(0, start), parts.slice(start).join("."));
  if (!existsSync(flat)) copyFileSync(join(out, entry), flat);
}
