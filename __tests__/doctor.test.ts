/**
 * `memos doctor` local checks: store presence (never created), schema,
 * integrity, WAL, counts by provenance/type, config/env validation, the
 * in-process MCP handshake, and the CLI exit code.
 */

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DIAGNOSTIC_CODES,
  doctorExitCode,
  runDoctorChecks,
  type DoctorReport,
} from "../src/doctor";
import { MemOS } from "../src/memory";

const CLI_ENTRY = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "memos-doctor-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function seedStore(dbPath: string): Promise<void> {
  const memos = new MemOS({ dbPath, embeddings: { enabled: false } });
  await memos.init();
  await memos.store("alpha", { type: "fact", provenance: "user" });
  await memos.store("beta", { type: "fact", provenance: "chat" });
  await memos.store("gamma", { type: "preference", provenance: "chat" });
  await memos.close();
}

function check(report: DoctorReport, id: string) {
  return report.checks.find((c) => c.id === id);
}

describe("runDoctorChecks", () => {
  test("healthy store passes and counts by provenance and type", async () => {
    const dbPath = join(dir, "memos.db");
    await seedStore(dbPath);
    const report = await runDoctorChecks({ dbPath, env: {}, mcp: false });

    for (const id of [
      "store",
      "schema",
      "integrity",
      "wal",
      "disk",
      "memories",
      "env",
      "config",
    ]) {
      expect(check(report, id)?.status).toBe("pass");
    }
    expect(doctorExitCode(report.checks)).toBe(0);
    expect(report.store.integrity).toBe("ok");
    expect(report.store.memories).toBe(3);
    expect(report.store.byProvenance).toEqual({ user: 1, chat: 2 });
    expect(report.store.byType).toEqual({ fact: 2, preference: 1 });
    expect(report.store.schemaColumnsPresent).toBe(
      report.store.schemaColumnsExpected,
    );
  });

  test("missing store fails with MEMOS-E101 and is not created", async () => {
    const dbPath = join(dir, "missing.db");
    const report = await runDoctorChecks({ dbPath, env: {}, mcp: false });
    expect(check(report, "store")).toMatchObject({
      status: "fail",
      code: "MEMOS-E101",
    });
    expect(doctorExitCode(report.checks)).toBe(1);
    expect(existsSync(dbPath)).toBe(false);
  });

  test("a non-SQLite file without a key reports MEMOS-E103", async () => {
    const dbPath = join(dir, "memos.db");
    writeFileSync(dbPath, Buffer.alloc(4096, 0x5a));
    const report = await runDoctorChecks({ dbPath, env: {}, mcp: false });
    expect(check(report, "store")).toMatchObject({
      status: "fail",
      code: "MEMOS-E103",
    });
    expect(report.store.encrypted).toBe(true);
  });

  test("unknown MEMOS_* variables warn by name and never record values", async () => {
    const dbPath = join(dir, "memos.db");
    await seedStore(dbPath);
    const report = await runDoctorChecks({
      dbPath,
      env: {
        MEMOS_EMBEDDING_API_KEY: "sk-value-must-not-appear",
        MEMOS_EMBEDING_MODEL: "typo",
        PATH: "/usr/bin",
      },
      mcp: false,
    });
    expect(check(report, "env")).toMatchObject({
      status: "warn",
      code: "MEMOS-E108",
    });
    expect(check(report, "env")?.summary).toContain("MEMOS_EMBEDING_MODEL");
    expect(report.config.knownEnvVars).toEqual(["MEMOS_EMBEDDING_API_KEY"]);
    expect(JSON.stringify(report)).not.toContain("sk-value-must-not-appear");
  });

  test("malformed .memos.json fails and unknown keys warn with MEMOS-E109", async () => {
    const dbPath = join(dir, "memos.db");
    await seedStore(dbPath);
    const malformed = await runDoctorChecks({
      dbPath,
      env: {},
      projectConfigError: "Malformed .memos.json: Unexpected token",
      mcp: false,
    });
    expect(check(malformed, "config")).toMatchObject({
      status: "fail",
      code: "MEMOS-E109",
    });
    const unknownKeys = await runDoctorChecks({
      dbPath,
      env: {},
      projectConfig: { scope: {}, embedings: {} },
      fileConfig: { version: 1 },
      mcp: false,
    });
    expect(check(unknownKeys, "config")).toMatchObject({
      status: "warn",
      code: "MEMOS-E109",
    });
    expect(unknownKeys.config.projectConfigKeys).toEqual(["scope"]);
  });

  // Node 22 + jest's experimental VM modules cannot link the dynamic imports
  // inside mcpHandshake ("request for ./src-*.mjs is from a module not been
  // linked"), while the same code passes in a real Node 22 process. The
  // spawned-CLI test below covers the handshake for every Node version, so
  // only the in-process path is skipped here.
  const node22VmModules = process.version.startsWith("v22.");
  (node22VmModules ? test.skip : test)(
    "in-process MCP handshake lists tools",
    async () => {
      const dbPath = join(dir, "memos.db");
      await seedStore(dbPath);
      const report = await runDoctorChecks({ dbPath, env: {} });
      expect(check(report, "mcp")?.status).toBe("pass");
    },
    30_000,
  );

  test("every code has a title and a fix", () => {
    for (const info of Object.values(DIAGNOSTIC_CODES)) {
      expect(info.title.length).toBeGreaterThan(0);
      expect(info.fix.length).toBeGreaterThan(0);
    }
  });
});

