/**
 * MemOS LangGraph.js Adapter — a durable long-term memory store for
 * LangGraph JS graphs (`@langchain/langgraph`, v1).
 *
 * {@link MemOSStore} implements LangGraph's `BaseStore` contract (`batch`,
 * `get`, `put`, `search`, `delete`, `listNamespaces`, `start`, `stop`) on
 * top of a MemOS instance, so memories written inside a graph node via
 * `getStore()` / `config.store` survive restarts and are searchable with
 * MemOS hybrid retrieval.
 *
 * The adapter has **no runtime dependency** on LangGraph: LangGraph only
 * ever calls `store.batch(...)` (through its `AsyncBatchedStore` wrapper),
 * and the class below is structurally assignable to `BaseStore`. Install
 * `@langchain/langgraph` yourself; it is an optional peer dependency.
 *
 * Namespace mapping: leading `"user", <id>`, `"agent", <id>`, and
 * `"run", <id>` label pairs become the MemOS scope (`u:<id>/a:<id>/r:<id>`),
 * so an item stored under `["user", "alice", "prefs"]` is also visible to
 * `memos.search({ scope: { user: "alice" } })` and `memos search --scope
 * user:alice`. Remaining labels are kept as path segments. (LangGraph
 * rejects `:` inside labels, so the scope key and id are separate labels.)
 *
 * Checkpoints are out of scope: graph *state* checkpointing is a different
 * contract (`BaseCheckpointSaver`); use `@langchain/langgraph-checkpoint-sqlite`
 * for that and this store for long-term memory.
 *
 * @example
 * ```ts
 * import { StateGraph, MessagesAnnotation, START } from "@langchain/langgraph";
 * import { createLangGraphStore } from "@mem-os/sdk/langgraph";
 *
 * const { store } = await createLangGraphStore({ dbPath: "./agent.db" });
 * const graph = new StateGraph(MessagesAnnotation)
 *   .addNode("remember", async (_state, config) => {
 *     await config.store?.put(["user", "alice", "prefs"], "theme", { text: "dark mode" });
 *     return {};
 *   })
 *   .addEdge(START, "remember")
 *   .compile({ store });
 * ```
 *
 * @module @mem-os/adapters/langgraph
 */

import { createHash } from "node:crypto";

import { MemOS } from "../index.js";
import type { MemoryNode, MemorySource, MemOSConfig } from "../index.js";

// ---------------------------------------------------------------------------
// LangGraph BaseStore–compatible types (no `@langchain/langgraph` import)
//
// These mirror `@langchain/langgraph-checkpoint` 1.x `store/base.d.ts` so the
// class below is assignable to LangGraph's `BaseStore` without the package
// being installed at build time.
// ---------------------------------------------------------------------------

/** A stored item, as LangGraph returns it from `get`. */
export interface LangGraphItem {
  value: Record<string, any>;
  key: string;
  namespace: string[];
  createdAt: Date;
  updatedAt: Date;
}

/** A search hit. `score` is set only when the search had a `query`. */
export interface LangGraphSearchItem extends LangGraphItem {
  score?: number;
}

export interface LangGraphGetOperation {
  namespace: string[];
  key: string;
}

export interface LangGraphSearchOperation {
  namespacePrefix: string[];
  filter?: Record<string, any>;
  limit?: number;
  offset?: number;
  query?: string;
}

export interface LangGraphPutOperation {
  namespace: string[];
  key: string;
  /** `null` deletes the item. */
  value: Record<string, any> | null;
  /** `false` stores without indexing; a list selects the fields to index. */
  index?: false | string[];
}

export type LangGraphNameSpacePath = (string | "*")[];

export interface LangGraphMatchCondition {
  matchType: "prefix" | "suffix";
  path: LangGraphNameSpacePath;
}

export interface LangGraphListNamespacesOperation {
  matchConditions?: LangGraphMatchCondition[];
  maxDepth?: number;
  limit: number;
  offset: number;
}

export type LangGraphOperation =
  | LangGraphGetOperation
  | LangGraphSearchOperation
  | LangGraphPutOperation
  | LangGraphListNamespacesOperation;

