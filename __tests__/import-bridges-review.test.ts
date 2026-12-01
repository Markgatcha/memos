/**
 * Regression tests for the import-bridges review findings: path-safe
 * restored ids, review-by-default (no auto-approval via file tags,
 * synthesized insights included), no event-update resolution from
 * imports, verbatim MemOS restores (content, tags, expiry, pool, event
 * schedule), and JSON Lines edge cases.
 */

import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemOS } from "../src/memory";
import { SQLiteStorage } from "../src/storage/sqlite";
import {
  decodeExportText,
  isSafeNodeId,
  parseExternalMemoryExport,
} from "../src/external-import";
import type { MemoryNode } from "../src/types";

function makeMemos(autoApproveTags?: string[]): MemOS {
  return new MemOS({
    storage: new SQLiteStorage(":memory:", true),
    embeddings: { enabled: false },
    ...(autoApproveTags ? { review: { autoApproveTags } } : {}),
  });
}

async function allNodes(memos: MemOS): Promise<MemoryNode[]> {
  const { data } = await memos.export({ format: "json" });
  return JSON.parse(data) as MemoryNode[];
}

function memosNode(over: Record<string, unknown>): Record<string, unknown> {
  return {
    id: "node-1",
    content: "Default restored memory content",
    type: "fact",
    createdAt: 1_700_000_000_000,
    tags: [],
    ...over,
  };
}

describe("SEC1: restored ids cannot escape export paths", () => {
  test("unsafe ids are replaced and kept in metadata.importId", async () => {
    expect(isSafeNodeId("3f2c-uuid_like.1")).toBe(true);
    for (const bad of ["../../evil", "a/b", "a\\b", ".hidden", "", "x:y"]) {
      expect(isSafeNodeId(bad)).toBe(false);
    }
    const memos = makeMemos();
    await memos.init();
    const result = await memos.importExternal({
      source: "memos",
      data: [memosNode({ id: "../../evil" })],
    });
    expect(result.imported).toBe(1);
    const [node] = await allNodes(memos);
    expect(node.id).not.toBe("../../evil");
    expect(isSafeNodeId(node.id)).toBe(true);
    expect(node.metadata.importId).toBe("../../evil");
    await memos.close();
  });

  test("markdown export keeps path characters out of filenames", async () => {
    const memos = makeMemos();
    await memos.init();
    await memos.store("A memory whose id has a path in it", {
      id: "../escape",
    });
    const out = join(mkdtempSync(join(tmpdir(), "memos-md-")), "export");
    await memos.export({ format: "markdown", output: out });
    expect(readdirSync(out)).toEqual([".._escape.md"]);
    expect(existsSync(join(out, "..", "escape.md"))).toBe(false);
    await memos.close();
  });
});

describe("SEC2/SEC3/FLAG4: review is the default and cannot be bypassed", () => {
  test("imports are quarantined by default; review: false opts out", async () => {
    const memos = makeMemos();
    await memos.init();
    await memos.importExternal({ data: ["Default posture is quarantine"] });
    await memos.importExternal({
      data: ["Opted out of the review hold"],
      review: false,
    });
    const nodes = await allNodes(memos);
    const held = nodes.find((n) => n.content.startsWith("Default"))!;
    const open = nodes.find((n) => n.content.startsWith("Opted"))!;
    expect(held.quarantined).toBe(true);
    expect(held.quarantineReason).toBe("review:pending");
    expect(open.quarantined).toBe(false);
    expect(open.provenance).toBe("imported");
    await memos.close();
  });

  test("file-supplied tags never match autoApproveTags", async () => {
    const memos = makeMemos(["trusted"]);
    await memos.init();
    await memos.importExternal({
      data: [
        {
          id: "m-1",
          memory: "Payroll runs on the last Friday of the month",
          categories: ["trusted", "finance"],
        },
      ],
    });
    const [node] = await allNodes(memos);
    expect(node.quarantined).toBe(true);
    expect(node.metadata.reviewStatus).toBe("pending");
    expect(node.tags).not.toContain("trusted");
    expect(node.tags).toContain("finance");
    expect(node.metadata.importTags).toEqual(["trusted", "finance"]);
    await memos.close();
  });

  test("synthesized insights go through the same review gate", async () => {
    const memos = makeMemos();
    await memos.init();
    const result = await memos.importExternal({
      data: ["We decided to use Postgres for the new billing service."],
      synthesize: true,
    });
    expect(result.synthesized.decisions).toBe(1);
    const nodes = await allNodes(memos);
    const synthesized = nodes.filter((n) => n.tags.includes("synthesized"));
    expect(synthesized).toHaveLength(1);
    expect(synthesized[0].quarantined).toBe(true);
    expect(synthesized[0].provenance).toBe("imported");
    await memos.close();
  });
});

describe("SEC4: imports never run event-update resolution", () => {
  test("every imported and synthesized write disables eventUpdate", async () => {
    const memos = makeMemos();
    await memos.init();
    const seen: Array<Record<string, unknown>> = [];
    const original = memos.store.bind(memos);
    (memos as unknown as { store: typeof memos.store }).store = (
      content,
      opts,
    ) => {
      seen.push((opts ?? {}) as Record<string, unknown>);
      return original(content, opts);
    };
    await memos.importExternal({
      data: [
        "The dentist appointment on Friday is cancelled.",
        "We decided to move the launch meeting to Monday.",
      ],
      synthesize: true,
    });
    expect(seen.length).toBeGreaterThanOrEqual(3);
    for (const opts of seen) expect(opts.eventUpdate).toBe(false);
    await memos.close();
  });
});

