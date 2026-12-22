#!/usr/bin/env node

/**
 * MemOS CLI — command-line interface for the MemOS memory layer.
 *
 * Usage:
 *   memos store "User prefers dark mode" --type preference
 *   memos search "dark mode"
 *   memos history <id>
 *   memos retrieve <id>
 *   memos forget <id>
 *   memos revert --last | --id <id> | --about <topic> | "<revert request>" [--dry-run]
 *   memos summarize
 *   memos graph [--mermaid]
 *   memos browse
 *   memos link <src> <dst>
 *   memos count
 *   memos tag <id> <tag1> [tag2...]
 *   memos untag <id> <tag1> [tag2...]
 *   memos list --tag <tag>
 *   memos export [--format json|markdown|obsidian] [--output <dir>] [--tag <tag>]
 *   memos backup [--output <path>]
 *   memos restore <path>
 *   memos mcp
 *
 * @module @memos/cli
 */

import { MemOS } from "./memory.js";
import { FIDELITY_LEVELS, type FidelityRecallOptions } from "./fidelity.js";
import { ingestPath, watchPath } from "./ingest.js";
import { graphToMermaid } from "./graph-mermaid.js";
import { parseScopeArg } from "./scope.js";
import { MemorySkippedError } from "./memory.js";
import { isProvenanceTier } from "./provenance.js";
import { parseRevertCliArgs } from "./revert.js";
import { FILE_IMPORT_SOURCES, isFileImportSource } from "./external-import.js";
import { listReminders, splitRemindText } from "./event-memory.js";
import { parseTemporal } from "./temporal.js";
import { cipherKeyEnvName, loadProjectConfig } from "./project-config.js";
import { restoreStore, snapshotStore } from "./backup.js";
import type { MemoryPool } from "./types.js";
import type { CreateMemoryInput, ExportFormat } from "./types.js";
import type { ImageKind } from "./types.js";
import type { StorageAdapter } from "./types.js";
import type { ConsolidateResult } from "./types.js";
import type { ChildProcess } from "node:child_process";
import type { SQLiteStorage } from "./storage/sqlite.js";
import { defaultDbPath } from "./storage/sqlite.js";
import {
  doctorExitCode,
  formatDoctorChecks,
  formatDoctorFixes,
  runDoctorChecks,
  type DoctorReport,
} from "./doctor.js";
import {
  buildSupportBundle,
  readRecentErrors,
  renderFieldInventory,
  writeSupportBundle,
} from "./support-bundle.js";
import { getSdkVersion } from "./version.js";
import { renderAuditMarkdown } from "./compliance.js";
import {
  asMemOSError,
  errorPayload,
  explainErrorCode,
  formatErrorCard,
  formatErrorExplainer,
  listErrorExplainers,
  writeCrashReport,
} from "./errors.js";
import {
  buildSelfEvalCases,
  runRetrievalEval,
  type RetrievalEvalCase,
} from "./eval.js";
import { CLI_COMMANDS, suggestCommand, getCommandHelp } from "./cli-help.js";
import { getCompletionScript, COMPLETION_SHELLS } from "./cli-completion.js";
import { formatExplainRecall, formatReplayRecall } from "./flight-recorder.js";
import { formatRecallReceipt } from "./recall-budget.js";
import { formatQueryPlan } from "./query-planner.js";
import { formatDriftReport } from "./drift.js";
import { formatAnswerAudit } from "./answer-audit.js";
import type {
  EmbeddingConfig,
  EmbeddingProviderKind,
  ReplayConfigOverride,
} from "./types.js";
import { resolve, dirname, join } from "path";
import * as os from "os";
import {
  existsSync,
  mkdirSync,
  statSync,
  writeFileSync,
  readFileSync,
} from "fs";
import * as readline from "node:readline";
import { parseArgs } from "node:util";

const args = process.argv.slice(2);
const command = args[0];

/**
 * Filter out flags and their values from an argument list.
 * Flags that take a value: --db, --type, --ttl, --limit, --format, --output,
 * --id, --about, --reason, --actor, --namespace
 * Boolean flags: --json
 */
/**
 * Human-readable merge + supersede-confirm section of the consolidate
 * report: counts first, then each action with the id that
 * `memos consolidate --undo` takes.
 */
/** Every undoable action id in a consolidation result, merges first. */
function consolidationUndoIds(result: ConsolidateResult): string[] {
  return [
    ...result.merges.map((m) => m.actionId),
    ...result.supersessions.map((s) => s.actionId),
  ].filter((id): id is string => typeof id === "string");
}

function formatConsolidationPlan(result: ConsolidateResult): string {
  const short = (id: string) => id.slice(0, 8);
  const folded = result.merges.reduce((n, m) => n + m.removed.length, 0);
  const lines = [
    `  merged:   ${result.merges.length} cluster(s), ${folded} memory(ies) folded (kept as history)` +
      (result.mergeTruncated ? " — pair cap reached, rerun to continue" : ""),
  ];
  for (const m of result.merges) {
    lines.push(
      `    - ${short(m.kept)} <- ${m.removed.map(short).join(", ")} [${m.match ?? "embedding"} ${m.similarity.toFixed(3)}]` +
        (m.actionId ? ` undo: ${m.actionId}` : ""),
    );
  }
  lines.push(
    `  superseded: ${result.supersessions.length} confirmed replacement(s), ${result.contradictionsLeft.length} contradiction(s) left unresolved`,
  );
  for (const s of result.supersessions) {
    lines.push(
      `    - ${short(s.supersededId)} -> ${short(s.replacementId)} [${s.rule}]` +
        (s.actionId ? ` undo: ${s.actionId}` : ""),
    );
  }
  if (result.contradictionsLeft.length > 0) {
    const byReason = new Map<string, number>();
    for (const p of result.contradictionsLeft) {
      byReason.set(p.reason, (byReason.get(p.reason) ?? 0) + 1);
    }
    lines.push(
      `    left: ${[...byReason].map(([r, n]) => `${r} ${n}`).join(" · ")}`,
    );
  }
  if (result.recoveredMerges.length > 0) {
    lines.push(
      `  recovered: ${result.recoveredMerges.length} interrupted merge(s) ${result.dryRun ? "would be " : ""}rolled back (${result.recoveredMerges.join(", ")})`,
    );
  }
  if (result.heldForReview.length > 0) {
    lines.push(
      `  held for review: ${result.heldForReview.length} memory(ies) released from quarantine would merge — not folded automatically`,
    );
    for (const h of result.heldForReview) {
      lines.push(
        `    - ${short(h.id)}${h.wouldMergeWith ? ` ~ ${short(h.wouldMergeWith)}` : ""} (${h.reason})`,
      );
    }
  }
  return lines.join("\n");
}

function nonFlagArgs(args: string[], startIndex: number): string[] {
  const flagsWithValue = new Set([
    "--db",
    "--type",
    "--ttl",
    "--limit",
    "--format",
    "--output",
    "--id",
    "--about",
    "--reason",
    "--actor",
    "--namespace",
    "--config",
    "--session",
  ]);
  const result: string[] = [];
  let skipNext = false;
  for (let i = startIndex; i < args.length; i++) {
    if (skipNext) {
      skipNext = false;
      continue;
    }
    if (args[i] === "--json") continue;
    if (flagsWithValue.has(args[i])) {
      skipNext = true;
      continue;
    }
    if (args[i].startsWith("--")) continue;
    result.push(args[i]);
  }
  return result;
}

/**
 * Build an `EmbeddingConfig` from MEMOS_EMBEDDING_* environment variables.
 * Returns null when MEMOS_EMBEDDING_PROVIDER is unset so callers fall
 * through to the config file / SDK default.
 */
function cliEmbeddingsConfig(project?: {
  provider?: string;
  model?: string;
  baseUrl?: string;
  dimensions?: number;
}): EmbeddingConfig | null {
  const provider = process.env.MEMOS_EMBEDDING_PROVIDER ?? project?.provider;
  if (!provider) return null;
  const dimensionsRaw = process.env.MEMOS_EMBEDDING_DIMENSIONS;
  return {
    provider: provider as EmbeddingProviderKind,
    model: process.env.MEMOS_EMBEDDING_MODEL ?? project?.model,
    baseUrl: process.env.MEMOS_EMBEDDING_BASE_URL ?? project?.baseUrl,
    apiKey: process.env.MEMOS_EMBEDDING_API_KEY,
    dimensions: dimensionsRaw
      ? parseInt(dimensionsRaw, 10)
      : project?.dimensions,
    queryPrefix: process.env.MEMOS_EMBEDDING_QUERY_PREFIX,
    documentPrefix: process.env.MEMOS_EMBEDDING_DOCUMENT_PREFIX,
  };
}

// ---------------------------------------------------------------------------
// ~/.memos/config.json — written by `memos init`, read by every command.
// ---------------------------------------------------------------------------

/** Shape of the JSON written by `memos init` to ~/.memos/config.json. */
interface MemosFileConfig {
  version: 1;
  dbPath?: string;
  embeddings?: {
    enabled?: boolean;
    provider?: EmbeddingProviderKind;
    model?: string;
    baseUrl?: string;
    dimensions?: number;
    queryPrefix?: string;
    documentPrefix?: string;
  };
}

function configFilePath(): string {
  return join(os.homedir(), ".memos", "config.json");
}

/** Read ~/.memos/config.json. Returns null when the file is missing or invalid. */
function loadFileConfig(): MemosFileConfig | null {
  try {
    const raw = readFileSync(configFilePath(), "utf-8");
    const parsed = JSON.parse(raw) as MemosFileConfig;
    if (typeof parsed !== "object" || parsed === null) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Persist the config file, creating ~/.memos when needed. */
function saveFileConfig(config: MemosFileConfig): void {
  mkdirSync(dirname(configFilePath()), { recursive: true });
  writeFileSync(configFilePath(), JSON.stringify(config, null, 2) + "\n");
}

/** Prompt the user with a yes/no question. Resolves true only for y/yes. */
function askYesNo(question: string): Promise<boolean> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    rl.question(question, (answer) => {
      rl.close();
      resolve(/^y(es)?$/i.test(answer.trim()));
    });
  });
}

/**
 * Beta auto-prompt: if the beta channel is on and we haven't checked in a
 * while, look for a newer fully-successful main commit and print a notice
 * to stderr. Fail-open and cached — a network failure never breaks the
 * command being run, and stdout stays clean for scripts/JSON.
 */
async function maybeBetaUpdateNotice(): Promise<void> {
  const {
    readBetaState,
    writeBetaState,
    findLatestGreenCommit,
    resolveInstalledRef,
    UPDATE_CHECK_INTERVAL_MS,
  } = await import("./updater.js");
  const cfgPath = configFilePath();
  const state = readBetaState(cfgPath);
  if (!state.beta) return;
  const now = Date.now();
  if (
    state.lastUpdateCheck &&
    now - state.lastUpdateCheck < UPDATE_CHECK_INTERVAL_MS
  ) {
    return;
  }
  // Only the newest commit here — this is a cheap background nudge, not the
  // full walk-back that `memos update` does.
  const green = await findLatestGreenCommit({ maxCommits: 1 });
  writeBetaState(cfgPath, { lastUpdateCheck: now });
  if (!green) return;
  const installed = resolveInstalledRef();
  if (installed === green.sha) return;
  const firstLine = green.message.split("\n")[0];
  console.error(
    `\n[memos] Beta update available: ${green.sha.slice(0, 7)} — ${firstLine}\n` +
      `[memos] Run \`memos update\` to install it.\n`,
  );
}

/**
 * Embedding config for the CLI: MEMOS_EMBEDDING_* wins, then the project
 * `.memos.json`, then `~/.memos/config.json`, then nothing (SDK default —
 * embeddings on, Model2Vec provider).
 */
function resolveCliEmbeddingsConfig(project?: {
  provider?: string;
  model?: string;
  baseUrl?: string;
  dimensions?: number;
}): EmbeddingConfig | null {
  const fromEnv = cliEmbeddingsConfig(project);
  if (fromEnv) return fromEnv;
  const file = loadFileConfig();
  const e = file?.embeddings;
  if (!e || Object.keys(e).length === 0) return null;
  return {
    ...(e.enabled !== undefined ? { enabled: e.enabled } : {}),
    ...(e.provider ? { provider: e.provider } : {}),
    ...(e.model ? { model: e.model } : {}),
    ...(e.baseUrl ? { baseUrl: e.baseUrl } : {}),
    ...(e.dimensions ? { dimensions: e.dimensions } : {}),
    ...(e.queryPrefix ? { queryPrefix: e.queryPrefix } : {}),
    ...(e.documentPrefix ? { documentPrefix: e.documentPrefix } : {}),
  };
}

/** Database path: --db wins, then the config file, then the SDK default. */
function resolveDbPath(cliDbPath: string | undefined): string | undefined {
  if (cliDbPath) return cliDbPath;
  return loadFileConfig()?.dbPath;
}

// ---------------------------------------------------------------------------
// `memos init` — interactive onboarding wizard.
// ---------------------------------------------------------------------------

type InitProviderChoice =
  "model2vec" | "fastembed" | "openai-compatible" | "ollama" | "off";

/** Prompt for a line of input; returns the default when the user hits enter. */
async function promptText(
  rl: { question: (q: string) => Promise<string> },
  label: string,
  defaultValue: string,
): Promise<string> {
  const answer = (await rl.question(`${label} [${defaultValue}]: `)).trim();
  return answer === "" ? defaultValue : answer;
}

/** Numbered-choice prompt. Returns the chosen key, or the default on empty. */
async function promptChoice<T extends string>(
  rl: { question: (q: string) => Promise<string> },
  label: string,
  options: Array<{ key: T; label: string; hint?: string }>,
  defaultKey: T,
): Promise<T> {
  console.log(label);
  options.forEach((o, i) => {
    const marker = o.key === defaultKey ? " (default)" : "";
    console.log(
      `  ${i + 1}) ${o.label}${o.hint ? ` — ${o.hint}` : ""}${marker}`,
    );
  });
  for (;;) {
    const answer = (
      await rl.question(
        `Choice [${options.findIndex((o) => o.key === defaultKey) + 1}]: `,
      )
    ).trim();
    if (answer === "") return defaultKey;
    const n = parseInt(answer, 10);
    if (!Number.isNaN(n) && n >= 1 && n <= options.length) {
      return options[n - 1].key;
    }
    console.log(
      `Enter a number 1–${options.length}, or press enter for the default.`,
    );
  }
}

/**
 * Prompt for a passphrase with hidden (non-echoed) input.
 * Used for the sync key when no --passphrase/--passphrase-file/MEMOS_SYNC_KEY is set.
 */