export type LangGraphOperationResults<
  Tuple extends readonly LangGraphOperation[],
> = {
  [K in keyof Tuple]: Tuple[K] extends LangGraphPutOperation
    ? void
    : Tuple[K] extends LangGraphSearchOperation
      ? LangGraphSearchItem[]
      : Tuple[K] extends LangGraphGetOperation
        ? LangGraphItem | null
        : Tuple[K] extends LangGraphListNamespacesOperation
          ? string[][]
          : never;
};

/** Thrown for namespaces LangGraph itself would reject. */
export class LangGraphInvalidNamespaceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidNamespaceError";
  }
}

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

/** Options for {@link MemOSStore}. */
export interface MemOSStoreOptions {
  /**
   * Value fields to index (embed + full-text) when `put` passes no `index`
   * argument. Dot paths with `[n]` / `[*]` array access, or `"$"` for the
   * whole value as JSON. Default: every string in the value, so the stored
   * memory reads as plain text in MemOS recall.
   */
  fields?: string[];
  /** Provenance source for items written by the store. @default "user_input" */
  source?: MemorySource;
  /**
   * Run the MemOS write-gate quarantine screen on stored values. Items it
   * flags are still readable with `get` but excluded from `search` until
   * released (`memos quarantine release`). @default true
   */
  screenWrites?: boolean;
  /**
   * Upper bound on candidates fetched from MemOS per `search` before the
   * exact namespace-prefix and `filter` checks run. @default 500
   */
  maxCandidates?: number;
}

/** Configuration for {@link createLangGraphStore}. */
export interface LangGraphStoreConfig extends MemOSConfig {
  /** Store-level options. */
  store?: MemOSStoreOptions;
}

/** Result of {@link createLangGraphStore}. */
export interface CreateLangGraphStoreResult {
  /** The initialised MemOS instance. Close it when the app shuts down. */
  memos: MemOS;
  /** The LangGraph store bound to that instance. */
  store: MemOSStore;
}

/** Tag on every memory written by the adapter. */
export const LANGGRAPH_TAG = "langgraph";

/** Shape of `metadata.langgraph` on adapter-written memories. */
interface StoredItemMeta {
  namespace: string[];
  key: string;
  value: Record<string, any>;
  indexed: boolean;
}

// ---------------------------------------------------------------------------
// Namespace helpers
// ---------------------------------------------------------------------------

const SCOPE_TAG: Record<string, string> = { user: "u", agent: "a", run: "r" };

