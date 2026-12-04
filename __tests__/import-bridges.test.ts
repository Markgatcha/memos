/**
 * Import bridges: robustness of the existing ChatGPT / Claude / generic
 * parsers, the mem0 / OpenMemory source, the MemOS JSON round-trip, and
 * the trust rule that every imported memory is low-trust by default.
 *
 * Fixtures: `fixtures/imports/mem0-export.json` (mem0 `results` wrapper,
 * unicode, null metadata, empty memory) and
 * `fixtures/imports/openmemory-export.jsonl` (JSON Lines with one
 * malformed line). Everything else is synthesized inline.
 */

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { MemOS } from "../src/memory";
import { SQLiteStorage } from "../src/storage/sqlite";
import {
  decodeExportText,
  isFileImportSource,
  parseExternalMemoryExport,
} from "../src/external-import";
import type { MemoryNode } from "../src/types";

const testDir =
  typeof __dirname !== "undefined"
    ? __dirname
    : dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(testDir, "fixtures", "imports");

function makeMemos(): MemOS {
  return new MemOS({
    storage: new SQLiteStorage(":memory:", true),
    embeddings: { enabled: false },
  });
}

async function allNodes(memos: MemOS): Promise<MemoryNode[]> {
  const { data } = await memos.export({ format: "json" });
  return JSON.parse(data) as MemoryNode[];
}

function tmpFile(name: string, body: string): string {
  const dir = mkdtempSync(join(tmpdir(), "memos-bridges-"));
  const path = join(dir, name);
  writeFileSync(path, body, "utf8");
  return path;
}

describe("export decoding", () => {
  test("strips a UTF-8 BOM", () => {
    const decoded = decodeExportText('﻿["Ship the beta on Friday"]');
    expect(decoded).toEqual({ value: ["Ship the beta on Friday"], skipped: 0 });
  });

  test("falls back to JSON Lines and counts bad lines", () => {
    const decoded = decodeExportText(
      '{"text":"aaa"}\r\n\nnope\n{"text":"bbb"}\n',
    );
    expect(decoded).toEqual({
      value: [{ text: "aaa" }, { text: "bbb" }],
      skipped: 1,
    });
  });

  test("reports an error for text that is neither JSON nor JSONL", () => {
    expect("error" in decodeExportText("hello\nworld")).toBe(true);
    expect("error" in decodeExportText("")).toBe(true);
    expect(parseExternalMemoryExport("garbage")).toEqual({
      items: [],
      detected: "generic",
      skipped: 1,
    });
  });

  test("source whitelist for single-file imports", () => {
    for (const ok of [
      "auto",
      "chatgpt",
      "claude",
      "generic",
      "mem0",
      "memos",
    ]) {
      expect(isFileImportSource(ok)).toBe(true);
    }
    expect(isFileImportSource("slack")).toBe(false);
    expect(isFileImportSource("bogus")).toBe(false);
    expect(isFileImportSource(undefined)).toBe(false);
  });
});

