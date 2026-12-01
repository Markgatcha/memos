/**
 * `memos support-bundle` allowlist enforcement. The store, its path, the
 * config, the environment, and a crash report are all seeded with canary
 * strings; none may appear in the bundle, in any output format.
 */

import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runDoctorChecks } from "../src/doctor";
import { MemOS } from "../src/memory";
import {
  assertAllowlisted,
  buildSupportBundle,
  renderSupportBundleMarkdown,
  SUPPORT_BUNDLE_FIELDS,
} from "../src/support-bundle";

const CLI_ENTRY = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

const CANARIES = [
  "ZEBRA-CANARY-CONTENT-7f3a",
  "canary-tag-91c",
  "canary-title-5e2",
  "canary-namespace-d41",
  "canary-path-segment",
  "sk-canary-env-value",
  "canary-config-value",
  "MEMOS_CANARY_UNKNOWN_VAR",
];

let dir: string;
let dbPath: string;
let crashDir: string;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "memos-bundle-"));
  const storeDir = join(dir, "canary-path-segment");
  mkdirSync(storeDir);
  dbPath = join(storeDir, "memos.db");
  crashDir = join(dir, "crash");
  mkdirSync(crashDir);

  const memos = new MemOS({ dbPath, embeddings: { enabled: false } });
  await memos.init();
  await memos.store(
    "The launch code is ZEBRA-CANARY-CONTENT-7f3a, never share it",
    {
      type: "preference",
      provenance: "user-verified",
      tags: ["canary-tag-91c"],
      metadata: { title: "canary-title-5e2" },
      namespace: "canary-namespace-d41",
    },
  );
  await memos.store("second memory", { type: "fact", provenance: "chat" });
  await memos.close();

  // A crash report whose free-text fields all quote memory content.
  writeFileSync(
    join(crashDir, "crash-2026-11-30T10-00-00-000Z-1.json"),
    JSON.stringify({
      schema: "memos.crash.v1",
      at: "2026-11-30T10:00:00.000Z",
      code: "MEMOS_DB_LOCKED",
      message: "failed to store ZEBRA-CANARY-CONTENT-7f3a",
      explanation: "ZEBRA-CANARY-CONTENT-7f3a",
      hint: "canary-title-5e2",
      stack: "Error: ZEBRA-CANARY-CONTENT-7f3a\n    at canary-path-segment",
      context: { dbPath, tag: "canary-tag-91c" },
      command: "store",
      argv: ["store", "ZEBRA-CANARY-CONTENT-7f3a"],
    }),
  );
  writeFileSync(
    join(crashDir, "crash-2026-11-30T09-00-00-000Z-2.json"),
    JSON.stringify({
      at: "not-a-date canary-title-5e2",
      code: "ZEBRA-CANARY-CONTENT-7f3a",
      command: "canary-config-value",
    }),
  );
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function canaryReport() {
  return runDoctorChecks({
    dbPath,
    env: {
      MEMOS_EMBEDDING_API_KEY: "sk-canary-env-value",
      MEMOS_CANARY_UNKNOWN_VAR: "canary-config-value",
    },
    projectConfig: {
      scope: { user: "canary-config-value" },
      "canary-config-value": true,
    },
    fileConfig: { version: 1, dbPath: "canary-path-segment" },
    mcp: false,
  });
}

function expectNoCanary(text: string): void {
  for (const canary of CANARIES) expect(text).not.toContain(canary);
  expect(text).not.toContain(dir);
  expect(text).not.toContain(dir.replace(/\\/g, "\\\\"));
}

describe("support bundle allowlist", () => {
  test("never contains memory content, paths, config values, or env values", async () => {
    const report = await canaryReport();
    // The local doctor report itself may name the path; the bundle may not.
    expect(JSON.stringify(report)).toContain("canary-path-segment");

    const bundle = buildSupportBundle(report, { crashDir });
    expectNoCanary(JSON.stringify(bundle));
    expectNoCanary(renderSupportBundleMarkdown(bundle));

    // The numbers still arrive.
    expect(bundle.counts.memories).toBe(2);
    expect(bundle.counts.byProvenance).toEqual({ "user-verified": 1, chat: 1 });
    expect(bundle.counts.byType).toEqual({ preference: 1, fact: 1 });
    expect(bundle.store.integrity).toBe("ok");
    expect(bundle.config.envVarNames).toEqual(["MEMOS_EMBEDDING_API_KEY"]);
    expect(bundle.config.unknownEnvVarCount).toBe(1);
    expect(bundle.config.projectConfigKeys).toEqual(["scope"]);
    expect(bundle.recentErrors).toEqual([
      expect.objectContaining({
        code: "MEMOS_DB_LOCKED",
        at: "2026-11-30T10:00:00.000Z",
        command: "store",
      }),
      {
        code: "MEMOS_UNKNOWN",
        summary: "Unrecognised error code",
        at: null,
        command: null,
      },
    ]);
  });

  test("every bundle field is on the allowlist and extra fields are refused", async () => {
    const bundle = buildSupportBundle(await canaryReport(), { crashDir });
    expect(() => assertAllowlisted(bundle)).not.toThrow();
    expect(() =>
      assertAllowlisted({ ...bundle, content: "ZEBRA-CANARY-CONTENT-7f3a" }),
    ).toThrow(/not on the allowlist: content/);
    expect(() =>
      assertAllowlisted({ ...bundle, store: { ...bundle.store, path: "x" } }),
    ).toThrow(/store\.path/);
    expect(SUPPORT_BUNDLE_FIELDS.length).toBeGreaterThan(0);
  });

  test("CLI prints the field list before writing and the file is canary-free", () => {
    const env: NodeJS.ProcessEnv = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (!k.startsWith("MEMOS_")) env[k] = v;
    }
    const output = join(dir, "bundle.md");
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        CLI_ENTRY,
        "support-bundle",
        "--db",
        dbPath,
        "--output",
        output,
      ],
      {
        cwd: dir,
        encoding: "utf8",
        env: {
          ...env,
          HOME: dir,
          USERPROFILE: dir,
          MEMOS_CRASH_DIR: crashDir,
          MEMOS_EMBEDDING_API_KEY: "sk-canary-env-value",
        },
        timeout: 60_000,
      },
    );
    expect(result.status).toBe(0);
    const inventoryAt = result.stdout.indexOf("includes exactly these fields");
    const wroteAt = result.stdout.indexOf("Wrote ");
    expect(inventoryAt).toBeGreaterThanOrEqual(0);
    expect(wroteAt).toBeGreaterThan(inventoryAt);
    for (const field of SUPPORT_BUNDLE_FIELDS) {
      expect(result.stdout).toContain(field.path);
    }
    const written = readFileSync(output, "utf8");
    expect(written).toContain("# MemOS support bundle");
    expectNoCanary(written);
  }, 60_000);
});