function escapeSegment(value: string): string {
  return value.replace(/%/g, "%25").replace(/\//g, "%2F");
}

/**
 * Map a LangGraph namespace to the MemOS namespace string the item is stored
 * under. Leading `"user" | "agent" | "run", <id>` label pairs become scope
 * segments (`u:<id>` / `a:<id>` / `r:<id>`), matching `composeScope` when
 * they appear in that order; other labels are escaped path segments.
 *
 * @example toMemosNamespace(["user", "alice", "prefs"]) // "u:alice/prefs"
 */
export function toMemosNamespace(namespace: readonly string[]): string {
  const parts: string[] = [];
  let i = 0;
  while (i + 1 < namespace.length && namespace[i] in SCOPE_TAG) {
    parts.push(`${SCOPE_TAG[namespace[i]]}:${escapeSegment(namespace[i + 1])}`);
    i += 2;
  }
  for (; i < namespace.length; i++) parts.push(escapeSegment(namespace[i]));
  return parts.join("/");
}

function validateNamespace(
  namespace: readonly string[],
  allowEmpty: boolean,
): void {
  if (!Array.isArray(namespace)) {
    throw new LangGraphInvalidNamespaceError(
      "Namespace must be an array of strings.",
    );
  }
  if (namespace.length === 0 && !allowEmpty) {
    throw new LangGraphInvalidNamespaceError("Namespace cannot be empty.");
  }
  for (const label of namespace) {
    if (typeof label !== "string") {
      throw new LangGraphInvalidNamespaceError(
        `Invalid namespace label '${String(label)}': labels must be strings.`,
      );
    }
    if (label.length === 0) {
      throw new LangGraphInvalidNamespaceError(
        "Namespace labels cannot be empty strings.",
      );
    }
    if (label.includes(".")) {
      throw new LangGraphInvalidNamespaceError(
        `Invalid namespace label '${label}': labels cannot contain periods ('.').`,
      );
    }
    if (label.includes(":")) {
      throw new LangGraphInvalidNamespaceError(
        `Invalid namespace label '${label}': labels cannot contain colons (':').`,
      );
    }
    if (label.includes(String.fromCharCode(0))) {
      throw new LangGraphInvalidNamespaceError(
        "Namespace labels cannot contain NUL bytes.",
      );
    }
  }
  if (!allowEmpty && namespace[0] === "langgraph") {
    throw new LangGraphInvalidNamespaceError(
      `Root label for namespace cannot be "langgraph". Got: ${JSON.stringify(namespace)}`,
    );
  }
}

/** Deterministic MemOS node id for a (namespace, key) pair. */
export function itemId(namespace: readonly string[], key: string): string {
  const digest = createHash("sha256")
    .update(JSON.stringify([namespace, key]))
    .digest("hex");
  return `lg-${digest.slice(0, 32)}`;
}

function startsWith(
  namespace: readonly string[],
  prefix: readonly string[],
): boolean {
  if (prefix.length > namespace.length) return false;
  return prefix.every((label, i) => label === "*" || label === namespace[i]);
}

function endsWith(
  namespace: readonly string[],
  suffix: readonly string[],
): boolean {
  if (suffix.length > namespace.length) return false;
  const offset = namespace.length - suffix.length;
  return suffix.every(
    (label, i) => label === "*" || label === namespace[offset + i],
  );
}

function sameNamespace(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((label, i) => label === b[i]);
}

function compareNamespaces(a: readonly string[], b: readonly string[]): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return a.length - b.length;
}

// ---------------------------------------------------------------------------
// Value helpers
// ---------------------------------------------------------------------------

function tokenizePath(path: string): string[] {
  const tokens: string[] = [];
  for (const part of path.split(".")) {
    const re = /([^[\]]+)|\[([^\]]*)\]/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(part)) !== null) {
      tokens.push(match[1] ?? `[${match[2]}]`);
    }
  }
  return tokens;
}

function collectText(value: unknown, out: string[]): void {
  if (value === null || value === undefined) return;
  if (typeof value === "string") {
    if (value.trim()) out.push(value);
  } else if (typeof value === "number" || typeof value === "boolean") {
    out.push(String(value));
  } else {
    out.push(JSON.stringify(value));
  }
}

/** Text found at `path` in `value` (LangGraph index-field semantics). */
export function textAtPath(value: unknown, path: string): string[] {
  const out: string[] = [];
  if (path === "$" || path === "") {
    collectText(value, out);
    return out;
  }
  let current: unknown[] = [value];
  for (const token of tokenizePath(path)) {
    const next: unknown[] = [];
    for (const item of current) {
      if (token === "[*]") {
        if (Array.isArray(item)) next.push(...item);
      } else if (/^\[-?\d+\]$/.test(token)) {
        if (Array.isArray(item)) {
          const raw = Number(token.slice(1, -1));
          const idx = raw < 0 ? item.length + raw : raw;
          if (idx >= 0 && idx < item.length) next.push(item[idx]);
        }
      } else if (item && typeof item === "object" && !Array.isArray(item)) {
        const child = (item as Record<string, unknown>)[token];
        if (child !== undefined) next.push(child);
      }
    }
    current = next;
  }
  for (const item of current) collectText(item, out);
  return out;
}

/** Every non-blank string in `value`, depth-first. */
function stringLeaves(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    if (value.trim()) out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) stringLeaves(item, out);
  } else if (value && typeof value === "object") {
    for (const item of Object.values(value)) stringLeaves(item, out);
  }
  return out;
}

const COMPARATORS: Record<string, (a: any, b: any) => boolean> = {
  $eq: (a, b) => isEqual(a, b),
  $ne: (a, b) => !isEqual(a, b),
  $gt: (a, b) => a > b,
  $gte: (a, b) => a >= b,
  $lt: (a, b) => a < b,
  $lte: (a, b) => a <= b,
};

function isEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * LangGraph filter semantics: every filter key must match the value field.
 * A plain value means equality; an object of `$eq`/`$ne`/`$gt`/`$gte`/
 * `$lt`/`$lte` operators compares instead.
 */
function matchesFilter(
  value: Record<string, any>,
  filter: Record<string, any>,
): boolean {
  for (const [field, expected] of Object.entries(filter)) {
    const actual = value[field];
    const ops =
      expected && typeof expected === "object" && !Array.isArray(expected)
        ? Object.keys(expected)
        : [];
    if (ops.length > 0 && ops.every((op) => op in COMPARATORS)) {
      for (const op of ops) {
        if (!COMPARATORS[op](actual, expected[op])) return false;
      }
    } else if (!isEqual(actual, expected)) {
      return false;
    }
  }
  return true;
}

function readMeta(node: MemoryNode): StoredItemMeta | null {
  const meta = node.metadata?.[LANGGRAPH_TAG] as
    Partial<StoredItemMeta> | undefined;
  if (
    !meta ||
    !Array.isArray(meta.namespace) ||
    typeof meta.key !== "string" ||
    !meta.value ||
    typeof meta.value !== "object"
  ) {
    return null;
  }
  return {
    namespace: meta.namespace,
    key: meta.key,
    value: meta.value,
    indexed: meta.indexed !== false,
  };
}

