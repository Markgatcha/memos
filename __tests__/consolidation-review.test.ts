/**
 * Regression tests for review findings on the consolidation pass:
 * subject changes, image identity, signed numbers, interrupted merges,
 * undo order, and revert predecessors.
 */

import {
  judgeSupersession,
  numberSignature,
  planMerges,
} from "../src/consolidation";
import { MemOS } from "../src/memory";
import { SQLiteStorage } from "../src/storage/sqlite";
import type { MemoryNode } from "../src/types";

const PASS = { summarize: false, decay: false } as const;
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

function fake(
  id: string,
  content: string,
  extra: Partial<MemoryNode> = {},
): MemoryNode {
  return {
    id,
    content,
    type: "fact",
    namespace: "default",
    createdAt: 1,
    validTo: null,
    expiresAt: null,
    quarantined: false,
    trustScore: 1,
    importance: 0.5,
    accessCount: 0,
    tags: [],
    metadata: {},
    ...extra,
  } as unknown as MemoryNode;
}

async function open() {
  const storage = new SQLiteStorage(":memory:", true);
  const memos = new MemOS({ storage, embeddings: { enabled: false } });
  await memos.init();
  return { memos, storage };
}

async function peek(storage: SQLiteStorage, id: string): Promise<MemoryNode> {
  const node = await storage.peekNode(id);
  if (!node) throw new Error(`missing ${id}`);
  return node;
}

type Ledger = { merges: Array<{ actionId: string; state: string }> };

/** Make the next consolidate() fail after the first folded row is written. */
async function interruptedMerge(memos: MemOS, storage: SQLiteStorage) {
  const realSave = storage.saveEdge.bind(storage);
  storage.saveEdge = async () => {
    throw new Error("disk full");
  };
  await expect(memos.consolidate(PASS)).rejects.toThrow("disk full");
  storage.saveEdge = realSave;
}

describe("supersede-confirm: subject changes", () => {
  const judge = (older: string, newer: string) => {
    const v = judgeSupersession(
      fake("o", older, { createdAt: 1 }),
      fake("n", newer, { createdAt: 2 }),
    );
    return v.verdict === "confirm" ? v.rule : v.reason;
  };

  test("a different person is not a replacement value", () => {
    expect(judge("Alice lives in Paris", "Bob now lives in Paris")).toBe(
      "subject_mismatch",
    );
    expect(judge("Alice lives in Paris", "Bob no longer lives in Paris")).toBe(
      "subject_mismatch",
    );
  });

  test("only a trailing value may change", () => {
    expect(
      judge(
        "Alice lives in Paris with Tom",
        "Alice now lives in Berlin with Tom",
      ),
    ).toBe("slot_mismatch");
    expect(judge("Alice lives in Paris", "Alice now lives in Berlin")).toBe(
      "same_slot_replacement",
    );
  });
});

describe("merge guards", () => {
  test("images merge on content digest, never on a shared caption", () => {
    const cap = "[image] screenshot 800x600";
    const image = (id: string, sha?: string) => ({
      node: fake(id, cap, {
        metadata: { image: sha ? { sha256: sha } : {} },
      }),
      vector: [1, 0],
      model: "m",
    });
    expect(
      planMerges([
        image("i1", "aaa"),
        image("i2", "bbb"),
        image("i3"),
        image("i4"),
        { node: fake("t1", cap), vector: [1, 0], model: "m" },
      ]).merges,
    ).toEqual([]);
    expect(planMerges([image("i1", "aaa"), image("i2", "aaa")]).merges).toEqual(
      [
        expect.objectContaining({
          folded: [expect.objectContaining({ id: "i2" })],
        }),
      ],
    );
  });

  test("opposite signs never merge, even with identical embeddings", () => {
    expect(numberSignature("Low of -18°C")).not.toBe(
      numberSignature("Low of 18°C"),
    );
    expect(numberSignature("Low of −18°C")).toBe(
      numberSignature("Low of -18°C"),
    );
    expect(numberSignature("region us-east-1")).toBe(
      numberSignature("region 1"),
    );
    const plan = planMerges([
      {
        node: fake("n1", "Overnight low of -18°C"),
        vector: [1, 0],
        model: "m",
      },
      { node: fake("n2", "Overnight low of 18°C"), vector: [1, 0], model: "m" },
    ]);
    expect(plan.merges).toEqual([]);
  });
});

