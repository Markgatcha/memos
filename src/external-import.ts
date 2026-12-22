/**
 * Parser for third-party AI memory exports — ChatGPT data exports and
 * Claude data exports — feeding `MemOS.importExternal`.
 *
 * The design goal is tolerance: vendor export shapes change without
 * notice, so the parser sniffs each item rather than trusting a fixed
 * schema, extracts whatever text fields exist, and reports what it
 * skipped. Recognized shapes:
 *
 * - ChatGPT data export (`conversations.json`): an array of
 *   `{ title, mapping: { <id>: { message: { author: { role }, content:
 *   { parts: string[] } } } } }` trees — user turns are extracted.
 * - Claude data export (`conversations.json`): an array of
 *   `{ name, chat_messages: [{ sender: "human", text, created_at }] }` —
 *   human turns are extracted. A directory export is scanned for every
 *   `*.json` / `*.jsonl` file and each candidate is sniffed.
 * - Slack export (directory): `channels.json` + `users.json` plus one
 *   folder per channel with per-day message files
 *   (`{ user, text, ts }`) — all messages are extracted with author and
 *   channel attribution.
 * - Flat memory lists: an array of strings or of objects with
 *   `content` / `text` / `title` / `memory` string fields (covers
 *   `memories.json`-style exports from both vendors).
 * - mem0 / OpenMemory exports: memories shaped
 *   `{ id, memory|text|content, metadata, categories, created_at }`
 *   (also wrapped as `{ results: [...] }` or `{ memories: [...] }`).
 *   Text → content, categories → tags, created_at → timestamp, metadata
 *   → nested `metadata.importMetadata`, id → `metadata.importId`.
 * - MemOS JSON exports (`memos export --format json`): an array of
 *   memory nodes. Ids, `createdAt`, validity window, type, and tags are
 *   restored so an export re-imports losslessly; trust signals
 *   (provenance tier, importance, quarantine state) are NOT carried —
 *   a file cannot vouch for itself.
 * - Wrapper objects: `{ conversations: [...] }`, `{ memories: [...] }`,
 *   or `{ results: [...] }`.
 *
 * Input decoding tolerates a UTF-8 BOM and falls back to JSON Lines
 * (one JSON value per line) when the text is not a single JSON value.
 *
 * Trust: everything imported is external data. `MemOS.importExternal`
 * stores it at the low-trust `imported` provenance tier, where the write
 * gate applies its stricter low-trust rules; `review: true` additionally
 * holds every item out of recall until a human approves it.
 *
 * Dedupe is by SHA-256 of the normalized content (NFC unicode,
 * whitespace-collapsed, lowercased), so the same message appearing in several files — or twice
 * in one export — is imported once.
 *
 * @module @mem-os/external-import
 */

import { createHash } from "node:crypto";

export type ExternalImportSource =
  "auto" | "chatgpt" | "claude" | "slack" | "generic" | "mem0" | "memos";
export type DetectedExportSource =
  "chatgpt" | "claude" | "slack" | "generic" | "mem0" | "memos";

/** `--source` values accepted for single-file imports. */
export const FILE_IMPORT_SOURCES = [
  "auto",
  "chatgpt",
  "claude",
  "generic",
  "mem0",
  "memos",
] as const;

/**
 * Largest export file `importExternal` will read. JSON.parse needs the
 * whole text in one V8 string (hard cap ~512 MiB) plus several times that
 * in heap, so bigger files fail with an opaque engine error — reject them
 * up front with an actionable message instead.
 */
export const MAX_IMPORT_FILE_BYTES = 256 * 1024 * 1024;

export interface ExternalMemoryItem {
  content: string;
  /** Creation timestamp in Unix ms, when the export carried one. */
  createdAt?: number;
  /** Human-readable author name, when the export carried one. */
  author?: string;
  /** Channel / conversation label, when the export carried one. */
  channel?: string;
  /** Conversation title, when the export carried one. */
  conversation?: string;
  /** Source-system id (mem0 memory id, MemOS node id). */
  id?: string;
  /** Tags carried by the export (mem0 categories, MemOS tags). */
  tags?: string[];
  /** Vendor metadata object (stored nested, never merged). */
  metadata?: Record<string, unknown>;
  /**
   * MemOS round-trip only: reuse `id` as the node id and `createdAt` as
   * the node creation time, and restore `type` / validity window /
   * namespace.
   */
  restoreIdentity?: boolean;
  type?: string;
  validFrom?: number | null;
  validTo?: number | null;
  namespace?: string;
  /** MemOS round-trip: expiry deadline in Unix seconds. */
  expiresAt?: number;
  /** MemOS round-trip: retrieval pool. */
  pool?: string;
}

