/**
 * Consistent file-level backup and restore for a live SQLite store.
 *
 * The store runs in WAL mode, so recent commits live in `<db>-wal` until a
 * checkpoint folds them into the main file. Copying only the main file while
 * another process (MCP server, desktop write mode, dashboard) has the store
 * open silently drops those commits, and copying a backup over the main file
 * while stale `-wal`/`-shm` sidecars remain lets SQLite replay old pages onto
 * the restored data. These helpers do both operations through SQLite's own
 * locking instead of raw file copies alone.
 *
 * The copy stays byte-for-byte, so an encrypted store produces an encrypted
 * backup under the same key (the online backup API and `VACUUM INTO` would
 * write through an unkeyed connection and could emit plaintext).
 */
import Database from "better-sqlite3";
import {
  copyFileSync,
  existsSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { loadCipherDriver } from "./storage/sqlite.js";

export interface StoreFileOptions {
  /** Key for an at-rest-encrypted store. */
  cipherKey?: string;
  /** How long one lock acquisition may wait for other connections. */
  busyTimeoutMs?: number;
  /** How many checkpoint-and-lock rounds to try before giving up. */
  attempts?: number;
}

export interface SnapshotResult {
  path: string;
  nodeCount: number;
  edgeCount: number;
  bytes: number;
}

export interface RestoreResult {
  path: string;
  /** Where the store that was replaced now lives, if there was one. */
  previousPath?: string;
  nodeCount: number;
  edgeCount: number;
}

/** The store is held open by another process in a way that blocks the operation. */
export class StoreBusyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StoreBusyError";
  }
}

const SIDECARS = ["-wal", "-shm", "-journal"] as const;

function openStore(path: string, cipherKey?: string): Database.Database {
  const Driver = cipherKey ? loadCipherDriver() : Database;
  const db = new Driver(path, { fileMustExist: true }) as Database.Database;
  try {
    if (cipherKey) {
      db.pragma(`key = '${cipherKey.replace(/'/g, "''")}'`);
    }
    // Touch the schema so a wrong key or a non-database file fails here, not
    // halfway through a copy.
    db.prepare("SELECT count(*) FROM sqlite_master").get();
    return db;
  } catch (err) {
    // Release the handle: Windows cannot delete or rename an open file.
    db.close();
    throw err;
  }
}

function tableCount(db: Database.Database, table: string): number {
  const exists = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table);
  if (!exists) return 0;
  const row = db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as {
    n: number;
  };
  return row.n;
}

function walBytes(dbPath: string): number {
  const wal = `${dbPath}-wal`;
  return existsSync(wal) ? statSync(wal).size : 0;
}

function removeIfPresent(path: string): void {
  if (existsSync(path)) rmSync(path, { force: true });
}

/**
 * Copy `source` to `dest` as a consistent snapshot that includes every
 * committed transaction, including ones another process has only written to
 * the WAL so far.
 *
 * Each round runs `wal_checkpoint(TRUNCATE)` to fold the WAL into the main
 * file, then takes the write lock with `BEGIN IMMEDIATE` so no other process
 * can commit while the main file is copied. If a writer slipped in between
 * the two steps (the WAL is no longer empty), the round is retried.
 */
export function snapshotStore(
  source: string,
  dest: string,
  options: StoreFileOptions = {},
): SnapshotResult {
  const attempts = Math.max(1, options.attempts ?? 5);
  const db = openStore(source, options.cipherKey);
  const partial = `${dest}.partial`;
  try {
    db.pragma(`busy_timeout = ${options.busyTimeoutMs ?? 5000}`);
    for (let attempt = 0; attempt < attempts; attempt++) {
      const [checkpoint] = db.pragma("wal_checkpoint(TRUNCATE)") as Array<{
        busy: number;
      }>;
      if (checkpoint && checkpoint.busy !== 0) continue;

      db.exec("BEGIN IMMEDIATE");
      try {
        if (walBytes(source) > 0) continue;
        removeIfPresent(partial);
        copyFileSync(source, partial);
        const nodeCount = tableCount(db, "nodes");
        const edgeCount = tableCount(db, "edges");
        renameSync(partial, dest);
        return {
          path: dest,
          nodeCount,
          edgeCount,
          bytes: statSync(dest).size,
        };
      } finally {
        db.exec("ROLLBACK");
        removeIfPresent(partial);
      }
    }
  } finally {
    db.close();
  }
  throw new StoreBusyError(
    "Could not get a consistent snapshot: another process kept writing to the store. " +
      "Pause agents or the MCP server using this store and retry.",
  );
}

