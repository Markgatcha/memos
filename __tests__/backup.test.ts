/**
 * File-level backup/restore of a live store (`memos backup` / `memos restore`).
 *
 * The regression these guard: the store runs in WAL mode, so a plain copy of
 * the main file misses commits another process has not checkpointed yet, and
 * a restore that leaves the old `-wal`/`-shm` beside the new file can replay
 * stale pages onto it.
 */
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { MemOS } from "../src/memory";
import { StoreBusyError, restoreStore, snapshotStore } from "../src/backup";
import { decryptDatabase, encryptDatabase } from "../src/storage/sqlite";

// Jest runs these files as ESM, where a bare `require` is undefined.
const require = createRequire(import.meta.url);
let cipherDriverAvailable = true;
try {
  require("better-sqlite3-multiple-ciphers");
} catch {
  cipherDriverAvailable = false;
}
const maybeDescribe = cipherDriverAvailable ? describe : describe.skip;

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "memos-backup-"));
  dirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

async function openStore(dbPath: string, cipherKey?: string): Promise<MemOS> {
  const memos = new MemOS({
    dbPath,
    embeddings: { enabled: false },
    ...(cipherKey ? { cipherKey } : {}),
  });
  await memos.init();
  return memos;
}

function countNodes(dbPath: string): number {
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    const hasNodes = db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'nodes'",
      )
      .get();
    if (!hasNodes) return 0;
    return (
      db.prepare("SELECT count(*) AS n FROM nodes").get() as { n: number }
    ).n;
  } finally {
    db.close();
  }
}

describe("snapshotStore", () => {
  test("includes commits another connection still holds in the WAL", async () => {
    const dir = tempDir();
    const dbPath = join(dir, "memos.db");
    const writer = await openStore(dbPath);
    try {
      for (let i = 0; i < 5; i++) await writer.store(`fact number ${i}`);
      expect(statSync(`${dbPath}-wal`).size).toBeGreaterThan(0);

      // The old behaviour: copying only the main file loses the WAL commits.
      const naive = join(dir, "naive.db");
      copyFileSync(dbPath, naive);
      expect(countNodes(naive)).toBeLessThan(5);

      const out = join(dir, "backup.db");
      const result = snapshotStore(dbPath, out);
      expect(result.nodeCount).toBe(5);
      expect(countNodes(out)).toBe(5);
      expect(existsSync(`${out}.partial`)).toBe(false);

      // The live writer keeps working after the snapshot.
      await writer.store("written after the backup");
      expect((await writer.getGraph()).nodes.length).toBe(6);
    } finally {
      await writer.close();
    }
  });

  test("fails cleanly when the source is not a database", () => {
    const dir = tempDir();
    const bogus = join(dir, "bogus.db");
    writeFileSync(bogus, "not a sqlite file at all".repeat(100));
    expect(() => snapshotStore(bogus, join(dir, "out.db"))).toThrow();
    expect(existsSync(join(dir, "out.db"))).toBe(false);
  });
});

describe("restoreStore", () => {
  test("replaces the store, keeps the previous copy and drops stale sidecars", async () => {
    const dir = tempDir();
    const dbPath = join(dir, "memos.db");
    const backup = join(dir, "backup.db");

    const first = await openStore(dbPath);
    await first.store("kept in the backup one");
    await first.store("kept in the backup two");
    snapshotStore(dbPath, backup);
    for (let i = 0; i < 3; i++) await first.store(`after backup ${i}`);
    await first.close();

    const result = restoreStore(backup, dbPath);
    expect(result.nodeCount).toBe(2);
    expect(result.previousPath).toBeDefined();
    expect(countNodes(result.previousPath!)).toBe(5);
    expect(existsSync(`${dbPath}-wal`)).toBe(false);
    expect(existsSync(`${dbPath}.restore-tmp`)).toBe(false);

    const reopened = await openStore(dbPath);
    try {
      const contents = (await reopened.getGraph()).nodes
        .map((n) => n.content)
        .sort();
      expect(contents).toEqual([
        "kept in the backup one",
        "kept in the backup two",
      ]);
    } finally {
      await reopened.close();
    }
  });

  test("refuses while another connection has the store open", async () => {
    const dir = tempDir();
    const dbPath = join(dir, "memos.db");
    const backup = join(dir, "backup.db");

    const live = await openStore(dbPath);
    try {
      await live.store("first");
      snapshotStore(dbPath, backup);
      await live.store("second");

      expect(() => restoreStore(backup, dbPath, { busyTimeoutMs: 50 })).toThrow(
        StoreBusyError,
      );
      // Nothing was replaced and the live connection still sees its data.
      expect((await live.getGraph()).nodes.length).toBe(2);
      expect(existsSync(`${dbPath}.restore-tmp`)).toBe(false);
    } finally {
      await live.close();
    }
    expect(countNodes(dbPath)).toBe(2);
  });

  test("rejects a damaged backup without touching the store", async () => {
    const dir = tempDir();
    const dbPath = join(dir, "memos.db");
    const live = await openStore(dbPath);
    await live.store("precious");
    await live.close();

    const damaged = join(dir, "damaged.db");
    writeFileSync(damaged, Buffer.alloc(8192, 7));
    expect(() => restoreStore(damaged, dbPath)).toThrow();
    expect(countNodes(dbPath)).toBe(1);
    expect(existsSync(`${dbPath}.restore-tmp`)).toBe(false);
  });
});