describe("interrupted merges", () => {
  test("leave a findable action that undo rolls back; dry run only reports it", async () => {
    const { memos, storage } = await open();
    const a = await memos.store("Build cache lives on the NAS", {
      importance: 0.9,
      tags: ["infra"],
    });
    const b = await memos.store("build cache lives on the nas", {
      tags: ["ops"],
    });
    const before = await peek(storage, a.node.id);
    await interruptedMerge(memos, storage);

    expect((await peek(storage, b.node.id)).validTo).not.toBeNull();
    const half = await peek(storage, a.node.id);
    const pending = (half.metadata.consolidation as Ledger).merges;
    expect(pending).toEqual([expect.objectContaining({ state: "pending" })]);
    expect(half.tags).toEqual(before.tags);
    expect(half.accessCount).toBe(before.accessCount);

    const dry = await memos.consolidate({ ...PASS, dryRun: true });
    expect(dry.recoveredMerges).toEqual([pending[0].actionId]);
    // The preview plans as if recovery already ran: the recovered copy
    // must appear as a planned merge, not vanish into eligibility filters.
    expect(dry.merges.some((m) => m.removed.includes(b.node.id))).toBe(true);
    expect((await peek(storage, b.node.id)).validTo).not.toBeNull();

    const undo = await memos.undoConsolidation(pending[0].actionId);
    expect(undo.restored).toEqual([b.node.id]);
    expect((await peek(storage, b.node.id)).validTo).toBeNull();
    expect(
      (await peek(storage, b.node.id)).metadata.consolidation,
    ).toBeUndefined();
    expect((await peek(storage, a.node.id)).metadata).toEqual(before.metadata);
    const edges = await storage.queryEdges({ sourceId: b.node.id });
    expect(edges.filter((e) => e.metadata.consolidation)).toEqual([]);
    await memos.close();
  });

  test("are rolled back by the next pass, which then merges cleanly", async () => {
    const { memos, storage } = await open();
    const a = await memos.store("Build cache lives on the NAS", {
      importance: 0.9,
      tags: ["infra"],
    });
    await memos.store("build cache lives on the nas", { tags: ["ops"] });
    await interruptedMerge(memos, storage);

    const result = await memos.consolidate(PASS);
    expect(result.recoveredMerges).toHaveLength(1);
    expect(result.merges).toHaveLength(1);
    const canonical = await peek(storage, a.node.id);
    const merges = (canonical.metadata.consolidation as Ledger).merges;
    expect(merges).toEqual([
      expect.objectContaining({
        actionId: result.merges[0].actionId,
        state: "applied",
      }),
    ]);
    expect([...canonical.tags].sort()).toEqual(["infra", "ops"]);
    await memos.close();
  });

  test("orphaned mergedInto markers with no ledger entry are recovered", async () => {
    const { memos, storage } = await open();
    const a = await memos.store("Payroll runs on the 25th");
    const b = await memos.store("Payroll runs on the 26th");
    await memos.update(b.node.id, {
      validTo: Date.now(),
      metadata: {
        consolidation: {
          mergedInto: { actionId: "orphan-1", canonicalId: a.node.id, at: 1 },
        },
      },
    });
    const result = await memos.consolidate(PASS);
    expect(result.recoveredMerges).toEqual(["orphan-1"]);
    const restored = await peek(storage, b.node.id);
    expect(restored.validTo).toBeNull();
    expect(restored.metadata.consolidation).toBeUndefined();
    await memos.close();
  });
});

test("merges into one canonical memory are undone newest first", async () => {
  const { memos, storage } = await open();
  const a = await memos.store("Staging DB is db-stage-01", {
    importance: 0.5,
    tags: ["db"],
  });
  const original = await peek(storage, a.node.id);
  await memos.store("staging db is db-stage-01", {
    importance: 0.2,
    tags: ["staging"],
  });
  const first = await memos.consolidate(PASS);
  await memos.store("Staging DB is db-stage-01!", {
    importance: 0.4,
    tags: ["staging", "infra"],
  });
  const second = await memos.consolidate(PASS);
  expect(second.merges[0].kept).toBe(a.node.id);
  const m1 = first.merges[0].actionId!;
  const m2 = second.merges[0].actionId!;

  await expect(memos.undoConsolidation(m1)).rejects.toThrow(`Undo ${m2} first`);
  await memos.undoConsolidation(m2);
  // The tag the first merge contributed survives undoing the second.
  expect([...(await peek(storage, a.node.id)).tags].sort()).toEqual([
    "db",
    "staging",
  ]);
  await memos.undoConsolidation(m1);
  const restored = await peek(storage, a.node.id);
  expect(restored.tags).toEqual(original.tags);
  expect(restored.importance).toBe(original.importance);
  expect(restored.accessCount).toBe(original.accessCount);
  expect(restored.metadata).toEqual(original.metadata);
  await memos.close();
});

test("revert never picks a merged duplicate as the previous version", async () => {
  const { memos } = await open();
  const old = await memos.store("Deploy target is us-west-2");
  await tick();
  const current = await memos.store("Deploy target is eu-central-1");
  await memos.supersede(old.node.id, current.node.id);
  await tick();
  await memos.store("deploy target is eu-central-1");

  const result = await memos.consolidate(PASS);
  expect(result.merges).toHaveLength(1);
  expect(result.merges[0].kept).toBe(current.node.id);
  const predecessor = await memos.findRevertPredecessor(current.node.id);
  expect(predecessor?.id).toBe(old.node.id);
  await memos.close();
});
