/**
 * `memos export --format markdown` → `importMemories({ format: "markdown" })`
 * must round-trip tags exactly: untagged memories used to come back with a
 * single empty tag, and tags with quotes or commas were mangled.
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemOS } from "../src/memory";

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

async function fresh(): Promise<MemOS> {
  const memos = new MemOS({
    dbPath: ":memory:",
    embeddings: { enabled: false },
  });
  await memos.init();
  return memos;
}

test("markdown export and import keep tags exactly", async () => {
  const source = await fresh();
  const cases: Array<[string, string[]]> = [
    ["An untagged memory about the build cache", []],
    ["Deploy windows are Tuesdays", ["ops", 'say "hi"', "a, b", "back\\slash"]],
    ["The staging cluster lives in eu-west", ["infra"]],
  ];
  for (const [content, tags] of cases) await source.store(content, { tags });

  const dir = mkdtempSync(join(tmpdir(), "memos-md-export-"));
  dirs.push(dir);
  const exported = await source.export({ format: "markdown", output: dir });
  expect(exported.count).toBe(3);
  await source.close();

  // The frontmatter is valid JSON-quoted YAML.
  const sample = readdirSync(dir)
    .map((f) => readFileSync(join(dir, f), "utf8"))
    .find((text) => text.includes("Deploy windows"))!;
  expect(sample).toContain(
    'tags: ["ops", "say \\"hi\\"", "a, b", "back\\\\slash"]',
  );

  const target = await fresh();
  const imported = await target.importMemories({
    source: dir,
    format: "markdown",
  });
  expect(imported.count).toBe(3);
  const byContent = new Map(
    (await target.getGraph()).nodes.map((n) => [n.content, [...n.tags].sort()]),
  );
  for (const [content, tags] of cases) {
    expect(byContent.get(content)).toEqual([...tags].sort());
  }
  await target.close();
});