export interface ParsedExternalExport {
  items: ExternalMemoryItem[];
  detected: DetectedExportSource;
  /** Items recognized structurally but yielding no usable text. */
  skipped: number;
}

const MIN_CONTENT_LENGTH = 3;
const DEFAULT_MAX_ITEMS = 500;
const MAX_TAGS_PER_ITEM = 32;
const MAX_TAG_LENGTH = 64;

/** Type guard for the `--source` values accepted by file imports. */
export function isFileImportSource(
  value: unknown,
): value is (typeof FILE_IMPORT_SOURCES)[number] {
  return (
    typeof value === "string" &&
    (FILE_IMPORT_SOURCES as readonly string[]).includes(value)
  );
}

/**
 * Decode export text: strips a UTF-8 BOM, parses it as one JSON value,
 * and falls back to JSON Lines when that fails and the first non-blank
 * line is itself a JSON object or array. Unparseable JSONL lines are
 * counted in `skipped`. Returns `error` when neither form parses.
 */
export function decodeExportText(
  text: string,
): { value: unknown; skipped: number } | { error: string } {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  try {
    return { value: JSON.parse(body), skipped: 0 };
  } catch (err) {
    // Any line may be malformed (including the first); the text counts
    // as JSON Lines when at least one line is a JSON object or array.
    const lines = body.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length > 1) {
      const values: unknown[] = [];
      let skipped = 0;
      let structured = false;
      for (const line of lines) {
        let value: unknown;
        try {
          value = JSON.parse(line);
        } catch {
          skipped += 1;
          continue;
        }
        if (value !== null && typeof value === "object") structured = true;
        values.push(value);
      }
      if (structured) return { value: values, skipped };
    }
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

/** Unix-ms timestamp from epoch seconds/ms or a date string. */
function parseTimestamp(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    // Heuristic: seconds vs milliseconds epochs.
    return value < 10_000_000_000 ? value * 1000 : value;
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }
  return undefined;
}

/**
 * Node ids restored from a MemOS export must be filename-safe: exports
 * and MemFS use the id in file paths, so a crafted id such as
 * `../../x` would escape the export directory. Unsafe ids are recorded
 * in `metadata.importId` and a fresh id is generated instead.
 */
const SAFE_NODE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export function isSafeNodeId(id: string): boolean {
  return SAFE_NODE_ID.test(id);
}

/** Tags exactly as `store()` would keep them: non-empty strings, deduped. */
function verbatimTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value.filter(
        (t): t is string => typeof t === "string" && t.trim().length > 0,
      ),
    ),
  ];
}

/** Trimmed, deduped, length-capped string tags. */
function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const tag = entry.trim();
    if (!tag || tag.length > MAX_TAG_LENGTH) continue;
    out.add(tag);
    if (out.size >= MAX_TAGS_PER_ITEM) break;
  }
  return [...out];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function firstString(
  record: Record<string, unknown>,
  keys: readonly string[],
): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (
      typeof value === "string" &&
      value.trim().length >= MIN_CONTENT_LENGTH
    ) {
      return value.trim();
    }
  }
  return undefined;
}