function toItem(node: MemoryNode, meta: StoredItemMeta): LangGraphItem {
  return {
    value: meta.value,
    key: meta.key,
    namespace: [...meta.namespace],
    createdAt: new Date(node.createdAt),
    updatedAt: new Date(node.updatedAt),
  };
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

/**
 * LangGraph `BaseStore` implementation backed by MemOS.
 *
 * Each `(namespace, key)` pair is one MemOS memory with a deterministic id,
 * so `put` is an upsert and `get` is a primary-key read. The item value is
 * kept verbatim in `metadata.langgraph.value`; the memory `content` is the
 * indexed text, so semantic and keyword search work on it.
 */
export class MemOSStore {
  /** The wrapped MemOS instance. */
  readonly memos: MemOS;

  private readonly opts: Required<Omit<MemOSStoreOptions, "fields">> &
    Pick<MemOSStoreOptions, "fields">;

  /**
   * @param memos - An initialised MemOS instance.
   * @param opts  - Store options. All fields optional.
   */
  constructor(memos: MemOS, opts: MemOSStoreOptions = {}) {
    this.memos = memos;
    this.opts = {
      ...(opts.fields ? { fields: opts.fields } : {}),
      source: opts.source ?? "user_input",
      screenWrites: opts.screenWrites ?? true,
      maxCandidates: opts.maxCandidates ?? 500,
    };
  }

  /**
   * Execute a batch of operations. This is the one method LangGraph's
   * runtime calls; results come back in operation order.
   */
  async batch<Op extends LangGraphOperation[]>(
    operations: Op,
  ): Promise<LangGraphOperationResults<Op>> {
    const results: unknown[] = [];
    for (const op of operations) {
      if ("key" in op && "value" in op) {
        await this.putItem(op);
        results.push(undefined);
      } else if ("key" in op) {
        results.push(await this.getItem(op.namespace, op.key));
      } else if ("namespacePrefix" in op) {
        results.push(await this.searchItems(op));
      } else if ("limit" in op && "offset" in op) {
        results.push(await this.listNamespacesOp(op));
      } else {
        throw new Error(
          `Unsupported LangGraph store operation: ${JSON.stringify(op)}`,
        );
      }
    }
    return results as LangGraphOperationResults<Op>;
  }

  /** Read one item, or `null` when it does not exist. */
  async get(namespace: string[], key: string): Promise<LangGraphItem | null> {
    return this.getItem(namespace, key);
  }

  /**
   * Search items whose namespace starts with `namespacePrefix`.
   *
   * With `query`, results come in MemOS relevance order and carry its
   * `score`; ties break on most recently updated, then namespace and key.
   * Without `query`, results are most recently updated first and have no
   * score. `filter` matches value fields exactly or with `$eq`, `$ne`,
   * `$gt`, `$gte`, `$lt`, `$lte`.
   */
  async search(
    namespacePrefix: string[],
    options: {
      filter?: Record<string, any>;
      limit?: number;
      offset?: number;
      query?: string;
    } = {},
  ): Promise<LangGraphSearchItem[]> {
    return this.searchItems({ namespacePrefix, ...options });
  }

  /** Insert or replace an item. */
  async put(
    namespace: string[],
    key: string,
    value: Record<string, any>,
    index?: false | string[],
  ): Promise<void> {
    await this.putItem({
      namespace,
      key,
      value,
      ...(index !== undefined ? { index } : {}),
    });
  }

  /** Delete an item. Deleting a missing item is a no-op. */
  async delete(namespace: string[], key: string): Promise<void> {
    await this.putItem({ namespace, key, value: null });
  }

  /** List the distinct namespaces that hold at least one item. */
  async listNamespaces(
    options: {
      prefix?: string[];
      suffix?: string[];
      maxDepth?: number;
      limit?: number;
      offset?: number;
    } = {},
  ): Promise<string[][]> {
    const matchConditions: LangGraphMatchCondition[] = [];
    if (options.prefix)
      matchConditions.push({ matchType: "prefix", path: options.prefix });
    if (options.suffix)
      matchConditions.push({ matchType: "suffix", path: options.suffix });
    return this.listNamespacesOp({
      matchConditions,
      ...(options.maxDepth !== undefined ? { maxDepth: options.maxDepth } : {}),
      limit: options.limit ?? 100,
      offset: options.offset ?? 0,
    });
  }

  /** No-op: the MemOS instance's lifecycle belongs to the caller. */
  start(): void {}

  /** No-op: close the MemOS instance yourself (`memos.close()`). */
  stop(): void {}

  // -------------------------------------------------------------------------
  // Internal
  // -------------------------------------------------------------------------

  private async getItem(
    namespace: string[],
    key: string,
  ): Promise<LangGraphItem | null> {
    validateNamespace(namespace, true);
    const node = await this.memos.retrieve(itemId(namespace, key));
    if (!node) return null;
    const meta = readMeta(node);
    if (
      !meta ||
      meta.key !== key ||
      !sameNamespace(meta.namespace, namespace)
    ) {
      return null;
    }
    return toItem(node, meta);
  }

  private async putItem(op: LangGraphPutOperation): Promise<void> {
    const id = itemId(op.namespace, op.key);
    if (op.value === null) {
      validateNamespace(op.namespace, true);
      await this.memos.forget(id);
      return;
    }
    validateNamespace(op.namespace, false);
    if (typeof op.key !== "string" || op.key.length === 0) {
      throw new Error("LangGraph store keys must be non-empty strings.");
    }

    const indexed = op.index !== false;
    const fields = Array.isArray(op.index) ? op.index : this.opts.fields;
    const text = !indexed
      ? ""
      : fields
        ? fields.flatMap((field) => textAtPath(op.value, field)).join("\n")
        : stringLeaves(op.value).join("\n") || JSON.stringify(op.value);
    // MemOS requires non-empty content; an unindexed item (or one whose
    // indexed fields are empty) is stored under its key alone.
    const content = text.trim() ? text : op.key;
    const meta: StoredItemMeta = {
      namespace: [...op.namespace],
      key: op.key,
      value: op.value,
      indexed,
    };

    const existing = await this.memos.retrieve(id);
    if (existing) {
      await this.memos.update(id, {
        content,
        metadata: { ...existing.metadata, [LANGGRAPH_TAG]: meta },
      });
      return;
    }
    await this.memos.store(content, {
      id,
      namespace: toMemosNamespace(op.namespace),
      tags: [LANGGRAPH_TAG],
      metadata: { [LANGGRAPH_TAG]: meta },
      source: this.opts.source,
      quarantineScreen: this.opts.screenWrites,
      // Store semantics are key/value: never let the event-update or
      // evidence machinery redirect the write onto another node.
      eventUpdate: false,
      evidenceLearning: false,
    });
  }

  private async searchItems(
    op: LangGraphSearchOperation,
  ): Promise<LangGraphSearchItem[]> {
    validateNamespace(op.namespacePrefix, true);
    const limit = op.limit ?? 10;
    const offset = op.offset ?? 0;
    const query = op.query?.trim() ? op.query : undefined;
    const prefix = op.namespacePrefix;
    const hasWildcard = prefix.includes("*");

    // Coarse MemOS-side narrowing: the exact namespace OR anything nested
    // under it. Wildcard prefixes can't be expressed as a string prefix, so
    // they narrow on the labels before the first `*` only.
    let concrete = hasWildcard ? prefix.slice(0, prefix.indexOf("*")) : prefix;
    // A scope key whose id is not in the prefix (`["user"]`) has no MemOS
    // string form yet; narrow on the labels before it instead.
    for (let i = 0; i < concrete.length && concrete[i] in SCOPE_TAG; i += 2) {
      if (i + 1 >= concrete.length) concrete = concrete.slice(0, i);
    }
    const nsFilter =
      concrete.length > 0
        ? {
            namespace: toMemosNamespace(concrete),
            namespacePrefix: `${toMemosNamespace(concrete)}/`,
            includeSharedScope: false,
          }
        : {};
    const window = Math.min(
      this.opts.maxCandidates,
      Math.max((offset + limit) * 4, 50),
    );
    const hits = await this.memos.search({
      ...(query
        ? { query }
        : { sortBy: "updatedAt" as const, sortOrder: "desc" as const }),
      ...nsFilter,
      tags: [LANGGRAPH_TAG],
      limit: query ? window : this.opts.maxCandidates,
    });

    const items: LangGraphSearchItem[] = [];
    for (const hit of hits) {
      const meta = readMeta(hit.node);
      if (!meta || !startsWith(meta.namespace, prefix)) continue;
      if (query && !meta.indexed) continue;
      if (op.filter && !matchesFilter(meta.value, op.filter)) continue;
      const item: LangGraphSearchItem = toItem(hit.node, meta);
      if (query) item.score = hit.score;
      items.push(item);
    }

    items.sort(
      (a, b) =>
        (query ? (b.score ?? 0) - (a.score ?? 0) : 0) ||
        b.updatedAt.getTime() - a.updatedAt.getTime() ||
        compareNamespaces(a.namespace, b.namespace) ||
        (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
    );
    return items.slice(offset, offset + limit);
  }

  private async listNamespacesOp(
    op: LangGraphListNamespacesOperation,
  ): Promise<string[][]> {
    const nodes = await this.memos.listByTag(LANGGRAPH_TAG);
    const seen = new Map<string, string[]>();
    for (const node of nodes) {
      const meta = readMeta(node);
      if (!meta) continue;
      let namespace = meta.namespace;
      const conditionsMet = (op.matchConditions ?? []).every((condition) =>
        condition.matchType === "prefix"
          ? startsWith(namespace, condition.path)
          : endsWith(namespace, condition.path),
      );
      if (!conditionsMet) continue;
      if (op.maxDepth !== undefined)
        namespace = namespace.slice(0, op.maxDepth);
      seen.set(JSON.stringify(namespace), namespace);
    }
    return [...seen.values()]
      .sort(compareNamespaces)
      .slice(op.offset, op.offset + op.limit);
  }
}

/**
 * Create and initialise a MemOS instance plus a {@link MemOSStore} over it.
 *
 * ```ts
 * const { memos, store } = await createLangGraphStore({ dbPath: "./agent.db" });
 * const graph = builder.compile({ store });
 * // ...on shutdown:
 * await memos.close();
 * ```
 */
export async function createLangGraphStore(
  config: LangGraphStoreConfig = {},
): Promise<CreateLangGraphStoreResult> {
  const { store: storeOpts, ...memosConfig } = config;
  const memos = new MemOS(memosConfig);
  await memos.init();
  return { memos, store: new MemOSStore(memos, storeOpts) };
}