describe("MemOS restore fidelity", () => {
  test("BUG1: short and whitespace-padded content is kept verbatim", () => {
    const parsed = parseExternalMemoryExport(
      [
        memosNode({ id: "n1", content: "42" }),
        memosNode({ id: "n2", content: "  padded value \n" }),
        memosNode({ id: "n3", content: "   " }),
      ],
      "memos",
    );
    expect(parsed.items.map((i) => i.content)).toEqual([
      "42",
      "  padded value \n",
    ]);
    expect(parsed.skipped).toBe(1);
  });

  test("FLAG2: long tags and >32 tags survive", async () => {
    const tags = [
      "x".repeat(100),
      ...Array.from({ length: 40 }, (_, i) => `t${i}`),
    ];
    const memos = makeMemos();
    await memos.init();
    await memos.importExternal({
      source: "memos",
      data: [memosNode({ tags })],
    });
    const [node] = await allNodes(memos);
    expect(node.tags).toEqual(expect.arrayContaining(tags));
    await memos.close();
  });

  test("BUG5/FLAG3/FLAG1: expiry, pool, and event schedule are restored", async () => {
    const nowS = Math.floor(Date.now() / 1000);
    const event = {
      kind: "appointment",
      label: "Dentist",
      at: "2030-01-04T15:00:00.000Z",
      grain: "minute",
      status: "scheduled",
    };
    const memos = makeMemos();
    await memos.init();
    const result = await memos.importExternal({
      source: "memos",
      data: [
        memosNode({
          id: "expiring",
          content: "Temporary door code is 4471",
          expiresAt: nowS + 3600,
        }),
        memosNode({
          id: "expired",
          content: "Old door code is 1234",
          expiresAt: nowS - 60,
        }),
        memosNode({ id: "noted", content: "Notes pool entry", pool: "note" }),
        memosNode({
          id: "reminder",
          content: "Dentist appointment on Jan 4 2030 at 3pm",
          metadata: { event },
        }),
      ],
    });
    expect(result.imported).toBe(3);
    expect(result.skipped).toBe(1); // already expired

    const byId = new Map((await allNodes(memos)).map((n) => [n.id, n]));
    expect(byId.has("expired")).toBe(false);
    const expiring = byId.get("expiring")!;
    expect(
      Math.abs((expiring.expiresAt ?? 0) - (nowS + 3600)),
    ).toBeLessThanOrEqual(2);
    expect(byId.get("noted")!.pool).toBe("note");
    expect(byId.get("reminder")!.metadata.event).toEqual(event);
    await memos.close();
  });

  test("R4: restoring into a second namespace remaps the taken id and stays idempotent", async () => {
    const memos = makeMemos();
    await memos.init();
    const fixture = () => [
      memosNode({
        id: "shared-note",
        content: "Wi-Fi password is hunter2",
        namespace: "default",
      }),
    ];
    const first = await memos.importExternal({ source: "memos", data: fixture() });
    expect(first.imported).toBe(1);

    // Same export into another namespace: nothing skipped, id remapped.
    const second = await memos.importExternal({
      source: "memos",
      data: fixture(),
      namespace: "work",
    });
    expect(second.imported).toBe(1);
    expect(second.skipped).toBe(0);

    // Re-import into that namespace skips — idempotent via importId.
    const third = await memos.importExternal({
      source: "memos",
      data: fixture(),
      namespace: "work",
    });
    expect(third.imported).toBe(0);
    expect(third.skipped).toBe(1);

    const nodes = await allNodes(memos);
    const copies = nodes.filter(
      (n) => n.metadata?.importId === "shared-note" || n.id === "shared-note",
    );
    expect(copies.length).toBe(2);
    expect(new Set(copies.map((n) => n.namespace))).toEqual(
      new Set(["default", "work"]),
    );
    expect(new Set(copies.map((n) => n.id)).size).toBe(2);
    await memos.close();
  });
});

describe("JSON Lines edge cases", () => {
  test("BUG4: a malformed first line does not block recovery", () => {
    expect(decodeExportText('garbage\n{"text":"aaa"}\n')).toEqual({
      value: [{ text: "aaa" }],
      skipped: 1,
    });
    expect("error" in decodeExportText("hello\n42")).toBe(true);
  });

  test("BUG3: a single bare record imports", () => {
    const parsed = parseExternalMemoryExport(
      '{"text":"Single record memory here"}\n',
    );
    expect(parsed.items).toEqual([{ content: "Single record memory here" }]);
    const mem0 = parseExternalMemoryExport({
      id: "one",
      memory: "Only memory in the file",
      categories: ["solo"],
    });
    expect(mem0.detected).toBe("mem0");
    expect(mem0.items).toHaveLength(1);
  });

  test("BUG2: per-message lines import user turns only", () => {
    const lines = [
      {
        type: "user",
        message: {
          role: "user",
          content: [{ type: "text", text: "Run the migrations before deploy" }],
        },
      },
      {
        type: "assistant",
        message: { content: [{ type: "text", text: "Sure, running now" }] },
      },
      { role: "user", content: "Use pnpm, not npm, in this repo" },
      { role: "assistant", content: "Got it, pnpm it is" },
      {
        sender: "human",
        text: "",
        content: [{ type: "text", text: "Ping me at 5" }],
      },
    ]
      .map((l) => JSON.stringify(l))
      .join("\n");
    const parsed = parseExternalMemoryExport(lines);
    expect(parsed.detected).toBe("claude");
    expect(parsed.items.map((i) => i.content)).toEqual([
      "Run the migrations before deploy",
      "Use pnpm, not npm, in this repo",
      "Ping me at 5",
    ]);
    expect(parsed.skipped).toBe(2);
  });
});