describe("memos doctor CLI", () => {
  function runCli(args: string[]) {
    const env: NodeJS.ProcessEnv = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (!k.startsWith("MEMOS_")) env[k] = v;
    }
    return spawnSync(
      process.execPath,
      ["--import", "tsx", CLI_ENTRY, ...args],
      {
        encoding: "utf8",
        env: {
          ...env,
          HOME: dir,
          USERPROFILE: dir,
          MEMOS_CRASH_DIR: join(dir, "crash"),
          MEMOS_EMBEDDING_PROVIDER: "local",
        },
        timeout: 60_000,
      },
    );
  }

  test("exits 1 with MEMOS-E101 on a missing store and does not create it", () => {
    const dbPath = join(dir, "nope.db");
    const result = runCli(["doctor", "--db", dbPath]);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("MEMOS-E101");
    expect(existsSync(dbPath)).toBe(false);
  }, 60_000);

  test("exits 0 on a healthy store with pass lines", async () => {
    const dbPath = join(dir, "memos.db");
    await seedStore(dbPath);
    const result = runCli(["doctor", "--db", dbPath]);
    expect(result.stdout).toContain("local checks (no network)");
    expect(result.stdout).toMatch(/PASS\s+integrity/);
    expect(result.stdout).toMatch(/PASS\s+mcp/);
    expect(result.status).toBe(0);
  }, 60_000);

  test("lastCrash is reduced to code, summary, time, command — never raw memory text", async () => {
    const dbPath = join(dir, "memos.db");
    await seedStore(dbPath);
    mkdirSync(join(dir, "crash"), { recursive: true });
    const distinctive = "memorize-milk-in-fridge-7f3a9c";
    writeFileSync(
      join(dir, "crash", "crash-2026-01-01T00-00-00-000Z-1.json"),
      JSON.stringify({
        schema: "memos.crash.v1",
        at: "2026-01-01T00:00:00.000Z",
        code: "MEMOS-E105",
        message: `failed while storing ${distinctive}`,
        command: "store",
        argv: ["remember", distinctive],
      }),
    );
    const result = runCli(["doctor", "--db", dbPath, "--json"]);
    expect(result.status).toBe(0);
    expect(result.stdout).not.toContain(distinctive);
    const report = JSON.parse(result.stdout);
    expect(report.lastCrash).toBeDefined();
    expect(report.lastCrash.code).toBe("MEMOS-E105");
    expect(typeof report.lastCrash.summary).toBe("string");
    expect(report.lastCrash.message).toBeUndefined();
    expect(report.lastCrash.argv).toBeUndefined();
    expect(report.lastCrash.command).toBe("store");
    expect(report.lastCrash.at).toBe("2026-01-01T00:00:00.000Z");
  }, 60_000);
});
