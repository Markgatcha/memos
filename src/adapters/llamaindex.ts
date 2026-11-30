/**
 * MemOS LlamaIndex.TS Adapter — a persistent long-term memory block for
 * LlamaIndex TS (`@llamaindex/core` 0.6, re-exported by `llamaindex` 0.12).
 *
 * LlamaIndex TS chat engines and agents keep conversation state in a
 * `Memory` (from `createMemory`). Long-term recall plugs into that through
 * memory blocks: on every `memory.getLLM()` each block's `get(messages)`
 * contributes messages, and when short-term memory overflows the oldest
 * turns are flushed into each long-term block's `put(messages)`.
 *
 * {@link MemOSMemoryBlock} implements that `BaseMemoryBlock` contract on top
 * of MemOS: flushed user turns become durable MemOS memories, and every
 * `getLLM()` recalls the memories relevant to the latest user message —
 * across processes, because they live in the MemOS database.
 *
 * The adapter has **no runtime dependency** on LlamaIndex. `Memory` only
 * reads a block's `id` / `priority` / `isLongTerm` and calls `get` / `put`,
 * so the class below is structurally assignable to `BaseMemoryBlock`.
 * `@llamaindex/core` (re-exported by `llamaindex`) is an optional peer
 * dependency.
 *
 * @example
 * ```ts
 * import { createMemory } from "llamaindex";
 * import { createLlamaIndexMemoryBlock } from "@mem-os/sdk/llamaindex";
 *
 * const { block } = await createLlamaIndexMemoryBlock({ dbPath: "./chat.db" });
 * const memory = createMemory({ memoryBlocks: [block] });
 * await memory.add({ role: "user", content: "I take my coffee with oat milk" });
 * const messages = await memory.getLLM(llm); // recalled memories included
 * ```
 *
 * @module @mem-os/adapters/llamaindex
 */

import { estimateTokens } from "../context-pack.js";
import { MemOS } from "../index.js";
import type { MemoryNode, MemorySource, MemOSConfig } from "../index.js";

// ---------------------------------------------------------------------------
// LlamaIndex-compatible shapes (no `@llamaindex/core` import)
//
// Mirrors `@llamaindex/core` 0.6 `memory` / `llms` declarations closely
// enough for structural assignability.
// ---------------------------------------------------------------------------

/** A LlamaIndex message role (`MessageType`). */
export type LlamaIndexMessageType =
  "user" | "assistant" | "system" | "memory" | "developer";

/** One part of a multi-part LlamaIndex message. */
export type LlamaIndexMessageContentDetail =
  { type: "text"; text: string } | { type: string; [key: string]: unknown };

/** LlamaIndex `MessageContent`: a string or a list of parts. */
export type LlamaIndexMessageContent =
  string | LlamaIndexMessageContentDetail[];

/** LlamaIndex `MemoryMessage` (a `ChatMessage` with an id). */
export interface LlamaIndexMemoryMessage<
  AdditionalMessageOptions extends object = object,
> {
  id: string;
  role: LlamaIndexMessageType;
  content: LlamaIndexMessageContent;
  options?: undefined | AdditionalMessageOptions;
  createdAt?: Date | undefined;
  annotations?: Array<unknown> | undefined;
}

/**
 * The message {@link MemOSMemoryBlock.get} returns: a `memory`-role
 * `MemoryMessage` with plain-text content (assignable to LlamaIndex's).
 */
export interface LlamaIndexRecallMessage {
  id: string;
  role: "memory";
  content: string;
}

/** Options for {@link MemOSMemoryBlock}. */
export interface MemOSMemoryBlockOptions {
  /** Block id. @default "memos" */
  id?: string;
  /**
   * LlamaIndex block priority. `0` means "always include"; higher values are
   * included first among long-term blocks. @default 1
   */
  priority?: number;
  /** Receive flushed short-term messages via `put`. @default true */
  isLongTerm?: boolean;
  /** Namespace memories are written to and recalled from. @default "default" */
  namespace?: string;
  /** Maximum memories recalled per `get`. @default 5 */
  maxMemories?: number;
  /** Upper bound, in estimated tokens, on the recalled block. @default 600 */
  tokenBudget?: number;
  /** Roles whose flushed messages are stored. @default ["user"] */
  storeRoles?: LlamaIndexMessageType[];
  /** Shortest message (characters) worth storing. @default 15 */
  minMessageLength?: number;
  /** Provenance source for stored memories. @default "user_input" */
  source?: MemorySource;
}

/** Configuration for {@link createLlamaIndexMemoryBlock}. */
export interface LlamaIndexMemoryConfig extends MemOSConfig {
  /** Block-level options. */
  block?: MemOSMemoryBlockOptions;
}

/** Result of {@link createLlamaIndexMemoryBlock}. */
export interface CreateLlamaIndexMemoryBlockResult {
  /** The initialised MemOS instance. Close it on shutdown. */
  memos: MemOS;
  /** The memory block bound to that instance. */
  block: MemOSMemoryBlock;
}

/** Tag on every memory the block writes. */
export const LLAMAINDEX_TAG = "llamaindex";

const HEADER = "Relevant memories from previous sessions:";

/** Plain text of a LlamaIndex message (text parts only). */
export function messageText(
  content: LlamaIndexMessageContent | undefined,
): string {
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  return content
    .map((part) =>
      part.type === "text" && typeof part.text === "string" ? part.text : "",
    )
    .filter(Boolean)
    .join("\n")
    .trim();
}

