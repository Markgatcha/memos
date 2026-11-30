/**
 * LangGraph.js store adapter tests.
 *
 * Cover the `BaseStore` contract LangGraph relies on (`batch` ordering,
 * get/put/delete/search/listNamespaces semantics), the namespace → MemOS
 * scope mapping, and a round trip through a real compiled `StateGraph`
 * whose store survives closing and reopening the database.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  Annotation,
  END,
  START,
  StateGraph,
  type BaseStore,
  type LangGraphRunnableConfig,
} from "@langchain/langgraph";

import {
  LangGraphInvalidNamespaceError,
  type LangGraphItem,
  MemOSStore,
  createLangGraphStore,
  textAtPath,
  toMemosNamespace,
} from "../src/adapters/langgraph";
import { MemOS } from "../src/memory";

// Offline embedding seam — see vercel-adapter.test.ts for why the default
// ONNX provider cannot run under Jest's VM modules.
const OFFLINE_EMBEDDINGS = {
  enabled: true,
  provider: "local-hash",
} as const;

let dir: string;
const opened: MemOS[] = [];

async function makeStore(
  file = "langgraph.db",
): Promise<{ memos: MemOS; store: MemOSStore }> {
  const result = await createLangGraphStore({
    dbPath: join(dir, file),
    embeddings: OFFLINE_EMBEDDINGS,
  });
  opened.push(result.memos);
  return result;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "memos-langgraph-"));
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
    /* best effort: the sandbox can hold the SQLite file briefly */
  }
});

describe("namespace mapping", () => {
  test("leading user/agent/run labels become MemOS scope segments", () => {
    expect(
      toMemosNamespace([
        "user",
        "alice",
        "agent",
        "coder",
        "run",
        "r1",
        "notes",
      ]),
    ).toBe("u:alice/a:coder/r:r1/notes");
    // Only *leading* pairs map to scope; later ones are plain, escaped path.
    expect(toMemosNamespace(["notes", "user", "alice"])).toBe(
      "notes/user/alice",
    );
    expect(toMemosNamespace(["user"])).toBe("user");
    expect(toMemosNamespace(["a/b"])).toBe("a%2Fb");
  });

  test("scoped items are visible to native MemOS scope search", async () => {
    const { memos, store } = await makeStore();
    await store.put(["user", "alice", "prefs"], "theme", {
      text: "Alice prefers dark mode",
    });
    await store.put(["user", "bob", "prefs"], "theme", {
      text: "Bob prefers light mode",
    });

    const hits = await memos.search({
      query: "prefers mode",
      scope: { user: "alice" },
      includeSharedScope: false,
    });
    expect(hits.map((h) => h.node.content)).toEqual([
      "Alice prefers dark mode",
    ]);
    expect(hits[0].node.namespace).toBe("u:alice/prefs");
  });

  test("rejects namespaces LangGraph itself rejects", async () => {
    const { store } = await makeStore();
    await expect(store.put([], "k", { a: 1 })).rejects.toThrow(
      LangGraphInvalidNamespaceError,
    );
    await expect(store.put(["a.b"], "k", { a: 1 })).rejects.toThrow(/periods/);
    await expect(store.put(["user:alice"], "k", { a: 1 })).rejects.toThrow(
      /colons/,
    );
    await expect(store.put(["langgraph"], "k", { a: 1 })).rejects.toThrow(
      /langgraph/,
    );
  });
});

