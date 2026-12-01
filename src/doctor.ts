/**
 * Local-only health checks behind `memos doctor` and `memos support-bundle`.
 *
 * Nothing here touches the network: no fetch, no DNS, no child processes.
 * The store is opened read-only and is never created. Checks report numbers,
 * fixed status words, schema names, and MEMOS-E1xx codes. Memory content is
 * never read: the only row-level queries are COUNT(*) and GROUP BY on closed
 * enum columns, and each group key is mapped to a constant before use.
 */

import Database from "better-sqlite3";
import {
  closeSync,
  existsSync,
  openSync,
  readdirSync,
  readSync,
  statfsSync,
  statSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { PROVENANCE_TIER_ORDER } from "./provenance.js";
import { loadCipherDriver } from "./storage/sqlite.js";
import type { MemoryType } from "./types.js";

// ---------------------------------------------------------------------------
// Error codes
// ---------------------------------------------------------------------------

export type DiagnosticCode =
  | "MEMOS-E101"
  | "MEMOS-E102"
  | "MEMOS-E103"
  | "MEMOS-E104"
  | "MEMOS-E105"
  | "MEMOS-E106"
  | "MEMOS-E107"
  | "MEMOS-E108"
  | "MEMOS-E109"
  | "MEMOS-E110"
  | "MEMOS-E111"
  | "MEMOS-E112";

export interface DiagnosticCodeInfo {
  title: string;
  fix: string;
}

/** Catalogue of doctor codes; docs/troubleshooting.md has one section per code. */
export const DIAGNOSTIC_CODES: Readonly<
  Record<DiagnosticCode, DiagnosticCodeInfo>
> = {
  "MEMOS-E101": {
    title: "Memory store not found",
    fix: "Check --db, ~/.memos/config.json, and .memos.json point at the right file, or run `memos init` to create a store.",
  },
  "MEMOS-E102": {
    title: "Memory store cannot be opened",
    fix: "Check file permissions and that the path is a MemOS SQLite database. Close other tools holding an exclusive lock.",
  },
  "MEMOS-E103": {
    title: "Encrypted store: key missing or rejected",
    fix: "Provide the key with --key, MEMOS_KEY, or the variable named by .memos.json privacy.cipherKeyEnv. If the store is not encrypted, unset the key.",
  },
  "MEMOS-E104": {
    title: "SQLite integrity check failed",
    fix: "Stop every MemOS process, copy the store aside, then `memos restore <backup>`. Do not keep writing to a corrupt file.",
  },
  "MEMOS-E105": {
    title: "Store schema is behind this version",
    fix: "Back up the store, then run any memos command once (e.g. `memos stats`); migrations are additive and run on open.",
  },
  "MEMOS-E106": {
    title: "Write-ahead log is unusually large",
    fix: "A long-lived reader is blocking checkpoints. Restart MCP servers and dashboards that hold the store open.",
  },
  "MEMOS-E107": {
    title: "Low free disk space",
    fix: "Free space on the store's volume. SQLite needs headroom for the WAL, backups, and migrations.",
  },
  "MEMOS-E108": {
    title: "Unknown MEMOS_* environment variable",
    fix: "Check the name for typos. MemOS ignores variables it does not recognise.",
  },
  "MEMOS-E109": {
    title: "Invalid MemOS config file",
    fix: "Fix .memos.json or ~/.memos/config.json: each must be a JSON object using only documented keys.",
  },
  "MEMOS-E110": {
    title: "MCP handshake failed",
    fix: "Reinstall (`npm i -g @mem-os/sdk`) so the MCP server dependencies resolve, then retry `memos doctor`.",
  },
  "MEMOS-E111": {
    title: "Memories missing embeddings",
    fix: "Run `memos reindex-embeddings` to backfill vectors.",
  },
  "MEMOS-E112": {
    title: "Embeddings from mixed or stale models",
    fix: "Run `memos reindex-embeddings --purge-stale` after changing the embedding model.",
  },
};

const TROUBLESHOOTING_URL =
  "https://github.com/Markgatcha/memos/blob/main/docs/troubleshooting.md";

export function diagnosticDocsUrl(code: DiagnosticCode): string {
  return `${TROUBLESHOOTING_URL}#${code.toLowerCase()}`;
}

// ---------------------------------------------------------------------------
// Closed vocabularies
// ---------------------------------------------------------------------------

export type CheckStatus = "pass" | "warn" | "fail";

export const DOCTOR_CHECK_IDS = [
  "store",
  "schema",
  "integrity",
  "wal",
  "disk",
  "memories",
  "env",
  "config",
  "mcp",
] as const;
export type DoctorCheckId = (typeof DOCTOR_CHECK_IDS)[number];

export interface DoctorCheck {
  id: DoctorCheckId;
  status: CheckStatus;
  code?: DiagnosticCode;
  /** Human-readable, local-only. May contain the store path; never content. */
  summary: string;
}

export const MEMORY_TYPES = [
  "fact",
  "preference",
  "context",
  "relationship",
  "entity",
  "custom",
] as const satisfies readonly MemoryType[];

/** Every MEMOS_* variable read by the CLI, SDK, or Python server. */
export const KNOWN_ENV_VARS: ReadonlySet<string> = new Set([
  "MEMOS_API_KEY",
  "MEMOS_CONTEXTUAL",
  "MEMOS_CORS_ORIGINS",
  "MEMOS_CRASH_DIR",
  "MEMOS_DB_PATH",
  "MEMOS_DEBUG",
  "MEMOS_EMBEDDING_API_KEY",
  "MEMOS_EMBEDDING_BASE_URL",
  "MEMOS_EMBEDDING_BATCH_SIZE",
  "MEMOS_EMBEDDING_DIMENSIONS",
  "MEMOS_EMBEDDING_DOCUMENT_PREFIX",
  "MEMOS_EMBEDDING_MODEL",
  "MEMOS_EMBEDDING_PROVIDER",
  "MEMOS_EMBEDDING_QUERY_PREFIX",
  "MEMOS_HARNESS",
  "MEMOS_HARNESS_ENV",
  "MEMOS_HOME",
  "MEMOS_HOST",
  "MEMOS_INGEST_ROOT",
  "MEMOS_KEY",
  "MEMOS_LOG_LEVEL",
  "MEMOS_MCP_TOOLS",
  "MEMOS_NAMESPACE",
  "MEMOS_PORT",
  "MEMOS_PRESET_CONFIGS",
  "MEMOS_PRF",
  "MEMOS_RELEVANCE_GATE",
  "MEMOS_RERANK_CANDIDATES",
  "MEMOS_RERANK_DTYPE",
  "MEMOS_RERANK_LOCAL",
  "MEMOS_RERANK_MODEL",
  "MEMOS_RERANK_URL",
  "MEMOS_RUNTIME_DIR",
  "MEMOS_SEMANTIC_SCAN",
  "MEMOS_SESSION_ID",
  "MEMOS_SKIP_SESSION_HOOK",
  "MEMOS_STORAGE_PATH",
  "MEMOS_SYNC_KEY",
  "MEMOS_TRACE",
  "MEMOS_TRACE_MAX",
  "MEMOS_URL",
  "MEMOS_VISION",
  "MEMOS_VISION_CLIP",
]);

/** Top-level keys of `.memos.json` (see MemosProjectConfig). */
export const KNOWN_PROJECT_CONFIG_KEYS: ReadonlySet<string> = new Set([
  "scope",
  "consolidation",
  "embeddings",
  "vision",
  "privacy",
]);

/** Top-level keys of `~/.memos/config.json` (written by `memos init`). */
export const KNOWN_FILE_CONFIG_KEYS: ReadonlySet<string> = new Set([
  "version",
  "dbPath",
  "embeddings",
]);

/** Columns the current schema has on `nodes`; any missing one is a pending migration. */
const EXPECTED_NODE_COLUMNS = [
  "id",
  "content",
  "summary",
  "type",
  "metadata",
  "importance",
  "created_at",
  "updated_at",
  "access_count",
  "last_accessed",
  "expires_at",
  "tags",
  "namespace",
  "valid_from",
  "valid_to",
  "source",
  "trust_score",
  "pool",
  "provenance",
  "quarantined",
  "quarantined_at",
  "quarantine_reason",
  "harness",
] as const;

const WAL_WARN_BYTES = 64 * 1024 * 1024;
const FREE_WARN_BYTES = 256 * 1024 * 1024;
const DIR_WALK_MAX_ENTRIES = 10_000;
const DIR_WALK_MAX_DEPTH = 3;
const SQLITE_HEADER = "SQLite format 3\0";

// ---------------------------------------------------------------------------
// Facts
// ---------------------------------------------------------------------------

export interface StoreFacts {
  present: boolean;
  /** True when the file does not start with the plain SQLite header. */
  encrypted: boolean;
  dbBytes: number | null;
  walBytes: number | null;
  journalMode: string | null;
  userVersion: number | null;
  schemaColumnsPresent: number | null;
  schemaColumnsExpected: number;
  integrity: "ok" | "failed" | "skipped";
  memories: number | null;
  edges: number | null;
  quarantined: number | null;
  /** Provenance tier → count. Keys are PROVENANCE_TIER_ORDER members or "other". */
  byProvenance: Record<string, number>;
  /** Memory type → count. Keys are MEMORY_TYPES members or "other". */
  byType: Record<string, number>;
  storeDirBytes: number | null;
  freeBytes: number | null;
}

export interface ConfigFacts {
  /** Names (never values) of recognised MEMOS_* variables that are set. */
  knownEnvVars: string[];
  /** Names of unrecognised MEMOS_* variables. Printed locally only. */
  unknownEnvVars: string[];
  projectConfigKeys: string[];
  fileConfigKeys: string[];
}

export interface DoctorReport {
  dbPath: string;
  checks: DoctorCheck[];
  store: StoreFacts;
  config: ConfigFacts;
}

export interface DoctorOptions {
  dbPath: string;
  cipherKey?: string;
  env?: NodeJS.ProcessEnv;
  /** Parsed `.memos.json`, or null when absent. */
  projectConfig?: unknown;
  /** Set when `.memos.json` exists but failed to parse. */
  projectConfigError?: string | null;
  /** Parsed `~/.memos/config.json`, or null when absent. */
  fileConfig?: unknown;
  /** Custom env var name that holds the cipher key (privacy.cipherKeyEnv). */
  cipherKeyEnv?: string;
  /** Run the in-process MCP handshake. Default true. */
  mcp?: boolean;
  /** Run PRAGMA integrity_check. Default true. */
  integrity?: boolean;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export async function runDoctorChecks(
  options: DoctorOptions,
): Promise<DoctorReport> {
  const checks: DoctorCheck[] = [];
  const store = inspectStore(
    options.dbPath,
    options.cipherKey,
    options.integrity ?? true,
    checks,
  );
  const config = inspectConfig(options, checks);
  if (options.mcp ?? true) {
    const result = await mcpHandshake();
    checks.push(
      result.ok
        ? {
            id: "mcp",
            status: "pass",
            summary: `in-process handshake ok, ${result.tools} tool(s) listed`,
          }
        : {
            id: "mcp",
            status: "fail",
            code: "MEMOS-E110",
            summary: `in-process handshake failed: ${result.error}`,
          },
    );
  }
  return { dbPath: options.dbPath, checks, store, config };
}

export function doctorExitCode(checks: readonly DoctorCheck[]): 0 | 1 {
  return checks.some((c) => c.status === "fail") ? 1 : 0;
}

export function formatDoctorChecks(checks: readonly DoctorCheck[]): string[] {
  return checks.map(
    (c) =>
      `  ${c.status.toUpperCase().padEnd(4)}  ${c.id.padEnd(9)} ${c.summary}` +
      (c.code ? `  [${c.code}]` : ""),
  );
}

/** Fix lines for every non-passing check, deduplicated by code. */
export function formatDoctorFixes(checks: readonly DoctorCheck[]): string[] {
  const seen = new Set<DiagnosticCode>();
  const lines: string[] = [];
  for (const check of checks) {
    if (!check.code || seen.has(check.code)) continue;
    seen.add(check.code);
    const info = DIAGNOSTIC_CODES[check.code];
    lines.push(`  → ${check.code} ${info.title}: ${info.fix}`);
    lines.push(`    ${diagnosticDocsUrl(check.code)}`);
  }
  return lines;
}

export function formatBytes(bytes: number | null): string {
  if (bytes === null) return "unknown";
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return unit === 0 ? `${bytes} B` : `${value.toFixed(1)} ${units[unit]}`;
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

function fileSize(path: string): number | null {
  try {
    return statSync(path).size;
  } catch {
    return null;
  }
}

/** True for plain SQLite (or an empty file), false otherwise, null if unreadable. */
function hasSqliteHeader(path: string): boolean | null {
  let fd: number | undefined;
  try {
    fd = openSync(path, "r");
    const buf = Buffer.alloc(16);
    const read = readSync(fd, buf, 0, 16, 0);
    if (read === 0) return true;
    return read === 16 && buf.toString("latin1") === SQLITE_HEADER;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function dirUsage(dir: string): { bytes: number; truncated: boolean } | null {
  if (!existsSync(dir)) return null;
  let bytes = 0;
  let seen = 0;
  let truncated = false;
  const walk = (current: string, depth: number): void => {
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (++seen > DIR_WALK_MAX_ENTRIES) {
        truncated = true;
        return;
      }
      const path = join(current, entry.name);
      if (entry.isDirectory()) {
        if (depth < DIR_WALK_MAX_DEPTH) walk(path, depth + 1);
        else truncated = true;
      } else if (entry.isFile()) {
        bytes += fileSize(path) ?? 0;
      }
    }
  };
  walk(dir, 0);
  return { bytes, truncated };
}

function freeSpace(dir: string): number | null {
  try {
    const stats = statfsSync(dir);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return null;
  }
}

function openStoreReadOnly(
  path: string,
  cipherKey: string | undefined,
): Database.Database {
  if (!cipherKey) {
    return new Database(path, { readonly: true, fileMustExist: true });
  }
  const CipherDatabase = loadCipherDriver();
  const db = new CipherDatabase(path, {
    readonly: true,
    fileMustExist: true,
  }) as Database.Database;
  db.pragma(`key = '${cipherKey.replace(/'/g, "''")}'`);
  return db;
}

function errorCodeOf(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[A-Z0-9_]{1,40}$/.test(code)
    ? code
    : "unknown error";
}

function countOf(db: Database.Database, sql: string): number | null {
  try {
    const row = db.prepare(sql).get() as { n?: unknown } | undefined;
    return typeof row?.n === "number" ? row.n : null;
  } catch {
    return null;
  }
}

/** GROUP BY an enum column; keys outside `allowed` collapse to "other". */
function groupCounts(
  db: Database.Database,
  column: "provenance" | "type",
  allowed: readonly string[],
): Record<string, number> {
  const out: Record<string, number> = {};
  const rows = db
    .prepare(
      `SELECT ${column} AS k, COUNT(*) AS n FROM nodes GROUP BY ${column}`,
    )
    .all() as Array<{ k: unknown; n: number }>;
  for (const row of rows) {
    const key = allowed.find((a) => a === row.k) ?? "other";
    out[key] = (out[key] ?? 0) + row.n;
  }
  return out;
}

function formatGroups(groups: Record<string, number>): string {
  const entries = Object.entries(groups);
  return entries.length
    ? entries.map(([k, n]) => `${k} ${n}`).join(", ")
    : "none";
}

function inspectStore(
  dbPath: string,
  cipherKey: string | undefined,
  integrity: boolean,
  checks: DoctorCheck[],
): StoreFacts {
  const facts: StoreFacts = {
    present: false,
    encrypted: false,
    dbBytes: null,
    walBytes: null,
    journalMode: null,
    userVersion: null,
    schemaColumnsPresent: null,
    schemaColumnsExpected: EXPECTED_NODE_COLUMNS.length,
    integrity: "skipped",
    memories: null,
    edges: null,
    quarantined: null,
    byProvenance: {},
    byType: {},
    storeDirBytes: null,
    freeBytes: null,
  };
  const dir = dirname(dbPath);
  const usage = dirUsage(dir);
  facts.storeDirBytes = usage?.bytes ?? null;
  facts.freeBytes = usage ? freeSpace(dir) : null;

  inspectDatabase(dbPath, cipherKey, integrity, facts, checks);

  const free = facts.freeBytes;
  const usageText = usage
    ? `store dir ${formatBytes(usage.bytes)}${usage.truncated ? "+" : ""}`
    : "store dir missing";
  checks.push(
    free !== null && free < FREE_WARN_BYTES
      ? {
          id: "disk",
          status: "warn",
          code: "MEMOS-E107",
          summary: `${usageText}; only ${formatBytes(free)} free`,
        }
      : {
          id: "disk",
          status: "pass",
          summary: `${usageText}; ${free === null ? "free space unknown" : `${formatBytes(free)} free`}`,
        },
  );
  return facts;
}

function inspectDatabase(
  dbPath: string,
  cipherKey: string | undefined,
  integrity: boolean,
  facts: StoreFacts,
  checks: DoctorCheck[],
): void {
  if (dbPath === ":memory:" || !existsSync(dbPath)) {
    checks.push({
      id: "store",
      status: "fail",
      code: "MEMOS-E101",
      summary: `no store at ${dbPath}`,
    });
    return;
  }
  facts.present = true;
  facts.dbBytes = fileSize(dbPath);
  facts.walBytes = fileSize(`${dbPath}-wal`) ?? 0;
  const header = hasSqliteHeader(dbPath);
  facts.encrypted = header === false;

  let db: Database.Database | null = null;
  try {
    db = openStoreReadOnly(dbPath, cipherKey);
    db.prepare("SELECT count(*) FROM sqlite_master").get();
  } catch (err) {
    db?.close();
    const code = errorCodeOf(err);
    if (!cipherKey && facts.encrypted) {
      checks.push({
        id: "store",
        status: "fail",
        code: "MEMOS-E103",
        summary: `${dbPath} is not plain SQLite: encrypted with no key provided, or not a MemOS store`,
      });
    } else if (cipherKey && code === "SQLITE_NOTADB") {
      checks.push({
        id: "store",
        status: "fail",
        code: "MEMOS-E103",
        summary: `encryption key rejected for ${dbPath}`,
      });
    } else {
      checks.push({
        id: "store",
        status: "fail",
        code: "MEMOS-E102",
        summary: `cannot open ${dbPath} (${code})`,
      });
    }
    return;
  }

  try {
    checks.push({
      id: "store",
      status: "pass",
      summary:
        `${dbPath} (${formatBytes(facts.dbBytes)}` +
        `${facts.encrypted ? ", encrypted" : ""})`,
    });

    facts.journalMode = String(db.pragma("journal_mode", { simple: true }));
    facts.userVersion = Number(db.pragma("user_version", { simple: true }));
    const columns = new Set(
      (
        db.prepare("PRAGMA table_info(nodes)").all() as Array<{ name: string }>
      ).map((c) => c.name),
    );
    const missing = EXPECTED_NODE_COLUMNS.filter((c) => !columns.has(c));
    facts.schemaColumnsPresent = EXPECTED_NODE_COLUMNS.length - missing.length;
    const columnsText = `${facts.schemaColumnsPresent}/${EXPECTED_NODE_COLUMNS.length} expected columns`;
    if (columns.size === 0) {
      checks.push({
        id: "schema",
        status: "warn",
        code: "MEMOS-E105",
        summary: "no MemOS tables yet (store never initialised)",
      });
    } else if (missing.length > 0) {
      checks.push({
        id: "schema",
        status: "warn",
        code: "MEMOS-E105",
        summary: `user_version ${facts.userVersion}, ${columnsText}; pending: ${missing.join(", ")}`,
      });
    } else {
      checks.push({
        id: "schema",
        status: "pass",
        summary: `user_version ${facts.userVersion}, ${columnsText}`,
      });
    }

    if (integrity) {
      const rows = db.prepare("PRAGMA integrity_check(20)").all() as Array<
        Record<string, unknown>
      >;
      const ok = rows.length === 1 && Object.values(rows[0] ?? {})[0] === "ok";
      facts.integrity = ok ? "ok" : "failed";
      checks.push(
        ok
          ? {
              id: "integrity",
              status: "pass",
              summary: "PRAGMA integrity_check ok",
            }
          : {
              id: "integrity",
              status: "fail",
              code: "MEMOS-E104",
              summary: `PRAGMA integrity_check reported ${rows.length} problem(s)`,
            },
      );
    }

    const wal = facts.walBytes ?? 0;
    const walText = `journal_mode ${facts.journalMode}, WAL ${formatBytes(wal)}`;
    checks.push(
      wal > WAL_WARN_BYTES
        ? {
            id: "wal",
            status: "warn",
            code: "MEMOS-E106",
            summary: `${walText} (checkpoints may be stalled)`,
          }
        : { id: "wal", status: "pass", summary: walText },
    );

    if (columns.size > 0) {
      facts.memories = countOf(db, "SELECT COUNT(*) AS n FROM nodes");
      facts.edges = countOf(db, "SELECT COUNT(*) AS n FROM edges");
      if (columns.has("quarantined")) {
        facts.quarantined = countOf(
          db,
          "SELECT COUNT(*) AS n FROM nodes WHERE quarantined = 1",
        );
      }
      if (columns.has("provenance")) {
        facts.byProvenance = groupCounts(
          db,
          "provenance",
          PROVENANCE_TIER_ORDER,
        );
      }
      facts.byType = groupCounts(db, "type", MEMORY_TYPES);
      checks.push({
        id: "memories",
        status: "pass",
        summary:
          `${facts.memories ?? 0} memories, ${facts.edges ?? 0} edges, ` +
          `${facts.quarantined ?? 0} quarantined · provenance: ${formatGroups(facts.byProvenance)}` +
          ` · type: ${formatGroups(facts.byType)}`,
      });
    }
  } catch (err) {
    const code = errorCodeOf(err);
    checks.push(
      code.startsWith("SQLITE_CORRUPT") || code === "SQLITE_NOTADB"
        ? {
            id: "integrity",
            status: "fail",
            code: "MEMOS-E104",
            summary: `store read failed (${code})`,
          }
        : {
            id: "store",
            status: "fail",
            code: "MEMOS-E102",
            summary: `store read failed (${code})`,
          },
    );
  } finally {
    db.close();
  }
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

function topLevelKeys(value: unknown): string[] {
  return value && typeof value === "object" && !Array.isArray(value)
    ? Object.keys(value)
    : [];
}

function inspectConfig(
  options: DoctorOptions,
  checks: DoctorCheck[],
): ConfigFacts {
  const env = options.env ?? process.env;
  const names = Object.keys(env)
    .filter((name) => name.startsWith("MEMOS_") && env[name] !== undefined)
    .sort();
  const isKnown = (name: string): boolean =>
    KNOWN_ENV_VARS.has(name) || name === options.cipherKeyEnv;
  const knownEnvVars = names.filter(isKnown);
  const unknownEnvVars = names.filter((name) => !isKnown(name));
  checks.push(
    unknownEnvVars.length > 0
      ? {
          id: "env",
          status: "warn",
          code: "MEMOS-E108",
          summary: `unrecognised: ${unknownEnvVars.join(", ")}`,
        }
      : {
          id: "env",
          status: "pass",
          summary: `${knownEnvVars.length} MEMOS_* variable(s) set, all recognised`,
        },
  );

  const projectKeys = topLevelKeys(options.projectConfig);
  const fileKeys = topLevelKeys(options.fileConfig);
  const unknownProject = projectKeys.filter(
    (k) => !KNOWN_PROJECT_CONFIG_KEYS.has(k),
  );
  const unknownFile = fileKeys.filter((k) => !KNOWN_FILE_CONFIG_KEYS.has(k));
  if (options.projectConfigError) {
    checks.push({
      id: "config",
      status: "fail",
      code: "MEMOS-E109",
      summary: options.projectConfigError,
    });
  } else if (unknownProject.length > 0 || unknownFile.length > 0) {
    const parts = [
      unknownProject.length ? `.memos.json: ${unknownProject.join(", ")}` : "",
      unknownFile.length
        ? `~/.memos/config.json: ${unknownFile.join(", ")}`
        : "",
    ].filter(Boolean);
    checks.push({
      id: "config",
      status: "warn",
      code: "MEMOS-E109",
      summary: `unknown keys (ignored) in ${parts.join("; ")}`,
    });
  } else {
    const describe = (value: unknown, keys: string[]): string =>
      value ? `${keys.length} key(s) ok` : "none";
    checks.push({
      id: "config",
      status: "pass",
      summary:
        `.memos.json ${describe(options.projectConfig, projectKeys)}; ` +
        `~/.memos/config.json ${describe(options.fileConfig, fileKeys)}`,
    });
  }

  return {
    knownEnvVars,
    unknownEnvVars,
    projectConfigKeys: projectKeys.filter((k) =>
      KNOWN_PROJECT_CONFIG_KEYS.has(k),
    ),
    fileConfigKeys: fileKeys.filter((k) => KNOWN_FILE_CONFIG_KEYS.has(k)),
  };
}

// ---------------------------------------------------------------------------
// MCP
// ---------------------------------------------------------------------------

const MCP_PROTOCOL_VERSION = "2026-07-28";

/**
 * Speak MCP to a throwaway in-memory server: `tools/list` over a linked
 * in-memory transport against an empty `:memory:` store with embeddings off.
 * No sockets, no child process, and the user's store is never touched.
 */
export async function mcpHandshake(
  timeoutMs = 5_000,
): Promise<{ ok: true; tools: number } | { ok: false; error: string }> {
  let cleanup: (() => Promise<void>) | undefined;
  try {
    const [
      { InMemoryTransport },
      { serveStdio },
      { MemOS },
      { createMcpServer },
    ] = await Promise.all([
      import("@modelcontextprotocol/server"),
      import("@modelcontextprotocol/server/stdio"),
      import("./memory.js"),
      import("./mcp.js"),
    ]);
    const memos = new MemOS({
      dbPath: ":memory:",
      embeddings: { enabled: false },
    });
    await memos.init();
    const [client, server] = InMemoryTransport.createLinkedPair();
    const handle = serveStdio(() => createMcpServer(memos), {
      transport: server,
    });
    cleanup = async () => {
      await handle.close();
      await memos.close();
    };
    const response = await new Promise<{ result?: { tools?: unknown[] } }>(
      (resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`no tools/list reply within ${timeoutMs}ms`)),
          timeoutMs,
        );
        client.onmessage = (message: unknown) => {
          const msg = message as {
            id?: number;
            result?: { tools?: unknown[] };
          };
          if (msg.id !== 1) return;
          clearTimeout(timer);
          resolve(msg);
        };
        void client.send({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/list",
          params: {
            _meta: {
              "io.modelcontextprotocol/protocolVersion": MCP_PROTOCOL_VERSION,
              "io.modelcontextprotocol/clientCapabilities": {},
              "io.modelcontextprotocol/clientInfo": {
                name: "memos-doctor",
                version: "1.0.0",
              },
            },
          },
        });
      },
    );
    const tools = response.result?.tools;
    if (!Array.isArray(tools) || tools.length === 0) {
      return { ok: false, error: "tools/list returned no tools" };
    }
    return { ok: true, tools: tools.length };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    await cleanup?.().catch(() => undefined);
  }
}
