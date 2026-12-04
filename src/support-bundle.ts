/**
 * `memos support-bundle` — a diagnostics report built from a FIXED ALLOWLIST.
 *
 * Nothing is redacted after the fact. Every value is copied in from a
 * number, a boolean, a closed enum, or a static table in this package, so
 * memory content, titles, tags, file paths, config values, and environment
 * variable values have no route into the bundle. `assertAllowlisted` walks
 * the finished bundle and refuses any field not listed in
 * SUPPORT_BUNDLE_FIELDS — a second, independent guard.
 */

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { arch, homedir, platform, release } from "node:os";
import { join } from "node:path";
import { CLI_COMMANDS } from "./cli-help.js";
import {
  DIAGNOSTIC_CODES,
  DOCTOR_CHECK_IDS,
  KNOWN_ENV_VARS,
  KNOWN_FILE_CONFIG_KEYS,
  KNOWN_PROJECT_CONFIG_KEYS,
  MEMORY_TYPES,
  type CheckStatus,
  type DiagnosticCode,
  type DoctorCheckId,
  type DoctorReport,
} from "./doctor.js";
import { explainErrorCode } from "./errors.js";
import { PROVENANCE_TIER_ORDER } from "./provenance.js";
import { getSdkVersion } from "./version.js";

export const SUPPORT_BUNDLE_SCHEMA = "memos.support-bundle.v1";

export interface SupportBundleField {
  path: string;
  description: string;
}

/** The complete inventory. A field not listed here cannot be written. */
export const SUPPORT_BUNDLE_FIELDS: readonly SupportBundleField[] = [
  { path: "schema", description: "Bundle format version" },
  { path: "generatedAt", description: "Build time (UTC, ISO 8601)" },
  { path: "versions.cli", description: "memos CLI version" },
  { path: "versions.sdk", description: "@mem-os/sdk version" },
  { path: "versions.node", description: "Node.js version" },
  { path: "os.platform", description: "OS family (win32, darwin, linux, ...)" },
  { path: "os.release", description: "OS kernel release number" },
  { path: "os.arch", description: "CPU architecture" },
  { path: "store.present", description: "Store file exists (true/false)" },
  {
    path: "store.encrypted",
    description: "Store is encrypted at rest (true/false)",
  },
  {
    path: "store.schemaUserVersion",
    description: "SQLite user_version (number)",
  },
  {
    path: "store.schemaColumns",
    description: "Expected schema columns present, e.g. 23/23",
  },
  {
    path: "store.integrity",
    description: "PRAGMA integrity_check: ok, failed, or skipped",
  },
  {
    path: "store.journalMode",
    description: "SQLite journal mode (wal, delete, ...)",
  },
  { path: "store.dbBytes", description: "Store file size in bytes" },
  { path: "store.walBytes", description: "WAL file size in bytes" },
  {
    path: "store.storeDirBytes",
    description: "Total bytes in the store directory",
  },
  { path: "store.freeBytes", description: "Free bytes on the store's volume" },
  { path: "counts.memories", description: "Number of memories" },
  { path: "counts.edges", description: "Number of graph edges" },
  { path: "counts.quarantined", description: "Number of quarantined memories" },
  {
    path: "counts.byProvenance.*",
    description: "Memories per provenance tier (tier name -> number)",
  },
  {
    path: "counts.byType.*",
    description: "Memories per type (type name -> number)",
  },
  {
    path: "config.envVarNames",
    description:
      "Names of recognised MEMOS_* variables that are set (never values)",
  },
  {
    path: "config.unknownEnvVarCount",
    description:
      "How many unrecognised MEMOS_* variables are set (names omitted)",
  },
  {
    path: "config.projectConfigKeys",
    description:
      "Documented top-level keys present in .memos.json (never values)",
  },
  {
    path: "config.fileConfigKeys",
    description:
      "Documented top-level keys present in ~/.memos/config.json (never values)",
  },
  { path: "checks[].id", description: "Doctor check name" },
  { path: "checks[].status", description: "pass, warn, or fail" },
  { path: "checks[].code", description: "MEMOS-E1xx code, if any" },
  {
    path: "recentErrors[].code",
    description: "Error code of a recent crash report",
  },
  {
    path: "recentErrors[].summary",
    description:
      "Catalogue description of that code (not the original message)",
  },
  {
    path: "recentErrors[].at",
    description: "When it happened (UTC, ISO 8601)",
  },
  {
    path: "recentErrors[].command",
    description: "CLI command name that failed (known names only)",
  },
];

