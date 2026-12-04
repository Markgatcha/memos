/**
 * LlamaIndex.TS memory-block adapter tests.
 *
 * Cover the `BaseMemoryBlock` contract `@llamaindex/core` 0.6's `Memory`
 * relies on (`id` / `priority` / `isLongTerm`, `get(messages)`,
 * `put(messages)`), a store → retrieve → clear round trip, and a real
 * `createMemory` whose flushed turns are recalled after reopening the DB.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createMemory, type BaseMemoryBlock } from "@llamaindex/core/memory";

import {
  MemOSMemoryBlock,
  createLlamaIndexMemoryBlock,
  messageText,
  type LlamaIndexMemoryMessage,
  type MemOSMemoryBlockOptions,
} from "../src/adapters/llamaindex";
import { estimateTokens } from "../src/context-pack";
import { MemOS } from "../src/memory";

// Offline embedding seam — see vercel-adapter.test.ts.
const OFFLINE_EMBEDDINGS = {
  enabled: true,
  provider: "local-hash",
} as const;

let dir: string;
const opened: MemOS[] = [];

async function makeBlock(
  file = "llamaindex.db",
  block: MemOSMemoryBlockOptions = {},
): Promise<{ memos: MemOS; block: MemOSMemoryBlock }> {
  const result = await createLlamaIndexMemoryBlock({
    dbPath: join(dir, file),
    embeddings: OFFLINE_EMBEDDINGS,
    block,
  });
  opened.push(result.memos);
  return result;
}

let seq = 0;
function msg(
  role: LlamaIndexMemoryMessage["role"],
  content: LlamaIndexMemoryMessage["content"],
) {
  return { id: `m${++seq}`, role, content } satisfies LlamaIndexMemoryMessage;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "memos-llamaindex-"));
});

afterEach(async () => {
  for (const memos of opened.splice(0)) {
    try {
      await memos.close();
    } catch {
      /* already closed */
    }
  }
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
});

describe("block contract", () => {
  test("exposes the BaseMemoryBlock fields LlamaIndex reads", async () => {
    const { block } = await makeBlock();
    const asBlock: BaseMemoryBlock = block;
    expect(asBlock.id).toBe("memos");
    expect(asBlock.priority).toBe(1);
    expect(asBlock.isLongTerm).toBe(true);
  });

  test("messageText keeps text parts of multi-part content", () => {
    expect(messageText("  hi  ")).toBe("hi");
    expect(
      messageText([
        { type: "text", text: "first" },
        { type: "image_url", image_url: { url: "x" } },
        { type: "text", text: "second" },
      ]),
    ).toBe("first\nsecond");
  });
});

describe("store → retrieve → clear", () => {
  test("round-trips user turns through MemOS", async () => {
    const { memos, block } = await makeBlock();
    await block.put([
      msg("user", "I always take my coffee with oat milk"),
      msg("assistant", "Got it, oat milk it is."),
      msg("user", "ok"),
    ]);

    // Only the long-enough user turn was stored.
    const stored = await memos.listByTag("llamaindex");
    expect(stored.map((n) => n.content)).toEqual([
      "I always take my coffee with oat milk",
    ]);
    expect(stored[0].metadata.source).toBe("llamaindex");

    const recalled = await block.get([msg("user", "How do I take my coffee?")]);
    expect(recalled).toHaveLength(1);
    expect(recalled[0].role).toBe("memory");
    expect(recalled[0].content).toContain("oat milk");

    await memos.store("Unrelated note written by the CLI about coffee beans");
    expect(await block.clear()).toBe(1);
    expect(await memos.listByTag("llamaindex")).toEqual([]);
    // Memories the block did not write survive clear().
    expect((await memos.search("coffee beans")).length).toBeGreaterThan(0);
  });

  test("get returns nothing without a user message or a match", async () => {
    const { block } = await makeBlock();
    expect(await block.get()).toEqual([]);
    expect(
      await block.get([msg("assistant", "Hello there, how can I help?")]),
    ).toEqual([]);
    expect(await block.get([msg("user", "zebra quantum lasagne")])).toEqual([]);
  });

  test("a message id is stored once even if flushed twice", async () => {
    const { memos, block } = await makeBlock();
    const message = msg("user", "My cat is called Miso and she is three");
    await block.put([message]);
    await block.put([message]);
    expect(await memos.listByTag("llamaindex")).toHaveLength(1);
  });

  test("the recalled block stays within tokenBudget", async () => {
    const { block } = await makeBlock("budget.db", {
      tokenBudget: 60,
      maxMemories: 20,
    });
    await block.put(
      Array.from({ length: 12 }, (_, i) =>
        msg(
          "user",
          `Falcon rollout note ${i}: details about the falcon rollout schedule`,
        ),
      ),
    );
    const [recalled] = await block.get([
      msg("user", "falcon rollout schedule details"),
    ]);
    const text = String(recalled.content);
    expect(estimateTokens(text)).toBeLessThanOrEqual(60);
    expect(text.split("\n- ").length - 1).toBeGreaterThanOrEqual(1);
    expect(text.split("\n- ").length - 1).toBeLessThan(12);
  });
});

describe("inside a LlamaIndex Memory", () => {
  test("flushed turns are recalled by a new Memory after reopening the DB", async () => {
    const first = await makeBlock("chat.db");
    // A tiny token limit forces Memory to flush old turns into the block.
    const memory = createMemory({
      memoryBlocks: [first.block],
      tokenLimit: 60,
      shortTermTokenLimitRatio: 0.5,
    });
    await memory.add({
      role: "user",
      content: "My favourite colour is teal, please remember it",
    });
    await memory.add({
      role: "assistant",
      content: "Noted: your favourite colour is teal.",
    });
    for (let i = 0; i < 6; i++) {
      await memory.add({
        role: "user",
        content: `Filler message number ${i} about the weather`,
      });
      await memory.add({ role: "assistant", content: `Reply ${i}` });
    }
    expect((await first.memos.listByTag("llamaindex")).length).toBeGreaterThan(
      0,
    );
    await first.memos.close();

    const second = await makeBlock("chat.db");
    const fresh = createMemory({ memoryBlocks: [second.block] });
    await fresh.add({ role: "user", content: "What is my favourite colour?" });
    const messages = await fresh.getLLM();

    const recall = messages.find((m) => m.role === "memory");
    expect(recall).toBeDefined();
    expect(String(recall?.content)).toContain("teal");
    // Memory blocks come before the short-term turn.
    expect(messages.indexOf(recall!)).toBeLessThan(
      messages.findIndex((m) => m.content === "What is my favourite colour?"),
    );
  });
});