// ---------------------------------------------------------------------------
// Memory block
// ---------------------------------------------------------------------------

/**
 * LlamaIndex TS long-term memory block backed by MemOS.
 *
 * Pass it to `createMemory({ memoryBlocks: [block] })`. Stored memories are
 * tagged `llamaindex`, so {@link MemOSMemoryBlock.clear} removes exactly
 * what this block wrote in its namespace.
 */
export class MemOSMemoryBlock<
  AdditionalMessageOptions extends object = object,
> {
  /** The wrapped MemOS instance. */
  readonly memos: MemOS;
  /** Block id (LlamaIndex `BaseMemoryBlock.id`). */
  readonly id: string;
  /** Block priority (LlamaIndex `BaseMemoryBlock.priority`). */
  readonly priority: number;
  /** Whether flushed messages reach `put` (LlamaIndex `isLongTerm`). */
  readonly isLongTerm: boolean;

  private readonly opts: Required<
    Pick<
      MemOSMemoryBlockOptions,
      | "namespace"
      | "maxMemories"
      | "tokenBudget"
      | "storeRoles"
      | "minMessageLength"
      | "source"
    >
  >;

  /**
   * @param memos - An initialised MemOS instance.
   * @param opts  - Block options. All fields optional.
   */
  constructor(memos: MemOS, opts: MemOSMemoryBlockOptions = {}) {
    this.memos = memos;
    this.id = opts.id ?? "memos";
    this.priority = opts.priority ?? 1;
    this.isLongTerm = opts.isLongTerm ?? true;
    this.opts = {
      namespace: opts.namespace ?? "default",
      maxMemories: opts.maxMemories ?? 5,
      tokenBudget: opts.tokenBudget ?? 600,
      storeRoles: opts.storeRoles ?? ["user"],
      minMessageLength: opts.minMessageLength ?? 15,
      source: opts.source ?? "user_input",
    };
  }

  /**
   * Recall memories relevant to the latest user message in `messages`.
   *
   * Returns at most one `memory`-role message: a header plus one line per
   * memory in relevance order, kept within `tokenBudget`. Returns `[]` when
   * there is no user message or nothing relevant.
   */
  async get(
    messages?: LlamaIndexMemoryMessage<AdditionalMessageOptions>[],
  ): Promise<LlamaIndexRecallMessage[]> {
    const query = [...(messages ?? [])]
      .reverse()
      .map((message) =>
        message.role === "user" ? messageText(message.content) : "",
      )
      .find((text) => text.length > 0);
    if (!query) return [];

    const hits = await this.memos.search({
      query,
      namespace: this.opts.namespace,
      limit: this.opts.maxMemories,
    });
    const lines = [HEADER];
    let used = estimateTokens(HEADER);
    for (const { node } of hits) {
      const line = `- [${node.type}] ${node.content}`;
      const cost = estimateTokens(line);
      if (used + cost > this.opts.tokenBudget) continue;
      lines.push(line);
      used += cost;
    }
    if (lines.length === 1) return [];
    return [
      { id: `${this.id}-recall`, role: "memory", content: lines.join("\n") },
    ];
  }

  /**
   * Store flushed messages as MemOS memories. Only `storeRoles` messages of
   * at least `minMessageLength` characters are kept; a message already
   * stored (same LlamaIndex message id) is not stored twice.
   */
  async put(
    messages: LlamaIndexMemoryMessage<AdditionalMessageOptions>[],
  ): Promise<void> {
    for (const message of messages) {
      if (!this.opts.storeRoles.includes(message.role)) continue;
      const text = messageText(message.content);
      if (text.length < this.opts.minMessageLength) continue;
      if (message.id && (await this.alreadyStored(message.id))) continue;
      await this.memos.store(text, {
        namespace: this.opts.namespace,
        tags: [LLAMAINDEX_TAG],
        source: this.opts.source,
        metadata: {
          source: "llamaindex",
          ...(message.id ? { llamaindexMessageId: message.id } : {}),
          ...(message.role !== "user" ? { role: message.role } : {}),
        },
      });
    }
  }

  /**
   * Forget every memory this block wrote in its namespace (memories from
   * other adapters or the CLI are untouched). Returns how many were removed.
   */
  async clear(): Promise<number> {
    let removed = 0;
    for (const node of await this.ownNodes()) {
      if (await this.memos.forget(node.id)) removed++;
    }
    return removed;
  }

  private async ownNodes(): Promise<MemoryNode[]> {
    const nodes = await this.memos.listByTag(LLAMAINDEX_TAG);
    return nodes.filter((node) => node.namespace === this.opts.namespace);
  }

  private async alreadyStored(messageId: string): Promise<boolean> {
    const nodes = await this.ownNodes();
    return nodes.some(
      (node) => node.metadata?.llamaindexMessageId === messageId,
    );
  }
}

/**
 * Create and initialise a MemOS instance plus a {@link MemOSMemoryBlock}.
 *
 * ```ts
 * const { memos, block } = await createLlamaIndexMemoryBlock({ dbPath: "./chat.db" });
 * const memory = createMemory({ memoryBlocks: [block] });
 * // ...on shutdown:
 * await memos.close();
 * ```
 */
export async function createLlamaIndexMemoryBlock(
  config: LlamaIndexMemoryConfig = {},
): Promise<CreateLlamaIndexMemoryBlockResult> {
  const { block: blockOpts, ...memosConfig } = config;
  const memos = new MemOS(memosConfig);
  await memos.init();
  return { memos, block: new MemOSMemoryBlock(memos, blockOpts) };
}