export interface SupportBundle {
  schema: typeof SUPPORT_BUNDLE_SCHEMA;
  generatedAt: string;
  versions: { cli: string; sdk: string; node: string };
  os: { platform: string; release: string; arch: string };
  store: {
    present: boolean;
    encrypted: boolean;
    schemaUserVersion: number | null;
    schemaColumns: string;
    integrity: "ok" | "failed" | "skipped";
    journalMode: string;
    dbBytes: number | null;
    walBytes: number | null;
    storeDirBytes: number | null;
    freeBytes: number | null;
  };
  counts: {
    memories: number | null;
    edges: number | null;
    quarantined: number | null;
    byProvenance: Record<string, number>;
    byType: Record<string, number>;
  };
  config: {
    envVarNames: string[];
    unknownEnvVarCount: number;
    projectConfigKeys: string[];
    fileConfigKeys: string[];
  };
  checks: Array<{
    id: DoctorCheckId;
    status: CheckStatus;
    code: DiagnosticCode | null;
  }>;
  recentErrors: RecentError[];
}

export interface RecentError {
  code: string;
  summary: string;
  at: string | null;
  command: string | null;
}

// ---------------------------------------------------------------------------
// Sanitisers: each returns a constant, a number, or a pattern-checked token.
// ---------------------------------------------------------------------------

const VERSION_RE = /^v?\d{1,4}\.\d{1,4}\.\d{1,6}(?:[-+][0-9A-Za-z.-]{1,32})?$/;
const RELEASE_RE = /^[0-9A-Za-z._-]{1,64}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
const PLATFORMS = [
  "aix",
  "android",
  "cygwin",
  "darwin",
  "freebsd",
  "haiku",
  "linux",
  "netbsd",
  "openbsd",
  "sunos",
  "win32",
] as const;
const ARCHES = [
  "arm",
  "arm64",
  "ia32",
  "loong64",
  "mips",
  "mipsel",
  "ppc",
  "ppc64",
  "riscv64",
  "s390",
  "s390x",
  "x64",
] as const;
const JOURNAL_MODES = [
  "wal",
  "delete",
  "truncate",
  "persist",
  "memory",
  "off",
] as const;
const INTEGRITY = ["ok", "failed", "skipped"] as const;
const STATUSES = ["pass", "warn", "fail"] as const;

function pick<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T;
function pick<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: null,
): T | null;
function pick<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T | null,
): T | null {
  return allowed.find((a) => a === value) ?? fallback;
}

function token(value: string, pattern: RegExp): string {
  return pattern.test(value) ? value : "unknown";
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : null;
}

function enumCounts(
  groups: Record<string, number>,
  allowed: readonly string[],
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const key of [...allowed, "other"]) {
    const n = count(groups[key]);
    if (n !== null && n > 0) out[key] = n;
  }
  return out;
}

function namesIn(
  values: readonly string[],
  allowed: ReadonlySet<string>,
): string[] {
  return [...allowed].filter((name) => values.includes(name)).sort();
}

const DIAGNOSTIC_CODE_LIST = Object.keys(DIAGNOSTIC_CODES) as DiagnosticCode[];

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

export interface BuildSupportBundleOptions {
  now?: Date;
  /** Crash-report directory. Defaults to MEMOS_CRASH_DIR or ~/.memos/crash-reports. */
  crashDir?: string;
  recentErrorLimit?: number;
}