describe("get / put / delete", () => {
  test("round-trips a value and upserts on the same key", async () => {
    const { store } = await makeStore();
    const ns = ["user", "alice", "prefs"];

    await store.put(ns, "theme", { text: "dark mode", level: 1 });
    const first = await store.get(ns, "theme");
    expect(first).toMatchObject({
      key: "theme",
      namespace: ns,
      value: { text: "dark mode", level: 1 },
    });
    expect(first?.createdAt).toBeInstanceOf(Date);

    await store.put(ns, "theme", { text: "light mode", level: 2 });
    const second = await store.get(ns, "theme");
    expect(second?.value).toEqual({ text: "light mode", level: 2 });
    expect(second?.createdAt.getTime()).toBe(first?.createdAt.getTime());
    expect(second!.updatedAt.getTime()).toBeGreaterThanOrEqual(
      first!.updatedAt.getTime(),
    );

    // One memory per (namespace, key): the upsert did not add a second.
    const all = await store.search(["user", "alice"]);
    expect(all).toHaveLength(1);
  });

  test("get returns null for missing keys and other namespaces", async () => {
    const { store } = await makeStore();
    await store.put(["user", "alice"], "k", { text: "x" });
    expect(await store.get(["user", "alice"], "missing")).toBeNull();
    expect(await store.get(["user", "bob"], "k")).toBeNull();
  });

  test("delete removes the item and is a no-op when missing", async () => {
    const { store } = await makeStore();
    await store.put(["user", "alice"], "k", { text: "x" });
    await store.delete(["user", "alice"], "k");
    expect(await store.get(["user", "alice"], "k")).toBeNull();
    await expect(store.delete(["user", "alice"], "k")).resolves.toBeUndefined();
  });

  test("batch returns results in operation order", async () => {
    const { store } = await makeStore();
    const results = await store.batch([
      { namespace: ["docs"], key: "a", value: { text: "alpha" } },
      { namespace: ["docs"], key: "a" },
      { namespacePrefix: ["docs"], limit: 10, offset: 0 },
      { limit: 10, offset: 0 },
    ]);
    expect(results[0]).toBeUndefined();
    expect((results[1] as LangGraphItem | null)?.value).toEqual({
      text: "alpha",
    });
    expect(results[2]).toHaveLength(1);
    expect(results[3]).toEqual([["docs"]]);
  });
});

describe("search", () => {
  async function seeded(): Promise<MemOSStore> {
    const { store } = await makeStore();
    await store.put(["user", "alice", "notes"], "1", {
      text: "Alice is allergic to peanuts",
      kind: "health",
      rank: 3,
    });
    await store.put(["user", "alice", "notes"], "2", {
      text: "Alice drives a blue bicycle to work",
      kind: "travel",
      rank: 1,
    });
    await store.put(["user", "alice", "prefs"], "3", {
      text: "Alice likes peanut-free desserts",
      kind: "food",
      rank: 2,
    });
    await store.put(["user", "alice2", "notes"], "4", {
      text: "Someone else is allergic to peanuts",
      kind: "health",
      rank: 5,
    });
    return store;
  }

  test("query results carry MemOS scores in descending, stable order", async () => {
    const store = await seeded();
    const hits = await store.search(["user", "alice"], {
      query: "allergic to peanuts",
    });

    expect(hits.length).toBeGreaterThan(0);
    for (const hit of hits) expect(typeof hit.score).toBe("number");
    const scores = hits.map((h) => h.score ?? 0);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
    expect(hits[0].key).toBe("1");

    const again = await store.search(["user", "alice"], {
      query: "allergic to peanuts",
    });
    expect(again.map((h) => [h.namespace, h.key])).toEqual(
      hits.map((h) => [h.namespace, h.key]),
    );
  });

  test("namespace prefix matches whole labels only", async () => {
    const store = await seeded();
    const hits = await store.search(["user", "alice"]);
    expect(hits.map((h) => h.key).sort()).toEqual(["1", "2", "3"]);
    expect(hits.every((h) => h.score === undefined)).toBe(true);

    const notes = await store.search(["user", "alice", "notes"]);
    expect(notes.map((h) => h.key).sort()).toEqual(["1", "2"]);

    const wildcard = await store.search(["user", "*", "notes"]);
    expect(wildcard.map((h) => h.key).sort()).toEqual(["1", "2", "4"]);
  });

  test("filter supports equality and comparison operators", async () => {
    const store = await seeded();
    const health = await store.search([], { filter: { kind: "health" } });
    expect(health.map((h) => h.key).sort()).toEqual(["1", "4"]);

    const ranked = await store.search(["user", "alice"], {
      filter: { rank: { $gte: 2 } },
    });
    expect(ranked.map((h) => h.key).sort()).toEqual(["1", "3"]);
  });

  test("limit and offset page through a stable order", async () => {
    const store = await seeded();
    const all = await store.search([], { limit: 10 });
    const page1 = await store.search([], { limit: 2, offset: 0 });
    const page2 = await store.search([], { limit: 2, offset: 2 });
    expect([...page1, ...page2].map((h) => h.key)).toEqual(
      all.map((h) => h.key),
    );
  });

  test("index: false stores the value but keeps it out of query results", async () => {
    const { store } = await makeStore();
    await store.put(
      ["docs"],
      "secret",
      { text: "the launch code is tangerine" },
      false,
    );
    expect((await store.get(["docs"], "secret"))?.value.text).toContain(
      "tangerine",
    );
    expect(
      await store.search(["docs"], { query: "tangerine launch code" }),
    ).toEqual([]);
    expect(await store.search(["docs"])).toHaveLength(1);
  });

  test("index fields select the text that is searched", () => {
    const value = {
      title: "Trip",
      stops: [{ city: "Oslo" }, { city: "Bergen" }],
    };
    expect(textAtPath(value, "stops[*].city")).toEqual(["Oslo", "Bergen"]);
    expect(textAtPath(value, "stops[-1].city")).toEqual(["Bergen"]);
    expect(textAtPath(value, "title")).toEqual(["Trip"]);
    expect(textAtPath(value, "$")).toEqual([JSON.stringify(value)]);
  });
});