async function promptHidden(label: string): Promise<string> {
  const readline = await import("node:readline");
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: true,
  });
  // Mute echo while the user types the passphrase.
  const rlAny = rl as unknown as {
    _writeToOutput: (...args: unknown[]) => void;
    question: (q: string, cb: (a: string) => void) => void;
  };
  const originalWrite = rlAny._writeToOutput.bind(rl);
  process.stdout.write(label);
  rlAny._writeToOutput = () => {};
  return new Promise((resolve) => {
    rlAny.question("", (answer: string) => {
      rlAny._writeToOutput = originalWrite;
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
  });
}

/**
 * Resolve the sync key, prompting interactively (hidden input) when no
 * key was provided via --passphrase, --passphrase-file, or MEMOS_SYNC_KEY and stdin
 * is a TTY. Non-TTY (piped/CI) keeps the hard error — scripts must
 * pass the key explicitly.
 */
async function resolveSyncKeyInteractive(opts: {
  passphrase?: string;
  passphraseFile?: string;
}): Promise<Buffer | string> {
  const { resolveSyncKey } = await import("./sync.js");
  try {
    return resolveSyncKey(opts);
  } catch (err) {
    if (!process.stdin.isTTY) throw err;
    const passphrase = await promptHidden("Sync passphrase: ");
    if (!passphrase) throw err;
    return passphrase;
  }
}

/**
 * `memos init` — walk the user through database path + embedding provider,
 * smoke-test the setup (store → semantic search → forget a probe memory),
 * and save ~/.memos/config.json. `memos init --yes` accepts all defaults
 * without prompting (for scripts); a non-TTY stdin (piped/CI) is also
 * treated as non-interactive automatically.
 */
async function runInitWizard(cliArgs: string[]): Promise<void> {
  // --yes/-y forces non-interactive; so does a non-TTY stdin (piped/CI),
  // so scripts never hang on a readline prompt they can't answer.
  const nonInteractive =
    cliArgs.includes("--yes") ||
    cliArgs.includes("-y") ||
    process.stdin.isTTY === false;
  const { createInterface } = await import("node:readline/promises");
  const rl = nonInteractive
    ? null
    : createInterface({ input: process.stdin, output: process.stdout });

  try {
    const existing = loadFileConfig();
    if (existing && !nonInteractive) {
      console.log(`Existing config found at ${configFilePath()}.`);
      const again = await promptChoice(
        rl!,
        "Re-run the wizard and overwrite it?",
        [
          { key: "yes", label: "Yes, overwrite" },
          { key: "no", label: "No, keep existing" },
        ],
        "no",
      );
      if (again === "no") {
        console.log("Keeping existing config. Nothing changed.");
        return;
      }
    }

    const defaultDb = join(os.homedir(), ".memos", "memos.db");
    const dbPath = nonInteractive
      ? (existing?.dbPath ?? defaultDb)
      : await promptText(rl!, "Database path", existing?.dbPath ?? defaultDb);

    const providerChoice: InitProviderChoice = nonInteractive
      ? ((existing?.embeddings?.provider as InitProviderChoice) ?? "model2vec")
      : await promptChoice<InitProviderChoice>(
          rl!,
          "Embedding provider (semantic search):",
          [
            {
              key: "model2vec",
              label: "Local (Model2Vec, recommended)",
              hint: "zero native deps, no model download; 256-d static embeddings",
            },
            {
              key: "fastembed",
              label: "Local (FastEmbed / ONNX)",
              hint: "higher accuracy; needs `npm i @huggingface/transformers` and a native ONNX runtime",
            },
            {
              key: "openai-compatible",
              label: "OpenAI-compatible server",
              hint: "e.g. scripts/embed-server.py on a GPU box",
            },
            {
              key: "ollama",
              label: "Ollama",
              hint: "higher accuracy; local models via Ollama (recommended: nomic-embed-text)",
            },
            {
              key: "off",
              label: "Off",
              hint: "keyword-only search, no embeddings",
            },
          ],
          "model2vec",
        );

    const embeddings: NonNullable<MemosFileConfig["embeddings"]> = {};
    if (providerChoice === "off") {
      embeddings.enabled = false;
    } else {
      embeddings.enabled = true;
      embeddings.provider = providerChoice;
      if (providerChoice === "openai-compatible") {
        embeddings.baseUrl = nonInteractive
          ? (existing?.embeddings?.baseUrl ?? "http://localhost:8000")
          : await promptText(
              rl!,
              "Embedding server base URL",
              existing?.embeddings?.baseUrl ?? "http://localhost:8000",
            );
        embeddings.model = nonInteractive
          ? (existing?.embeddings?.model ?? "BAAI/bge-small-en-v1.5")
          : await promptText(
              rl!,
              "Embedding model",
              existing?.embeddings?.model ?? "BAAI/bge-small-en-v1.5",
            );
        const dimsDefault = String(existing?.embeddings?.dimensions ?? 384);
        const dimsAnswer = nonInteractive
          ? dimsDefault
          : await promptText(rl!, "Embedding dimensions", dimsDefault);
        const dims = parseInt(dimsAnswer, 10);
        if (!Number.isNaN(dims) && dims > 0) embeddings.dimensions = dims;
        console.log(
          "Note: if the server needs an API key, set MEMOS_EMBEDDING_API_KEY — keys are never written to the config file.",
        );
      } else if (providerChoice === "ollama") {
        embeddings.baseUrl = nonInteractive
          ? (existing?.embeddings?.baseUrl ?? "http://localhost:11434")
          : await promptText(
              rl!,
              "Ollama base URL",
              existing?.embeddings?.baseUrl ?? "http://localhost:11434",
            );
        embeddings.model = nonInteractive
          ? (existing?.embeddings?.model ?? "nomic-embed-text")
          : await promptText(
              rl!,
              "Ollama embedding model",
              existing?.embeddings?.model ?? "nomic-embed-text",
            );
      } else if (providerChoice === "model2vec") {
        console.log(
          "Note: Model2Vec ships with MemOS (pure JavaScript, no native addons). " +
            "It is real semantic search; for higher accuracy choose Ollama with nomic-embed-text.",
        );
      } else {
        console.log(
          "Note: FastEmbed needs `npm i @huggingface/transformers` plus a compatible " +
            "native ONNX runtime. If it cannot load, MemOS reports DEGRADED rather than crashing.",
        );
      }
    }

    // Smoke test: open the store with this exact config, round-trip a probe.
    console.log("\nSmoke-testing the setup…");
    const memos = new MemOS({
      dbPath,
      ...(Object.keys(embeddings).length > 0 ? { embeddings } : {}),
    });
    try {
      await memos.init();
      const probe = `memos init smoke test ${Date.now()}`;
      const { node } = await memos.store(probe);
      const embeddingHealth = memos.getEmbeddingHealth();
      console.log(
        `  semantic search: ${embeddingHealth.status.toUpperCase()} — ${embeddingHealth.message}`,
      );
      if (embeddingHealth.fix) {
        console.log(`  fix: ${embeddingHealth.fix}`);
      }
      const hits = await memos.search({
        query: "memos init smoke test",
        limit: 3,
      });
      const found = hits.some((h) => h.node.id === node.id);
      console.log(
        `  store → search round-trip: ${found ? "ok" : "PROBE NOT FOUND"}`,
      );
      await memos.forget(node.id);
      if (!found) {
        console.error("Smoke test failed: probe memory was not retrievable.");
        process.exit(1);
      }
      console.log("  probe memory cleaned up.");
    } finally {
      await memos.close();
    }

    const config: MemosFileConfig = { version: 1, dbPath };
    if (Object.keys(embeddings).length > 0) config.embeddings = embeddings;
    saveFileConfig(config);
    console.log(`\nSaved ${configFilePath()}.`);
    console.log(
      "Every memos command (including `memos mcp`) now uses these settings.",
    );
    console.log(
      "Precedence: --db and MEMOS_EMBEDDING_* env vars still override the file.",
    );
  } finally {
    rl?.close();
  }
}

// ---------------------------------------------------------------------------
// `memos connect` — register the MemOS MCP server with agentic harnesses.
// ---------------------------------------------------------------------------

interface ConnectTarget {
  /** Human-readable setup instructions (always printed). */
  instructions: string;
  /** Config file to write with --write, when applicable. */
  configPath?: string;
  /** File contents for --write. */
  fileContents?: string;
}

const MCP_COMMAND = ["npx", "-y", "@mem-os/sdk", "mcp"];

function mcpServerEntry(dbPath?: string): Record<string, unknown> {
  const env: Record<string, string> = {};
  if (dbPath) env.MEMOS_DB_PATH = dbPath;
  if (process.env.MEMOS_EMBEDDING_PROVIDER)
    env.MEMOS_EMBEDDING_PROVIDER = process.env.MEMOS_EMBEDDING_PROVIDER;
  if (process.env.MEMOS_EMBEDDING_MODEL)
    env.MEMOS_EMBEDDING_MODEL = process.env.MEMOS_EMBEDDING_MODEL;
  if (process.env.MEMOS_EMBEDDING_BASE_URL)
    env.MEMOS_EMBEDDING_BASE_URL = process.env.MEMOS_EMBEDDING_BASE_URL;
  if (process.env.MEMOS_EMBEDDING_DIMENSIONS)
    env.MEMOS_EMBEDDING_DIMENSIONS = process.env.MEMOS_EMBEDDING_DIMENSIONS;
  if (process.env.MEMOS_EMBEDDING_QUERY_PREFIX)
    env.MEMOS_EMBEDDING_QUERY_PREFIX = process.env.MEMOS_EMBEDDING_QUERY_PREFIX;
  if (process.env.MEMOS_EMBEDDING_DOCUMENT_PREFIX)
    env.MEMOS_EMBEDDING_DOCUMENT_PREFIX =
      process.env.MEMOS_EMBEDDING_DOCUMENT_PREFIX;
  return {
    command: MCP_COMMAND[0],
    args: MCP_COMMAND.slice(1),
    ...(Object.keys(env).length > 0 ? { env } : {}),
  };
}

function connectTarget(
  target: string,
  opts: { dbPath?: string; toolNames?: string[] },
): ConnectTarget | null {
  const entry = mcpServerEntry(opts.dbPath);
  const entryEnv = (entry as { env?: Record<string, string> }).env;
  const jsonEntry = JSON.stringify({ mcpServers: { memos: entry } }, null, 2);
  switch (target) {
    case "claude-code":
    case "claude":
    case "claudecode": {
      const args = MCP_COMMAND.map((a) => `"${a}"`).join(" ");
      return {
        instructions: [
          "Claude Code — pick ONE:",
          "",
          "  # User scope (available in every project):",
          `  claude mcp add memos -s user -- ${MCP_COMMAND.join(" ")}`,
          "",
          "  # Project scope (checked into the repo for the whole team):",
          "  memos connect claude-code --write",
          "  # → writes ./.mcp.json:",
          jsonEntry,
          "",
          `  Or run inside Claude Code: /plugin marketplace add Markgatcha/memos`,
          `  then /plugin install memos@memos-marketplace (bundles this MCP`,
          `  server + /memos, /recall commands + a memory skill).`,
          "",
          `  Manual one-liner equivalent: claude mcp add memos -s user -- ${args}`,
          "",
          "  # Session hook (auto-extract facts at session end):",
          "  # Add to .claude/settings.json:",
          "  {",
          '    "hooks": {',
          '      "SessionEnd": [{ "hooks": [{ "type": "command", "command": "memos session-hook" }] }]',
          "    }",
          "  }",
        ].join("\n"),
        configPath: ".mcp.json",
        fileContents: jsonEntry + "\n",
      };
    }
    case "cursor": {
      return {
        instructions: [
          "Cursor — MCP config at ~/.cursor/mcp.json:",
          jsonEntry,
          "",
          "Or: memos connect cursor --write  (writes the file; --force overwrites).",
          "Restart Cursor, then enable the memos server in MCP settings.",
        ].join("\n"),
        configPath: join(homeDir(), ".cursor", "mcp.json"),
        fileContents: jsonEntry + "\n",
      };
    }
    case "windsurf": {
      return {
        instructions: [
          "Windsurf — MCP config at ~/.codeium/windsurf/mcp_config.json:",
          jsonEntry,
          "",
          "Or: memos connect windsurf --write",
        ].join("\n"),
        configPath: join(homeDir(), ".codeium", "windsurf", "mcp_config.json"),
        fileContents: jsonEntry + "\n",
      };
    }
    case "cline": {
      return {
        instructions: [
          "Cline (VS Code) — MCP settings file:",
          "  Windows: %APPDATA%\\Code\\User\\globalStorage\\saoudrizwan.claude-dev\\settings\\cline_mcp_settings.json",
          "  macOS:   ~/Library/Application Support/Code/User/globalStorage/saoudrizwan.claude-dev/settings/cline_mcp_settings.json",
          "",
          "Merge this into the mcpServers object:",
          jsonEntry,
        ].join("\n"),
      };
    }
    case "opencode": {
      return {
        instructions: [
          "OpenCode — add to opencode.json (project) or ~/.config/opencode/opencode.json:",
          JSON.stringify(
            {
              mcp: {
                memos: { type: "local", command: MCP_COMMAND },
              },
            },
            null,
            2,
          ),
          "",
          "Or: memos connect opencode --write  (writes ./opencode.json).",
        ].join("\n"),
        configPath: "opencode.json",
        fileContents:
          JSON.stringify(
            { mcp: { memos: { type: "local", command: MCP_COMMAND } } },
            null,
            2,
          ) + "\n",
      };
    }
    case "codex": {
      const toml = `[mcp_servers.memos]\ncommand = "${MCP_COMMAND[0]}"\nargs = [${MCP_COMMAND.slice(
        1,
      )
        .map((a) => `"${a}"`)
        .join(", ")}]\n`;
      return {
        instructions: [
          "Codex CLI — add to ~/.codex/config.toml:",
          toml,
          "Or: memos connect codex --write  (appends to the file).",
        ].join("\n"),
        configPath: join(homeDir(), ".codex", "config.toml"),
        fileContents: toml,
      };
    }
    case "gemini": {
      return {
        instructions: [
          "Gemini CLI — MCP config at ~/.gemini/settings.json:",
          jsonEntry,
          "",
          "Or: memos connect gemini --write",
        ].join("\n"),
        configPath: join(homeDir(), ".gemini", "settings.json"),
        fileContents: jsonEntry + "\n",
      };
    }
    case "hermes": {
      const env = entryEnv
        ? `    env:\n${Object.entries(entryEnv)
            .map(([k, v]) => `      ${k}: "${v}"`)
            .join("\n")}\n`
        : "";
      return {
        instructions: [
          "Hermes Agent (Nous Research) - add to ~/.hermes/config.yaml:",
          "mcp_servers:",
          "  memos:",
          '    command: "npx"',
          '    args: ["-y", "@mem-os/sdk", "mcp"]',
          env.trimEnd(),
          "    protocol: auto",
          "    trust: full",
          "",
          "MCP ships with the standard Hermes install. Restart the agent,",
          "then verify with /mcp or `hermes mcp list`.",
          "",
          "Portable package route: Hermes also installs Agent Plugins 1.0.0",
          "packages. This repo's root plugin.json + mcp.json already match that",
          "format: `hermes plugins install Markgatcha/memos --no-enable`,",
          "then enable `memos` in ~/.hermes/config.yaml.",
        ]
          .filter(Boolean)
          .join("\n"),
      };
    }
    case "kilo":
    case "kilo-code":
    case "kilocode": {
      const kiloEntry = {
        type: "local",
        command: MCP_COMMAND,
        ...(entryEnv ? { environment: entryEnv } : {}),
        enabled: true,
      };
      const contents = JSON.stringify({ mcp: { memos: kiloEntry } }, null, 2);
      return {
        instructions: [
          "Kilo Code - add to kilo.json (project) or ~/.config/kilo/kilo.json:",
          contents,
          "",
          "Or: memos connect kilo --write  (writes ./kilo.json)",
          "Kilo uses `mcp` (not mcpServers), a command array, and",
          "`environment` for env vars. Open Settings -> MCP Servers to verify.",
        ].join("\n"),
        configPath: "kilo.json",
        fileContents: contents + "\n",
      };
    }
    case "pi": {
      return {
        instructions: [
          "Pi - add to ~/.pi/agent/mcp.json (global) or .pi/mcp.json (project):",
          jsonEntry,
          "",
          "Or: memos connect pi --write",
          "Pi reads mcpServers entries with command/args/env. Type `mcp` under",
          "`pi config` to confirm the built-in MCP extension is enabled.",
        ].join("\n"),
        configPath: join(homeDir(), ".pi", "agent", "mcp.json"),
        fileContents: jsonEntry + "\n",
      };
    }
    case "openclaw": {
      const openclawEntry = {
        mcp: {
          servers: {
            memos: {
              command: MCP_COMMAND[0],
              args: MCP_COMMAND.slice(1),
              ...(entryEnv ? { env: entryEnv } : {}),
              enabled: true,
            },
          },
        },
      };
      return {
        instructions: [
          "OpenClaw - merge into ~/.openclaw/openclaw.json:",
          JSON.stringify(openclawEntry, null, 2),
          "",
          "MCP servers live under mcp.servers. Keep credentials in the",
          "environment, not in the JSON. Verify with:",
          "  openclaw mcp doctor memos --probe",
          "",
          "OpenClaw also loads Agent Plugins 1.0.0 bundles (plugin.json +",
          "mcp.json), which this repo root already provides.",
        ].join("\n"),
      };
    }
    case "zed": {
      const zedEntry = {
        context_servers: {
          memos: {
            source: "custom",
            command: MCP_COMMAND[0],
            args: MCP_COMMAND.slice(1),
            ...(entryEnv ? { env: entryEnv } : {}),
          },
        },
      };
      return {
        instructions: [
          "Zed - merge into ~/.config/zed/settings.json:",
          JSON.stringify(zedEntry, null, 2),
          "",
          "Zed calls MCP servers `context_servers` and keeps them in the same",
          "settings file as the editor. Open Settings -> AI -> MCP Servers and",
          "watch for a green status dot.",
        ].join("\n"),
      };
    }
    case "goose": {
      return {
        instructions: [
          "goose - add to ~/.config/goose/config.yaml:",
          "extensions:",
          "  memos:",
          "    type: stdio",
          '    cmd: "npx"',
          '    args: ["-y", "@mem-os/sdk", "mcp"]',
          "    enabled: true",
          "    timeout: 300",
          "",
          "Restart goose and check `goose configure` -> Extensions.",
        ].join("\n"),
      };
    }
    case "generic":
    case "any":
    case "mcp": {
      // Tool list is injected by the caller from getMcpTools() so the
      // count and names can never go stale.
      const short = (opts.toolNames ?? []).map((n) => n.replace(/^memos_/, ""));
      return {
        instructions: [
          "Any MCP-capable harness — the MemOS server is a plain stdio MCP",
          `server. Launch command: ${MCP_COMMAND.join(" ")}`,
          "",
          "MCP config shape (mcpServers object):",
          jsonEntry,
          "",
          "The server speaks MCP 2026-07-28 with a legacy-2025 fallback and",
          `exposes ${short.length} tools: ${short.join("/")}.`,
          "All data stays in local SQLite.",
          "",
          "Streamable HTTP (for hosted clients, or several harnesses at once):",
          "  memos mcp --http --port=8788",
          "  endpoint: http://127.0.0.1:8788/mcp",
          "It binds loopback by default and has no authentication — put it",
          "behind an authenticating proxy before exposing it beyond localhost.",
        ].join("\n"),
      };
    }
    default:
      console.error(
        "Unknown target. Supported: claude-code, cursor, windsurf, cline, " +
          "opencode, codex, gemini, hermes, kilo, pi, openclaw, zed, goose, generic.",
      );
      return null;
  }
}

function homeDir(): string {
  return os.homedir();
}

function existsSyncSafe(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function writeFileSafe(path: string, contents: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents, "utf8");
}

function printHelp(): void {
  console.log(`
MemOS — Universal memory layer for AI agents.

Usage:
  memos <command> [options]

Commands:
  init                  Interactive setup wizard: database path, embedding
                          provider, smoke test — saves ~/.memos/config.json
                          (--yes accepts all defaults)
  demo                    30-second proof: store, recall, restart, recall.
                          Uses a temporary database and deletes it.
  store <content>         Store a new memory (--pool, --context,
                          --scope user:alice[,agent:coder][,run:r1])
  retrieve <id>           Retrieve a memory by ID
  search <query>          Search memories by text (--pool event|note|procedure,
                          --scope user:alice[,...])
  recall <query>          Local evidence with coverage scores and fidelity levels
                          (--fidelity adaptive|L0|L1|L2|L3, --namespace <ns>)
  handoff "<task>"        Compact continue-here brief for another harness
                          (--to <harness>, --token-budget <n>, --json)
  forget <id>             Delete a memory by ID
  summarize               Summarize all memories
  graph                   Print the full memory graph (--mermaid for a
                          GitHub-renderable Mermaid diagram)
  browse                  Interactive terminal browser (search, inspect,
                          forget memories)
  image <add|list|search|show|purge>
                          Image memories (needs --vision, or
                          --vision-clip to also match pixels): add
                          <path|url> [--caption <text>] [--kind <kind>]
                          [--tags a,b]; list; search <query>;
                          show <ref|id> [--out <path>]; purge
  link <src> <dst>        Link two memories
  count                   Show memory count
  tag <id> <tag> [...]    Add tags to a memory
  untag <id> <tag> [...]  Remove tags from a memory
  list --tag <tag>        List memories by tag
  export                  Export memories to file
  backup                  Backup the database
  restore <path>          Restore from a backup
  import-external <file>  Import a ChatGPT/Claude/mem0/MemOS memory export
                          (--source auto|chatgpt|claude|generic|mem0|memos,
                          --dry-run, --no-review, --max-items <n>,
                          --namespace <ns>); held for review by default
  import                  Import a chat export: --from chatgpt|claude|slack
                          (--file <path> | --dir <path>, --synthesize,
                          --dry-run, --no-review, --max-items <n>,
                          --namespace <ns>); held for review by default
  learn "<lesson>"        Capture a procedural lesson — behavioral guidance,
                          not a fact (--context <ctx>, --tags a,b)
  lesson <id>             Record lesson outcome: --outcome success|failure
                          (reinforces or demotes the lesson score)
  lessons                 List procedural lessons (--namespace <ns>,
                          --limit <n>)
  promote                 Review repeated successful recalls as procedure
                          candidates (dry run; --apply writes the lessons)
  cite <id>               Trace a [mem:xxxx] citation token back to its
                          full source memory
  quarantine <list|release>
                          Review the write-gate quarantine queue: list
                          flagged memories, release one back into recall
                          (--limit <n>, --json)
  harness <list|merge>    Cross-harness memory: per-harness memory counts
                          (list), or merge another harness's DB file into
                          this one (merge --from <db-path> [--dry-run])
  scope list              List scoped memory spaces (namespaces) with counts
                          (--json). Scoped reads union the shared default
                          scope with the requested scope(s); free-form
                          scopes use the project:<name> / harness:<name>
                          convention
  history <id>            Version timeline for one memory: supersedes,
                          superseded by, derived notes
  revert                  Revert a memory to its previous version
                          (--last | --id <id> | --about <topic> |
                          "<natural language>"; --dry-run, --reason <r>,
                          --actor <a>)
  reminders               List scheduled event reminders, earliest first
                          (--due: only reminders due as of now;
                          --namespace <ns>, --json)
  remind "<text>" at <when>
                          Store a reminder firing at <when>
                          (e.g. memos remind "call mom" at tomorrow 9am)
  digest                  Run consolidation now and print a summary
  consolidate             Offline maintenance pass: merge duplicates, archive
                          stale memories, supersede decayed ones (kept as
                          history), distill cluster summary notes
                          (--dry-run, --no-summarize, --no-decay,
                          --decay-half-life <days>, --min-retention <score>,
                          --older-than <days>, --namespace <ns>, --watch,
                          --interval-min <n>)
  dream                   Consolidation with a report (--dry-run, --namespace
                          <ns>, --json, --schedule hourly|daily|weekly)
  encrypt                 Encrypt the database in place (--key <key> or
                          MEMOS_KEY; requires better-sqlite3-multiple-ciphers)
  decrypt                 Remove encryption in place (--key <key>)
  stats                   Token-savings telemetry for this process
                          (packs built, tokens injected vs naive baseline)
  health                  Hygiene + usefulness report with findings
                          (contradictions, TTL, confidence, recall outcomes)
  audit                   Full audit artifact: tamper chain, provenance,
                          quarantine, deletion certificates (--expect-tip)
  eval                    Retrieval eval on your store (--corpus <path>,
                          --k <n>, --limit <n>, --json)
  explain "<query>"       Explain a ranking; --id <memoryId> diagnoses one
                          memory that should have matched but did not
  explain-recall <id>     Print a Flight Recorder breakdown for a recorded
                          retrieval trace (--list shows recent traces)
  replay <id> --config <f> Counterfactual offline replay of a trace under a
                          modified JSON config (no re-embedding / DB re-query)
  explain-error [code]    Explain an error code: what probably went wrong,
                          likely causes, and how to fix it (no code lists
                          every MemOS error code)
  feedback                Record which recalled memories were used and whether
                          the task succeeded (--query, --used, --outcome)
  compact                 Fidelity backfill: generate missing L1/L2 levels
                          for stored memories (--stats shows avg tokens per
                          level, --namespace <ns>, --limit <n>, --dry-run)
  doctor                  Health-check the store, embedding config and endpoints
  connect <target>        Register the MemOS MCP server with a coding harness
                          (claude-code, cursor, windsurf, cline, opencode,
                          codex, gemini, generic) — --write saves the config
  reindex-embeddings      Re-embed all memories with the configured provider
                          (--purge-stale deletes vectors from other models first)
  mcp                     Start the MemOS MCP stdio server
  mcp --http [--port=8788] [--host=127.0.0.1]
                          Serve MCP over Streamable HTTP instead of stdio
  trio [--up]             Show (or launch) the full AI Trio: MemOS + LLM-Guardian + Universal-MCP-Toolkit
  completion <shell>      Print shell completion script (bash|zsh|fish)
  help                    Show this help message

Options:
  --db <path>             Database path (default: ~/.memos/memos.db)
  --type <type>           Memory type (store command)
  --ttl <seconds>         TTL in seconds (store command)
  --limit <n>             Result limit (search command)
  --harness <name|all>    Scope search to one harness's memories
                          (search command; default: all harnesses)
  --namespaces <a,b>      Search across comma-separated namespaces
                          (search command; unions the shared default
                          namespace like --scope does)
  --namespace <ns>        Write into a free-form scope/namespace
                          (store command; convention project:<name> /
                          harness:<name>; wins over --scope)
  --force                 Bypass the write-side salience triage
                          (store command; triage is on by default)
  --provenance <tier>     Provenance tier for the write: user-verified,
                          user, tool-output, chat, imported
                          (store command; tool-derived evidence should use
                          tool-output — it retrieves at a lower trust tier)
  --format <fmt>          Export format: json, markdown, obsidian
  --output <path>         Output path (export/backup)
  --tag <tag>             Tag filter (export/list)
  --json                  Output as JSON
  --vision                Enable image memory (caption track)
  --vision-clip           Also enable CLIP pixel search (~350 MB model on
                          first use)

Examples:
  memos store "User prefers dark mode" --type preference
  memos store "Temp note" --ttl 3600
  memos search "dark mode" --limit 5
  memos graph --mermaid > graph.mmd
  memos browse
  memos tag <id> work important
  memos list --tag work
  memos export --format markdown --output ./my-export
  memos backup --output ./backup.db
  memos restore ./backup.db
  memos mcp --db ~/.memos/memos.db
`);
}

function parseRecallArgs(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      db: { type: "string" },
      json: { type: "boolean" },
      namespace: { type: "string" },
      harness: { type: "string" },
      limit: { type: "string", default: "10" },
      fidelity: { type: "string", default: "L3" },
    },
  });
  const query = positionals.join(" ").trim();
  if (!query)
    throw new Error(
      "Usage: memos recall <query> [--fidelity adaptive|L0|L1|L2|L3]",
    );
  const limit = Number(values.limit);
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new Error("--limit requires a positive integer");
  }
  const fidelity =
    values.fidelity === "adaptive"
      ? "adaptive"
      : FIDELITY_LEVELS.find((level) => level === values.fidelity);
  if (!fidelity)
    throw new Error("--fidelity must be adaptive, L0, L1, L2 or L3");
  for (const key of ["db", "namespace", "harness"] as const) {
    if (values[key] !== undefined && !values[key].trim()) {
      throw new Error(`--${key} requires a value`);
    }
  }
  const options: FidelityRecallOptions = {
    fidelity,
    limit,
    harness: values.harness,
    filter: { namespace: values.namespace },
  };
  return { query, options, db: values.db, json: values.json };
}