/** Build a sanitized support bundle from a doctor report, strictly limited to the allowlisted SUPPORT_BUNDLE_FIELDS. */
export function buildSupportBundle(
  report: DoctorReport,
  options: BuildSupportBundleOptions = {},
): SupportBundle {
  const { store, config } = report;
  const sdk = token(getSdkVersion(), VERSION_RE);
  const bundle: SupportBundle = {
    schema: SUPPORT_BUNDLE_SCHEMA,
    generatedAt: (options.now ?? new Date()).toISOString(),
    versions: { cli: sdk, sdk, node: token(process.version, VERSION_RE) },
    os: {
      platform: pick(platform(), PLATFORMS, null) ?? "unknown",
      release: token(release(), RELEASE_RE),
      arch: pick(arch(), ARCHES, null) ?? "unknown",
    },
    store: {
      present: store.present === true,
      encrypted: store.encrypted === true,
      schemaUserVersion: count(store.userVersion),
      schemaColumns: `${count(store.schemaColumnsPresent) ?? 0}/${count(store.schemaColumnsExpected) ?? 0}`,
      integrity: pick(store.integrity, INTEGRITY, "skipped"),
      journalMode:
        pick(String(store.journalMode).toLowerCase(), JOURNAL_MODES, null) ??
        "unknown",
      dbBytes: count(store.dbBytes),
      walBytes: count(store.walBytes),
      storeDirBytes: count(store.storeDirBytes),
      freeBytes: count(store.freeBytes),
    },
    counts: {
      memories: count(store.memories),
      edges: count(store.edges),
      quarantined: count(store.quarantined),
      byProvenance: enumCounts(store.byProvenance, PROVENANCE_TIER_ORDER),
      byType: enumCounts(store.byType, MEMORY_TYPES),
    },
    config: {
      envVarNames: namesIn(config.knownEnvVars, KNOWN_ENV_VARS),
      unknownEnvVarCount: config.unknownEnvVars.length,
      projectConfigKeys: namesIn(
        config.projectConfigKeys,
        KNOWN_PROJECT_CONFIG_KEYS,
      ),
      fileConfigKeys: namesIn(config.fileConfigKeys, KNOWN_FILE_CONFIG_KEYS),
    },
    checks: report.checks.flatMap((check) => {
      const id = pick(check.id, DOCTOR_CHECK_IDS, null);
      if (!id) return [];
      return [
        {
          id,
          status: pick(check.status, STATUSES, "fail"),
          code: pick(check.code, DIAGNOSTIC_CODE_LIST, null),
        },
      ];
    }),
    recentErrors: readRecentErrors(
      options.crashDir,
      options.recentErrorLimit ?? 10,
    ),
  };
  assertAllowlisted(bundle);
  return bundle;
}

function defaultCrashDir(): string {
  return (
    process.env.MEMOS_CRASH_DIR ?? join(homedir(), ".memos", "crash-reports")
  );
}

/**
 * Recent crash reports, reduced to code + catalogue summary + time +
 * command name. The report's message, stack, argv, and context are never
 * read into the result: they can quote memory content (e.g. `memos store
 * "<text>"` lands in argv).
 */