describe("listNamespaces", () => {
  test("lists distinct namespaces with prefix, suffix, and depth", async () => {
    const { store } = await makeStore();
    await store.put(["user", "alice", "notes"], "1", { text: "a" });
    await store.put(["user", "alice", "notes"], "2", { text: "b" });
    await store.put(["user", "alice", "prefs"], "3", { text: "c" });
    await store.put(["user", "bob", "notes"], "4", { text: "d" });

    expect(await store.listNamespaces()).toEqual([
      ["user", "alice", "notes"],
      ["user", "alice", "prefs"],
      ["user", "bob", "notes"],
    ]);
    expect(
      await store.listNamespaces({ prefix: ["user", "alice"] }),
    ).toHaveLength(2);
    expect(await store.listNamespaces({ suffix: ["notes"] })).toHaveLength(2);
    expect(await store.listNamespaces({ maxDepth: 2 })).toEqual([
      ["user", "alice"],
      ["user", "bob"],
    ]);
    expect(await store.listNamespaces({ maxDepth: 1 })).toEqual([["user"]]);
    expect(await store.listNamespaces({ limit: 1, offset: 1 })).toEqual([
      ["user", "alice", "prefs"],
    ]);
  });
});

describe("LangGraph round trip", () => {
  const State = Annotation.Root({
    userId: Annotation<string>,
    fact: Annotation<string>,
    recalled: Annotation<string[]>,
  });

  function buildGraph(store: BaseStore) {
    return new StateGraph(State)
      .addNode("remember", async (state, config: LangGraphRunnableConfig) => {
        if (state.fact) {
          await config.store?.put(["user", state.userId, "facts"], "latest", {
            text: state.fact,
          });
        }
        return {};
      })
      .addNode("recall", async (state, config: LangGraphRunnableConfig) => {
        const hits =
          (await config.store?.search(["user", state.userId, "facts"], {
            query: "favourite colour",
          })) ?? [];
        return { recalled: hits.map((hit) => String(hit.value.text)) };
      })
      .addEdge(START, "remember")
      .addEdge("remember", "recall")
      .addEdge("recall", END)
      .compile({ store });
  }

  test("a compiled graph writes and reads through the store across a restart", async () => {
    const first = await makeStore("graph.db");
    // Type-level check: MemOSStore is accepted wherever LangGraph wants a BaseStore.
    const asBaseStore: BaseStore = first.store;
    const graph = buildGraph(asBaseStore);

    const out = await graph.invoke({
      userId: "alice",
      fact: "Alice's favourite colour is teal",
      recalled: [],
    });
    expect(out.recalled).toEqual(["Alice's favourite colour is teal"]);
    await first.memos.close();

    // Reopen the same database: the memory is durable.
    const second = await makeStore("graph.db");
    const replay = await buildGraph(second.store).invoke({
      userId: "alice",
      fact: "",
      recalled: [],
    });
    expect(replay.recalled).toEqual(["Alice's favourite colour is teal"]);

    const other = await buildGraph(second.store).invoke({
      userId: "bob",
      fact: "",
      recalled: [],
    });
    expect(other.recalled).toEqual([]);
  });
});
