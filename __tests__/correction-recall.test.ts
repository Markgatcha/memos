import { MemOS } from "../src/memory";
import { SQLiteStorage } from "../src/storage/sqlite";

test("recall follows explicit corrections without returning old text or crossing spaces", async () => {
  const memos = new MemOS({
    storage: new SQLiteStorage(":memory:", true),
    embeddings: { enabled: false },
  });
  await memos.init();
  try {
    const a = (await memos.store("Aquamarine compiler guide")).node;
    const b = (await memos.store("Builds moved to the blue cluster")).node;
    const c = (await memos.store("Use the green runner for builds")).node;
    await memos.supersede(a.id, b.id);
    await memos.supersede(b.id, c.id);
    const hits = await memos.recall("aquamarine");
    expect(hits.map((h) => h.node.id)).toEqual([c.id]);
    expect(hits[0].text).toBe(c.content);
    expect(hits[0].correctedFrom).toBe(a.id);
    expect(
      await memos.recall("aquamarine", { followCorrections: false }),
    ).toEqual([]);
    expect(await memos.recall("aquamarine unrelated")).toEqual([]);
    const other = (
      await memos.store("Private handbook", { namespace: "other" })
    ).node;
    await memos.supersede(c.id, other.id);
    expect(await memos.recall("aquamarine")).toEqual([]);
  } finally {
    await memos.close();
  }
});