/** Extract user-turn texts from a ChatGPT conversation `mapping` tree. */
function parseChatGptMapping(
  mapping: unknown,
  conversation?: string,
): ExternalMemoryItem[] {
  const items: ExternalMemoryItem[] = [];
  if (!mapping || typeof mapping !== "object") return items;
  for (const node of Object.values(mapping as Record<string, unknown>)) {
    const record = asRecord(node);
    const message = record ? asRecord(record.message) : null;
    if (!message) continue;
    const author = asRecord(message.author);
    const role = author ? String(author.role ?? "") : "";
    if (role !== "user") continue;
    const content = asRecord(message.content);
    const parts = content?.parts;
    if (!Array.isArray(parts)) continue;
    const text = parts
      .filter(
        (p): p is string =>
          typeof p === "string" && p.trim().length >= MIN_CONTENT_LENGTH,
      )
      .join("\n")
      .trim();
    if (!text) continue;
    const createTime =
      typeof message.create_time === "number"
        ? message.create_time * 1000
        : undefined;
    items.push({
      content: text,
      ...(createTime ? { createdAt: createTime } : {}),
      ...(conversation ? { conversation } : {}),
    });
  }
  return items;
}

/** Extract human-turn texts from a Claude conversation export entry. */
function parseClaudeChatMessages(
  messages: unknown,
  conversation?: string,
): ExternalMemoryItem[] {
  const items: ExternalMemoryItem[] = [];
  if (!Array.isArray(messages)) return items;
  for (const message of messages) {
    const record = asRecord(message);
    if (!record) continue;
    const sender = String(record.sender ?? "");
    if (sender !== "human" && sender !== "user") continue;
    // Newer exports leave `text` empty and carry the turn in `content`
    // blocks (`[{ type: "text", text }]`).
    const flat = typeof record.text === "string" ? record.text.trim() : "";
    const text =
      flat.length >= MIN_CONTENT_LENGTH
        ? flat
        : (messageText(record.content) ?? "");
    if (text.length < MIN_CONTENT_LENGTH) continue;
    const createdAt = parseTimestamp(record.created_at);
    items.push({
      content: text,
      ...(createdAt ? { createdAt } : {}),
      ...(conversation ? { conversation } : {}),
    });
  }
  return items;
}

/** Flat memory entry: string or an object with a text-ish field. */
function parseGenericEntry(entry: unknown): ExternalMemoryItem | null {
  if (typeof entry === "string") {
    const text = entry.trim();
    return text.length >= MIN_CONTENT_LENGTH ? { content: text } : null;
  }
  const record = asRecord(entry);
  if (!record) return null;
  const text = firstString(record, [
    "content",
    "text",
    "title",
    "memory",
    "value",
  ]);
  if (!text) return null;
  let createdAt: number | undefined;
  for (const key of ["created_at", "createdAt", "create_time"]) {
    createdAt = parseTimestamp(record[key]);
    if (createdAt) break;
  }
  return { content: text, ...(createdAt ? { createdAt } : {}) };
}

/**
 * mem0 / OpenMemory memory: `{ id, memory|text|content, metadata,
 * categories, created_at }`. Requires a text field plus a mem0-specific
 * key, so plain `{ text }` lists stay generic.
 */
function looksLikeMem0(record: Record<string, unknown>): boolean {
  const hasText =
    typeof record.memory === "string" ||
    typeof record.text === "string" ||
    typeof record.content === "string";
  if (!hasText) return false;
  if (Array.isArray(record.categories)) return true;
  return (
    typeof record.memory === "string" &&
    ("hash" in record || "user_id" in record || "agent_id" in record)
  );
}