export function readRecentErrors(
  crashDir: string = defaultCrashDir(),
  limit = 10,
): RecentError[] {
  let files: string[];
  try {
    files = readdirSync(crashDir)
      .filter((name) => name.startsWith("crash-") && name.endsWith(".json"))
      .sort()
      .reverse()
      .slice(0, limit);
  } catch {
    return [];
  }
  const out: RecentError[] = [];
  for (const file of files) {
    let raw: Record<string, unknown>;
    try {
      raw = JSON.parse(readFileSync(join(crashDir, file), "utf8")) as Record<
        string,
        unknown
      >;
    } catch {
      continue;
    }
    const explainer = explainErrorCode(String(raw.code ?? ""));
    out.push({
      code: explainer?.code ?? "MEMOS_UNKNOWN",
      summary: explainer?.summary ?? "Unrecognised error code",
      at: typeof raw.at === "string" && ISO_RE.test(raw.at) ? raw.at : null,
      command: pick(raw.command, CLI_COMMANDS, null),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Allowlist enforcement
// ---------------------------------------------------------------------------

/** Leaf paths of a bundle: `a.b`, `list[].field`; primitive arrays are leaves. */
export function bundleLeafPaths(value: unknown, prefix = ""): string[] {
  if (Array.isArray(value)) {
    if (value.every((v) => v === null || typeof v !== "object"))
      return [prefix];
    return value.flatMap((v) => bundleLeafPaths(v, `${prefix}[]`));
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value);
    if (entries.length === 0) return [prefix];
    return entries.flatMap(([key, v]) =>
      bundleLeafPaths(v, prefix ? `${prefix}.${key}` : key),
    );
  }
  return [prefix];
}

/** Throw unless every leaf value in the bundle sits on an allowlisted field path — the structural guarantee no memory content can leak. */
export function assertAllowlisted(bundle: unknown): void {
  const allowed = new Set(SUPPORT_BUNDLE_FIELDS.map((f) => f.path));
  for (const path of bundleLeafPaths(bundle)) {
    const parentWildcard = path.replace(/\.[^.[\]]+$/, ".*");
    if (
      allowed.has(path) ||
      allowed.has(parentWildcard) ||
      allowed.has(`${path}.*`)
    ) {
      continue;
    }
    throw new Error(`support bundle field is not on the allowlist: ${path}`);
  }
}

// ---------------------------------------------------------------------------
// Render + write
// ---------------------------------------------------------------------------

/** List every field the bundle can contain, printed before anything is written. */
export function renderFieldInventory(): string[] {
  const width = Math.max(...SUPPORT_BUNDLE_FIELDS.map((f) => f.path.length));
  return SUPPORT_BUNDLE_FIELDS.map(
    (f) => `  ${f.path.padEnd(width)}  ${f.description}`,
  );
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return "n/a";
  if (Array.isArray(value)) return value.length ? value.join(", ") : "none";
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    return entries.length
      ? entries.map(([k, v]) => `${k} ${String(v)}`).join(", ")
      : "none";
  }
  return String(value);
}

/** Render the bundle as Markdown; re-checks the allowlist before rendering. */
export function renderSupportBundleMarkdown(bundle: SupportBundle): string {
  assertAllowlisted(bundle);
  const lines: string[] = [
    "# MemOS support bundle",
    "",
    `Format \`${bundle.schema}\`, generated ${bundle.generatedAt} by \`memos support-bundle\`.`,
    "Built from a fixed allowlist: no memory content, titles, tags, file paths,",
    "or environment-variable values. Field inventory: docs/privacy.md.",
  ];
  const sections: Array<[string, Record<string, unknown>]> = [
    ["Versions", bundle.versions],
    ["OS", bundle.os],
    ["Store", bundle.store],
    ["Counts", bundle.counts],
    ["Config (names only)", bundle.config],
  ];
  for (const [title, section] of sections) {
    lines.push("", `## ${title}`, "");
    for (const [key, value] of Object.entries(section)) {
      lines.push(`- ${key}: ${formatValue(value)}`);
    }
  }
  lines.push(
    "",
    "## Doctor checks",
    "",
    "| check | status | code |",
    "| --- | --- | --- |",
  );
  for (const c of bundle.checks) {
    lines.push(`| ${c.id} | ${c.status} | ${c.code ?? ""} |`);
  }
  lines.push("", "## Recent errors", "");
  if (bundle.recentErrors.length === 0) {
    lines.push("None recorded.");
  } else {
    lines.push(
      "| at | command | code | summary |",
      "| --- | --- | --- | --- |",
    );
    for (const e of bundle.recentErrors) {
      lines.push(
        `| ${e.at ?? "n/a"} | ${e.command ?? "n/a"} | ${e.code} | ${e.summary} |`,
      );
    }
  }
  return lines.join("\n") + "\n";
}

/** Write the bundle as JSON (`.json` output) or Markdown (anything else). */
export function writeSupportBundle(
  bundle: SupportBundle,
  output: string,
): void {
  assertAllowlisted(bundle);
  const body = output.toLowerCase().endsWith(".json")
    ? JSON.stringify(bundle, null, 2) + "\n"
    : renderSupportBundleMarkdown(bundle);
  writeFileSync(output, body, "utf8");
}