describe("existing sources: robustness", () => {
  test("ChatGPT: missing fields and non-text parts are tolerated", () => {
    const parsed = parseExternalMemoryExport([
      { title: "no mapping", mapping: {} },
      {
        title: "Ünïcødé ✓",
        mapping: {
          root: { message: null },
          sys: {
            message: {
              author: { role: "system" },
              content: { parts: ["sys prompt"] },
            },
          },
          noAuthor: { message: { content: { parts: ["orphan text"] } } },
          img: {
            message: {
              author: { role: "user" },
              content: {
                content_type: "multimodal_text",
                parts: [
                  { asset_pointer: "file-service://x" },
                  "Caption: 東京の夜景 🌃",
                ],
              },
              create_time: null,
            },
          },
          ctx: {
            message: {
              author: { role: "user" },
              content: {
                content_type: "user_editable_context",
                user_profile: "x",
              },
            },
          },
        },
      },
    ]);
    expect(parsed.detected).toBe("chatgpt");
    expect(parsed.items).toEqual([
      { content: "Caption: 東京の夜景 🌃", conversation: "Ünïcødé ✓" },
    ]);
    expect(parsed.skipped).toBe(1); // the empty conversation
  });

  test("ChatGPT: a large export is parsed once and capped by maxItems", () => {
    const conversations = Array.from({ length: 5000 }, (_, i) => ({
      title: `c${i}`,
      mapping: {
        [`u${i}`]: {
          message: {
            author: { role: "user" },
            content: { parts: [`Message number ${i} about project planning`] },
            create_time: 1_700_000_000 + i,
          },
        },
      },
    }));
    const start = Date.now();
    const parsed = parseExternalMemoryExport(
      JSON.stringify(conversations),
      "auto",
      250,
    );
    expect(Date.now() - start).toBeLessThan(5000);
    expect(parsed.items).toHaveLength(250);
    expect(parsed.skipped).toBe(4750);
    expect(parsed.items[0].createdAt).toBe(1_700_000_000_000);
  });

  test("Claude: content blocks are read when `text` is empty", () => {
    const parsed = parseExternalMemoryExport([
      {
        name: "Planning",
        chat_messages: [
          {
            sender: "human",
            text: "",
            content: [
              {
                type: "text",
                text: "Remember that our launch date is March 3",
              },
            ],
            created_at: "2025-01-02T03:04:05.123456Z",
          },
          { sender: "assistant", text: "Noted." },
          { sender: "human" },
        ],
      },
      { name: "empty", chat_messages: null },
    ]);
    expect(parsed.detected).toBe("claude");
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0].content).toBe(
      "Remember that our launch date is March 3",
    );
    expect(parsed.items[0].createdAt).toBe(
      Date.parse("2025-01-02T03:04:05.123Z"),
    );
  });

  test("generic: malformed entries are skipped, unicode NFC-deduped", () => {
    const composed = "Café meeting notes for Q3";
    const decomposed = "Café meeting notes for Q3";
    const parsed = parseExternalMemoryExport([
      null,
      42,
      {},
      { content: 7 },
      "ok",
      composed,
      decomposed,
      { text: "Rotate the staging keys monthly", created_at: 1_700_000_000 },
    ]);
    expect(parsed.detected).toBe("generic");
    expect(parsed.items.map((i) => i.content)).toEqual([
      composed,
      "Rotate the staging keys monthly",
    ]);
    expect(parsed.items[1].createdAt).toBe(1_700_000_000_000);
    expect(parsed.skipped).toBe(6);
  });

  test("a plain { text } list is not mistaken for mem0", () => {
    const parsed = parseExternalMemoryExport({
      memories: [{ text: "Prefers tea over coffee", created_at: "2024-01-01" }],
    });
    expect(parsed.detected).toBe("generic");
  });

  test("importExternal rejects an unparseable file with a clear error", async () => {
    const memos = makeMemos();
    await memos.init();
    const file = tmpFile("broken.json", '{"conversations": [ {');
    await expect(memos.importExternal({ file })).rejects.toThrow(
      /not valid JSON or JSON Lines/,
    );
    await memos.close();
  });

  test("importExternal imports a BOM-prefixed file", async () => {
    const memos = makeMemos();
    await memos.init();
    const file = tmpFile(
      "bom.json",
      '﻿[{"content":"Deploys happen on Tuesdays after review"}]',
    );
    const result = await memos.importExternal({ file });
    expect(result.imported).toBe(1);
    await memos.close();
  });
});

describe("mem0 / OpenMemory source", () => {
  test("auto-detects the mem0 results wrapper and maps fields", async () => {
    const memos = makeMemos();
    await memos.init();
    const result = await memos.importExternal({
      file: join(FIXTURES, "mem0-export.json"),
    });
    expect(result.detected).toBe("mem0");
    expect(result.total).toBe(2);
    expect(result.imported).toBe(2);
    expect(result.skipped).toBe(1); // empty memory

    const nodes = await allNodes(memos);
    const food = nodes.find((n) => n.content.startsWith("Prefers vegetarian"));
    expect(food).toBeDefined();
    expect(food!.tags).toEqual(
      expect.arrayContaining(["imported", "mem0", "food", "health"]),
    );
    expect(food!.validFrom).toBe(
      Date.parse("2024-07-26T10:29:36.630547-07:00"),
    );
    expect(food!.metadata).toMatchObject({
      importSource: "mem0",
      importId: "8f1c2a4e-0b1d-4c55-9a6e-1f2a3b4c5d01",
      importMetadata: { origin: "chat", confidence: 0.9 },
    });
    // Vendor ids are recorded, not adopted as node ids.
    expect(food!.id).not.toBe("8f1c2a4e-0b1d-4c55-9a6e-1f2a3b4c5d01");

    const unicode = nodes.find((n) => n.content.includes("São Paulo"));
    expect(unicode!.content).toBe(
      "Lives in São Paulo and works as a 数据 engineer 🚀",
    );
    expect(unicode!.metadata).not.toHaveProperty("importMetadata");
    await memos.close();
  });

  test("OpenMemory JSON Lines: text/content fields, bad line skipped", async () => {
    const memos = makeMemos();
    await memos.init();
    const result = await memos.importExternal({
      file: join(FIXTURES, "openmemory-export.jsonl"),
      dryRun: true,
    });
    expect(result.detected).toBe("mem0");
    expect(result.total).toBe(2);
    expect(result.skipped).toBe(1);
    expect(result.imported).toBe(0);
    await memos.close();
  });

  test("forced --source mem0 parses entries without mem0-only keys", () => {
    const parsed = parseExternalMemoryExport(
      [{ id: 5, text: "Allergic to shellfish", categories: "not-an-array" }],
      "mem0",
    );
    expect(parsed.detected).toBe("mem0");
    expect(parsed.items).toEqual([
      { content: "Allergic to shellfish", id: "5" },
    ]);
  });

  test("untrusted metadata cannot overwrite MemOS-internal keys", async () => {
    const memos = makeMemos();
    await memos.init();
    await memos.importExternal({
      data: [
        {
          id: "m-1",
          memory: "Works remotely from Lisbon most weeks",
          categories: ["work"],
          metadata: { importSource: "user", reviewStatus: "approved" },
        },
      ],
    });
    const [node] = await allNodes(memos);
    expect(node.metadata.importSource).toBe("mem0");
    expect(node.metadata.reviewStatus).toBe("pending"); // not the file's "approved"
    expect(node.metadata.importMetadata).toEqual({
      importSource: "user",
      reviewStatus: "approved",
    });
    await memos.close();
  });
});

