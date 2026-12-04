/**
 * The consolidation pass ("sleep cycle"): reversible merge,
 * strict supersede-confirm, dry-run purity, undo, and trust gates.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { judgeSupersession, normalizeForMerge } from "../src/consolidation";
import { MemOS } from "../src/memory";
import { SQLiteStorage } from "../src/storage/sqlite";
import type {
  EmbeddingProvider,
  EmbeddingVector,
  MemoryNode,
} from "../src/types";

class VectorProvider implements EmbeddingProvider {
  public readonly id = "vector";
  public readonly model = "vector-v1";
  public readonly dimensions = 4;
  constructor(private readonly vectors: Record<string, EmbeddingVector>) {}
  async embed(text: string): Promise<EmbeddingVector> {
    for (const [key, vec] of Object.entries(this.vectors)) {
      if (text.includes(key)) return vec;
    }
    return [0, 0, 0, 1];
  }
}

const PASS = { summarize: false, decay: false } as const;
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

async function plainMemos(storage = new SQLiteStorage(":memory:", true)) {
  const memos = new MemOS({ storage, embeddings: { enabled: false } });
  await memos.init();
  return { memos, storage };
}

async function peek(storage: SQLiteStorage, id: string): Promise<MemoryNode> {
  const node = await storage.peekNode(id);
  if (!node) throw new Error(`missing ${id}`);
  return node;
}

async function pairStatus(storage: SQLiteStorage, id: string) {
  const pairs = await storage.getContradictionPairsFor([id]);
  return pairs[0]?.status;
}

describe("consolidate(): reversible merge", () => {
  test("folds exact-normalized duplicates without losing tags, provenance, or sources", async () => {
    const { memos, storage } = await plainMemos();
    const weak = await memos.store("user prefers dark mode", {
      source: "agent_inferred",
      tags: ["inferred"],
      importance: 0.7,
      metadata: { sourcePath: "notes/chat.md" },
    });
    const strong = await memos.store("User prefers dark mode.", {
      source: "user_input",
      tags: ["ui"],
      importance: 0.4,
    });
    await memos.store("User drinks oat milk", { source: "user_input" });

    const result = await memos.consolidate(PASS);

    expect(result.merges).toHaveLength(1);
    const merge = result.merges[0];
    expect(merge.match).toBe("exact");
    // Strongest provenance wins the canonical slot.
    expect(merge.kept).toBe(strong.node.id);
    expect(merge.removed).toEqual([weak.node.id]);
    expect(typeof merge.actionId).toBe("string");

    const canonical = await peek(storage, strong.node.id);
    expect(canonical.tags.sort()).toEqual(["inferred", "ui"]);
    expect(canonical.importance).toBe(0.7);
    expect(canonical.provenance).toBe(strong.node.provenance);
    const ledger = (
      canonical.metadata.consolidation as {
        merges: Array<Record<string, unknown>>;
      }
    ).merges[0];
    expect(ledger.actionId).toBe(merge.actionId);
    expect(ledger.folded).toEqual([weak.node.id]);
    expect(ledger.sources).toEqual([
      expect.objectContaining({
        id: weak.node.id,
        source: "agent_inferred",
        "metadata.sourcePath": "notes/chat.md",
      }),
    ]);

    // The folded memory is history, not deleted, and links to the canonical.
    const folded = await peek(storage, weak.node.id);
    expect(folded.validTo).not.toBeNull();
    expect(folded.content).toBe("user prefers dark mode");
    expect(
      (folded.metadata.consolidation as { mergedInto: { canonicalId: string } })
        .mergedInto.canonicalId,
    ).toBe(strong.node.id);
    const edges = await storage.queryEdges({ sourceId: weak.node.id });
    expect(
      edges.some(
        (e) =>
          e.relation === "temporal_precedes" &&
          e.targetId === strong.node.id &&
          e.metadata.actionId === merge.actionId,
      ),
    ).toBe(true);
    await memos.close();
  });

  test("undoConsolidation() restores the folded memory and the canonical's prior state", async () => {
    const { memos, storage } = await plainMemos();
    const a = await memos.store("Project codename is Falcon", {
      tags: ["project"],
      importance: 0.3,
    });
    const b = await memos.store("project codename is falcon!", {
      source: "agent_inferred",
      tags: ["codename"],
      importance: 0.9,
    });
    const canonicalBefore = await peek(storage, a.node.id);
    const foldedBefore = await peek(storage, b.node.id);

    const result = await memos.consolidate(PASS);
    const actionId = result.merges[0].actionId!;

    const preview = await memos.undoConsolidation(actionId, { dryRun: true });
    expect(preview).toMatchObject({ kind: "merge", restored: [b.node.id] });
    expect((await peek(storage, b.node.id)).validTo).not.toBeNull();

    const undo = await memos.undoConsolidation(actionId);
    expect(undo).toMatchObject({
      kind: "merge",
      restored: [b.node.id],
      anchorId: a.node.id,
      dryRun: false,
    });

    const canonical = await peek(storage, a.node.id);
    const folded = await peek(storage, b.node.id);
    for (const [after, before] of [
      [canonical, canonicalBefore],
      [folded, foldedBefore],
    ] as const) {
      expect(after.validTo).toBeNull();
      expect(after.tags).toEqual(before.tags);
      expect(after.importance).toBe(before.importance);
      expect(after.accessCount).toBe(before.accessCount);
      expect(after.metadata).toEqual(before.metadata);
    }
    const edges = await storage.queryEdges({ sourceId: b.node.id });
    expect(edges.filter((e) => e.metadata.consolidation)).toEqual([]);

    await expect(memos.undoConsolidation(actionId)).rejects.toThrow(
      /No consolidation action/,
    );
    await memos.close();
  });

  test("embedding merges respect the threshold, negation, and number guards", async () => {
    const provider = new VectorProvider({
      "The deploy window is Friday": [1, 0, 0, 0],
      "Deploy window: Fridays": [0.99, 0.05, 0, 0],
      "Standup at 9": [0, 1, 0, 0],
      "Standup at 10": [0, 1, 0, 0],
      "I like tabs": [0, 0, 1, 0],
      "I don't like tabs": [0, 0, 1, 0],
    });
    const memos = new MemOS({
      storage: new SQLiteStorage(":memory:", true),
      experimental: { semanticSearch: true },
      embeddings: { enabled: true, provider },
      embeddingQueue: { synchronous: true },
    });
    await memos.init();
    for (const text of [
      "The deploy window is Friday",
      "Deploy window: Fridays",
      "Standup at 9",
      "Standup at 10",
      "I like tabs",
      "I don't like tabs",
    ]) {
      await memos.store(text, { contradictionScan: false });
    }
    await memos.flushEmbeddings();

    const result = await memos.consolidate({ ...PASS, supersede: false });
    expect(result.merges).toHaveLength(1);
    expect(result.merges[0].match).toBe("embedding");
    expect(result.merges[0].similarity).toBeGreaterThanOrEqual(0.95);

    const strict = await memos.consolidate({
      ...PASS,
      dryRun: true,
      dedupeThreshold: 0.9999,
    });
    expect(strict.merges).toEqual([]);
    await memos.close();
  });
});

describe("consolidate(): supersede-confirm", () => {
  test("confirms a clear same-slot replacement and can undo it", async () => {
    const { memos, storage } = await plainMemos();
    const older = await memos.store("User lives in Paris");
    await tick();
    const newer = await memos.store("User now lives in Berlin");
    const pair = await storage.addContradiction(older.node.id, newer.node.id);

    const result = await memos.consolidate(PASS);
    expect(result.supersessions).toEqual([
      expect.objectContaining({
        contradictionId: pair.id,
        supersededId: older.node.id,
        replacementId: newer.node.id,
        rule: "same_slot_replacement",
      }),
    ]);
    expect((await peek(storage, older.node.id)).validTo).not.toBeNull();
    expect((await peek(storage, newer.node.id)).validTo).toBeNull();
    expect(await pairStatus(storage, older.node.id)).toBe("resolved");

    const undo = await memos.undoConsolidation(
      result.supersessions[0].actionId!,
    );
    expect(undo).toMatchObject({
      kind: "supersede",
      restored: [older.node.id],
      anchorId: newer.node.id,
    });
    const restored = await peek(storage, older.node.id);
    expect(restored.validTo).toBeNull();
    expect(restored.metadata.consolidation).toBeUndefined();
    expect(await pairStatus(storage, older.node.id)).toBe("unresolved");
    await memos.close();
  });

  test("never resolves an ambiguous contradiction", async () => {
    const { memos, storage } = await plainMemos();
    const cases: Array<[string, string, Record<string, unknown>?]> = [
      ["User likes tea", "User does not like coffee"], // no replacement cue
      ["User now drinks tea", "User now drinks coffee"], // both carry cues
      ["User lives in Rome", "User now lives in Oslo and works at Acme"], // slot mismatch
      [
        "User works at Initech",
        "User now works at Globex",
        { source: "agent_inferred" },
      ], // lower trust
      ["Team uses Postgres", "Team now uses Postgres"], // no value change
    ];
    const ids: string[] = [];
    for (const [first, second, secondOpts] of cases) {
      const a = await memos.store(first, { contradictionScan: false });
      await tick();
      const b = await memos.store(second, {
        contradictionScan: false,
        ...(secondOpts ?? {}),
      });
      await storage.addContradiction(a.node.id, b.node.id);
      ids.push(a.node.id, b.node.id);
    }

    const result = await memos.consolidate(PASS);
    expect(result.supersessions).toEqual([]);
    expect(result.contradictionsLeft.map((p) => p.reason).sort()).toEqual(
      [
        "both_replacement_cues",
        "lower_trust_replacement",
        "no_replacement_cue",
        "no_value_change",
        "slot_mismatch",
      ].sort(),
    );
    for (const id of ids) {
      expect((await peek(storage, id)).validTo).toBeNull();
      expect(await pairStatus(storage, id)).toBe("unresolved");
    }
    await memos.close();
  });

  test("judgeSupersession() rule table", () => {
    const node = (content: string, createdAt: number): MemoryNode =>
      ({
        id: content,
        content,
        type: "fact",
        namespace: "default",
        createdAt,
        validTo: null,
        expiresAt: null,
        quarantined: false,
        trustScore: 1,
        metadata: {},
      }) as unknown as MemoryNode;
    const verdict = (a: string, b: string) => {
      const v = judgeSupersession(node(a, 1), node(b, 2));
      return v.verdict === "confirm" ? v.rule : v.reason;
    };
    expect(
      verdict("Favorite editor is Vim", "Favorite editor is now Neovim"),
    ).toBe("same_slot_replacement");
    expect(
      verdict("User lives in Paris", "User no longer lives in Paris"),
    ).toBe("retraction");
    expect(verdict("User lives in Paris", "User moved to Berlin")).toBe(
      "slot_mismatch",
    );
    expect(verdict("Budget is 500", "Budget is now 700")).toBe(
      "same_slot_replacement",
    );
    expect(verdict("Cat is named Tom", "Dog is now named Rex")).toBe(
      "subject_mismatch",
    );
  });
});

describe("consolidate(): trust gates", () => {
  test("never touches quarantined or pending-review memories", async () => {
    const { memos, storage } = await plainMemos();
    const live = await memos.store("Office wifi password rotates monthly");
    const pending = await memos.store("office wifi password rotates monthly", {
      review: true,
    });
    const flagged = await memos.store("Office wifi password rotates monthly!");
    await memos.update(flagged.node.id, {
      quarantined: true,
      quarantinedAt: Date.now(),
      quarantineReason: "test",
    });
    await tick();
    const replacement = await memos.store(
      "Office wifi password now rotates weekly",
    );
    const pair = await storage.addContradiction(
      flagged.node.id,
      replacement.node.id,
    );
    const before = await Promise.all(
      [pending.node.id, flagged.node.id].map((id) => peek(storage, id)),
    );
    expect(before.every((n) => n.quarantined)).toBe(true);

    const result = await memos.consolidate(PASS);
    const touched = new Set(
      result.merges.flatMap((m) => [m.kept, ...m.removed]),
    );
    expect(touched.has(pending.node.id)).toBe(false);
    expect(touched.has(flagged.node.id)).toBe(false);
    expect(result.contradictionsLeft).toEqual([
      expect.objectContaining({
        contradictionId: pair.id,
        reason: "quarantined",
      }),
    ]);
    const after = await Promise.all(
      [pending.node.id, flagged.node.id].map((id) => peek(storage, id)),
    );
    expect(after).toEqual(before);
    expect((await peek(storage, live.node.id)).validTo).toBeNull();
    await memos.close();
  });

  test("holds memories released from quarantine for review instead of folding them", async () => {
    const { memos, storage } = await plainMemos();
    const trusted = await memos.store("Release train ships on Tuesdays");
    const released = await memos.store("release train ships on tuesdays", {
      source: "external_data",
    });
    await memos.update(released.node.id, {
      quarantined: true,
      quarantinedAt: Date.now(),
      quarantineReason: "test",
    });
    await memos.releaseFromQuarantine(released.node.id);
    const before = await peek(storage, released.node.id);

    const result = await memos.consolidate(PASS);
    expect(result.merges).toEqual([]);
    expect(result.heldForReview).toEqual([
      {
        id: released.node.id,
        reason: "released_from_quarantine",
        wouldMergeWith: trusted.node.id,
      },
    ]);
    expect(await peek(storage, released.node.id)).toEqual(before);
    await memos.close();
  });
});

describe("consolidate({ dryRun: true })", () => {
  test("reports the full plan and leaves the database byte-identical", async () => {
    const dir = mkdtempSync(join(tmpdir(), "memos-consol-"));
    const dbPath = join(dir, "memos.db");
    const hash = () =>
      [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]
        .map((p) =>
          existsSync(p)
            ? createHash("sha256").update(readFileSync(p)).digest("hex")
            : "absent",
        )
        .join(":");
    const open = async () => {
      const storage = new SQLiteStorage(dbPath, true);
      const memos = new MemOS({
        storage,
        sweepInterval: 0,
        embeddings: { enabled: false },
      });
      await memos.init();
      return { memos, storage };
    };
    try {
      {
        const { memos, storage } = await open();
        await memos.store("Deploys freeze on Fridays");
        await memos.store("deploys freeze on fridays");
        const old = await memos.store("Primary region is us-east");
        await tick();
        const fresh = await memos.store("Primary region is now eu-west");
        await storage.addContradiction(old.node.id, fresh.node.id);
        await memos.close();
      }
      // Baseline: one open/close cycle with no consolidation.
      await (await open()).memos.close();
      const baseline = hash();

      const { memos } = await open();
      const plan = await memos.consolidate({ dryRun: true });
      await memos.close();

      expect(plan.dryRun).toBe(true);
      expect(plan.merges).toHaveLength(1);
      expect(plan.merges[0].actionId).toBeNull();
      expect(plan.supersessions).toHaveLength(1);
      expect(plan.supersessions[0].actionId).toBeNull();
      expect(hash()).toBe(baseline);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

test("normalizeForMerge() keeps internal punctuation that changes meaning", () => {
  expect(normalizeForMerge("  Hello   World. ")).toBe("hello world");
  expect(normalizeForMerge("v3.5")).not.toBe(normalizeForMerge("v35"));
});