/**
 * Replace the store at `target` with the backup at `backup`.
 *
 * The backup is copied next to the target and checked with
 * `PRAGMA quick_check` before anything is replaced. The live store is then
 * switched out of WAL mode, which SQLite only allows when no other
 * connection has it open; that both detects a store in use and removes its
 * `-wal`/`-shm` sidecars so nothing stale is replayed onto the restored file.
 * The replaced store is kept as `<target>.pre-restore-<timestamp>`.
 */
export function restoreStore(
  backup: string,
  target: string,
  options: StoreFileOptions = {},
): RestoreResult {
  const staging = `${target}.restore-tmp`;
  const discardStaging = () => {
    removeIfPresent(staging);
    for (const suffix of SIDECARS) removeIfPresent(`${staging}${suffix}`);
  };
  discardStaging();
  copyFileSync(backup, staging);
  try {
    return swapInStaging(staging, target, options);
  } finally {
    discardStaging();
  }
}

function swapInStaging(
  staging: string,
  target: string,
  options: StoreFileOptions,
): RestoreResult {
  let nodeCount = 0;
  let edgeCount = 0;
  {
    const check = openStore(staging, options.cipherKey);
    try {
      const rows = check.pragma("quick_check") as Array<Record<string, string>>;
      const verdict = rows.map((r) => Object.values(r)[0]).join("; ");
      if (verdict !== "ok") {
        throw new Error(`Backup failed its integrity check: ${verdict}`);
      }
      if (
        !check
          .prepare(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'nodes'",
          )
          .get()
      ) {
        throw new Error("Backup is not a MemOS store (no nodes table).");
      }
      nodeCount = tableCount(check, "nodes");
      edgeCount = tableCount(check, "edges");
    } finally {
      check.close();
    }
  }

  let previousPath: string | undefined;
  if (existsSync(target)) {
    quiesceLiveStore(target, options);
    previousPath = `${target}.pre-restore-${new Date()
      .toISOString()
      .replace(/[:.]/g, "-")}`;
    renameSync(target, previousPath);
    // Sidecars only survive when the live store could not be opened (for
    // example it is corrupt); keep them with the file they belong to.
    for (const suffix of SIDECARS) {
      if (existsSync(`${target}${suffix}`)) {
        renameSync(`${target}${suffix}`, `${previousPath}${suffix}`);
      }
    }
  }

  try {
    renameSync(staging, target);
  } catch (err) {
    if (previousPath && !existsSync(target)) renameSync(previousPath, target);
    throw err;
  }
  return { path: target, previousPath, nodeCount, edgeCount };
}

function quiesceLiveStore(target: string, options: StoreFileOptions): void {
  let live: Database.Database;
  try {
    live = openStore(target, options.cipherKey);
  } catch {
    // Unreadable (corrupt, or a key we do not have): nothing to fold in, and
    // replacing it is the point of a restore. Its sidecars move aside with it.
    return;
  }
  try {
    live.pragma(`busy_timeout = ${options.busyTimeoutMs ?? 5000}`);
    const mode = String(live.pragma("journal_mode", { simple: true }));
    if (mode.toLowerCase() !== "wal") return;
    let switched = "wal";
    try {
      switched = String(live.pragma("journal_mode = DELETE", { simple: true }));
    } catch {
      // "database is locked": another connection holds the store.
    }
    if (switched.toLowerCase() !== "delete") {
      throw new StoreBusyError(
        "The store is open in another process (MCP server, desktop app in write mode, dashboard, or an agent). " +
          "Close it and retry the restore.",
      );
    }
  } finally {
    live.close();
  }
}