describe("trust: imported memories are low-trust", () => {
  test("every source lands at the imported tier as external_data", async () => {
    const memos = makeMemos();
    await memos.init();
    await memos.importExternal({ file: join(FIXTURES, "mem0-export.json") });
    await memos.importExternal({
      file: join(FIXTURES, "chatgpt-conversations.json"),
    });
    await memos.importExternal({
      data: [
        {
          id: "claims-verified",
          content: "The office wifi network is called Orchard",
          type: "fact",
          createdAt: 1_700_000_000_000,
          tags: ["home"],
          provenance: "user-verified",
          source: "user_input",
          importance: 1,
        },
      ],
    });
    const nodes = await allNodes(memos);
    expect(nodes.length).toBeGreaterThanOrEqual(5);
    for (const node of nodes) {
      expect(node.source).toBe("external_data");
      expect(node.provenance).toBe("imported");
      expect(node.tags).toContain("imported");
    }
    const claimed = nodes.find((n) => n.id === "claims-verified")!;
    expect(claimed.importance).toBe(0.5);
    await memos.close();
  });

  test("review: true quarantines every imported memory", async () => {
    const memos = makeMemos();
    await memos.init();
    const result = await memos.importExternal({
      file: join(FIXTURES, "mem0-export.json"),
      review: true,
    });
    expect(result.imported).toBe(2);
    const nodes = await allNodes(memos);
    for (const node of nodes) {
      expect(node.quarantined).toBe(true);
      expect(node.quarantineReason).toBe("review:pending");
    }
    await memos.close();
  });
});

describe("MemOS JSON export round-trip", () => {
  test("ids, timestamps, tags, type, and validity survive re-import", async () => {
    const a = makeMemos();
    await a.init();
    await a.store("Prefers window seats on long flights", {
      type: "preference",
      tags: ["travel", "seating"],
      namespace: "personal",
    });
    await a.store("The quarterly review is on the 12th", {
      tags: ["work"],
      validFrom: 1_710_000_000_000,
      validTo: 1_720_000_000_000,
    });
    await a.store("Grüße aus Köln — 東京 🚄 trip notes", { tags: ["travel"] });
    const exported = await a.export({ format: "json" });
    const original = JSON.parse(exported.data) as MemoryNode[];
    await a.close();

    const b = makeMemos();
    await b.init();
    const file = tmpFile("memories.json", exported.data);
    const result = await b.importExternal({ file });
    expect(result.detected).toBe("memos");
    expect(result.imported).toBe(3);

    const restored = new Map((await allNodes(b)).map((n) => [n.id, n]));
    for (const node of original) {
      const copy = restored.get(node.id);
      expect(copy).toBeDefined();
      expect(copy!.content).toBe(node.content);
      expect(copy!.createdAt).toBe(node.createdAt);
      expect(copy!.type).toBe(node.type);
      expect(copy!.namespace).toBe(node.namespace);
      expect(copy!.validFrom).toBe(node.validFrom);
      expect(copy!.validTo).toBe(node.validTo);
      expect(copy!.tags).toEqual(expect.arrayContaining(node.tags));
      expect(copy!.metadata.importId).toBe(node.id);
    }

    // Idempotent: re-importing the same export adds nothing.
    const again = await b.importExternal({ file });
    expect(again.imported).toBe(0);
    expect(again.skipped).toBe(3);
    expect(await allNodes(b)).toHaveLength(3);
    await b.close();
  });

  test("future createdAt is clamped to the import time", async () => {
    const memos = makeMemos();
    await memos.init();
    const before = Date.now();
    await memos.importExternal({
      source: "memos",
      data: [
        {
          id: "future-node",
          content: "A memory stamped far in the future",
          type: "fact",
          createdAt: 9_999_999_999_999,
          tags: [],
        },
      ],
    });
    const [node] = await allNodes(memos);
    expect(node.createdAt).toBeGreaterThanOrEqual(before);
    expect(node.createdAt).toBeLessThanOrEqual(Date.now());
    await memos.close();
  });
});