async function main(): Promise<void> {
  if (
    !command ||
    command === "help" ||
    command === "--help" ||
    command === "-h"
  ) {
    printHelp();
    process.exit(0);
  }

  // Per-command help: `memos <command> --help` prints focused usage instead of
  // being misinterpreted as an argument (e.g. `memos search --help` used to
  // literally search for the string "--help").
  if (
    (CLI_COMMANDS as readonly string[]).includes(command) &&
    args.slice(1).some((a) => a === "--help" || a === "-h")
  ) {
    const detail = getCommandHelp(command);
    if (detail) {
      console.log(detail);
      process.exit(0);
    }
  }

  const recall = command === "recall" ? parseRecallArgs(args.slice(1)) : null;
  const dbFlagIdx = args.indexOf("--db");
  const cliDbPath = recall
    ? recall.db
    : dbFlagIdx !== -1
      ? args[dbFlagIdx + 1]
      : undefined;
  // --db wins, then ~/.memos/config.json (written by `memos init`), then the
  // SDK default (~/.memos/memos.db).
  const dbPath = resolveDbPath(cliDbPath);
  const jsonFlag = args.includes("--json");
  // Memory-as-code: nearest .memos.json (walking up) supplies policy
  // defaults — scope, consolidation knobs, embedding routing, and the
  // NAME of the env var holding the encryption key.
  // doctor/support-bundle report a malformed .memos.json (MEMOS-E109)
  // instead of dying on it like every other command.
  let projectConfigError: string | null = null;
  let projectConfig: ReturnType<typeof loadProjectConfig> = null;
  try {
    projectConfig = loadProjectConfig(process.cwd());
  } catch (err) {
    if (command !== "doctor" && command !== "support-bundle") throw err;
    projectConfigError = err instanceof Error ? err.message : String(err);
  }
  const projectScope =
    projectConfig?.scope &&
    (projectConfig.scope.user || projectConfig.scope.agent)
      ? {
          ...(projectConfig.scope.user
            ? { user: projectConfig.scope.user }
            : {}),
          ...(projectConfig.scope.agent
            ? { agent: projectConfig.scope.agent }
            : {}),
        }
      : undefined;
  // Encryption key for at-rest-encrypted databases: --key, the project's
  // cipherKeyEnv, or MEMOS_KEY.
  // encrypt/decrypt are excluded — they perform the conversion itself and
  // must open the source at its CURRENT (pre/post conversion) state.
  const keyFlagIdx = args.indexOf("--key");
  const cipherKey =
    command === "encrypt" || command === "decrypt"
      ? undefined
      : keyFlagIdx !== -1
        ? args[keyFlagIdx + 1]
        : process.env[cipherKeyEnvName(projectConfig)];

  if (command === "completion") {
    const shell = args[1];
    const script = shell ? getCompletionScript(shell) : null;
    if (!script) {
      console.error(
        `Usage: memos completion <${COMPLETION_SHELLS.join("|")}>\n` +
          `Unknown shell: ${shell ?? "(none given)"}`,
      );
      process.exit(1);
    }
    console.log(script);
    return;
  }

  if (command === "mcp") {
    const embeddings = resolveCliEmbeddingsConfig(projectConfig?.embeddings);
    const serverConfig = {
      dbPath,
      ...(embeddings ? { embeddings: { ...embeddings, enabled: true } } : {}),
    };
    // Streamable HTTP is opt-in: stdio stays the default because a
    // local-first tool should not open a socket unless asked.
    if (args.includes("--http")) {
      const portArg = args.find((a) => a.startsWith("--port="));
      const hostArg = args.find((a) => a.startsWith("--host="));
      const port = portArg
        ? Number.parseInt(portArg.split("=")[1] ?? "", 10)
        : 8788;
      if (!Number.isFinite(port) || port < 0 || port > 65535) {
        console.error("Invalid --port. Expected an integer 0-65535.");
        process.exitCode = 1;
        return;
      }
      const { startMcpHttpServer } = await import("./mcp.js");
      const handle = await startMcpHttpServer(serverConfig, {
        port,
        ...(hostArg ? { host: hostArg.split("=")[1] } : {}),
      });
      console.log(`MemOS MCP server listening on ${handle.url}`);
      if (handle.host !== "127.0.0.1" && handle.host !== "localhost") {
        console.log(
          "Warning: bound beyond loopback. This server has no authentication and can read/write your memory store.",
        );
      }
      await new Promise<void>((resolve) => {
        const stop = () => resolve();
        process.once("SIGINT", stop);
        process.once("SIGTERM", stop);
      });
      await handle.close();
      return;
    }
    const { runMcpServer } = await import("./mcp.js");
    await runMcpServer(serverConfig);
    return;
  }

  // Beta channel opt-in and beta updates. Neither needs the database open.
  if (command === "beta") {
    const { readBetaState, writeBetaState } = await import("./updater.js");
    const sub = args[1];
    const cfgPath = configFilePath();
    if (!sub || sub === "status") {
      const state = readBetaState(cfgPath);
      console.log(`Beta channel: ${state.beta ? "enabled" : "disabled"}`);
      if (!state.beta) {
        console.log(
          "Run `memos beta enable` to be prompted on every fully-successful main commit.",
        );
      }
      return;
    }
    if (sub === "enable" || sub === "on") {
      writeBetaState(cfgPath, { beta: true });
      console.log("Beta channel enabled.");
      console.log(
        "You'll be prompted to update whenever a new fully-successful main commit lands (CI, Prebuilds, and CodeQL all green).",
      );
      console.log("Run `memos update --check` to check right now.");
      return;
    }
    if (sub === "disable" || sub === "off") {
      writeBetaState(cfgPath, { beta: false });
      console.log("Beta channel disabled.");
      return;
    }
    console.error("Usage: memos beta [enable|disable|status]");
    process.exit(1);
  }

  if (command === "update") {
    const {
      findLatestGreenCommit,
      resolveInstalledRef,
      installFromCommit,
      memosHomeDir,
    } = await import("./updater.js");
    const checkOnly = args.includes("--check");
    const yes = args.includes("--yes");

    let green: { sha: string; message: string; date: string } | null;
    try {
      green = await findLatestGreenCommit({ maxCommits: 10 });
    } catch (err) {
      console.error(
        `Could not reach GitHub: ${err instanceof Error ? err.message : String(err)}`,
      );
      process.exit(1);
    }
    if (!green) {
      console.log(
        "No fully-successful main commit found in the last 10 commits (CI may still be running). Try again later.",
      );
      return;
    }

    const short = green.sha.slice(0, 7);
    const installed = resolveInstalledRef();
    const firstLine = green.message.split("\n")[0];

    if (jsonFlag) {
      console.log(
        JSON.stringify(
          {
            latestGreen: green.sha,
            installed,
            upToDate: installed === green.sha,
          },
          null,
          2,
        ),
      );
      return;
    }

    console.log(`Newest fully-successful main commit: ${short} — ${firstLine}`);
    console.log(`Installed: ${installed ?? "unknown"}`);
    if (installed === green.sha) {
      console.log("Already up to date.");
      return;
    }
    if (checkOnly) return;

    let proceed = yes;
    if (!proceed) {
      if (!process.stdin.isTTY) {
        console.log(
          "Run `memos update --yes` to install it non-interactively.",
        );
        return;
      }
      proceed = await askYesNo(
        "Install this beta build from source now? [y/N] ",
      );
    }
    if (!proceed) {
      console.log("Not installing.");
      return;
    }

    console.log(
      `Installing ${short} from source (download + pnpm install + build)...`,
    );
    const { execSync } = await import("node:child_process");
    const { installDir } = await installFromCommit(green.sha, {
      memosHome: memosHomeDir(),
      nodeBin: process.execPath,
      runCmd: (cmd, a, cwd) => {
        execSync(
          [cmd, ...a]
            .map((x) => (/\s/.test(x) ? JSON.stringify(x) : x))
            .join(" "),
          { cwd, stdio: "inherit" },
        );
      },
      download: async (url, dest) => {
        const { pipeline } = await import("node:stream/promises");
        const { createWriteStream } = await import("node:fs");
        const res = await fetch(url);
        if (!res.ok || !res.body)
          throw new Error(`download failed: ${res.status}`);
        await pipeline(res.body as never, createWriteStream(dest));
      },
    });
    console.log(`Updated to ${short}. Installed at ${installDir}`);
    console.log(
      "Restart your shell (or rehash) so the new memos is picked up.",
    );
    return;
  }

  // Beta auto-prompt: at most every 6h, cached, stderr only, never fatal.
  // Skipped for the commands that manage updates themselves, and for the
  // diagnostics commands, which promise zero network calls.
  if (
    ![
      "beta",
      "update",
      "completion",
      "mcp",
      "doctor",
      "support-bundle",
    ].includes(command)
  ) {
    await maybeBetaUpdateNotice().catch(() => {});
  }

  // Encrypt/decrypt operate on the raw database file and must run BEFORE
  // the store is opened (Windows refuses to rename an open file).
  if (command === "encrypt" || command === "decrypt") {
    const keyIdx = args.indexOf("--key");
    const key = keyIdx !== -1 ? args[keyIdx + 1] : process.env.MEMOS_KEY;
    if (!key) {
      console.error(
        "Error: --key <key> (or the MEMOS_KEY environment variable) is required.",
      );
      process.exit(1);
    }
    if (!dbPath) {
      console.error("Error: --db <path> is required.");
      process.exit(1);
    }
    const { encryptDatabase, decryptDatabase } =
      await import("./storage/sqlite.js");
    const backup =
      command === "encrypt"
        ? await encryptDatabase(dbPath, key)
        : await decryptDatabase(dbPath, key);
    if (jsonFlag) {
      console.log(JSON.stringify({ command, dbPath, backup }, null, 2));
    } else {
      console.log(
        `${command === "encrypt" ? "Encrypted" : "Decrypted"}: ${dbPath}`,
      );
      console.log(`  previous file kept as ${backup}`);
      console.log(
        command === "encrypt"
          ? "  From now on provide the key: --key, MEMOS_KEY, or cipherKey config."
          : "  The database is now plaintext.",
      );
    }
    return;
  }

  // Error-code lookup is a pure data lookup — handle it before the store is
  // opened, so `memos explain-error MEMOS-E101` against a missing store
  // reports the explanation instead of creating one.
  if (command === "explain-error") {
    // Flags may legally come first; only a bare positional is a code.
    const code = args[1] && !args[1].startsWith("--") ? args[1] : undefined;
    if (!code) {
      const explainers = listErrorExplainers();
      if (jsonFlag) {
        console.log(JSON.stringify(explainers, null, 2));
        return;
      }
      console.log(`Known MemOS error codes (${explainers.length}):`);
      for (const explainer of explainers) {
        console.log(`  ${explainer.code.padEnd(30)} ${explainer.summary}`);
      }
      console.log("");
      console.log(
        "Run `memos explain-error <code>` for what probably went wrong, " +
          "likely causes, and how to fix it.",
      );
      return;
    }
    const explainer = explainErrorCode(code);
    if (!explainer) {
      console.error(
        `Unknown error code: ${code}` +
          `\nKnown codes: ${listErrorExplainers()
            .map((entry) => entry.code)
            .join(", ")}`,
      );
      process.exit(1);
    }
    if (jsonFlag) {
      console.log(JSON.stringify(explainer, null, 2));
    } else {
      console.log(formatErrorExplainer(explainer));
    }
    return;
  }

  // Local diagnostics run BEFORE the store is opened: `memos.init()` would
  // create a missing store, and the doctor must report it instead. No
  // network calls happen here.
  let doctorReport: DoctorReport | null = null;
  if (command === "doctor" || command === "support-bundle") {
    if (command === "support-bundle") {
      // Printed before anything is written; stderr under --json so stdout
      // stays machine-readable.
      const say = jsonFlag ? console.error : console.log;
      say("memos support-bundle includes exactly these fields (nothing else):");
      for (const line of renderFieldInventory()) say(line);
      say("");
    }
    doctorReport = await runDoctorChecks({
      dbPath: dbPath ?? defaultDbPath(),
      ...(cipherKey ? { cipherKey } : {}),
      env: process.env,
      projectConfig,
      projectConfigError,
      fileConfig: loadFileConfig(),
      cipherKeyEnv: cipherKeyEnvName(projectConfig),
    });
    if (command === "support-bundle") {
      const outIdx = args.indexOf("--output");
      const output =
        outIdx !== -1 && args[outIdx + 1]
          ? args[outIdx + 1]!
          : `memos-support-bundle-${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "")}.md`;
      const bundle = buildSupportBundle(doctorReport);
      writeSupportBundle(bundle, output);
      if (jsonFlag) {
        console.log(JSON.stringify({ output, bundle }, null, 2));
      } else {
        console.log(`Wrote ${output}`);
        console.log(
          "Nothing was sent anywhere. Review the file, then attach it to your issue.",
        );
      }
      return;
    }
    const storeUsable = !doctorReport.checks.some(
      (c) => c.status === "fail" && (c.id === "store" || c.id === "integrity"),
    );
    if (!storeUsable) {
      // Stop before opening the store: a missing one would be created and a
      // corrupt or locked one should not be written to. Crash history is
      // still useful here — reading it never touches the database. Reduced
      // to code + catalogue summary + time + command: crash reports retain
      // raw arguments, which can quote memory text.
      const lastCrash = readRecentErrors(undefined, 1)[0] ?? null;
      if (jsonFlag) {
        console.log(
          JSON.stringify(
            {
              checks: doctorReport.checks,
              ...(lastCrash ? { lastCrash } : {}),
            },
            null,
            2,
          ),
        );
      } else {
        console.log("memos doctor — local checks (no network)");
        for (const line of formatDoctorChecks(doctorReport.checks))
          console.log(line);
        for (const line of formatDoctorFixes(doctorReport.checks))
          console.log(line);
        if (lastCrash) {
          console.log(
            `Last crash: [${lastCrash.code}] ${lastCrash.summary} ` +
              `(${lastCrash.at ?? "unknown"})`,
          );
        }
        console.log("Doctor: store checks failed; later checks skipped.");
      }
      process.exitCode = 1;
      return;
    }
  }

  // Embedding config via environment (same variables the Python server
  // and benchmark scripts accept). Without MEMOS_EMBEDDING_PROVIDER the
  // CLI runs the default local-hash provider.
  const embeddingsConfig = resolveCliEmbeddingsConfig(
    projectConfig?.embeddings,
  );
  // Vision (image memory) config: `--vision` enables the caption track,
  // `--vision-clip` additionally enables the CLIP pixel track. Env
  // fallbacks (MEMOS_VISION=1 / MEMOS_VISION_CLIP=1) let scripts turn it
  // on without flags. Off by default — a plain `memos` install has no
  // image surface at all.
  const visionEnabled =
    args.includes("--vision") ||
    process.env.MEMOS_VISION === "1" ||
    (projectConfig?.vision?.enabled ?? false);
  const visionClipEnabled =
    args.includes("--vision-clip") ||
    process.env.MEMOS_VISION_CLIP === "1" ||
    (projectConfig?.vision?.clip?.enabled ?? false);
  const memos = new MemOS({
    dbPath,
    ...(cipherKey ? { cipherKey } : {}),
    ...(recall
      ? { embeddings: { enabled: false } }
      : embeddingsConfig
        ? { embeddings: { ...embeddingsConfig, enabled: true } }
        : {}),
    ...(visionEnabled || visionClipEnabled
      ? {
          vision: {
            enabled: true,
            ...(visionClipEnabled ? { clip: { enabled: true } } : {}),
          },
        }
      : {}),
  });
  await memos.init();

  try {
    if (recall) {
      const hits = await memos.recall(recall.query, recall.options);
      // A compact result must not also return the entire underlying node.
      const evidence = hits.map(
        ({ node, level, score, text, escalations, correctedFrom }) => ({
          id: node.id,
          correctedFrom,
          namespace: node.namespace,
          level,
          score,
          text,
          escalations,
        }),
      );
      if (recall.json) {
        console.log(JSON.stringify(evidence, null, 2));
      } else if (!evidence.length) {
        console.log("No matching memories.");
      } else {
        for (const hit of evidence) {
          console.log(
            `[${hit.namespace} | ${hit.level} | ${hit.score.toFixed(3)}] ${hit.text}`,
          );
          console.log(`  ID: ${hit.id}`);
        }
      }
      return;
    }
    switch (command) {
      case "ingest": {
        const target = args[1];
        if (!target) {
          console.error(
            "Error: a file or folder is required.\n  Usage: memos ingest <path> [--watch]",
          );
          process.exit(1);
        }
        const nsIdx = args.indexOf("--namespace");
        const extIdx = args.indexOf("--ext");
        const chunkIdx = args.indexOf("--chunk-chars");
        const ingestOptions = {
          ...(nsIdx !== -1 ? { namespace: args[nsIdx + 1] } : {}),
          ...(extIdx !== -1
            ? {
                extensions: args[extIdx + 1]
                  .split(",")
                  .map((value) => value.trim())
                  .filter(Boolean),
              }
            : {}),
          ...(chunkIdx !== -1
            ? { chunkChars: parseInt(args[chunkIdx + 1], 10) }
            : {}),
          onProgress: (event: {
            path: string;
            status: string;
            chunks?: number;
            error?: string;
          }) => {
            if (jsonFlag) return;
            const suffix = event.chunks ? ` (${event.chunks} chunks)` : "";
            const detail = event.error ? `: ${event.error}` : "";
            console.log(
              `  ${event.status.padEnd(9)} ${event.path}${suffix}${detail}`,
            );
          },
        };
        if (args.includes("--watch")) {
          const handle = await watchPath(memos, target, ingestOptions);
          console.log(`Watching ${target} for changes. Ctrl+C to stop.`);
          const stop = () => {
            handle.close();
            process.exit(0);
          };
          process.on("SIGINT", stop);
          process.on("SIGTERM", stop);
          await new Promise(() => {});
          break;
        }
        const summary = await ingestPath(memos, target, ingestOptions);
        if (jsonFlag) {
          console.log(JSON.stringify(summary, null, 2));
        } else {
          console.log(
            `Ingested: ${summary.added} added, ${summary.updated} updated, ` +
              `${summary.unchanged} unchanged, ${summary.removed} removed, ` +
              `${summary.skipped} skipped, ${summary.errors} errors ` +
              `(${summary.chunks} chunks).`,
          );
        }
        break;
      }
      case "store": {
        const content = args[1];
        if (!content) {
          console.error(
            "Error: content is required.\n  Usage: memos store <content>",
          );
          process.exit(1);
        }
        const typeIdx = args.indexOf("--type");
        const type = typeIdx !== -1 ? args[typeIdx + 1] : undefined;
        const ttlIdx = args.indexOf("--ttl");
        const ttl = ttlIdx !== -1 ? parseInt(args[ttlIdx + 1], 10) : undefined;
        const tagIdx = args.indexOf("--tag");
        let tags: string[] | undefined;
        if (tagIdx !== -1) {
          tags = [];
          for (let i = tagIdx + 1; i < args.length; i++) {
            if (args[i].startsWith("--")) break;
            tags.push(args[i]);
          }
          if (tags.length === 0) tags = undefined;
        }
        const opts: Record<string, unknown> = {};
        if (type) opts.type = type;
        if (ttl) opts.ttl = ttl;
        if (tags && tags.length > 0) opts.tags = tags;
        const poolIdx = args.indexOf("--pool");
        const pool = poolIdx !== -1 ? args[poolIdx + 1] : undefined;
        if (pool === "event" || pool === "note" || pool === "procedure") {
          opts.pool = pool;
        }
        const contextIdx = args.indexOf("--context");
        const context = contextIdx !== -1 ? args[contextIdx + 1] : undefined;
        if (context) opts.context = context;
        const scopeIdx = args.indexOf("--scope");
        if (scopeIdx !== -1 && args[scopeIdx + 1]) {
          opts.scope = parseScopeArg(args[scopeIdx + 1]);
        } else if (projectScope) {
          opts.scope = projectScope;
        }
        // Free-form scope/namespace (convention: project:<name>,
        // harness:<name>). Explicit --namespace wins over --scope.
        const namespaceIdx = args.indexOf("--namespace");
        if (namespaceIdx !== -1 && args[namespaceIdx + 1]) {
          opts.namespace = args[namespaceIdx + 1];
          delete opts.scope;
        }
        const provenanceIdx = args.indexOf("--provenance");
        const provenanceArg =
          provenanceIdx !== -1 ? args[provenanceIdx + 1] : undefined;
        if (provenanceArg !== undefined) {
          if (!isProvenanceTier(provenanceArg)) {
            console.error(
              `Error: invalid --provenance "${provenanceArg}". ` +
                `Valid tiers: user-verified, user, tool-output, chat, imported.`,
            );
            process.exit(1);
          }
          opts.provenance = provenanceArg;
        }
        // Write-side salience triage: the no-LLM retain filter drops
        // trivial/noise writes (acknowledgements, near-duplicates) before
        // they reach the store. `--force` bypasses it.
        const force = args.includes("--force");
        if (!force) opts.filterRetain = true;
        let result: Awaited<ReturnType<typeof memos.store>>;
        try {
          result = await memos.store(
            content,
            opts as unknown as Omit<CreateMemoryInput, "content">,
          );
        } catch (err) {
          if (err instanceof MemorySkippedError) {
            // Not a failure: the triage judged this write not worth
            // keeping. Debug detail behind MEMOS_DEBUG; one line on
            // stderr so the skip is never silent.
            if (process.env.MEMOS_DEBUG) {
              console.debug(`[retain-filter] skipped: ${err.message}`);
            }
            console.error(
              `Skipped: ${err.message} (use --force to store anyway)`,
            );
            process.exit(0);
          }
          throw err;
        }
        if (jsonFlag) {
          console.log(JSON.stringify(result, null, 2));
        } else {
          console.log(`Stored memory: ${result.node.id}`);
          console.log(`  Summary: ${result.node.summary}`);
          if (result.node.expiresAt) {
            const expDate = new Date(
              result.node.expiresAt * 1000,
            ).toISOString();
            console.log(`  Expires: ${expDate}`);
          }
          if (result.node.tags.length > 0) {
            console.log(`  Tags: ${result.node.tags.join(", ")}`);
          }
          if (result.links.length > 0) {
            console.log(
              `  Auto-linked to ${result.links.length} existing memories`,
            );
          }
        }
        break;
      }

      case "retrieve": {
        const id = args[1];
        if (!id) {
          console.error("Error: ID is required.\n  Usage: memos retrieve <id>");
          process.exit(1);
        }
        const node = await memos.retrieve(id);
        if (!node) {
          console.error(`Memory not found: ${id}`);
          process.exit(1);
        }
        if (jsonFlag) {
          console.log(JSON.stringify(node, null, 2));
        } else {
          console.log(`[${node.type}] ${node.content}`);
          console.log(`  ID: ${node.id}`);
          console.log(`  Importance: ${node.importance}`);
          console.log(`  Access count: ${node.accessCount}`);
          console.log(`  Created: ${new Date(node.createdAt).toISOString()}`);
          if (node.tags.length > 0) {
            console.log(`  Tags: ${node.tags.join(", ")}`);
          }
          if (node.expiresAt) {
            console.log(
              `  Expires: ${new Date(node.expiresAt * 1000).toISOString()}`,
            );
          }
        }
        break;
      }

      case "search": {
        const query = args[1];
        if (!query) {
          console.error(
            "Error: query is required.\n  Usage: memos search <query>",
          );
          process.exit(1);
        }
        const limitIdx = args.indexOf("--limit");
        const limit = limitIdx !== -1 ? parseInt(args[limitIdx + 1], 10) : 10;
        const poolIdx = args.indexOf("--pool");
        const poolArg = poolIdx !== -1 ? args[poolIdx + 1] : undefined;
        const pool = poolArg
          ? (poolArg.split(",").map((p) => p.trim()) as MemoryPool[])
          : undefined;
        const scopeIdx = args.indexOf("--scope");
        const scopeArg = scopeIdx !== -1 ? args[scopeIdx + 1] : undefined;
        const scope = scopeArg ? parseScopeArg(scopeArg) : undefined;
        // Multi-scope read: comma-separated raw namespaces, e.g.
        // --namespaces project:alpha,project:beta (always unions the
        // shared `default` namespace, like --scope does).
        const namespacesIdx = args.indexOf("--namespaces");
        const namespacesArg =
          namespacesIdx !== -1 ? args[namespacesIdx + 1] : undefined;
        const namespaces = namespacesArg
          ? namespacesArg
              .split(",")
              .map((n) => n.trim())
              .filter((n) => n.length > 0)
          : undefined;
        const harnessIdx = args.indexOf("--harness");
        const harnessArg = harnessIdx !== -1 ? args[harnessIdx + 1] : undefined;
        const tagIdx = args.indexOf("--tag");
        let searchTags: string[] | undefined;
        if (tagIdx !== -1) {
          searchTags = [];
          for (let i = tagIdx + 1; i < args.length; i++) {
            if (args[i].startsWith("--")) break;
            searchTags.push(args[i]);
          }
          if (searchTags.length === 0) searchTags = undefined;
        }
        const traceFlag = args.includes("--trace");
        const captureTextFlag = args.includes("--capture-text");
        const sessionIdx = args.indexOf("--session");
        const sessionArg = sessionIdx !== -1 ? args[sessionIdx + 1] : undefined;
        // Positive integer flag parser for the recall budget. Returns
        // undefined for missing, non-numeric, or non-positive values.
        const parsePositive = (flag: string): number | undefined => {
          const idx = args.indexOf(flag);
          if (idx === -1) return undefined;
          const value = Number.parseInt(args[idx + 1] ?? "", 10);
          return Number.isFinite(value) && value > 0 ? value : undefined;
        };
        const budgetMs = parsePositive("--budget-ms");
        const budgetTokens = parsePositive("--budget-tokens");
        const hasBudget = budgetMs !== undefined || budgetTokens !== undefined;
        const budget = {
          ...(budgetMs !== undefined ? { maxMs: budgetMs } : {}),
          ...(budgetTokens !== undefined ? { maxTokens: budgetTokens } : {}),
        };
        const searchFilter = {
          query,
          limit,
          tags: searchTags,
          ...(pool ? { pool } : {}),
          ...(scope && Object.keys(scope).length > 0 ? { scope } : {}),
          ...(namespaces && namespaces.length > 0 ? { namespaces } : {}),
          ...(harnessArg ? { harness: harnessArg } : {}),
          ...(traceFlag ? { trace: true } : {}),
          ...(captureTextFlag ? { captureText: true } : {}),
          ...(sessionArg ? { traceSessionId: sessionArg } : {}),
          ...(hasBudget ? { budget } : {}),
        };
        const outcome = hasBudget
          ? await memos.searchWithReceipt(searchFilter)
          : { results: await memos.search(searchFilter), receipt: undefined };
        const results = outcome.results;
        if (jsonFlag) {
          console.log(
            JSON.stringify(
              hasBudget ? { results, receipt: outcome.receipt } : results,
              null,
              2,
            ),
          );
        } else {
          if (results.length === 0) {
            console.log("No memories found.");
          } else {
            console.log(`Found ${results.length} memories:\n`);
            for (const r of results) {
              console.log(`  [${r.node.type}] ${r.node.content}`);
              console.log(`    ID: ${r.node.id}  Score: ${r.score.toFixed(3)}`);
              if (r.node.tags.length > 0) {
                console.log(`    Tags: ${r.node.tags.join(", ")}`);
              }
            }
          }
          const recordedTraceId = memos.getLastTraceId();
          if (recordedTraceId) {
            console.log(`\nTrace ID: ${recordedTraceId}`);
          }
          if (outcome.receipt) {
            console.log(`\n${formatRecallReceipt(outcome.receipt)}`);
          }
        }
        break;
      }

      case "plan": {
        const query = args[1];
        if (!query) {
          console.error(
            'Error: query is required.\n  Usage: memos plan "<query>" [--json]',
          );
          process.exit(1);
        }
        const plan = memos.planQuery(query);
        if (jsonFlag) {
          console.log(JSON.stringify(plan, null, 2));
        } else {
          console.log(formatQueryPlan(plan));
        }
        break;
      }

      case "audit-answer": {
        const answer = args[1];
        if (!answer) {
          console.error(
            'Error: answer is required.\n  Usage: memos audit-answer "<answer>" [--query <q>] [--ids <id,id>] [--limit <n>] [--threshold <0-1>] [--json]',
          );
          process.exit(1);
        }
        const queryIdx = args.indexOf("--query");
        const queryArg = queryIdx !== -1 ? args[queryIdx + 1] : undefined;
        const idsIdx = args.indexOf("--ids");
        const idsArg =
          idsIdx !== -1
            ? args[idsIdx + 1]
                ?.split(",")
                .map((id) => id.trim())
                .filter((id) => id.length > 0)
            : undefined;
        const limitIdx = args.indexOf("--limit");
        const limitArg =
          limitIdx !== -1
            ? Number.parseInt(args[limitIdx + 1] ?? "", 10)
            : undefined;
        const thresholdIdx = args.indexOf("--threshold");
        const thresholdArg =
          thresholdIdx !== -1
            ? Number.parseFloat(args[thresholdIdx + 1] ?? "")
            : undefined;
        const report = await memos.auditAnswer(answer, {
          query: queryArg,
          memoryIds: idsArg,
          limit: Number.isFinite(limitArg) ? limitArg : undefined,
          threshold:
            thresholdArg !== undefined && Number.isFinite(thresholdArg)
              ? thresholdArg
              : undefined,
        });
        if (jsonFlag) {
          console.log(JSON.stringify(report, null, 2));
        } else {
          console.log(formatAnswerAudit(report));
        }
        break;
      }

      case "drift": {
        const rootIdx = args.indexOf("--root");
        const rootArg = rootIdx !== -1 ? args[rootIdx + 1] : undefined;
        const namespaceIdx = args.indexOf("--namespace");
        const namespaceArg =
          namespaceIdx !== -1 ? args[namespaceIdx + 1] : undefined;
        const report = await memos.detectDrift({
          root: rootArg,
          namespace: namespaceArg,
          stamp: args.includes("--stamp"),
        });
        if (jsonFlag) {
          console.log(JSON.stringify(report, null, 2));
        } else {
          console.log(
            formatDriftReport(report, { all: args.includes("--all") }),
          );
        }
        break;
      }

      case "mount": {
        const dir = args[1];
        if (!dir) {
          console.error(
            "Error: directory is required.\n  Usage: memos mount <dir> [--sync] [--status] [--prune] [--namespace <ns>] [--conflict memory|file|skip]",
          );
          process.exit(1);
        }
        const namespaceIdx = args.indexOf("--namespace");
        const namespaceArg =
          namespaceIdx !== -1 ? args[namespaceIdx + 1] : undefined;
        const conflictIdx = args.indexOf("--conflict");
        const conflictArg =
          conflictIdx !== -1 ? args[conflictIdx + 1] : undefined;
        const conflict =
          conflictArg === "memory" ||
          conflictArg === "file" ||
          conflictArg === "skip"
            ? conflictArg
            : "memory";
        const statusOnly = args.includes("--status");
        const syncFlag = args.includes("--sync");

        if (statusOnly) {
          const status = await memos.memfsStatus(dir, {
            namespace: namespaceArg,
          });
          if (jsonFlag) {
            console.log(JSON.stringify(status, null, 2));
          } else {
            console.log(`MemFS ${dir}`);
            console.log(`  tracked: ${status.tracked}  files: ${status.files}`);
            console.log(
              `  pending: ${status.pendingWrites} write, ${status.pendingCreates} create, ${status.pendingUpdates} update, ${status.pendingDeletes} delete, ${status.conflicts} conflict`,
            );
          }
          break;
        }

        const stats = syncFlag
          ? await memos.memfsSync(dir, {
              namespace: namespaceArg,
              prune: args.includes("--prune"),
              conflict,
            })
          : await memos.memfsExport(dir, { namespace: namespaceArg });

        if (jsonFlag) {
          console.log(JSON.stringify(stats, null, 2));
        } else {
          console.log(
            `${syncFlag ? "Synced" : "Mounted"} ${dir}: ${stats.written} written, ${stats.updated} updated, ${stats.created} created, ${stats.deleted} deleted, ${stats.skipped} skipped, ${stats.conflicts} conflict(s)`,
          );
          for (const conflictPath of stats.conflictPaths) {
            console.log(`  conflict: ${conflictPath}`);
          }
          for (const error of stats.errors) {
            console.log(`  error: ${error}`);
          }
        }
        break;
      }

      case "forget": {
        const id = args[1];
        if (!id) {
          console.error("Error: ID is required.\n  Usage: memos forget <id>");
          process.exit(1);
        }
        const deleted = await memos.forget(id);
        if (jsonFlag) {
          console.log(JSON.stringify({ deleted, id }));
        } else {
          console.log(
            deleted ? `Forgot memory: ${id}` : `Memory not found: ${id}`,
          );
        }
        break;
      }

      case "summarize": {
        const summary = await memos.summarize();
        if (jsonFlag) {
          console.log(JSON.stringify({ summary }));
        } else {
          console.log(summary);
        }
        break;
      }

      case "profile": {
        // One-call user profile: static (durable facts) + dynamic
        // (recent activity), the session-start system-prompt block.
        const scopeIdx = args.indexOf("--scope");
        const scopeArg = scopeIdx !== -1 ? args[scopeIdx + 1] : undefined;
        const scope = scopeArg ? parseScopeArg(scopeArg) : undefined;
        const queryFlag = args
          .find((a) => a.startsWith("--query="))
          ?.split("=")[1];
        const maxStaticFlag = args
          .find((a) => a.startsWith("--max-static="))
          ?.split("=")[1];
        const maxDynamicFlag = args
          .find((a) => a.startsWith("--max-dynamic="))
          ?.split("=")[1];
        const recentDaysFlag = args
          .find((a) => a.startsWith("--recent-days="))
          ?.split("=")[1];
        const intOpt = (raw: string | undefined): number | undefined => {
          if (raw === undefined) return undefined;
          const n = parseInt(raw, 10);
          return Number.isFinite(n) ? n : undefined;
        };
        const profile = await memos.profile({
          ...(queryFlag ? { query: queryFlag } : {}),
          ...(intOpt(maxStaticFlag) !== undefined
            ? { maxStatic: intOpt(maxStaticFlag) }
            : {}),
          ...(intOpt(maxDynamicFlag) !== undefined
            ? { maxDynamic: intOpt(maxDynamicFlag) }
            : {}),
          ...(intOpt(recentDaysFlag) !== undefined
            ? { recentDays: intOpt(recentDaysFlag) }
            : {}),
          ...(scope ? { scope } : {}),
        });
        if (jsonFlag) {
          console.log(JSON.stringify(profile, null, 2));
        } else {
          const printNode = (n: { type: string; content: string }): void =>
            console.log(`  [${n.type}] ${n.content}`);
          console.log(`Static (durable facts) — ${profile.static.length}`);
          for (const n of profile.static) printNode(n);
          console.log(
            `\nDynamic (recent activity) — ${profile.dynamic.length}`,
          );
          for (const n of profile.dynamic) printNode(n);
          if (profile.static.length === 0 && profile.dynamic.length === 0) {
            console.log(
              "\n(empty — store a few preferences and facts first: " +
                'memos store "User prefers dark mode" --type preference)',
            );
          }
        }
        break;
      }

      case "handoff": {
        const taskFlag = args
          .find((a) => a.startsWith("--task="))
          ?.split("=")[1];
        const task = taskFlag ?? args[1];
        if (!task || task.startsWith("--")) {
          console.error(
            'Error: handoff needs a task.\n  Usage: memos handoff "<what the next agent should continue>" [--to <harness>] [--from <harness>] [--token-budget <n>] [--lessons <n>] [--namespace <ns>] [--scope user:alice[,...]] [--no-reminders] [--json]',
          );
          process.exit(1);
        }
        const flagValue = (name: string): string | undefined => {
          const prefixed = args
            .find((a) => a.startsWith(`${name}=`))
            ?.split("=")[1];
          if (prefixed !== undefined) return prefixed;
          const idx = args.indexOf(name);
          return idx !== -1 ? args[idx + 1] : undefined;
        };
        const scopeArg = flagValue("--scope");
        const scope = scopeArg ? parseScopeArg(scopeArg) : undefined;
        const namespace = flagValue("--namespace");
        const tokenBudget = Number.parseInt(
          flagValue("--token-budget") ?? "",
          10,
        );
        const lessons = Number.parseInt(flagValue("--lessons") ?? "", 10);
        const result = await memos.handoff({
          task,
          ...(namespace ? { namespace } : {}),
          ...(scope ? { scope } : {}),
          ...(Number.isFinite(tokenBudget) && tokenBudget > 0
            ? { tokenBudget }
            : {}),
          ...(Number.isFinite(lessons) && lessons >= 0 ? { lessons } : {}),
          includeReminders: !args.includes("--no-reminders"),
          ...(flagValue("--to") ? { toHarness: flagValue("--to") } : {}),
          ...(flagValue("--from") ? { fromHarness: flagValue("--from") } : {}),
          format: jsonFlag ? "json" : "markdown",
        });
        console.log(
          typeof result === "string" ? result : JSON.stringify(result, null, 2),
        );
        break;
      }

      case "graph": {
        const graph = await memos.getGraph();
        if (args.includes("--mermaid")) {
          console.log(graphToMermaid(graph));
        } else if (jsonFlag) {
          console.log(JSON.stringify(graph, null, 2));
        } else {
          console.log(
            `Memory Graph: ${graph.nodes.length} nodes, ${graph.edges.length} edges\n`,
          );
          for (const node of graph.nodes) {
            console.log(
              `  [${node.type}] ${node.id.slice(0, 8)} — ${node.content.slice(0, 60)}`,
            );
          }
          if (graph.edges.length > 0) {
            console.log("\nEdges:");
            for (const edge of graph.edges) {
              console.log(
                `  ${edge.sourceId.slice(0, 8)} --[${edge.relation}]--> ${edge.targetId.slice(0, 8)}`,
              );
            }
          }
        }
        break;
      }

      case "browse": {
        const { runBrowse } = await import("./cli-browse.js");
        await runBrowse(memos);
        break;
      }

      case "image": {
        // Vision (image memory). The subcommand reports plainly how to
        // turn it on rather than throwing a stack trace at an operator
        // who has not configured it yet.
        const sub = args[1];
        const target = args[2];
        if (!sub || !["add", "list", "search", "show", "purge"].includes(sub)) {
          console.error(
            "Error: image subcommand is required.\n" +
              "  Usage: memos image add <path|url> [--caption <text>] [--kind <kind>] [--tags a,b]\n" +
              "         memos image list [--limit <n>]\n" +
              "         memos image search <query> [--limit <n>]\n" +
              "         memos image show <ref|id>\n" +
              "         memos image purge",
          );
          process.exit(1);
        }

        // Fail with instructions, not a stack trace, when vision is off.
        // Every `image` subcommand needs it (even `list` — it reads
        // image-tagged nodes, which is harmless but meaningless without
        // the feature, and the message is more useful than an empty list).
        try {
          // A cheap probe: listImages throws only when vision is off.
          if (sub !== "add") await memos.listImages({ limit: 1 });
          else
            await memos.addImageMemory(Buffer.alloc(0), { caption: "probe" });
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          if (/disabled/i.test(message)) {
            console.error(
              "Error: image memory is disabled.\n" +
                "  Enable it with --vision (caption search) or --vision-clip\n" +
                "  (also matches image pixels with CLIP), or set it in\n" +
                '  .memos.json: { "vision": { "enabled": true } }',
            );
            process.exit(1);
          }
          // Any other error from the probe is not a config problem —
          // fall through and let the real subcommand run.
        }

        if (sub === "add") {
          if (!target) {
            console.error(
              "Error: image path or URL is required.\n  Usage: memos image add <path|url> [--caption <text>]",
            );
            process.exit(1);
          }
          const captionIdx = args.indexOf("--caption");
          const kindIdx = args.indexOf("--kind");
          const imageTagsIdx = args.indexOf("--tags");
          const nsIdx = args.indexOf("--namespace");
          const result = await memos.addImageMemory(target, {
            ...(captionIdx !== -1 && args[captionIdx + 1]
              ? { caption: args[captionIdx + 1] }
              : {}),
            ...(kindIdx !== -1 && args[kindIdx + 1]
              ? { kind: args[kindIdx + 1] as ImageKind }
              : {}),
            ...(imageTagsIdx !== -1 && args[imageTagsIdx + 1]
              ? { tags: args[imageTagsIdx + 1].split(",").map((t) => t.trim()) }
              : {}),
            ...(nsIdx !== -1 && args[nsIdx + 1]
              ? { namespace: args[nsIdx + 1] }
              : {}),
          });
          if (jsonFlag) {
            console.log(JSON.stringify(result, null, 2));
          } else {
            const verb = result.deduped ? "already stored" : "stored";
            console.log(`Image ${verb}: ${result.image.ref}`);
            console.log(`  Node:  ${result.node.id}`);
            console.log(
              `  Kind:  ${result.image.kind}  ${result.image.width}x${result.image.height}`,
            );
            console.log(
              `  Bytes: ${result.image.bytes}  (${result.image.mime})`,
            );
            if (result.clipStatus !== "skipped") {
              console.log(`  CLIP:  ${result.clipStatus}`);
            }
          }
          break;
        }

        if (sub === "list") {
          const listLimitIdx = args.indexOf("--limit");
          const listNsIdx = args.indexOf("--namespace");
          const images = await memos.listImages({
            limit:
              listLimitIdx !== -1 ? parseInt(args[listLimitIdx + 1], 10) : 50,
            ...(listNsIdx !== -1 && args[listNsIdx + 1]
              ? { namespace: args[listNsIdx + 1] }
              : {}),
          });
          if (jsonFlag) {
            console.log(JSON.stringify(images, null, 2));
          } else if (images.length === 0) {
            console.log("No images stored.");
          } else {
            console.log(`${images.length} image(s):\n`);
            for (const hit of images) {
              console.log(
                `  ${hit.image.ref}  [${hit.image.kind}]  ${hit.image.width}x${hit.image.height}`,
              );
              console.log(`    ${hit.image.caption}`);
              console.log(`    Node: ${hit.node.id}`);
            }
          }
          break;
        }

        if (sub === "search") {
          if (!target) {
            console.error(
              "Error: query is required.\n  Usage: memos image search <query> [--limit <n>]",
            );
            process.exit(1);
          }
          const searchLimitIdx = args.indexOf("--limit");
          const searchNsIdx = args.indexOf("--namespace");
          const hits = await memos.searchImages(target, {
            limit:
              searchLimitIdx !== -1
                ? parseInt(args[searchLimitIdx + 1], 10)
                : 10,
            ...(searchNsIdx !== -1 && args[searchNsIdx + 1]
              ? { namespace: args[searchNsIdx + 1] }
              : {}),
          });
          if (jsonFlag) {
            console.log(JSON.stringify(hits, null, 2));
          } else if (hits.length === 0) {
            console.log("No matching images found.");
          } else {
            console.log(`Found ${hits.length} image(s):\n`);
            for (const hit of hits) {
              console.log(
                `  ${hit.image.ref}  [${hit.image.kind}]  score ${hit.score.toFixed(3)}`,
              );
              console.log(`    ${hit.image.caption}`);
              console.log(`    Node: ${hit.node.id}`);
            }
          }
          break;
        }

        if (sub === "show") {
          if (!target) {
            console.error(
              "Error: image ref or node id is required.\n  Usage: memos image show <ref|id>",
            );
            process.exit(1);
          }
          const resolved = await memos.imageMemory(target);
          if (!resolved) {
            console.error(`Image not found: ${target}`);
            process.exit(1);
          }
          // Write the bytes somewhere the user can open them: stdout
          // would corrupt the terminal for anything non-textual.
          const outIdx = args.indexOf("--out");
          const outPath = outIdx !== -1 ? args[outIdx + 1] : undefined;
          if (outPath) {
            const { writeFile } = await import("node:fs/promises");
            await writeFile(outPath, resolved.buffer);
            console.log(`Wrote ${resolved.buffer.length} bytes to ${outPath}`);
          } else if (jsonFlag) {
            console.log(
              JSON.stringify(
                {
                  ref: resolved.ref,
                  mime: resolved.mime,
                  bytes: resolved.buffer.length,
                },
                null,
                2,
              ),
            );
          } else {
            console.log(
              `${resolved.ref}  (${resolved.mime}, ${resolved.buffer.length} bytes)`,
            );
            console.log("  Use --out <path> to write the bytes to a file.");
          }
          break;
        }

        // sub === "purge"
        const purged = await memos.purgeOrphanImages();
        if (jsonFlag) {
          console.log(JSON.stringify({ purged }, null, 2));
        } else {
          console.log(
            purged === 0
              ? "No orphaned image blobs."
              : `Purged ${purged} orphaned image blob(s).`,
          );
        }
        break;
      }

      case "import-external": {
        const file = args[1];
        if (!file) {
          console.error(
            "Error: export file is required.\n  Usage: memos import-external <file> [--source auto|chatgpt|claude|generic|mem0|memos] [--dry-run] [--no-review]",
          );
          process.exit(1);
        }
        const sourceIdx = args.indexOf("--source");
        const importSource = sourceIdx !== -1 ? args[sourceIdx + 1] : "auto";
        if (!isFileImportSource(importSource)) {
          console.error(
            `Error: invalid --source "${importSource ?? ""}". Use one of: ${FILE_IMPORT_SOURCES.join(", ")}.`,
          );
          process.exit(1);
        }
        const maxItemsIdx = args.indexOf("--max-items");
        const maxItems =
          maxItemsIdx !== -1 ? parseInt(args[maxItemsIdx + 1], 10) : undefined;
        const nsIdx = args.indexOf("--namespace");
        const namespace = nsIdx !== -1 ? args[nsIdx + 1] : undefined;
        const result = await memos.importExternal({
          file,
          ...(importSource ? { source: importSource } : {}),
          ...(maxItems !== undefined && !Number.isNaN(maxItems)
            ? { maxItems }
            : {}),
          ...(namespace ? { namespace } : {}),
          dryRun: args.includes("--dry-run"),
          review: !args.includes("--no-review"),
        });
        if (jsonFlag) {
          console.log(JSON.stringify(result, null, 2));
        } else {
          console.log(
            `Import from ${result.detected} export ${result.dryRun ? "(dry run)" : "complete"}: ${result.imported} imported, ${result.skipped} skipped of ${result.total} item(s)`,
          );
          if (result.imported > 0) {
            console.log(
              args.includes("--no-review")
                ? "Imported memories are recallable now at the low-trust 'imported' tier (--no-review)."
                : "Imported memories are held for review (quarantined): see `memos quarantine list`, approve with `memos quarantine release <id>`.",
            );
          }
        }
        break;
      }

      case "import": {
        const fromIdx = args.indexOf("--from");
        const from = fromIdx !== -1 ? args[fromIdx + 1] : undefined;
        if (from !== "chatgpt" && from !== "claude" && from !== "slack") {
          console.error(
            "Error: --from is required.\\n  Usage: memos import --from chatgpt|claude|slack (--file <path> | --dir <path>) [--synthesize] [--dry-run] [--max-items <n>] [--namespace <ns>] [--tags a,b]",
          );
          process.exit(1);
        }
        const fileIdx = args.indexOf("--file");
        const file = fileIdx !== -1 ? args[fileIdx + 1] : undefined;
        const dirIdx = args.indexOf("--dir");
        const dir = dirIdx !== -1 ? args[dirIdx + 1] : undefined;
        if (!file && !dir) {
          console.error(
            "Error: --file or --dir is required.\\n  Usage: memos import --from chatgpt|claude|slack (--file <path> | --dir <path>)",
          );
          process.exit(1);
        }
        if (from === "slack" && !dir) {
          console.error(
            "Error: Slack imports require --dir (the export folder with channels.json).",
          );
          process.exit(1);
        }
        const maxItemsIdx = args.indexOf("--max-items");
        const maxItems =
          maxItemsIdx !== -1 ? parseInt(args[maxItemsIdx + 1], 10) : undefined;
        const nsIdx = args.indexOf("--namespace");
        const namespace = nsIdx !== -1 ? args[nsIdx + 1] : undefined;
        const tagsIdx = args.indexOf("--tags");
        const importTags =
          tagsIdx !== -1
            ? args[tagsIdx + 1]
                .split(",")
                .map((t) => t.trim())
                .filter((t) => t.length > 0)
            : undefined;
        const result = await memos.importExternal({
          source: from,
          ...(file ? { file } : {}),
          ...(dir ? { dir } : {}),
          ...(maxItems !== undefined && !Number.isNaN(maxItems)
            ? { maxItems }
            : {}),
          ...(namespace ? { namespace } : {}),
          ...(importTags ? { tags: importTags } : {}),
          dryRun: args.includes("--dry-run"),
          review: !args.includes("--no-review"),
          synthesize: args.includes("--synthesize"),
        });
        if (jsonFlag) {
          console.log(JSON.stringify(result, null, 2));
        } else {
          console.log(
            `Import from ${result.detected} export${result.dryRun ? " (dry run)" : ""}: ${result.imported} imported, ${result.skipped} skipped of ${result.total} item(s)`,
          );
          const s = result.synthesized;
          if (s.decisions + s.preferences + s.milestones > 0) {
            console.log(
              `Synthesized: ${s.decisions} decision(s), ${s.preferences} preference(s), ${s.milestones} milestone(s)`,
            );
          }
        }
        break;
      }

      case "learn": {
        const lesson = args[1];
        if (!lesson) {
          console.error(
            'Error: lesson text is required.\\n  Usage: memos learn "<lesson>" [--context <ctx>] [--tags a,b] [--namespace <ns>]',
          );
          process.exit(1);
        }
        const contextIdx = args.indexOf("--context");
        const context = contextIdx !== -1 ? args[contextIdx + 1] : undefined;
        const tagsIdx = args.indexOf("--tags");
        const tags =
          tagsIdx !== -1
            ? args[tagsIdx + 1]
                .split(",")
                .map((t) => t.trim())
                .filter((t) => t.length > 0)
            : undefined;
        const nsIdx = args.indexOf("--namespace");
        const namespace = nsIdx !== -1 ? args[nsIdx + 1] : undefined;
        const saved = await memos.memorizeProcedural(lesson, {
          ...(context ? { context } : {}),
          ...(tags ? { tags } : {}),
          ...(namespace ? { namespace } : {}),
        });
        if (jsonFlag) {
          console.log(JSON.stringify(saved, null, 2));
        } else {
          console.log(
            `Learned [${saved.id.slice(0, 8)}] (score ${saved.score.toFixed(2)}): ${saved.lesson}`,
          );
        }
        break;
      }

      case "lesson": {
        const id = args[1];
        const outcomeIdx = args.indexOf("--outcome");
        const outcome = outcomeIdx !== -1 ? args[outcomeIdx + 1] : undefined;
        if (!id || (outcome !== "success" && outcome !== "failure")) {
          console.error(
            "Error: lesson ID and --outcome are required.\\n  Usage: memos lesson <id> --outcome success|failure",
          );
          process.exit(1);
        }
        try {
          const updated = await memos.recordLessonOutcome(id, outcome);
          if (jsonFlag) {
            console.log(JSON.stringify(updated, null, 2));
          } else {
            console.log(
              `Lesson [${updated.id.slice(0, 8)}] ${outcome}: score ${updated.score.toFixed(2)} (${updated.successCount} success, ${updated.failureCount} failure, ${updated.useCount} uses)`,
            );
          }
        } catch (err) {
          console.error(
            `Error: ${err instanceof Error ? err.message : String(err)}`,
          );
          process.exit(1);
        }
        break;
      }

      case "lessons": {
        const nsIdx = args.indexOf("--namespace");
        const namespace = nsIdx !== -1 ? args[nsIdx + 1] : undefined;
        const limitIdx = args.indexOf("--limit");
        const limit = limitIdx !== -1 ? parseInt(args[limitIdx + 1], 10) : 20;
        const lessons = await memos.listProceduralLessons({
          ...(namespace ? { namespace } : {}),
        });
        const shown = Number.isNaN(limit) ? lessons : lessons.slice(0, limit);
        if (jsonFlag) {
          console.log(JSON.stringify(shown, null, 2));
        } else if (shown.length === 0) {
          console.log(
            'No procedural lessons yet. Teach one: memos learn "..."',
          );
        } else {
          console.log(`Procedural lessons (${shown.length}):\\n`);
          for (const l of shown) {
            console.log(
              `  [${l.id.slice(0, 8)}] score ${l.score.toFixed(2)} · ${l.useCount} uses (${l.successCount}✓/${l.failureCount}✗)`,
            );
            console.log(`    ${l.lesson}`);
            if (l.context) console.log(`    when: ${l.context}`);
          }
        }
        break;
      }

      case "promote": {
        const numberFlag = (name: string): number | undefined => {
          const prefixed = args
            .find((a) => a.startsWith(`${name}=`))
            ?.split("=")[1];
          const raw =
            prefixed ??
            (args.indexOf(name) !== -1
              ? args[args.indexOf(name) + 1]
              : undefined);
          if (raw === undefined) return undefined;
          const value = Number.parseFloat(raw);
          return Number.isFinite(value) ? value : undefined;
        };
        const namespace = (() => {
          const idx = args.indexOf("--namespace");
          return idx !== -1 ? args[idx + 1] : undefined;
        })();
        const apply = args.includes("--apply");
        const result = await memos.promoteProcedures({
          apply,
          ...(numberFlag("--min-successes") !== undefined
            ? { minSuccesses: numberFlag("--min-successes") }
            : {}),
          ...(numberFlag("--max-failure-ratio") !== undefined
            ? { maxFailureRatio: numberFlag("--max-failure-ratio") }
            : {}),
          ...(numberFlag("--limit") !== undefined
            ? { limit: numberFlag("--limit") }
            : {}),
          ...(namespace ? { namespace } : {}),
        });
        if (jsonFlag) {
          console.log(JSON.stringify(result, null, 2));
          break;
        }
        if (result.candidates.length === 0) {
          console.log(
            "No repeated successful recall patterns yet. Record outcomes with `memos feedback` first.",
          );
          break;
        }
        console.log(
          `Procedure candidates (${result.candidates.length})${apply ? "" : " — dry run"}:`,
        );
        for (const candidate of result.candidates) {
          console.log(
            `  [${candidate.confidence.toFixed(2)}] ${candidate.query}`,
          );
          console.log(`    ${candidate.reason}`);
          console.log(`    ${candidate.lesson}`);
        }
        if (!apply) {
          console.log(
            "\nNo changes written. Re-run with --apply to create these lessons.",
          );
        } else {
          console.log(
            `\nCreated ${result.created.length} lesson(s), skipped ${result.skipped} duplicate(s).`,
          );
        }
        break;
      }

      case "cite": {
        const id = args[1];
        if (!id) {
          console.error(
            "Error: citation ID is required.\\n  Usage: memos cite <id>  (accepts [mem:a3f9], a3f9, or a full ID)",
          );
          process.exit(1);
        }
        const resolution = await memos.resolveCitation(id);
        console.log(memos.formatCitation(resolution, jsonFlag));
        if (resolution.status === "not_found") process.exit(1);
        break;
      }

      case "quarantine": {
        const { formatQuarantineList, releaseQuarantined } =
          await import("./quarantine-commands.js");
        const sub = args[1];
        if (sub === "list") {
          const limitIdx = args.indexOf("--limit");
          const limit =
            limitIdx !== -1 ? parseInt(args[limitIdx + 1]!, 10) : undefined;
          const nodes = await memos.listQuarantined(
            limit !== undefined && !Number.isNaN(limit) ? { limit } : {},
          );
          console.log(formatQuarantineList(nodes, jsonFlag));
          break;
        }
        if (sub === "release") {
          const id = args[2];
          if (!id) {
            console.error(
              "Error: memory ID is required.\n  Usage: memos quarantine release <id>",
            );
            process.exit(1);
          }
          try {
            console.log(await releaseQuarantined(memos, id, jsonFlag));
          } catch (err) {
            console.error(`Error: ${(err as Error).message}`);
            process.exit(1);
          }
          break;
        }
        console.error(
          "Error: subcommand is required.\n  Usage: memos quarantine <list|release>  (list [--limit <n>] [--json], release <id> [--json])",
        );
        process.exit(1);
      }

      case "harness": {
        const sub = args[1];
        if (sub === "list") {
          const counts = await memos.getHarnessCounts();
          if (jsonFlag) {
            console.log(JSON.stringify(counts, null, 2));
          } else if (counts.length === 0) {
            console.log("No memories stored.");
          } else {
            const total = counts.reduce((n, c) => n + c.count, 0);
            console.log(`Memories by harness (${total} total):\n`);
            for (const c of counts) {
              console.log(`  ${c.harness.padEnd(16)} ${c.count}`);
            }
          }
          break;
        }
        if (sub === "merge") {
          const fromIdx = args.indexOf("--from");
          const from = fromIdx !== -1 ? args[fromIdx + 1] : undefined;
          if (!from) {
            console.error(
              "Error: --from <db-path> is required.\n  Usage: memos harness merge --from <db-path> [--dry-run] [--json]",
            );
            process.exit(1);
          }
          const dryRun = args.includes("--dry-run");
          const result = await memos.mergeHarnessDb(from, { dryRun });
          if (jsonFlag) {
            console.log(JSON.stringify(result, null, 2));
          } else {
            console.log(
              `Merge ${dryRun ? "(dry run) " : ""}from ${result.from}:`,
            );
            console.log(
              `  source: ${result.sourceNodes} nodes, ${result.sourceEdges} edges`,
            );
            console.log(
              `  nodes: ${result.nodesImported} imported (${result.nodesRemapped} id remapped)`,
            );
            console.log(
              `  edges: ${result.edgesImported} imported (${result.edgesSkipped} skipped)`,
            );
            for (const n of result.nodes) {
              if (n.remapped) {
                console.log(`  remapped ${n.sourceId} → ${n.targetId}`);
              }
            }
            if (dryRun) {
              console.log(
                "  (dry run — nothing was written; run without --dry-run to merge)",
              );
            }
          }
          break;
        }
        console.error(
          "Error: subcommand is required.\n  Usage: memos harness <list|merge>  (list [--json], merge --from <db-path> [--dry-run] [--json])",
        );
        process.exit(1);
      }

      case "scope": {
        const sub = args[1];
        if (sub === "list") {
          const spaces = await memos.listNamespaceCounts();
          if (jsonFlag) {
            console.log(JSON.stringify(spaces, null, 2));
          } else if (spaces.length === 0) {
            console.log("No memories stored.");
          } else {
            const total = spaces.reduce((n, s) => n + s.count, 0);
            console.log(`Memory scopes (${total} total):\n`);
            for (const s of spaces) {
              console.log(`  ${s.namespace.padEnd(28)} ${s.count}`);
            }
            console.log(
              "\nScoped reads union the shared `default` scope with the requested scope(s).",
            );
          }
          break;
        }
        console.error(
          "Error: subcommand is required.\n  Usage: memos scope list [--json]\n" +
            "  Free-form scope names follow the convention project:<name> / harness:<name>.",
        );
        process.exit(1);
      }

      case "stats": {
        const usage = memos.usageStats();
        const embeddingHealth = memos.getEmbeddingHealth();
        if (jsonFlag) {
          console.log(JSON.stringify({ ...usage, embeddingHealth }, null, 2));
        } else {
          console.log(
            `Embedding health: ${embeddingHealth.status.toUpperCase()} — ${embeddingHealth.message}`,
          );
          console.log("Context-pack token telemetry (this process):");
          console.log(`  packs built:   ${usage.packsBuilt}`);
          console.log(`  items packed:  ${usage.packItems}`);
          console.log(
            `  formats:       ${
              Object.entries(usage.byFormat)
                .map(([format, count]) => `${format}=${count}`)
                .join(", ") || "none"
            }`,
          );
          console.log(`  tokens injected: ${usage.packTokens}`);
          console.log(
            `  naive baseline:  ${usage.naiveBaselineTokens} (raw node JSON, same candidates)`,
          );
          console.log(
            `  saved:           ${usage.savedTokens} tok (${usage.savedPct}%)`,
          );
        }
        break;
      }

      case "health": {
        const report = await memos.health();
        if (jsonFlag) {
          console.log(JSON.stringify(report, null, 2));
          break;
        }
        console.log(
          `Memory health: ${report.score}/100 (grade ${report.grade})`,
        );
        console.log(
          `  semantic search: ${report.embeddingHealth.status.toUpperCase()} — ${report.embeddingHealth.message}`,
        );
        console.log(
          `  memories: ${report.metrics.totalNodes} total, ` +
            `${report.metrics.activeNodes} active, ` +
            `${report.metrics.historicalNodes} historical, ` +
            `${report.metrics.quarantined} quarantined`,
        );
        console.log(
          `  hygiene: ${report.metrics.expiredActive} past TTL, ` +
            `${report.metrics.lowConfidence} low-confidence, ` +
            `${report.metrics.unresolvedContradictions ?? "?"} unresolved contradictions`,
        );
        console.log(
          `  recall outcomes: ${
            report.metrics.usefulRecallRate === null
              ? "none recorded"
              : `${Math.round(report.metrics.usefulRecallRate * 100)}% useful over ${
                  report.metrics.feedbackBatches
                } batch${report.metrics.feedbackBatches === 1 ? "" : "es"}`
          }`,
        );
        console.log("");
        for (const finding of report.findings) {
          console.log(`[${finding.severity}] ${finding.title}`);
          console.log(`  ${finding.detail}`);
          if (finding.action) console.log(`  -> ${finding.action}`);
        }
        break;
      }

      case "audit": {
        const flagValue = (name: string): string | undefined => {
          const prefixed = args
            .find((a) => a.startsWith(`${name}=`))
            ?.split("=")[1];
          if (prefixed !== undefined) return prefixed;
          const idx = args.indexOf(name);
          return idx !== -1 ? args[idx + 1] : undefined;
        };
        const limit = Number.parseInt(flagValue("--limit") ?? "", 10);
        const report = await memos.auditReport({
          ...(flagValue("--expect-tip")
            ? { expectTip: flagValue("--expect-tip") }
            : {}),
          ...(Number.isFinite(limit) && limit > 0 ? { limit } : {}),
        });
        if (jsonFlag) {
          console.log(JSON.stringify(report, null, 2));
        } else {
          console.log(renderAuditMarkdown(report));
        }
        if (!report.ok) process.exitCode = 1;
        break;
      }

      case "eval": {
        const flagValue = (name: string): string | undefined => {
          const prefixed = args
            .find((a) => a.startsWith(`${name}=`))
            ?.split("=")[1];
          if (prefixed !== undefined) return prefixed;
          const idx = args.indexOf(name);
          return idx !== -1 ? args[idx + 1] : undefined;
        };
        const k = Math.max(1, parseInt(flagValue("--k") ?? "5", 10) || 5);
        const limit = Math.max(
          1,
          parseInt(flagValue("--limit") ?? "20", 10) || 20,
        );
        const namespace = flagValue("--namespace");
        const corpusPath = flagValue("--corpus");
        let cases: RetrievalEvalCase[];
        let mode: "self" | "corpus" = "self";
        if (corpusPath) {
          const raw = JSON.parse(readFileSync(corpusPath, "utf8")) as
            RetrievalEvalCase[] | { cases?: RetrievalEvalCase[] };
          const parsed = Array.isArray(raw) ? raw : (raw.cases ?? []);
          cases = parsed.filter(
            (entry) =>
              typeof entry?.query === "string" &&
              Array.isArray(entry.relevantIds) &&
              entry.relevantIds.length > 0,
          );
          mode = "corpus";
          if (cases.length === 0) {
            console.error(
              "Error: corpus must be a JSON array (or {cases:[...]}) of {query, relevantIds}.",
            );
            process.exit(1);
          }
        } else {
          cases = await buildSelfEvalCases(memos, {
            limit,
            fromSessions: args.includes("--from-sessions"),
            ...(namespace ? { namespace } : {}),
          });
        }
        if (cases.length === 0) {
          console.log(
            "No memories to evaluate yet. Store a few facts first (`memos demo` works).",
          );
          break;
        }
        const report = await runRetrievalEval(memos, cases, {
          k,
          mode,
          ...(namespace ? { namespace } : {}),
        });
        if (jsonFlag) {
          console.log(JSON.stringify(report, null, 2));
          break;
        }
        console.log(
          `Retrieval eval (${mode}, ${report.cases} cases, k=${report.k}):`,
        );
        console.log(
          `  Hit@${report.k}:      ${(report.hitAtK * 100).toFixed(1)}%`,
        );
        console.log(`  MRR:         ${report.mrr.toFixed(3)}`);
        console.log(`  Latency:     ${report.avgLatencyMs.toFixed(1)}ms avg`);
        console.log(
          `  Tokens:      ${report.avgTokens.toFixed(0)} avg/case` +
            (report.tokensPerHit === null
              ? ""
              : `, ${report.tokensPerHit.toFixed(0)} per hit`),
        );
        if (mode === "self") {
          console.log(
            "  Note: self mode asks whether a fragment of each memory still retrieves it; it is an index-health smoke test, not a semantic-QA benchmark.",
          );
        }
        if (report.weakCases.length > 0) {
          console.log("\n  Weak cases (not retrieved):");
          for (const weak of report.weakCases) {
            console.log(`  - "${weak.query}"`);
          }
        }
        break;
      }

      case "explain": {
        const getFlag = (name: string): string | undefined => {
          const idx = args.indexOf(name);
          return idx !== -1 ? args[idx + 1] : undefined;
        };
        const query = getFlag("--query") ?? args[1];
        if (!query || query.startsWith("--")) {
          console.error(
            'Error: query is required.\n  Usage: memos explain "<query>" [--id <memoryId>] [--limit <n>] [--namespace <ns>] [--pool <pool>] [--json]',
          );
          process.exit(1);
        }
        const memoryId = getFlag("--id");
        const namespace = getFlag("--namespace");
        const poolArg = getFlag("--pool");
        const limitArg = getFlag("--limit");
        const explanation = await memos.explain({
          query,
          ...(memoryId !== undefined ? { memoryId } : {}),
          ...(namespace !== undefined ? { namespace } : {}),
          ...(limitArg !== undefined
            ? {
                limit: Number.isFinite(Number.parseInt(limitArg, 10))
                  ? Number.parseInt(limitArg, 10)
                  : 10,
              }
            : {}),
          ...(poolArg === "event" ||
          poolArg === "note" ||
          poolArg === "procedure" ||
          poolArg === "visual"
            ? { pool: poolArg }
            : {}),
        });
        if (jsonFlag) {
          console.log(JSON.stringify(explanation, null, 2));
          break;
        }
        const gate = explanation.gate;
        console.log(`Query: ${explanation.query}`);
        console.log(
          `Gate: ${
            !gate.enabled
              ? "disabled"
              : gate.abstained
                ? "would abstain"
                : gate.trimmed
                  ? `would trim ${gate.dropped} candidate(s)`
                  : "keeps all candidates"
          }`,
        );
        console.log(
          `Candidates (${explanation.candidates.length} shown of ${explanation.candidateCount}):`,
        );
        for (const candidate of explanation.candidates) {
          console.log(
            `  #${candidate.rank} ${candidate.id}  score ${candidate.score.toFixed(3)}  ` +
              `[${candidate.status}/${candidate.pool}] ${candidate.summary}`,
          );
          for (const reason of candidate.reasons) {
            console.log(`      - ${reason}`);
          }
        }
        if (explanation.focus) {
          const focus = explanation.focus;
          console.log("");
          console.log(
            `Focus ${focus.id}: ${
              focus.retrieved ? "retrieved" : "NOT retrieved"
            }`,
          );
          for (const check of focus.checks) {
            console.log(
              `  [${check.pass ? "pass" : "fail"}] ${check.name}: ${check.detail}`,
            );
          }
          for (const reason of focus.reasons) {
            console.log(`  -> ${reason}`);
          }
        }
        break;
      }

      case "explain-recall": {
        const getFlag = (name: string): string | undefined => {
          const eq = args.find((a) => a.startsWith(`${name}=`));
          if (eq) return eq.slice(name.length + 1);
          const idx = args.indexOf(name);
          return idx !== -1 ? args[idx + 1] : undefined;
        };
        if (args.includes("--list")) {
          const limitArg = getFlag("--limit");
          const parsedLimit = limitArg ? Number.parseInt(limitArg, 10) : 20;
          const sessionArg = getFlag("--session");
          const traces = await memos.listRecallTraces({
            limit:
              Number.isFinite(parsedLimit) && parsedLimit > 0
                ? parsedLimit
                : 20,
            ...(sessionArg ? { sessionId: sessionArg } : {}),
          });
          if (jsonFlag) {
            console.log(JSON.stringify(traces, null, 2));
          } else if (traces.length === 0) {
            console.log(
              "No recall traces recorded. Run a search with MEMOS_TRACE=1 or --trace.",
            );
          } else {
            console.log(`Recorded recall traces (${traces.length}):\n`);
            for (const t of traces) {
              const iso = new Date(t.createdAt).toISOString();
              console.log(
                `  ${t.id}  ${iso}  ${t.latencyMs.toFixed(2)} ms  items=${t.finalCount}  cfg=${t.configHash}  query=${JSON.stringify(t.query)}`,
              );
            }
          }
          break;
        }
        const positional = nonFlagArgs(args, 1);
        const traceId = positional[0];
        if (!traceId) {
          console.error(
            "Error: trace ID is required.\n  Usage: memos explain-recall <trace-id> [--json]\n         memos explain-recall --list [--limit <n>] [--json]",
          );
          process.exit(1);
        }
        const report = await memos.explainRecall(traceId);
        if (jsonFlag) {
          console.log(JSON.stringify(report, null, 2));
        } else {
          console.log(formatExplainRecall(report));
        }
        break;
      }

      case "replay": {
        const getFlag = (name: string): string | undefined => {
          const eq = args.find((a) => a.startsWith(`${name}=`));
          if (eq) return eq.slice(name.length + 1);
          const idx = args.indexOf(name);
          return idx !== -1 ? args[idx + 1] : undefined;
        };
        const positional = nonFlagArgs(args, 1);
        const traceId = positional[0];
        const configPath = getFlag("--config");
        if (!traceId || !configPath) {
          console.error(
            "Error: <trace-id> and --config <file.json> are required.\n  Usage: memos replay <trace-id> --config <file.json> [--json]",
          );
          process.exit(1);
        }
        const resolvedPath = resolve(process.cwd(), configPath);
        if (!existsSync(resolvedPath)) {
          console.error(`Error: config file not found: ${resolvedPath}`);
          process.exit(1);
        }
        let parsedConfig: ReplayConfigOverride;
        try {
          const raw = readFileSync(resolvedPath, "utf8").replace(/^\uFEFF/, "");
          const json = JSON.parse(raw) as unknown;
          if (!json || typeof json !== "object" || Array.isArray(json)) {
            throw new Error("Config root must be a JSON object.");
          }
          parsedConfig = json as ReplayConfigOverride;
        } catch (err) {
          console.error(
            `Error: invalid replay config JSON (${resolvedPath}): ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
          process.exit(1);
        }
        const report = await memos.replayRecall(traceId, parsedConfig);
        if (jsonFlag) {
          console.log(JSON.stringify(report, null, 2));
        } else {
          console.log(formatReplayRecall(report));
        }
        break;
      }

      case "feedback": {
        const getFlag = (name: string): string | undefined => {
          const idx = args.indexOf(name);
          return idx !== -1 ? args[idx + 1] : undefined;
        };
        const query = getFlag("--query");
        const outcomeArg = getFlag("--outcome") ?? "success";
        const usedIdx = args.indexOf("--used");
        const used: string[] = [];
        if (usedIdx !== -1) {
          for (let i = usedIdx + 1; i < args.length; i++) {
            const value = args[i]!;
            if (value.startsWith("--")) break;
            used.push(...value.split(",").filter(Boolean));
          }
        }
        if (!query) {
          console.error(
            'Error: --query is required.\n  Usage: memos feedback --query "<query>" --used <id[,id]> --outcome success|partial|failure [--weight <n>] [--note <text>] [--json]',
          );
          process.exit(1);
        }
        if (
          outcomeArg !== "success" &&
          outcomeArg !== "partial" &&
          outcomeArg !== "failure"
        ) {
          console.error(
            `Error: invalid --outcome "${outcomeArg}". Use success, partial, or failure.`,
          );
          process.exit(1);
        }
        const weightArg = getFlag("--weight");
        const noteArg = getFlag("--note");
        const result = await memos.recordRecallFeedback({
          query,
          used,
          outcome: outcomeArg,
          ...(weightArg !== undefined ? { weight: parseFloat(weightArg) } : {}),
          ...(noteArg !== undefined ? { note: noteArg } : {}),
        });
        if (jsonFlag) {
          console.log(JSON.stringify(result, null, 2));
        } else {
          console.log(
            `Recorded ${result.outcome} outcome for ${result.recorded} memory(ies) (batch ${result.batchId}).`,
          );
          if (result.unknown.length > 0) {
            console.log(`  Unknown ids ignored: ${result.unknown.join(", ")}`);
          }
        }
        break;
      }

      case "compact": {
        const nsIdx = args.indexOf("--namespace");
        const namespace = nsIdx !== -1 ? args[nsIdx + 1] : undefined;
        const limitIdx = args.indexOf("--limit");
        const limit =
          limitIdx !== -1 ? parseInt(args[limitIdx + 1]!, 10) : undefined;
        const dryRun = args.includes("--dry-run");
        const showStats = args.includes("--stats") || dryRun;
        const result = await memos.compact({
          ...(namespace ? { namespace } : {}),
          ...(limit !== undefined && !Number.isNaN(limit) ? { limit } : {}),
          stats: showStats,
          dryRun,
        });
        if (jsonFlag) {
          console.log(JSON.stringify(result, null, 2));
        } else {
          if (showStats) {
            console.log(
              `Fidelity levels (${result.stats?.[0]?.count ?? 0} memories${namespace ? `, namespace ${namespace}` : ""}):`,
            );
            for (const s of result.stats ?? []) {
              const saved = (s.savingsVsVerbatim * 100).toFixed(1);
              console.log(
                `  ${s.level}  ${s.label.padEnd(18)} avg ${s.avgTokens.toFixed(1).padStart(7)} tok   -${saved}% vs verbatim`,
              );
            }
          }
          if (!args.includes("--stats")) {
            console.log(
              `compact: scanned ${result.scanned}, backfilled ${result.backfilled}, skipped ${result.skipped}${dryRun ? " (dry run)" : ""}`,
            );
          }
        }
        break;
      }

      case "consolidate": {
        const dryRun = args.includes("--dry-run");
        const undoIdx = args.indexOf("--undo");
        if (undoIdx !== -1) {
          const actionId = args[undoIdx + 1];
          if (!actionId || actionId.startsWith("--")) {
            console.error(
              "Usage: memos consolidate --undo <action-id> [--dry-run]",
            );
            process.exitCode = 1;
            break;
          }
          const undo = await memos.undoConsolidation(actionId, { dryRun });
          if (jsonFlag) {
            console.log(JSON.stringify(undo, null, 2));
          } else {
            console.log(
              `${dryRun ? "Would undo" : "Undid"} ${undo.kind} ${undo.actionId}: ` +
                `${undo.restored.length} memory(ies) ${dryRun ? "would be " : ""}restored ` +
                `(${undo.restored.map((id) => id.slice(0, 8)).join(", ") || "none"})`,
            );
          }
          break;
        }
        const summarize = !args.includes("--no-summarize");
        const decay = !args.includes("--no-decay");
        const merge = !args.includes("--no-merge");
        const supersede = !args.includes("--no-supersede");
        const mergeThresholdIdx = args.indexOf("--merge-threshold");
        const mergeThreshold =
          mergeThresholdIdx !== -1
            ? Number(args[mergeThresholdIdx + 1])
            : undefined;
        const mergeOpts = {
          merge,
          supersede,
          ...(mergeThreshold !== undefined && !Number.isNaN(mergeThreshold)
            ? { dedupeThreshold: mergeThreshold }
            : {}),
        };
        const nsIdx = args.indexOf("--namespace");
        const namespace = nsIdx !== -1 ? args[nsIdx + 1] : undefined;
        const halfLifeIdx = args.indexOf("--decay-half-life");
        const decayHalfLifeDays =
          halfLifeIdx !== -1 ? Number(args[halfLifeIdx + 1]) : undefined;
        const minRetentionIdx = args.indexOf("--min-retention");
        const minRetentionScore =
          minRetentionIdx !== -1
            ? Number(args[minRetentionIdx + 1])
            : undefined;
        const olderThanIdx = args.indexOf("--older-than");
        const olderThanDays =
          olderThanIdx !== -1 ? Number(args[olderThanIdx + 1]) : undefined;

        // Watch mode: self-maintaining memory. Runs the full consolidation
        // immediately, then every interval until interrupted. Each cycle
        // prints a one-line digest.
        if (args.includes("--watch")) {
          const intervalIdx = args.indexOf("--interval-min");
          const intervalMin = Math.max(
            1,
            intervalIdx !== -1 ? parseInt(args[intervalIdx + 1], 10) || 30 : 30,
          );
          const consolidateOpts = {
            ...(namespace ? { namespace } : {}),
            ...mergeOpts,
            dryRun,
            summarize,
            decay,
            ...(decayHalfLifeDays !== undefined &&
            !Number.isNaN(decayHalfLifeDays)
              ? { decayHalfLifeDays }
              : {}),
            ...(minRetentionScore !== undefined &&
            !Number.isNaN(minRetentionScore)
              ? { minRetentionScore }
              : {}),
            ...(olderThanDays !== undefined && !Number.isNaN(olderThanDays)
              ? { olderThanDays }
              : {}),
          };
          console.log(
            `consolidation watch: every ${intervalMin} min — ctrl+c to stop`,
          );
          for (;;) {
            const started = Date.now();
            try {
              const result = await memos.consolidate(consolidateOpts);
              const usage = memos.usageStats();
              console.log(
                `[${new Date().toISOString()}] merged ${result.merges.length} · superseded ${result.supersessions.length} · archived ${result.moves.length} · decayed ${result.decayed.length} · notes ${result.clusters.length} · ${usage.packTokens} tok injected (${usage.savedPct}% saved) — ${Date.now() - started} ms`,
              );
              const undoIds = consolidationUndoIds(result);
              if (undoIds.length > 0) {
                console.log(`  undo ids: ${undoIds.join(" ")}`);
              }
            } catch (error) {
              console.error(
                "consolidation cycle failed:",
                error instanceof Error ? error.message : String(error),
              );
            }
            await new Promise((resolve) =>
              setTimeout(resolve, intervalMin * 60_000),
            );
          }
        }

        // Consolidation defaults come from .memos.json; an explicit CLI
        // flag still wins (each spread below is guarded by `=== undefined`).
        const projectConsolidation = projectConfig?.consolidation;

        const result = await memos.consolidate({
          ...(namespace ? { namespace } : {}),
          ...mergeOpts,
          dryRun,
          summarize,
          decay,
          ...(projectConsolidation?.minRetentionScore !== undefined &&
          minRetentionScore === undefined
            ? { minRetentionScore: projectConsolidation.minRetentionScore }
            : {}),
          ...(projectConsolidation?.decayHalfLifeDays !== undefined &&
          decayHalfLifeDays === undefined
            ? { decayHalfLifeDays: projectConsolidation.decayHalfLifeDays }
            : {}),
          ...(projectConsolidation?.olderThanDays !== undefined &&
          olderThanDays === undefined
            ? { olderThanDays: projectConsolidation.olderThanDays }
            : {}),
          ...(decayHalfLifeDays !== undefined &&
          !Number.isNaN(decayHalfLifeDays)
            ? { decayHalfLifeDays }
            : {}),
          ...(minRetentionScore !== undefined &&
          !Number.isNaN(minRetentionScore)
            ? { minRetentionScore }
            : {}),
          ...(olderThanDays !== undefined && !Number.isNaN(olderThanDays)
            ? { olderThanDays }
            : {}),
        });

        if (jsonFlag) {
          console.log(JSON.stringify(result, null, 2));
        } else {
          console.log(
            `Consolidation ${dryRun ? "(dry run — nothing changed)" : "complete"} in ${result.durationMs} ms`,
          );
          console.log(formatConsolidationPlan(result));
          console.log(`  archived: ${result.moves.length} memory(ies)`);
          console.log(
            `  decayed:  ${result.decayed.length} superseded (kept as history — queryable via searchTemporal)`,
          );
          console.log(
            `  notes:    ${result.clusters.length} cluster summary(ies)`,
          );
          for (const cluster of result.clusters) {
            if (cluster.summaryId) {
              console.log(
                `    - ${cluster.summaryId.slice(0, 8)}: ${cluster.summary.slice(0, 72)}`,
              );
            }
          }
        }
        break;
      }

      case "dream": {
        const dryRun = args.includes("--dry-run");
        const nsIdx = args.indexOf("--namespace");
        const namespace = nsIdx !== -1 ? args[nsIdx + 1] : undefined;
        const scheduleIdx = args.indexOf("--schedule");
        const schedule =
          scheduleIdx !== -1
            ? (args[scheduleIdx + 1] ?? "").toLowerCase()
            : null;
        const intervals: Record<string, number> = {
          hourly: 60,
          daily: 1440,
          weekly: 10080,
        };
        if (schedule !== null && intervals[schedule] === undefined) {
          console.error(
            "Unknown --schedule value. Use hourly, daily, or weekly.",
          );
          process.exitCode = 1;
          break;
        }

        const runDream = async (): Promise<void> => {
          const started = Date.now();
          const consolidation = await memos.consolidate({
            ...(namespace ? { namespace } : {}),
            dryRun,
          });
          const health = await memos.health();
          const conflicts = health.findings.filter(
            (finding) => finding.id === "contradictions-unresolved",
          );
          const report = {
            at: new Date(started).toISOString(),
            dryRun,
            merged: consolidation.merges.length,
            archived: consolidation.moves.length,
            // Both stages retire a memory into history: decay, and the
            // confirmed contradiction replacements.
            superseded:
              consolidation.decayed.length + consolidation.supersessions.length,
            decayed: consolidation.decayed.length,
            replaced: consolidation.supersessions.length,
            undoIds: consolidationUndoIds(consolidation),
            clusterNotes: consolidation.clusters.length,
            conflicts: health.metrics.unresolvedContradictions ?? 0,
            durationMs: Date.now() - started,
          };

          if (jsonFlag) {
            console.log(
              JSON.stringify(
                { report, consolidation, conflictFindings: conflicts },
                null,
                2,
              ),
            );
            return;
          }

          console.log(
            `Dream ${dryRun ? "(dry run — nothing changed)" : "complete"} in ${report.durationMs} ms`,
          );
          console.log(formatConsolidationPlan(consolidation));
          console.log(`  decayed:     ${report.decayed} (kept as history)`);
          console.log(`  archived:    ${report.archived} memory(ies)`);
          console.log(
            `  notes:       ${report.clusterNotes} cluster summary(ies)`,
          );
          console.log(`  conflicts:   ${report.conflicts}`);
          for (const finding of conflicts) {
            console.log(`    - ${finding.title}: ${finding.detail}`);
          }
        };

        if (schedule !== null) {
          const minutes = intervals[schedule]!;
          console.log(
            `dream schedule: ${schedule} (every ${minutes} min) — ctrl+c to stop`,
          );
          for (;;) {
            try {
              await runDream();
            } catch (error) {
              console.error(
                "dream cycle failed:",
                error instanceof Error ? error.message : String(error),
              );
            }
            await new Promise((resolve) =>
              setTimeout(resolve, minutes * 60_000),
            );
          }
        }

        await runDream();
        break;
      }

      case "digest": {
        const result = await memos.consolidate({
          summarize: !args.includes("--no-summarize"),
        });
        const usage = memos.usageStats();
        if (jsonFlag) {
          console.log(JSON.stringify({ result, usage }, null, 2));
        } else {
          console.log("Memory digest:");
          console.log(
            `  learned/merged:  ${result.merges.length} duplicate cluster(s) merged`,
          );
          console.log(`  superseded:      ${result.decayed.length} decayed`);
          console.log(`  archived:        ${result.moves.length} moved aside`);
          console.log(
            `  new notes:       ${result.clusters.length} cluster summary(ies)`,
          );
          console.log(
            `  context packs:   ${usage.packsBuilt} built · ${usage.savedPct}% tokens saved vs raw JSON`,
          );
        }
        break;
      }

      case "history": {
        const id = args[1];
        if (!id) {
          console.error(
            "Error: memory ID is required.\n  Usage: memos history <id>",
          );
          process.exit(1);
        }
        const timeline = await memos.history(id);
        if (jsonFlag) {
          console.log(JSON.stringify(timeline, null, 2));
          break;
        }
        const node = timeline.node;
        const validity =
          node.validFrom || node.validTo
            ? `${node.validFrom ? new Date(node.validFrom).toISOString().slice(0, 10) : "…"} → ${node.validTo ? new Date(node.validTo).toISOString().slice(0, 10) : "present"}`
            : "always";
        console.log(`Memory ${node.id}`);
        console.log(
          `  type: ${node.type} · trust: ${node.trustScore.toFixed(2)} · valid: ${validity}`,
        );
        console.log(`  ${node.content}`);
        if (timeline.supersedes.length > 0) {
          console.log(`\nSupersedes (older versions):`);
          for (const version of timeline.supersedes) {
            console.log(
              `  ← [${version.node.createdAt ? new Date(version.node.createdAt).toISOString().slice(0, 10) : "?"}] ${version.node.id.slice(0, 8)} — ${version.node.content.slice(0, 60)}`,
            );
          }
        }
        if (timeline.supersededBy.length > 0) {
          console.log(`\nSuperseded by (newer versions):`);
          for (const version of timeline.supersededBy) {
            console.log(
              `  → [${new Date(version.node.createdAt).toISOString().slice(0, 10)}] ${version.node.id.slice(0, 8)} — ${version.node.content.slice(0, 60)}`,
            );
          }
        }
        if (timeline.derivedNotes.length > 0) {
          console.log(`\nDerived notes: ${timeline.derivedNotes.length}`);
          for (const note of timeline.derivedNotes) {
            console.log(
              `  ¶ ${note.id.slice(0, 8)} — ${note.content.slice(0, 60)}`,
            );
          }
        }
        if (
          timeline.supersedes.length === 0 &&
          timeline.supersededBy.length === 0
        ) {
          console.log(
            "\nNo related versions found (this is the only version).",
          );
        }
        break;
      }

      case "revert": {
        const parsed = parseRevertCliArgs(args.slice(1));
        if (parsed.error) {
          console.error(`Error: ${parsed.error}`);
          process.exit(1);
        }
        try {
          const result = await memos.revert(parsed.scope, {
            dryRun: parsed.dryRun,
            ...(parsed.reason ? { reason: parsed.reason } : {}),
            ...(parsed.actor ? { actor: parsed.actor } : {}),
            ...(parsed.namespace ? { namespace: parsed.namespace } : {}),
          });
          if (jsonFlag) {
            console.log(JSON.stringify(result, null, 2));
          } else if (result.dryRun) {
            console.log("Dry run — nothing was changed.");
            console.log(
              `  Would revert:  ${result.target.id.slice(0, 8)} — ${result.target.content.slice(0, 80)}`,
            );
            console.log(
              `  Would restore: ${result.predecessor.id.slice(0, 8)} — ${result.predecessor.content.slice(0, 80)}`,
            );
            if (result.alternatives.length > 0) {
              console.log("  Other candidates (not chosen):");
              for (const alt of result.alternatives) {
                console.log(
                  `    ${alt.node.id.slice(0, 8)} — ${alt.node.content.slice(0, 60)}`,
                );
              }
            }
          } else {
            console.log(
              `Reverted ${result.target.id.slice(0, 8)} — restored predecessor ${result.predecessor.id.slice(0, 8)}.`,
            );
            console.log(
              `  Now believed: ${result.predecessor.content.slice(0, 100)}`,
            );
            console.log(`  Audit event: ${result.auditId}`);
          }
        } catch (err) {
          console.error(`Error: ${(err as Error).message}`);
          process.exit(1);
        }
        break;
      }

      case "reminders": {
        const dueOnly = args.includes("--due");
        const nsIdx = args.indexOf("--namespace");
        const namespace =
          nsIdx !== -1 && args[nsIdx + 1] && !args[nsIdx + 1]!.startsWith("--")
            ? args[nsIdx + 1]
            : undefined;
        const reminders = await listReminders(memos, {
          now: new Date(),
          dueOnly,
          ...(namespace !== undefined ? { namespace } : {}),
        });
        if (jsonFlag) {
          console.log(JSON.stringify(reminders, null, 2));
        } else if (reminders.length === 0) {
          console.log(
            dueOnly ? "No reminders due." : "No scheduled reminders.",
          );
        } else {
          for (const r of reminders) {
            const when = new Date(r.reminderAt).toLocaleString();
            console.log(
              `• ${when} — ${r.label}${r.due && !dueOnly ? " (due)" : ""}`,
            );
            console.log(`  ${r.content.slice(0, 100)}`);
          }
        }
        break;
      }

      case "remind": {
        // Strip global flags before parsing the "<text> at <when>" shape.
        const remindArgs: string[] = [];
        const remindRaw = args.slice(1);
        let remindNamespace: string | undefined;
        for (let i = 0; i < remindRaw.length; i++) {
          const a = remindRaw[i]!;
          if (a === "--json") continue;
          if (a === "--db" || a === "--key") {
            i++;
            continue;
          }
          if (a === "--namespace") {
            remindNamespace = remindRaw[i + 1];
            i++;
            continue;
          }
          remindArgs.push(a);
        }
        const input = remindArgs.join(" ");
        const split = splitRemindText(input);
        if (!split) {
          console.error(
            'Error: could not find a temporal expression.\n  Usage: memos remind "<text>" at <when>\n  Example: memos remind "call mom" at tomorrow 9am',
          );
          process.exit(1);
        }
        const parsed = parseTemporal(split.temporal, new Date());
        if (!parsed) {
          console.error(
            `Error: could not parse a time from "${split.temporal}".`,
          );
          process.exit(1);
        }
        const at = parsed.at.toISOString();
        const result = await memos.store(split.text, {
          ...(remindNamespace !== undefined
            ? { namespace: remindNamespace }
            : {}),
          metadata: {
            event: {
              kind: "reminder",
              label: split.text,
              at,
              grain: parsed.grain,
              status: "scheduled",
              reminder_at: at,
            },
          },
        });
        if (jsonFlag) {
          console.log(JSON.stringify(result.node, null, 2));
        } else {
          console.log(
            `Reminder set: "${split.text}" at ${parsed.at.toLocaleString()}`,
          );
          console.log(`  Memory: ${result.node.id}`);
        }
        break;
      }

      case "link": {
        const sourceId = args[1];
        const targetId = args[2];
        if (!sourceId || !targetId) {
          console.error(
            "Error: source and target IDs are required.\n  Usage: memos link <source-id> <target-id>",
          );
          process.exit(1);
        }
        const edge = await memos.link(sourceId, targetId);
        if (jsonFlag) {
          console.log(JSON.stringify(edge, null, 2));
        } else {
          console.log(
            `Linked: ${sourceId.slice(0, 8)} --[${edge.relation}]--> ${targetId.slice(0, 8)}`,
          );
        }
        break;
      }

      case "count": {
        if (jsonFlag) {
          console.log(JSON.stringify({ count: memos.count }));
        } else {
          console.log(`${memos.count} memories stored.`);
        }
        break;
      }

      case "tag": {
        const id = args[1];
        const tags = nonFlagArgs(args, 2);
        if (!id || tags.length === 0) {
          console.error(
            "Error: ID and at least one tag are required.\n  Usage: memos tag <id> <tag1> [tag2...]",
          );
          process.exit(1);
        }
        await memos.tag(id, tags);
        if (jsonFlag) {
          console.log(JSON.stringify({ id, tags, tagged: true }));
        } else {
          console.log(`Tagged ${id.slice(0, 8)} with: ${tags.join(", ")}`);
        }
        break;
      }

      case "untag": {
        const id = args[1];
        const tags = nonFlagArgs(args, 2);
        if (!id || tags.length === 0) {
          console.error(
            "Error: ID and at least one tag are required.\n  Usage: memos untag <id> <tag1> [tag2...]",
          );
          process.exit(1);
        }
        await memos.untag(id, tags);
        if (jsonFlag) {
          console.log(JSON.stringify({ id, tags, untagged: true }));
        } else {
          console.log(
            `Removed tags from ${id.slice(0, 8)}: ${tags.join(", ")}`,
          );
        }
        break;
      }

      case "list": {
        const tagIdx = args.indexOf("--tag");
        if (tagIdx === -1 || !args[tagIdx + 1]) {
          console.error(
            "Error: --tag is required.\n  Usage: memos list --tag <tag>",
          );
          process.exit(1);
        }
        const tag = args[tagIdx + 1];
        const nodes = await memos.listByTag(tag);
        if (jsonFlag) {
          console.log(JSON.stringify(nodes, null, 2));
        } else {
          if (nodes.length === 0) {
            console.log(`No memories with tag: ${tag}`);
          } else {
            console.log(`Found ${nodes.length} memories with tag "${tag}":\n`);
            for (const node of nodes) {
              console.log(
                `  [${node.type}] ${node.id.slice(0, 8)} — ${node.content.slice(0, 60)}`,
              );
            }
          }
        }
        break;
      }

      case "export": {
        const formatIdx = args.indexOf("--format");
        const format = formatIdx !== -1 ? args[formatIdx + 1] : "json";
        const outputIdx = args.indexOf("--output");
        const output = outputIdx !== -1 ? args[outputIdx + 1] : undefined;
        const tagIdx = args.indexOf("--tag");
        const tag = tagIdx !== -1 ? args[tagIdx + 1] : undefined;

        if (!["json", "markdown", "obsidian"].includes(format)) {
          console.error(
            `Error: Invalid format: ${format}. Use json, markdown, or obsidian.`,
          );
          process.exit(1);
        }

        const result = await memos.export({
          format: format as ExportFormat,
          output,
          tag,
        });
        if (jsonFlag) {
          console.log(JSON.stringify(result, null, 2));
        } else {
          if (format === "json") {
            // Write to file
            const outPath = output ?? "./memos-export/memories.json";
            const dir = dirname(outPath);
            if (!existsSync(dir)) {
              const fs = await import("fs");
              fs.mkdirSync(dir, { recursive: true });
            }
            writeFileSync(outPath, result.data);
            console.log(`Exported ${result.count} memories to ${outPath}`);
          } else {
            console.log(`Exported ${result.count} memories to ${result.data}/`);
          }
        }
        break;
      }

      case "backup": {
        const outputIdx = args.indexOf("--output");
        const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
        const defaultPath = `./memos-backup-${timestamp}.db`;
        const outputPath = outputIdx !== -1 ? args[outputIdx + 1] : defaultPath;

        const resolvedDb = resolve(
          dbPath ??
            (await import("path")).join(
              process.env.HOME || process.env.USERPROFILE || ".",
              ".memos/memos.db",
            ),
        );
        const resolvedOut = resolve(outputPath);

        if (!existsSync(resolvedDb)) {
          console.error(`Error: Database not found at ${resolvedDb}`);
          console.error(
            `Run 'memos init' to create a database, or pass --db <path> to use a different one.`,
          );
          process.exit(1);
        }

        // Close our own connection (flushing pending writes), then snapshot
        // through SQLite so commits still in another process's WAL are kept.
        await memos.close();

        const snapshot = snapshotStore(resolvedDb, resolvedOut, {
          ...(cipherKey ? { cipherKey } : {}),
        });

        const manifest = {
          timestamp: new Date().toISOString(),
          version: getSdkVersion(),
          nodeCount: snapshot.nodeCount,
          edgeCount: snapshot.edgeCount,
          dbSizeBytes: snapshot.bytes,
        };

        const manifestPath = `${resolvedOut}.manifest.json`;
        writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

        if (jsonFlag) {
          console.log(
            JSON.stringify({ backup: resolvedOut, manifest }, null, 2),
          );
        } else {
          console.log(`Backup created: ${resolvedOut}`);
          console.log(
            `  Nodes: ${manifest.nodeCount}, Edges: ${manifest.edgeCount}`,
          );
          console.log(
            `  DB size: ${(manifest.dbSizeBytes / 1024).toFixed(1)} KB`,
          );
          console.log(`  Manifest: ${manifestPath}`);
        }
        break;
      }

      case "restore": {
        const path = args[1];
        if (!path) {
          console.error(
            "Error: backup path is required.\n  Usage: memos restore <path>",
          );
          process.exit(1);
        }

        const resolvedBackup = resolve(path);
        const manifestPath = `${resolvedBackup}.manifest.json`;

        if (!existsSync(resolvedBackup)) {
          console.error(`Error: Backup file not found: ${resolvedBackup}`);
          process.exit(1);
        }

        // Validate manifest
        let manifest: Record<string, unknown> | null = null;
        if (existsSync(manifestPath)) {
          manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
          if (!jsonFlag && manifest) {
            console.log(`Backup manifest:`);
            console.log(`  Timestamp: ${manifest.timestamp}`);
            console.log(`  Version: ${manifest.version}`);
            console.log(
              `  Nodes: ${manifest.nodeCount}, Edges: ${manifest.edgeCount}`,
            );
          }
        }

        // Stop sweep, close DB
        await memos.close();

        const resolvedDb = resolve(
          dbPath ??
            (await import("path")).join(
              process.env.HOME || process.env.USERPROFILE || ".",
              ".memos/memos.db",
            ),
        );
        const dbDir = dirname(resolvedDb);
        if (!existsSync(dbDir)) {
          const fs = await import("fs");
          fs.mkdirSync(dbDir, { recursive: true });
        }

        const restored = restoreStore(resolvedBackup, resolvedDb, {
          ...(cipherKey ? { cipherKey } : {}),
        });

        if (jsonFlag) {
          console.log(
            JSON.stringify(
              {
                manifest,
                restored: resolvedDb,
                from: resolvedBackup,
                previous: restored.previousPath ?? null,
                nodeCount: restored.nodeCount,
                edgeCount: restored.edgeCount,
              },
              null,
              2,
            ),
          );
        } else {
          console.log(`\nRestored from: ${resolvedBackup}`);
          console.log(
            `  Nodes: ${restored.nodeCount}, Edges: ${restored.edgeCount}`,
          );
          if (restored.previousPath) {
            console.log(`  Previous store kept at: ${restored.previousPath}`);
          }
        }
        break;
      }

      case "explain-error": {
        // Handled before the store is opened (see the pre-init block above);
        // reaching here means the argument shape was unexpected.
        break;
      }

      case "doctor": {
        const jsonOut = jsonFlag;
        const report: Record<string, unknown> = {};
        const problems: string[] = [];
        const suggestions: string[] = [];
        // Playbook anchors appended to suggestions below; the full
        // Symptom → Diagnose → Fix entries live in docs/troubleshooting.md.
        const PLAYBOOK =
          "https://github.com/Markgatcha/memos/blob/main/docs/troubleshooting.md";
        // Opt-in: probing endpoints or a remote/downloading embedding
        // provider is a network call. The default doctor makes none.
        const networkProbes = args.includes("--network");

        // 0. Local checks (computed before the store was opened).
        const localChecks = doctorReport?.checks ?? [];
        report.checks = localChecks;
        if (!jsonOut) {
          console.log("memos doctor — local checks (no network)");
          for (const line of formatDoctorChecks(localChecks)) console.log(line);
          console.log("");
        }

        // 1. Store health.
        const diag = await memos.diagnostics();
        report.store = {
          totalMemories: diag.totalNodes,
          totalEdges: diag.totalEdges,
          nodesWithEmbeddings: diag.nodesWithEmbeddings,
          dbSizeBytes: diag.dbSizeBytes ?? null,
        };
        if (jsonOut) {
          // detailed JSON path prints below
        } else {
          console.log(
            `Store: ${diag.totalNodes} memories, ${diag.totalEdges} edges, ` +
              `${diag.nodesWithEmbeddings} with embeddings.`,
          );
        }

        // 2. Embedding coverage — partial coverage silently weakens the
        //    semantic leg.
        if (diag.totalNodes > 0 && diag.nodesWithEmbeddings < diag.totalNodes) {
          problems.push(
            `[MEMOS-E111] Only ${diag.nodesWithEmbeddings}/${diag.totalNodes} memories have embeddings.`,
          );
          suggestions.push(
            `Run \`memos reindex-embeddings\` to backfill missing vectors. ` +
              `Playbook: ${PLAYBOOK}#search-returns-nothing-or-weak-results`,
          );
        }

        // 3. Embedding model mix — mixed models mean the semantic leg is
        //    comparing against a subset only.
        const storage = (memos as unknown as { storage: SQLiteStorage })
          .storage;
        if (storage.getEmbeddingModelCounts) {
          const counts: Array<{ model: string; count: number }> =
            (await storage.getEmbeddingModelCounts?.()) ?? [];
          report.embeddingModels = counts;
          if (counts.length > 1) {
            problems.push(
              `[MEMOS-E112] Embeddings from ${counts.length} different models: ` +
                counts
                  .map(
                    (c: { model: string; count: number }) =>
                      `${c.model}×${c.count}`,
                  )
                  .join(", ") +
                " — vectors from different models are never compared.",
            );
            suggestions.push(
              "Run `memos reindex-embeddings --purge-stale` after switching models. " +
                `Playbook: ${PLAYBOOK}#search-returns-nothing-or-weak-results`,
            );
          }
          const activeEmbedding = memos.getEmbeddingRuntimeInfo();
          if (
            activeEmbedding &&
            !activeEmbedding.fallbackActive &&
            counts.length > 0
          ) {
            const stale = counts.filter(
              (c: { model: string; count: number }) =>
                c.model !== activeEmbedding.resolvedModel,
            );
            if (stale.length > 0) {
              problems.push(
                `[MEMOS-E112] ${stale.reduce((sum, c) => sum + c.count, 0)} stored vector(s) ` +
                  `use a different model than the active provider ` +
                  `(${activeEmbedding.resolvedModel}). Those vectors are ` +
                  "invisible to the semantic leg until reindexed.",
              );
              suggestions.push(
                "Run `memos reindex-embeddings --purge-stale` after changing the " +
                  "embedding model (including the default Model2Vec provider). " +
                  `Playbook: ${PLAYBOOK}#search-returns-nothing-or-weak-results`,
              );
            }
          }
          if (!jsonOut) {
            console.log(
              "Embedding models: " +
                (counts.length
                  ? counts
                      .map(
                        (c: { model: string; count: number }) =>
                          `${c.model} (${c.count})`,
                      )
                      .join(", ")
                  : "none stored"),
            );
          }
        }

        // 3b. ANN backend status (only meaningful for semanticScan: "ann").
        const vectorIndex = storage.getVectorIndexStatus?.();
        if (vectorIndex) {
          report.vectorIndex = vectorIndex;
          if (!jsonOut && vectorIndex.mode !== "exact") {
            console.log(
              `Vector index: ${vectorIndex.mode}` +
                (vectorIndex.mode === "ann"
                  ? ` (${vectorIndex.enabled ? `enabled, ${vectorIndex.indexes.length} index(es)` : "unavailable"})`
                  : ""),
            );
          }
          if (vectorIndex.mode === "ann" && !vectorIndex.enabled) {
            problems.push(
              `ANN mode requested but sqlite-vec did not load: ${vectorIndex.error ?? "unknown error"}.`,
            );
            suggestions.push(
              'Install the optional `sqlite-vec` package (or use `semanticScan: "auto"`). ' +
                `Playbook: ${PLAYBOOK}#search-returns-nothing-or-weak-results`,
            );
          }
        }

        // 4. Provider probe — embed one query and report what actually loaded.
        const embeddings = resolveCliEmbeddingsConfig(
          projectConfig?.embeddings,
        );
        if (!networkProbes && embeddings?.provider && embeddings.baseUrl) {
          if (!jsonOut) {
            console.log(
              "Embedding endpoint: configured, not probed (pass --network to probe it).",
            );
          }
        } else if (embeddings?.provider && embeddings.baseUrl) {
          const started = Date.now();
          try {
            const probe = await fetch(
              `${embeddings.baseUrl.replace(/\/+$/, "")}/models`,
              { signal: AbortSignal.timeout(4_000) },
            );
            report.embeddingEndpoint = {
              url: embeddings.baseUrl,
              reachable: probe.ok,
              ms: Date.now() - started,
            };
            if (!jsonOut) {
              console.log(
                `Embedding endpoint ${embeddings.baseUrl}: reachable (${probe.status}) in ${Date.now() - started}ms.`,
              );
            }
          } catch (err) {
            problems.push(
              `Embedding endpoint ${embeddings.baseUrl} unreachable: ` +
                `${err instanceof Error ? err.message : String(err)}`,
            );
            suggestions.push(
              "Start llama-server (--embedding) or unset MEMOS_EMBEDDING_* to fall back to the hash embedder. " +
                `Playbook: ${PLAYBOOK}#search-returns-nothing-or-weak-results`,
            );
          }
        } else {
          // Default path (no MEMOS_EMBEDDING_*): the SDK resolves its
          // default provider during the semantic probe below; the
          // runtime-info report after step 5 shows what actually loaded.
        }

        // 5. Semantic probe — does a search actually come back? Only the
        //    bundled offline providers run without --network: any other
        //    provider may call an API or download a model to embed the query.
        const offlineProvider =
          !embeddings?.provider ||
          embeddings.provider === "model2vec" ||
          embeddings.provider === "local-hash";
        if (networkProbes || offlineProvider) {
          const t0 = Date.now();
          const probeResults = await memos.search({
            query: "doctor connectivity probe",
            limit: 1,
          });
          report.semanticProbe = {
            ok: true,
            ms: Date.now() - t0,
            hits: probeResults.length,
          };
          if (!jsonOut) {
            console.log(
              `Semantic search probe: ok (${Date.now() - t0}ms, ${probeResults.length} candidate).`,
            );
          }
        } else {
          report.semanticProbe = { ok: null, skipped: "needs --network" };
          if (!jsonOut) {
            console.log(
              "Semantic search probe: skipped — the configured provider may use the network (pass --network).",
            );
          }
        }

        // 5b. Provider runtime + loud health. The semantic probe above forced
        // the provider to resolve, so fallbackActive is accurate here.
        const info = memos.getEmbeddingRuntimeInfo();
        report.embeddingProvider = info;
        const embeddingHealth = memos.getEmbeddingHealth();
        report.embeddingHealth = embeddingHealth;
        if (!jsonOut) {
          console.log(
            `Semantic search: ${embeddingHealth.status.toUpperCase()} — ${embeddingHealth.message}`,
          );
        }
        if (embeddingHealth.status === "degraded") {
          problems.push(embeddingHealth.message);
          suggestions.push(
            (embeddingHealth.fix ??
              "Install a real local embedding provider, then reindex.") +
              ` Playbook: ${PLAYBOOK}#embeddings-silently-fell-back-to-local-hash`,
          );
        } else if (embeddingHealth.status === "disabled") {
          suggestions.push(
            embeddingHealth.fix ??
              "Enable embeddings in your MemOS config for semantic recall.",
          );
        }

        // 6. Rerank endpoint probe (when configured).
        const rerankUrl = process.env.MEMOS_RERANK_URL;
        if (rerankUrl && !networkProbes) {
          if (!jsonOut) {
            console.log(
              "Rerank endpoint: configured, not probed (pass --network to probe it).",
            );
          }
        } else if (rerankUrl) {
          try {
            const started = Date.now();
            await fetch(`${rerankUrl.replace(/\/+$/, "")}/health`, {
              signal: AbortSignal.timeout(4_000),
            });
            report.rerank = {
              url: rerankUrl,
              reachable: true,
              ms: Date.now() - started,
            };
            if (!jsonOut) {
              console.log(`Rerank endpoint ${rerankUrl}: reachable.`);
            }
          } catch {
            problems.push(
              `Rerank endpoint ${rerankUrl} unreachable — reranking will silently fall back.`,
            );
            suggestions.push(
              `Rerank is optional — an unreachable endpoint means reranking silently falls back to the base ranking. ` +
                `Playbook: ${PLAYBOOK}#search-returns-nothing-or-weak-results`,
            );
          }
        }

        // Same sanitized shape as the store-failure branch: crash reports
        // retain raw arguments, which can quote memory text, so output is
        // reduced to code + catalogue summary + time + command.
        const lastCrash = readRecentErrors(undefined, 1)[0] ?? null;
        if (lastCrash) {
          report.lastCrash = lastCrash;
          const explainer = explainErrorCode(lastCrash.code);
          if (explainer) report.lastCrashExplainer = explainer;
          if (!jsonOut) {
            console.log(
              `Last crash: [${lastCrash.code}] ${lastCrash.summary} ` +
                `(${lastCrash.at ?? "unknown"})`,
            );
            if (explainer) {
              console.log(
                `  what probably went wrong: ${explainer.explanation}`,
              );
              console.log(
                `  run \`memos explain-error ${explainer.code}\` for causes and fixes`,
              );
            }
          }
        }

        report.problems = problems;
        report.suggestions = suggestions;
        const failed = localChecks.filter((c) => c.status === "fail").length;
        const warned =
          localChecks.filter((c) => c.status === "warn").length +
          problems.length;
        report.summary = { fail: failed, warn: warned };
        if (jsonOut) {
          console.log(JSON.stringify(report, null, 2));
        } else {
          if (failed === 0 && warned === 0) {
            console.log("Doctor: no problems found.");
          } else {
            console.log(`Doctor: ${failed} fail, ${warned} warn.`);
            for (const problem of problems) console.log(`  - ${problem}`);
            for (const line of formatDoctorFixes(localChecks))
              console.log(line);
            for (const suggestion of suggestions)
              console.log(`  → ${suggestion}`);
          }
        }
        process.exitCode = doctorExitCode(localChecks);
        break;
      }

      case "reindex-embeddings": {
        const purgeStale = args.includes("--purge-stale");
        try {
          const result = await memos.reindexEmbeddings({ purgeStale });
          if (jsonFlag) {
            console.log(JSON.stringify(result));
          } else {
            console.log(
              `Re-embedded ${result.reembedded} memories with "${result.model}"` +
                `${result.purged ? `, purged ${result.purged} stale vectors` : ""}` +
                `${result.failed ? `, ${result.failed} FAILED` : ""}.`,
            );
          }
        } catch (err) {
          console.error(
            `Error: ${err instanceof Error ? err.message : String(err)}`,
          );
          process.exit(1);
        }
        break;
      }

      case "init": {
        await runInitWizard(args);
        break;
      }

      case "demo": {
        // A 30-second proof of the core promise: store, recall, restart,
        // recall again. Uses a temporary database so a demo never pollutes
        // the user's real memory store.
        const { mkdtempSync, rmSync } = await import("node:fs");
        const { tmpdir } = await import("node:os");
        const dir = mkdtempSync(join(tmpdir(), "memos-demo-"));
        const demoDb = join(dir, "demo.db");
        const demoEmbeddings = resolveCliEmbeddingsConfig(
          projectConfig?.embeddings,
        );
        const createDemo = (): MemOS =>
          new MemOS({
            dbPath: demoDb,
            ...(demoEmbeddings ? { embeddings: demoEmbeddings } : {}),
          });
        let demo: MemOS | null = null;
        let reopened: MemOS | null = null;
        try {
          demo = createDemo();
          await demo.init();
          const seeds = [
            {
              content: "The user prefers dark mode in editors and terminals.",
              type: "preference" as const,
            },
            {
              content: "The deploy window is Friday at 14:00 UTC.",
              type: "fact" as const,
            },
            {
              content: "The project uses TypeScript, React, and SQLite.",
              type: "context" as const,
            },
          ];
          const ids: string[] = [];
          for (const seed of seeds) {
            const { node } = await demo.store(seed.content, {
              type: seed.type,
            });
            ids.push(node.id);
          }
          const queries = [
            { query: "what theme does the user like?", expected: ids[0]! },
            { query: "when is the deploy window?", expected: ids[1]! },
          ];
          const results: Array<{
            query: string;
            hit: boolean;
            top: string | null;
            score: number | null;
          }> = [];
          for (const probe of queries) {
            const hits = await demo.search({
              query: probe.query,
              limit: 3,
            });
            results.push({
              query: probe.query,
              hit: hits.some((hit) => hit.node.id === probe.expected),
              top: hits[0]?.node.content ?? null,
              score: hits[0]?.score ?? null,
            });
          }
          const embeddingHealth = demo.getEmbeddingHealth();
          await demo.close();
          demo = null;

          // Fresh process, same file: this is the promise, not a cache hit.
          reopened = createDemo();
          await reopened.init();
          const afterRestart = await reopened.search({
            query: "what theme does the user like?",
            limit: 3,
          });
          const survivedRestart = afterRestart.some(
            (hit) => hit.node.id === ids[0],
          );

          if (jsonFlag) {
            console.log(
              JSON.stringify(
                {
                  dbPath: demoDb,
                  stored: seeds.length,
                  queries: results,
                  survivedRestart,
                  embeddingHealth,
                },
                null,
                2,
              ),
            );
          } else {
            console.log(
              "MemOS demo — temporary database, removed when this finishes.\n",
            );
            for (const seed of seeds) console.log(`  stored: ${seed.content}`);
            for (const result of results) {
              console.log(
                `  search "${result.query}" -> ${result.hit ? "HIT" : "MISS"}` +
                  (result.top ? `: ${result.top}` : ""),
              );
            }
            console.log(
              `  restart proof: ${survivedRestart ? "memory survived a fresh process" : "FAILED"}`,
            );
            console.log(
              `  semantic search: ${embeddingHealth.status.toUpperCase()} — ${embeddingHealth.message}`,
            );
            if (embeddingHealth.fix)
              console.log(`  fix: ${embeddingHealth.fix}`);
            console.log(
              "\nNext: `memos init` to configure your real store, or `memos connect claude-code` to wire an agent.",
            );
          }
          if (!survivedRestart) process.exit(1);
        } finally {
          try {
            await demo?.close();
          } catch {
            // already closed
          }
          try {
            await reopened?.close();
          } catch {
            // already closed
          }
          rmSync(dir, { recursive: true, force: true });
        }
        break;
      }

      case "connect": {
        const target = (args[1] ?? "").toLowerCase();
        const write = args.includes("--write");
        const force = args.includes("--force");
        const { getMcpTools } = await import("./mcp.js");
        const result = connectTarget(target, {
          dbPath,
          toolNames: getMcpTools().map((t) => t.name),
        });
        if (!result) break;
        if (!write) {
          console.log(result.instructions);
          if (result.configPath) {
            console.log(
              "\nRe-run with --write to write the config file directly " +
                "(add --force to overwrite an existing file).",
            );
          } else {
            console.log(
              "\nThis harness merges MCP servers into an existing config; " +
                "paste the block above rather than replacing the file.",
            );
          }
          break;
        }
        if (!result.configPath) {
          console.log(result.instructions);
          console.log(
            "\nNo safe whole-file write for this harness. Paste the block above.",
          );
          break;
        }
        if (existsSyncSafe(result.configPath) && !force) {
          console.error(
            `Error: ${result.configPath} already exists. Re-run with --force to overwrite.`,
          );
          process.exit(1);
        }
        try {
          writeFileSafe(result.configPath, result.fileContents ?? "");
          console.log(`Wrote ${result.configPath}.`);
          console.log(
            "Restart the harness so it picks up the new MCP server. " +
              "All data stays in the local SQLite store.",
          );
        } catch (err) {
          console.error(
            `Error writing ${result.configPath}: ${err instanceof Error ? err.message : String(err)}`,
          );
          process.exit(1);
        }
        break;
      }

      case "extract-facts": {
        // `memos extract-facts --transcript <path>` — extract durable facts
        // from a session transcript and store them.
        const transcriptIdx = args.indexOf("--transcript");
        const transcriptPath =
          transcriptIdx !== -1 ? args[transcriptIdx + 1] : undefined;
        const nsIdx = args.indexOf("--namespace");
        const namespace = nsIdx !== -1 ? args[nsIdx + 1] : "default";
        const confIdx = args.indexOf("--min-confidence");
        const minConfidence =
          confIdx !== -1 ? parseFloat(args[confIdx + 1]) : 0.6;
        const dryRun = args.includes("--dry-run");

        if (!transcriptPath) {
          console.error(
            "Error: --transcript <path> is required.\n" +
              "  Usage: memos extract-facts --transcript <path> [--namespace <ns>] [--min-confidence <n>] [--dry-run]",
          );
          process.exit(1);
        }

        const { parseTranscriptFile } = await import("./session-hooks.js");
        let messages;
        try {
          // Claude Code JSONL first; falls back to plain text when the
          // JSONL parse yields no messages (parseTranscriptFile).
          messages = parseTranscriptFile(transcriptPath);
        } catch (err) {
          console.error(
            `Error reading transcript: ${err instanceof Error ? err.message : String(err)}`,
          );
          process.exit(1);
        }

        if (messages.length === 0) {
          console.log("No messages found in transcript.");
          break;
        }

        const result = await memos.extractFacts(messages, {
          autoStore: !dryRun,
          minConfidence,
          namespace,
        });

        if (jsonFlag) {
          console.log(
            JSON.stringify({
              facts: result.facts.length,
              stored: result.storedIds.length,
              duplicates: result.duplicates,
              dryRun,
            }),
          );
        } else {
          console.log(
            `Extracted ${result.facts.length} fact(s)` +
              (dryRun
                ? " (dry run, not stored)."
                : `, stored ${result.storedIds.length} (${result.duplicates} duplicates skipped).`),
          );
        }
        break;
      }

      case "session-hook": {
        // `memos session-hook` — session-end hook entrypoint.
        // Claude Code: reads hook JSON from stdin, extracts the transcript
        // path. OpenCode: the generated plugin passes --opencode-session
        // <id>. Stores durable facts. Fail-open: never break teardown.
        if (process.env.MEMOS_SKIP_SESSION_HOOK === "1") {
          if (!jsonFlag)
            console.log("Session hook skipped (MEMOS_SKIP_SESSION_HOOK=1).");
          break;
        }

        const { parseTranscriptFile, findOpenCodeSessionMessages } =
          await import("./session-hooks.js");
        const { readFileSync } = await import("node:fs");

        const ocIdx = args.indexOf("--opencode-session");
        const openCodeSessionId = ocIdx !== -1 ? args[ocIdx + 1] : undefined;

        const nsIdx = args.indexOf("--namespace");
        const namespace = nsIdx !== -1 ? args[nsIdx + 1] : "default";

        try {
          let messages;
          if (openCodeSessionId) {
            // OpenCode path: look the ended session up in OpenCode's
            // data dir ($XDG_DATA_HOME/opencode or the platform default).
            messages = findOpenCodeSessionMessages(openCodeSessionId);
            if (messages.length === 0) {
              // Fail-open: session data not found (custom location,
              // already cleaned up, …) — nothing to extract.
              if (!jsonFlag)
                console.log(
                  "Session hook: OpenCode session not found, nothing to extract.",
                );
              break;
            }
          } else {
            // Read hook input from stdin (Claude Code passes JSON).
            let input: any = {};
            try {
              const stdin = readFileSync(0, "utf-8").trim();
              if (stdin) input = JSON.parse(stdin);
            } catch {
              // No stdin or invalid JSON — try --transcript flag instead.
            }

            const transcriptIdx = args.indexOf("--transcript");
            const transcriptPath =
              (transcriptIdx !== -1 ? args[transcriptIdx + 1] : undefined) ??
              input.transcript_path;

            if (!transcriptPath) {
              // Fail-open: no transcript available, nothing to do.
              if (!jsonFlag)
                console.log(
                  "Session hook: no transcript path, nothing to extract.",
                );
              break;
            }

            // Claude JSONL first, plain-text fallback when it yields nothing.
            messages = parseTranscriptFile(transcriptPath);
          }
          if (messages.length === 0) break;

          const result = await memos.extractFacts(messages, {
            autoStore: true,
            minConfidence: 0.6,
            namespace,
          });

          if (jsonFlag) {
            console.log(
              JSON.stringify({
                ok: true,
                facts: result.facts.length,
                stored: result.storedIds.length,
                duplicates: result.duplicates,
              }),
            );
          } else {
            console.log(
              `Session hook: extracted ${result.facts.length} fact(s), stored ${result.storedIds.length}.`,
            );
          }
        } catch (err) {
          // Fail-open: log but don't break session teardown.
          console.error(
            `Session hook failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        break;
      }

      case "dashboard": {
        // `memos dashboard` — start a local web dashboard.
        const portIdx = args.indexOf("--port");
        const port =
          portIdx !== -1 ? parseInt(args[portIdx + 1], 10) : undefined;
        const noOpen = args.includes("--no-open");

        const { startDashboard } = await import("./dashboard.js");
        const { url, close } = await startDashboard(memos, {
          ...(port !== undefined && !Number.isNaN(port) ? { port } : {}),
        });

        console.log(`\nMemOS dashboard running at ${url}`);
        console.log("Press Ctrl+C to stop.\n");

        if (!noOpen) {
          // Try to open the browser (fail silently if unavailable).
          const { exec } = await import("node:child_process");
          const openCmd =
            process.platform === "darwin"
              ? "open"
              : process.platform === "win32"
                ? "start"
                : "xdg-open";
          exec(`${openCmd} "${url}"`, () => {});
        }

        // Keep running until interrupted.
        await new Promise<void>((resolve) => {
          const shutdown = async () => {
            await close();
            resolve();
          };
          process.once("SIGINT", shutdown);
          process.once("SIGTERM", shutdown);
        });
        break;
      }

      case "log": {
        // `memos log verify|show|checkpoint` — tamper-evident mutation log.
        const subcommand = args[1];
        const getFlag = (name: string): string | undefined => {
          const idx = args.indexOf(name);
          return idx !== -1 ? args[idx + 1] : undefined;
        };

        if (subcommand === "verify") {
          const result = await memos.verifyTamperLog({
            expectTip: getFlag("--expect"),
          });
          if (jsonFlag) {
            console.log(JSON.stringify(result, null, 2));
            break;
          }
          if (!result.supported) {
            console.log("Tamper log not supported by this storage backend.");
            break;
          }
          console.log(
            `Tamper log: ${result.entriesChecked} entries checked, ${result.unloggedNodes} pre-log node(s).`,
          );
          if (result.legacyEntries > 0) {
            console.log(
              `${result.legacyEntries} ${result.legacyEntries === 1 ? "entry predates" : "entries predate"} the full-state format: chain linkage verified, content cross-checked.`,
            );
          }
          if (result.ok) {
            console.log(
              "OK — chain intact, all nodes match their log entries.",
            );
          } else {
            console.log("FAILED — tampering detected:");
            for (const issue of result.issues) {
              console.log(`  [${issue.kind}] ${issue.detail}`);
            }
            process.exit(1);
          }
          break;
        }

        if (subcommand === "show") {
          const entries = await memos.readTamperLog();
          if (entries.length === 0) {
            console.log(
              "Tamper log is empty or not supported by this storage backend.",
            );
            break;
          }
          const limit = Math.max(1, parseInt(getFlag("--limit") ?? "20", 10));
          const tail = entries.slice(-limit);
          if (jsonFlag) {
            console.log(JSON.stringify(tail, null, 2));
            break;
          }
          for (const e of tail) {
            console.log(
              `#${e.seq} [${new Date(e.ts).toISOString()}] ${e.op} ${e.nodeId.slice(0, 8)} state:${e.nodeHash.slice(0, 12)} entry:${e.entryHash.slice(0, 12)}`,
            );
          }
          break;
        }

        if (subcommand === "checkpoint") {
          const result = await memos.verifyTamperLog();
          if (!result.supported) {
            console.log("Tamper log not supported by this storage backend.");
            break;
          }
          if (jsonFlag) {
            console.log(JSON.stringify({ tipHash: result.tipHash }, null, 2));
            break;
          }
          if (!result.ok) {
            console.error(
              "Refusing to checkpoint a broken chain — run `memos log verify` first.",
            );
            process.exit(1);
          }
          console.log(result.tipHash ?? "(empty log — nothing to anchor yet)");
          console.log(
            "Write this hash down somewhere the DB writer can't reach (paper, another machine, a signed commit).",
          );
          console.log(
            "Later: `memos log verify --expect <hash>` proves the chain still ends here.",
          );
          break;
        }

        console.error(
          "Error: unknown log subcommand.\n  Usage: memos log <verify [--expect <hash>]|show [--limit N]|checkpoint>",
        );
        process.exit(1);
      }

      case "sync": {
        // `memos sync export|import|status` — encrypted cross-machine sync.
        const subcommand = args[1];
        const {
          createBundle,
          decryptBundle,
          writeBundle,
          readBundle,
          importRecords,
        } = await import("./sync.js");

        const getFlag = (name: string): string | undefined => {
          const idx = args.indexOf(name);
          return idx !== -1 ? args[idx + 1] : undefined;
        };

        if (subcommand === "export") {
          const output = getFlag("--output");
          if (!output) {
            console.error(
              "Error: --output <file> is required.\n  Usage: memos sync export --output <file> [--passphrase <passphrase>|--passphrase-file <path>]",
            );
            process.exit(1);
          }
          const key = await resolveSyncKeyInteractive({
            passphrase: getFlag("--passphrase"),
            passphraseFile: getFlag("--passphrase-file"),
          });

          const graph = await memos.getGraph();
          // Export the full record: everything lands inside the
          // encrypted payload (v2 bundle) — no plaintext IDs/timestamps.
          const records = (graph.nodes ?? []).map((n) => ({
            id: n.id,
            content: n.content,
            summary: n.summary,
            type: n.type,
            tags: n.tags ?? [],
            importance: n.importance ?? 0.5,
            createdAt: n.createdAt,
            updatedAt: n.updatedAt,
            namespace: n.namespace ?? "default",
            metadata: n.metadata ?? {},
            source: n.source,
            provenance: n.provenance,
            pool: n.pool,
            expiresAt: n.expiresAt ?? null,
            validFrom: n.validFrom ?? null,
            validTo: n.validTo ?? null,
            harness: n.harness,
          }));

          const bundle = createBundle(records, key);
          writeBundle(output, bundle);
          console.log(
            `Exported ${records.length} memories to ${output} (encrypted).`,
          );
          break;
        }

        if (subcommand === "import") {
          const input = getFlag("--input");
          if (!input) {
            console.error(
              "Error: --input <file> is required.\n  Usage: memos sync import --input <file> [--strategy skip-existing|last-write-wins]",
            );
            process.exit(1);
          }
          const strategy = (getFlag("--strategy") ?? "skip-existing") as
            "skip-existing" | "last-write-wins";
          if (strategy !== "skip-existing" && strategy !== "last-write-wins") {
            console.error(
              "Error: --strategy must be skip-existing or last-write-wins",
            );
            process.exit(1);
          }
          const key = await resolveSyncKeyInteractive({
            passphrase: getFlag("--passphrase"),
            passphraseFile: getFlag("--passphrase-file"),
          });

          const bundle = readBundle(input);
          let records;
          try {
            records = decryptBundle(bundle, key);
          } catch (err) {
            console.error(
              `Error: failed to decrypt bundle (wrong key?): ${err instanceof Error ? err.message : String(err)}`,
            );
            process.exit(1);
          }

          const { imported, skipped, updated, errors } = await importRecords(
            memos,
            records,
            strategy,
          );

          if (jsonFlag) {
            console.log(JSON.stringify({ imported, skipped, updated, errors }));
          } else {
            console.log(
              `Import complete: ${imported} imported, ${skipped} skipped, ${updated} updated.`,
            );
            if (errors.length > 0) {
              console.log(`Errors: ${errors.length}`);
              errors.slice(0, 5).forEach((e) => console.log(`  ${e}`));
            }
          }
          break;
        }

        if (subcommand === "status") {
          const input = getFlag("--input");
          if (!input) {
            console.error(
              "Error: --input <file> is required.\n  Usage: memos sync status --input <file>",
            );
            process.exit(1);
          }
          const bundle = readBundle(input);
          console.log(
            `Bundle: ${bundle.records.length} records, exported ${bundle.exportedAt}`,
          );
          console.log(`Version: ${bundle.version}`);
          // Don't decrypt — just show metadata (key not required for status)
          break;
        }

        console.error(
          "Error: subcommand required.\n" +
            "  Usage: memos sync <export|import|status> [options]\n" +
            "  See: memos sync --help",
        );
        process.exit(1);
        break;
      }

      case "trio": {
        // Boot the full AI Trio: MemOS (this process, memory) + LLM-Guardian
        // (optimization) + Universal-MCP-Toolkit (tools). With `--up` the
        // command locates the sibling repos and spawns Guardian + UMT from
        // their entrypoints; without it, it prints the compose plan.
        const up = args.includes("--up");
        const flagIdx = (name: string) =>
          args.indexOf(name) !== -1 ? args[args.indexOf(name) + 1] : undefined;
        const home = process.env.HOME || process.env.USERPROFILE || ".";
        const candidates = [
          flagIdx("--guardian"),
          flagIdx("--umt"),
          join(home, "llm-guardian"),
          join(home, "universal-mcp-toolkit"),
          resolve(process.cwd(), "..", "llm-guardian"),
          resolve(process.cwd(), "..", "universal-mcp-toolkit"),
        ].filter(Boolean) as string[];
        const findRepo = (name: string) =>
          candidates.find(
            (c) => existsSync(join(c, "package.json")) && c.includes(name),
          );
        const guardian = findRepo("llm-guardian");
        const umt = findRepo("universal-mcp-toolkit");

        if (!jsonFlag) {
          console.log("AI Trio — compose plan:");
          console.log(
            `  [memory]     memos   (this process)  db=${dbPath ?? join(home, ".memos/memos.db")}`,
          );
          console.log(
            `  [optimize]   llm-guardian  ${guardian ? `→ ${guardian}` : "(not found; pass --guardian <path>)"}`,
          );
          console.log(
            `  [tools]      universal-mcp-toolkit  ${umt ? `→ ${umt}` : "(not found; pass --umt <path>)"}`,
          );
        }

        if (!up) {
          if (!jsonFlag)
            console.log(
              "\nRun with --up to launch Guardian + UMT alongside this MemOS instance.",
            );
          break;
        }

        const children: ChildProcess[] = [];
        const spawn = async (
          cmd: string,
          cwd: string,
          env: Record<string, string>,
        ) => {
          const { spawn: _spawn } = await import("child_process");
          const child = _spawn(cmd, ["run", "start"], {
            cwd,
            env: { ...process.env, ...env },
            stdio: "inherit" as const,
            shell: true,
          });
          child.on("error", (err: Error) => {
            console.error(`Failed to launch ${cmd} in ${cwd}: ${err.message}`);
          });
          children.push(child);
          return child;
        };

        // Guardian must run under Node (not Bun) when MemOS memory is enabled,
        // because MemOS uses better-sqlite3 — a native Node module Bun cannot
        // load. If the user has not set MemOS env vars (standalone Guardian),
        // Bun is fine and faster to start.
        const memosEnabled =
          !!process.env.MEMOS_NAMESPACE ||
          !!process.env.MEMOS_STORAGE_PATH ||
          !!dbPath;
        if (guardian) {
          const guardianEnv: Record<string, string> = {};
          if (memosEnabled) {
            guardianEnv.MEMOS_NAMESPACE =
              process.env.MEMOS_NAMESPACE || "default";
            guardianEnv.MEMOS_STORAGE_PATH =
              process.env.MEMOS_STORAGE_PATH ||
              dbPath ||
              join(home, ".memos/memos.db");
          }
          await spawn(memosEnabled ? "node" : "bun", guardian, guardianEnv);
          if (!jsonFlag)
            console.log(
              `  → llm-guardian via ${memosEnabled ? "node" : "bun"}${memosEnabled ? " (MemOS memory enabled)" : ""}`,
            );
        } else if (!jsonFlag) {
          console.warn(
            "  ⚠ skipping llm-guardian: not found. Pass --guardian <path> or clone it next to memos.",
          );
        }

        if (umt) {
          await spawn("npx", umt, {});
        } else if (!jsonFlag) {
          console.warn(
            "  ⚠ skipping universal-mcp-toolkit: not found. Pass --umt <path> or clone it next to memos.",
          );
        }

        if (!guardian && !umt) {
          console.error(
            "Error: no sibling repos located. Clone llm-guardian and/or universal-mcp-toolkit next to memos, or pass --guardian / --umt.",
          );
          process.exit(1);
        }

        if (!jsonFlag && (guardian || umt))
          console.log(
            "\nAI Trio is starting. MemOS is live (this process); Guardian + UMT launching above.",
          );

        const shutdown = () => {
          for (const c of children) c.kill();
          process.exit(0);
        };
        process.on("SIGINT", shutdown);
        process.on("SIGTERM", shutdown);
        // Keep the parent alive while children run.
        await new Promise(() => {});
        break;
      }

      default:
        console.error(`Unknown command: ${command}`);
        const suggestion = suggestCommand(command);
        if (suggestion) {
          console.error(`Did you mean "memos ${suggestion}"?`);
        }
        printHelp();
        process.exit(1);
    }
  } finally {
    // Only close if we haven't already (backup/restore handle their own close)
    if (command !== "backup" && command !== "restore") {
      try {
        await memos.close();
      } catch (closeErr) {
        // Never mask the original failure with a teardown failure.
        if (process.env.MEMOS_DEBUG === "1") {
          console.error(
            "MemOS close warning:",
            closeErr instanceof Error ? closeErr.message : String(closeErr),
          );
        }
      }
    }
  }
}

/**
 * Last-resort crash handler. Every unexpected failure — a rejected main(), an
 * uncaught exception in a callback, or an unhandled rejection anywhere in the
 * CLI (including the MCP stdio server) — renders the same structured card:
 * error code, what probably went wrong, what to do, and the redacted crash
 * report path. `--json` prints the machine-readable payload instead.
 */
function renderFatalCrash(err: unknown): void {
  const error = asMemOSError(err, "MEMOS_UNKNOWN", {
    command,
    dbPath: args.find((arg) => arg === "--db")
      ? args[args.indexOf("--db") + 1]
      : undefined,
  });
  const reportPath = writeCrashReport(error, {
    command,
    argv: args,
  });
  if (args.includes("--json")) {
    console.error(
      JSON.stringify(
        { ...errorPayload(error), crashReport: reportPath },
        null,
        2,
      ),
    );
  } else {
    console.error(
      formatErrorCard(error, {
        debug: process.env.MEMOS_DEBUG === "1",
        reportPath,
      }),
    );
  }
  process.exit(1);
}

process.on("uncaughtException", renderFatalCrash);
process.on("unhandledRejection", renderFatalCrash);

main().catch(renderFatalCrash);