function parseMem0Entry(entry: unknown): ExternalMemoryItem | null {
  const record = asRecord(entry);
  if (!record) return parseGenericEntry(entry);
  const text = firstString(record, ["memory", "text", "content", "data"]);
  if (!text) return null;
  const id =
    typeof record.id === "string" || typeof record.id === "number"
      ? String(record.id)
      : undefined;
  const tags = stringList(record.categories);
  const metadata = asRecord(record.metadata);
  const createdAt =
    parseTimestamp(record.created_at) ?? parseTimestamp(record.createdAt);
  return {
    content: text,
    ...(id ? { id } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    ...(metadata && Object.keys(metadata).length > 0 ? { metadata } : {}),
    ...(createdAt ? { createdAt } : {}),
  };
}

const MEMOS_TYPES = new Set([
  "fact",
  "preference",
  "context",
  "relationship",
  "entity",
  "custom",
]);

const MEMOS_POOLS = new Set(["event", "note", "procedure", "visual"]);

/** A node from `memos export --format json`. */
function looksLikeMemosNode(record: Record<string, unknown>): boolean {
  return (
    typeof record.id === "string" &&
    typeof record.content === "string" &&
    typeof record.type === "string" &&
    typeof record.createdAt === "number" &&
    Array.isArray(record.tags)
  );
}

function optionalTime(value: unknown): number | null | undefined {
  if (value === null) return null;
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function parseMemosNode(entry: unknown): ExternalMemoryItem | null {
  const record = asRecord(entry);
  if (!record) return parseGenericEntry(entry);
  // Content is restored verbatim: `store()` accepted it as-is, so short
  // values ("42") and surrounding whitespace are part of the memory.
  const text = typeof record.content === "string" ? record.content : "";
  if (!text.trim()) return null;
  const id =
    typeof record.id === "string" && record.id.trim()
      ? record.id.trim()
      : undefined;
  const createdAt =
    typeof record.createdAt === "number" &&
    Number.isFinite(record.createdAt) &&
    record.createdAt > 0
      ? record.createdAt
      : undefined;
  const tags = verbatimTags(record.tags);
  const metadata = asRecord(record.metadata);
  const validFrom = optionalTime(record.validFrom);
  const validTo = optionalTime(record.validTo);
  const expiresAt = optionalTime(record.expiresAt);
  return {
    content: text,
    restoreIdentity: true,
    ...(typeof expiresAt === "number" && expiresAt > 0 ? { expiresAt } : {}),
    ...(typeof record.pool === "string" && MEMOS_POOLS.has(record.pool)
      ? { pool: record.pool }
      : {}),
    ...(id ? { id } : {}),
    ...(createdAt ? { createdAt } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    ...(metadata && Object.keys(metadata).length > 0 ? { metadata } : {}),
    ...(typeof record.type === "string" && MEMOS_TYPES.has(record.type)
      ? { type: record.type }
      : {}),
    ...(validFrom !== undefined ? { validFrom } : {}),
    ...(validTo !== undefined ? { validTo } : {}),
    ...(typeof record.namespace === "string" && record.namespace
      ? { namespace: record.namespace }
      : {}),
  };
}

/**
 * Parse a parsed-JSON export payload into memory items.
 *
 * @param raw — The decoded JSON value (or a JSON string).
 * @param source — `"auto"` sniffs the shape; explicit values force a
 *   parser (useful when auto-detection misreads a custom format).
 */
export function parseExternalMemoryExport(
  raw: unknown,
  source: ExternalImportSource = "auto",
  maxItems = DEFAULT_MAX_ITEMS,
): ParsedExternalExport {
  let payload: unknown = raw;
  let skipped = 0;
  if (typeof payload === "string") {
    const decoded = decodeExportText(payload);
    if ("error" in decoded) {
      return { items: [], detected: "generic", skipped: 1 };
    }
    payload = decoded.value;
    skipped += decoded.skipped;
  }

  let root = payload;
  let detected: DetectedExportSource = source === "auto" ? "generic" : source;

  // Unwrap container objects.
  if (!Array.isArray(root) && asRecord(root)) {
    const record = root as Record<string, unknown>;
    if (Array.isArray(record.conversations)) {
      root = record.conversations;
    } else if (Array.isArray(record.memories)) {
      root = record.memories;
    } else if (Array.isArray(record.results)) {
      // mem0 `get_all` / search API response shape.
      root = record.results;
    } else {
      // A single bare record (one-line JSON Lines, one mem0 memory).
      root = [record];
    }
  }

  const items: ExternalMemoryItem[] = [];
  const seen = new Set<string>();

  const push = (item: ExternalMemoryItem | null): void => {
    if (!item) {
      skipped += 1;
      return;
    }
    // Content-hash dedupe: the same message appearing twice in an export
    // (or across files in a directory scan) is imported once. MemOS
    // round-trips key on the node id instead — two nodes may legitimately
    // share content (e.g. in different namespaces).
    const key =
      item.restoreIdentity && item.id
        ? `id:${item.id}`
        : contentHash(item.content);
    if (seen.has(key)) {
      skipped += 1;
      return;
    }
    if (items.length >= maxItems) {
      skipped += 1;
      return;
    }
    seen.add(key);
    items.push(item);
  };

  if (Array.isArray(root)) {
    for (const entry of root) {
      const record = asRecord(entry);
      // Per-message lines (Claude Code session history, `{ role, content }`,
      // `{ sender, text }`) — user turns only, as for conversation trees.
      if (record && source !== "generic" && isMessageEnvelope(record)) {
        if (source === "auto" && asRecord(record.message)) detected = "claude";
        push(isUserTurn(record) ? parseMessageValue(record) : null);
        continue;
      }
      const isChatGpt =
        source === "chatgpt" ||
        (source === "auto" &&
          record &&
          "mapping" in record &&
          asRecord(record.mapping));
      const isClaude =
        source === "claude" ||
        (source === "auto" && record && "chat_messages" in record);
      const isMemos =
        source === "memos" ||
        (source === "auto" && record && looksLikeMemosNode(record));
      const isMem0 =
        source === "mem0" ||
        (source === "auto" && record && looksLikeMem0(record));

      if (isChatGpt && record) {
        detected = "chatgpt";
        const conversation =
          typeof record.title === "string" ? record.title : undefined;
        const turns = parseChatGptMapping(record.mapping, conversation);
        if (turns.length === 0) skipped += 1;
        for (const turn of turns) push(turn);
        continue;
      }
      if (isClaude && record) {
        detected = "claude";
        const conversation =
          typeof record.name === "string" ? record.name : undefined;
        const turns = parseClaudeChatMessages(
          record.chat_messages,
          conversation,
        );
        if (turns.length === 0) skipped += 1;
        for (const turn of turns) push(turn);
        continue;
      }
      if (isMemos) {
        detected = "memos";
        push(parseMemosNode(entry));
        continue;
      }
      if (isMem0) {
        detected = "mem0";
        push(parseMem0Entry(entry));
        continue;
      }
      push(parseGenericEntry(entry));
    }
  } else {
    skipped += 1;
  }

  return { items, detected, skipped };
}

/**
 * SHA-256 of the normalized content (whitespace-collapsed, lowercased).
 * The dedupe key for imports.
 */
export function contentHash(content: string): string {
  const normalized = content
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}
// ---------------------------------------------------------------------------
// Export-directory scanning
// ---------------------------------------------------------------------------

const MAX_SCAN_FILES = 500;
// ChatGPT's conversations.json routinely exceeds 10 MB; oversized files
// are counted in `skipped` rather than dropped silently.
const MAX_SCAN_FILE_BYTES = MAX_IMPORT_FILE_BYTES;

/**
 * Scan an export directory for a vendor source and parse everything
 * found, with content-hash dedupe across files.
 *
 * - `slack`: reads the official Slack export layout (`channels.json`,
 *   `users.json`, per-channel per-day message files).
 * - `chatgpt` / `claude`: walks the directory for `*.json` files
 *   (each sniffed as a conversation export) and `*.jsonl` files
 *   (each line sniffed as a message).
 */
export async function parseExportDirectory(
  dir: string,
  source: "chatgpt" | "claude" | "slack",
  maxItems = DEFAULT_MAX_ITEMS,
): Promise<ParsedExternalExport> {
  if (source === "slack") return parseSlackExportDirectory(dir, maxItems);
  const { readdir, readFile, stat } = await import("node:fs/promises");
  const { join, extname } = await import("node:path");

  const files: string[] = [];
  let oversized = 0;
  const walk = async (current: string, depth: number): Promise<void> => {
    if (depth > 4 || files.length >= MAX_SCAN_FILES) return;
    let entries: string[];
    try {
      entries = await readdir(current);
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(current, entry);
      let st;
      try {
        st = await stat(full);
      } catch {
        continue;
      }
      const isExport =
        extname(entry) === ".json" || extname(entry) === ".jsonl";
      if (st.isDirectory()) {
        await walk(full, depth + 1);
      } else if (st.isFile() && isExport && st.size > MAX_SCAN_FILE_BYTES) {
        oversized += 1;
      } else if (st.isFile() && isExport && files.length < MAX_SCAN_FILES) {
        files.push(full);
      }
    }
  };
  try {
    const rootStat = await stat(dir);
    if (!rootStat.isDirectory()) {
      return { items: [], detected: source, skipped: 1 };
    }
  } catch {
    return { items: [], detected: source, skipped: 1 };
  }
  await walk(dir, 0);

  const items: ExternalMemoryItem[] = [];
  let skipped = oversized;
  const seen = new Set<string>();
  const push = (item: ExternalMemoryItem | null): void => {
    if (!item) {
      skipped += 1;
      return;
    }
    const key = contentHash(item.content);
    if (seen.has(key)) {
      skipped += 1;
      return;
    }
    if (items.length >= maxItems) {
      skipped += 1;
      return;
    }
    seen.add(key);
    items.push(item);
  };

  for (const file of files) {
    let raw: string;
    try {
      raw = await readFile(file, "utf8");
    } catch {
      skipped += 1;
      continue;
    }
    if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
    if (extname(file) === ".jsonl") {
      for (const line of raw.split("\n")) {
        if (!line.trim()) continue;
        push(parseJsonlLine(line, source));
      }
      continue;
    }
    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      skipped += 1;
      continue;
    }
    const parsed = parseExternalMemoryExport(payload, source, maxItems);
    for (const item of parsed.items) push(item);
    skipped += parsed.skipped;
  }
  return { items, detected: source, skipped };
}

/**
 * Sniff one JSONL line as a message. Tolerates Claude Code session
 * history (`{ type: "human", message: { content } }`), simple
 * `{ role, content }` / `{ sender, text }` shapes, and falls back to
 * the generic entry parser.
 */
function parseJsonlLine(
  line: string,
  source: "chatgpt" | "claude",
): ExternalMemoryItem | null {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  return parseMessageValue(value, source);
}

/**
 * A top-level per-message record rather than a conversation or memory:
 * `{ type, message: {...} }`, `{ role, ... }`, or `{ sender, ... }`.
 */
function isMessageEnvelope(record: Record<string, unknown>): boolean {
  if ("mapping" in record || "chat_messages" in record) return false;
  return (
    (typeof record.type === "string" && asRecord(record.message) !== null) ||
    typeof record.role === "string" ||
    typeof record.sender === "string"
  );
}

function isUserTurn(record: Record<string, unknown>): boolean {
  const isUser = (v: unknown): boolean => v === "user" || v === "human";
  if (typeof record.type === "string" && asRecord(record.message)) {
    return isUser(record.type);
  }
  if (typeof record.role === "string") return isUser(record.role);
  return isUser(record.sender);
}

/** Sniff one decoded message value (see {@link parseJsonlLine}). */
function parseMessageValue(
  value: unknown,
  label?: string,
): ExternalMemoryItem | null {
  const record = asRecord(value);
  if (!record) return parseGenericEntry(value);
  const tag = label ? { conversation: label } : {};
  // Preserve the turn's own timestamp so imported history never pretends
  // to be valid before it was written.
  const stamp = parseTimestamp(record.created_at ?? record.timestamp);
  const timed = stamp ? { createdAt: stamp } : {};

  // Claude Code session history: { type: "human"|"assistant", message: {...} }
  const type = typeof record.type === "string" ? record.type : "";
  const message = asRecord(record.message);
  if (message && (type === "human" || type === "user")) {
    const text = messageText(message.content);
    if (text) return { content: text, ...timed, ...tag };
  }

  // { role: "user", content } shape
  const role = typeof record.role === "string" ? record.role : "";
  if (role === "user" || role === "human") {
    const text = messageText(record.content);
    if (text) return { content: text, ...timed, ...tag };
  }

  // { sender: "human", text } shape (Claude export per-message)
  const sender = String(record.sender ?? "");
  if (sender === "human" || sender === "user") {
    const text = typeof record.text === "string" ? record.text.trim() : "";
    if (text.length >= MIN_CONTENT_LENGTH)
      return { content: text, ...timed, ...tag };
    const blocks = messageText(record.content);
    if (blocks) return { content: blocks, ...timed, ...tag };
  }
  return parseGenericEntry(value);
}

/** Pull plain text out of a string or Anthropic-style content blocks. */
function messageText(content: unknown): string | null {
  if (typeof content === "string") {
    const text = content.trim();
    return text.length >= MIN_CONTENT_LENGTH ? text : null;
  }
  if (Array.isArray(content)) {
    const text = content
      .map((block) => {
        const record = asRecord(block);
        const t = record?.text;
        return typeof t === "string" ? t : "";
      })
      .join("\n")
      .trim();
    return text.length >= MIN_CONTENT_LENGTH ? text : null;
  }
  return null;
}

/**
 * Parse an official Slack export directory:
 * `channels.json` + `users.json` at the root, one folder per channel
 * with per-day message files (`[{ user, text, ts }]`).
 */
export async function parseSlackExportDirectory(
  dir: string,
  maxItems = DEFAULT_MAX_ITEMS,
): Promise<ParsedExternalExport> {
  const { readFile, readdir, stat } = await import("node:fs/promises");
  const { join, extname } = await import("node:path");

  const readJson = async (path: string): Promise<unknown> => {
    try {
      return JSON.parse(await readFile(path, "utf8"));
    } catch {
      return null;
    }
  };

  try {
    const st = await stat(dir);
    if (!st.isDirectory()) {
      return { items: [], detected: "slack", skipped: 1 };
    }
  } catch {
    return { items: [], detected: "slack", skipped: 1 };
  }

  // Channel id → name and user id → display name lookups.
  const channelNames = new Map<string, string>();
  const channels = await readJson(join(dir, "channels.json"));
  if (Array.isArray(channels)) {
    for (const c of channels) {
      const record = asRecord(c);
      if (record && typeof record.id === "string") {
        const name = typeof record.name === "string" ? record.name : record.id;
        channelNames.set(record.id, name);
      }
    }
  }
  const userNames = new Map<string, string>();
  const users = await readJson(join(dir, "users.json"));
  if (Array.isArray(users)) {
    for (const u of users) {
      const record = asRecord(u);
      if (record && typeof record.id === "string") {
        const profile = asRecord(record.profile);
        const name =
          (typeof profile?.display_name === "string" && profile.display_name) ||
          (typeof profile?.real_name === "string" && profile.real_name) ||
          (typeof record.real_name === "string" && record.real_name) ||
          (typeof record.name === "string" && record.name) ||
          record.id;
        userNames.set(record.id, name);
      }
    }
  }

  // Collect per-day message files; the channel label is the parent
  // folder name, resolved through channels.json when it is an id.
  const dayFiles: Array<{ path: string; channel: string }> = [];
  let rootEntries: string[];
  try {
    rootEntries = await readdir(dir);
  } catch {
    return { items: [], detected: "slack", skipped: 1 };
  }
  for (const entry of rootEntries) {
    const full = join(dir, entry);
    let st;
    try {
      st = await stat(full);
    } catch {
      continue;
    }
    if (!st.isDirectory()) continue;
    const channel = channelNames.get(entry) ?? entry;
    let dayEntries: string[];
    try {
      dayEntries = await readdir(full);
    } catch {
      continue;
    }
    for (const day of dayEntries) {
      if (extname(day) === ".json") {
        dayFiles.push({ path: join(full, day), channel });
      }
    }
  }
  dayFiles.sort((a, b) => a.path.localeCompare(b.path));

  const items: ExternalMemoryItem[] = [];
  let skipped = 0;
  const seen = new Set<string>();
  for (const { path, channel } of dayFiles) {
    const payload = await readJson(path);
    if (!Array.isArray(payload)) {
      skipped += 1;
      continue;
    }
    for (const entry of payload) {
      const record = asRecord(entry);
      if (!record) {
        skipped += 1;
        continue;
      }
      const rawText = typeof record.text === "string" ? record.text : "";
      const text = unescapeSlackText(rawText).trim();
      if (text.length < MIN_CONTENT_LENGTH) {
        skipped += 1;
        continue;
      }
      const key = contentHash(text);
      if (seen.has(key)) {
        skipped += 1;
        continue;
      }
      if (items.length >= maxItems) {
        skipped += 1;
        continue;
      }
      seen.add(key);
      const userId = typeof record.user === "string" ? record.user : "";
      const author = userId ? (userNames.get(userId) ?? userId) : undefined;
      const ts = typeof record.ts === "string" ? record.ts : "";
      const createdAt = slackTsToMs(ts);
      items.push({
        content: text,
        ...(createdAt ? { createdAt } : {}),
        ...(author ? { author } : {}),
        channel,
      });
    }
  }
  // Chronological order — Slack day files are already sorted by path,
  // but multi-channel scans interleave them.
  items.sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
  return { items, detected: "slack", skipped };
}

/**
 * Slack message text carries HTML entities (`&amp;` etc.).
 * `&amp;` MUST be decoded last: decoding it first turns an escaped
 * `&amp;lt;` (i.e. literal "&lt;" text) into `&lt;`, which the next pass
 * would decode a second time into `<` — a double-unescape.
 */
function unescapeSlackText(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

/** Slack `ts` is `"1718452800.000200"` (seconds.fraction) → Unix ms. */
function slackTsToMs(ts: string): number | undefined {
  if (!ts) return undefined;
  const seconds = Number.parseFloat(ts);
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
  return Math.floor(seconds * 1000);
}

// ---------------------------------------------------------------------------
// Post-import synthesis (rule-based, no LLM)
// ---------------------------------------------------------------------------

/** Structured insight extracted from imported text. */
export type SynthesizedKind = "decision" | "preference" | "milestone";

export interface SynthesizedInsight {
  kind: SynthesizedKind;
  /** The source sentence, trimmed (max 400 chars). */
  text: string;
}

const SYNTHESIS_RULES: ReadonlyArray<{
  kind: SynthesizedKind;
  patterns: RegExp[];
}> = [
  {
    kind: "decision",
    patterns: [
      /\bdecided to\b/i,
      /\bdecide to\b/i,
      /\bwe chose\b/i,
      /\bchose to\b/i,
      /\bgoing with\b/i,
      /\bsettled on\b/i,
      /\bagreed to\b/i,
      /\bagreed on\b/i,
      /\bopted for\b/i,
      /\bdecision:/i,
    ],
  },
  {
    kind: "preference",
    patterns: [
      /\bi prefer\b/i,
      /\bmy favorite\b/i,
      /\bmy favourite\b/i,
      /\bi like\b/i,
      /\bi love\b/i,
      /\bi dislike\b/i,
      /\bi hate\b/i,
      /\bcan't stand\b/i,
      /\bcannot stand\b/i,
      /\bprefer .* over\b/i,
      /\balways use\b/i,
    ],
  },
  {
    kind: "milestone",
    patterns: [
      /\bshipped\b/i,
      /\blaunched\b/i,
      /\breleased\b/i,
      /\bcompleted\b/i,
      /\bfinished\b/i,
      /\bdeployed\b/i,
      /\bpublished\b/i,
      /\bmerged\b/i,
      /\bwent live\b/i,
    ],
  },
];

const MIN_SYNTHESIS_SENTENCE = 12;
const MAX_SYNTHESIS_TEXT = 400;

/**
 * Rule-based post-import pass: pull structured decisions, preferences,
 * and milestones out of imported messages. Each match is the source
 * *sentence* (not the whole message), classified by the first matching
 * rule (decision > preference > milestone). No LLM — pure regex over
 * sentence-split text.
 */
export function synthesizeImportInsights(
  items: ReadonlyArray<{ content: string }>,
): SynthesizedInsight[] {
  const insights: SynthesizedInsight[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    for (const sentence of splitSentences(item.content)) {
      const text = sentence.trim();
      if (text.length < MIN_SYNTHESIS_SENTENCE) continue;
      const kind = classifySynthesisSentence(text);
      if (!kind) continue;
      const key = contentHash(text.slice(0, MAX_SYNTHESIS_TEXT));
      if (seen.has(key)) continue;
      seen.add(key);
      insights.push({ kind, text: text.slice(0, MAX_SYNTHESIS_TEXT) });
    }
  }
  return insights;
}

function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function classifySynthesisSentence(sentence: string): SynthesizedKind | null {
  for (const rule of SYNTHESIS_RULES) {
    if (rule.patterns.some((re) => re.test(sentence))) return rule.kind;
  }
  return null;
}
