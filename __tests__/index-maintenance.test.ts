import { jest } from "@jest/globals";
import { MemOS } from "../src/memory";
import { SQLiteStorage } from "../src/storage/sqlite";

test("opt-in incremental index work skips idle ticks, keeps recall intact and stops on close", async () => {
  jest.useFakeTimers();
  const storage = new SQLiteStorage(":memory:");
  const memos = new MemOS({
    storage,
    embeddings: { enabled: false },
    sweepInterval: 0,
    indexMaintenanceInterval: 60,
  });
  try {
    await memos.init();
    const node = (await memos.store("Turnip harvest schedule")).node;
    await jest.advanceTimersByTimeAsync(60_000);
    expect(memos.indexMaintenanceStatus()).toMatchObject({
      runs: 1,
      errors: 0,
    });
    await jest.advanceTimersByTimeAsync(120_000);
    expect(memos.indexMaintenanceStatus().runs).toBe(1);
    const hits = await memos.search("turnip", { mode: "keyword" });
    expect(hits[0].node.id).toBe(node.id);
    await memos.store("Maple syrup forecast");
    await jest.advanceTimersByTimeAsync(60_000);
    expect(memos.indexMaintenanceStatus().runs).toBe(2);
    await memos.close();
    expect(memos.indexMaintenanceStatus().enabled).toBe(false);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(memos.indexMaintenanceStatus().errors).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});

test("the default SDK does not schedule index changes", async () => {
  const memos = new MemOS({ storage: new SQLiteStorage(":memory:") });
  await memos.init();
  try {
    expect(memos.indexMaintenanceStatus().enabled).toBe(false);
  } finally {
    await memos.close();
  }
});