maybeDescribe("encrypted stores", () => {
  test("backup stays encrypted and restores with the same key", async () => {
    const dir = tempDir();
    const dbPath = join(dir, "secret.db");
    const backup = join(dir, "secret-backup.db");
    const key = "correct-horse-battery";

    const memos = await openStore(dbPath, key);
    await memos.store("the vault code is 7741");
    const snap = snapshotStore(dbPath, backup, { cipherKey: key });
    await memos.close();

    expect(snap.nodeCount).toBe(1);
    expect(readFileSync(backup).toString("latin1").includes("7741")).toBe(
      false,
    );
    expect(() => snapshotStore(dbPath, join(dir, "x.db"))).toThrow();

    const restored = restoreStore(backup, dbPath, { cipherKey: key });
    expect(restored.nodeCount).toBe(1);
    const reopened = await openStore(dbPath, key);
    try {
      expect((await reopened.getGraph()).nodes[0]?.content).toBe(
        "the vault code is 7741",
      );
    } finally {
      await reopened.close();
    }
  });
});

describe("memos backup / restore CLI", () => {
  const CLI_ENTRY = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

  function cli(args: string[]): { out: string; ok: boolean } {
    try {
      const out = execFileSync(
        process.execPath,
        ["--import", "tsx", CLI_ENTRY, ...args],
        {
          encoding: "utf8",
          env: { ...process.env, MEMOS_KEY: "" },
          stdio: ["ignore", "pipe", "pipe"],
          timeout: 60_000,
        },
      );
      return { out, ok: true };
    } catch (err) {
      const e = err as { stdout?: string; stderr?: string };
      return { out: `${e.stdout ?? ""}${e.stderr ?? ""}`, ok: false };
    }
  }

  test("backup captures WAL commits from a live writer; restore refuses while it is open", async () => {
    const dir = tempDir();
    const dbPath = join(dir, "memos.db");
    const out = join(dir, "cli-backup.db");
    const writer = await openStore(dbPath);
    try {
      for (let i = 0; i < 3; i++) await writer.store(`cli fact ${i}`);

      const backup = cli(["backup", "--output", out, "--db", dbPath, "--json"]);
      expect(backup.ok).toBe(true);
      expect(JSON.parse(backup.out).manifest.nodeCount).toBe(3);
      expect(countNodes(out)).toBe(3);

      const blocked = cli(["restore", out, "--db", dbPath]);
      expect(blocked.ok).toBe(false);
      expect(blocked.out).toMatch(/open in another process/);
    } finally {
      await writer.close();
    }

    const restored = cli(["restore", out, "--db", dbPath, "--json"]);
    expect(restored.ok).toBe(true);
    const body = JSON.parse(restored.out);
    expect(body.nodeCount).toBe(3);
    expect(body.manifest.nodeCount).toBe(3);
    expect(existsSync(body.previous)).toBe(true);
  }, 120_000);
});

maybeDescribe("memos encrypt / decrypt file swap", () => {
  test("refuses while another connection holds the store and changes nothing", async () => {
    const dir = tempDir();
    const dbPath = join(dir, "memos.db");
    const live = await openStore(dbPath);
    try {
      await live.store("the staging password is swordfish");
      await expect(encryptDatabase(dbPath, "k3y")).rejects.toThrow(
        /open in another process/,
      );
      // Nothing was swapped or left behind, and the writer keeps working.
      expect(existsSync(`${dbPath}.encrypted.tmp`)).toBe(false);
      expect(existsSync(`${dbPath}.plaintext.bak`)).toBe(false);
      await live.store("still writable");
      expect((await live.getGraph()).nodes.length).toBe(2);
    } finally {
      await live.close();
    }
    expect(countNodes(dbPath)).toBe(2);
  });

  test("round trip leaves no sidecars beside the converted file", async () => {
    const dir = tempDir();
    const dbPath = join(dir, "memos.db");
    const memos = await openStore(dbPath);
    await memos.store("the vault code is 7741");
    await memos.close();

    await encryptDatabase(dbPath, "k3y");
    for (const suffix of ["-wal", "-shm", "-journal"]) {
      expect(existsSync(`${dbPath}${suffix}`)).toBe(false);
    }
    expect(readFileSync(dbPath).toString("latin1").includes("7741")).toBe(
      false,
    );
    const enc = await openStore(dbPath, "k3y");
    expect((await enc.getGraph()).nodes[0]?.content).toBe(
      "the vault code is 7741",
    );
    await enc.close();

    await decryptDatabase(dbPath, "k3y");
    expect(countNodes(dbPath)).toBe(1);
  });
});
