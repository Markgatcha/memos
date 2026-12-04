/**
 * Leaderboard submission schema + validator tests
 * (scripts/validate-leaderboard.ts, benchmarks/leaderboard.schema.json).
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import {
  SCHEMA_PATH,
  expandArgs,
  formatPath,
  leaderboardJsonSchema,
  validateFile,
  validateSubmission,
} from "../scripts/validate-leaderboard";

const FIXTURES = join(process.cwd(), "benchmarks", "leaderboard", "fixtures");
const fixture = (kind: "valid" | "invalid", name: string) =>
  JSON.parse(readFileSync(join(FIXTURES, kind, name), "utf8")) as Record<
    string,
    any
  >;
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

describe("fixtures", () => {
  test.each(readdirSync(join(FIXTURES, "valid")))(
    "valid/%s is not rejected",
    (name) => {
      const result = validateFile(join(FIXTURES, "valid", name));
      expect(result.errors).toEqual([]);
      expect(result.status).not.toBe("rejected");
    },
  );

  test.each(readdirSync(join(FIXTURES, "invalid")))(
    "invalid/%s is rejected",
    (name) => {
      const result = validateFile(join(FIXTURES, "invalid", name));
      expect(result.status).toBe("rejected");
      expect(result.errors.length).toBeGreaterThan(0);
    },
  );

  test("the example in docs/benchmark-leaderboard.md validates", () => {
    const doc = readFileSync(
      join(process.cwd(), "docs", "benchmark-leaderboard.md"),
      "utf8",
    );
    const block = /```json\n([\s\S]*?)\n```/.exec(doc);
    expect(block).not.toBeNull();
    const result = validateSubmission(JSON.parse(block![1]));
    expect(result.errors).toEqual([]);
    expect(result.status).toBe("accepted");
  });
});

describe("rules", () => {
  const retrieval = fixture("valid", "retrieval-three-runs.json");
  const endToEnd = fixture("valid", "end-to-end-single-run.json");

  test("errors use JSONPath-style paths with readable expectations", () => {
    const sub = clone(retrieval);
    sub.metrics.hit_at_k = 91.2;
    expect(validateSubmission(sub).errors).toEqual([
      "$.metrics.hit_at_k: expected number 0..1",
    ]);
    expect(formatPath(["artifacts", 2, "url"])).toBe("$.artifacts[2].url");
  });

  test("rejects top_k >= sessions_in_corpus", () => {
    for (const sessions of [10, 5]) {
      const sub = clone(retrieval);
      sub.sessions_in_corpus = sessions;
      const result = validateSubmission(sub);
      expect(result.status).toBe("rejected");
      expect(result.errors[0]).toMatch(
        /^\$\.config\.top_k: 10 must be smaller than sessions_in_corpus/,
      );
    }
    const ok = clone(retrieval);
    ok.sessions_in_corpus = 11;
    expect(validateSubmission(ok).status).toBe("accepted");
  });

  test("rejects end-to-end submissions without a disclosed judge", () => {
    for (const field of ["judge_model", "judge_prompt_sha256"]) {
      const sub = clone(endToEnd);
      delete sub.disclosures[field];
      const result = validateSubmission(sub);
      expect(result.status).toBe("rejected");
      expect(
        result.errors.some((e) =>
          e.startsWith(`$.disclosures.${field}: required`),
        ),
      ).toBe(true);
    }
    const badHash = clone(endToEnd);
    badHash.disclosures.judge_prompt_sha256 = "abc123";
    expect(validateSubmission(badHash).errors).toEqual([
      "$.disclosures.judge_prompt_sha256: expected 64-character lowercase hex SHA-256",
    ]);
  });

  test("runs < 3 warns and marks the row provisional", () => {
    const result = validateSubmission(endToEnd);
    expect(result.status).toBe("provisional");
    expect(result.warnings).toContain(
      "$.runs: 1 < 3; the row is marked provisional (rule 1)",
    );

    const sub = clone(retrieval);
    sub.runs = 2;
    expect(validateSubmission(sub).status).toBe("provisional");
  });

  test("three runs without stddev are accepted with a warning", () => {
    const sub = clone(retrieval);
    delete sub.stddev;
    const result = validateSubmission(sub);
    expect(result.status).toBe("accepted");
    expect(result.warnings[0]).toMatch(/^\$\.stddev: no standard deviation/);
  });

  test("validates every top-level field the leaderboard depends on", () => {
    const required = [
      "schema_version",
      "track",
      "dataset",
      "runs",
      "metrics",
      "config",
      "disclosures",
      "artifacts_url",
      "reproduction_command",
    ];
    for (const field of required) {
      const sub = clone(retrieval);
      delete sub[field];
      const result = validateSubmission(sub);
      expect(result.status).toBe("rejected");
      expect(result.errors.join("\n")).toContain(
        field === "track" ? "$.track" : `$.${field}`,
      );
    }
  });

  test("track-specific shapes", () => {
    const badTrack = clone(retrieval);
    badTrack.track = "vibes";
    expect(validateSubmission(badTrack).errors).toEqual([
      '$.track: expected "retrieval" or "end_to_end"',
    ]);

    const e2eWithK = clone(endToEnd);
    e2eWithK.k = 10;
    expect(validateSubmission(e2eWithK).errors).toEqual([
      "$.k: expected null for the end_to_end track",
    ]);

    const retrievalWithJudge = clone(retrieval);
    retrievalWithJudge.disclosures.judge_model = "gpt-4o";
    expect(validateSubmission(retrievalWithJudge).status).toBe("rejected");
  });

  test("rejects unknown fields, bad URLs, and bad schema versions", () => {
    const sub = clone(retrieval);
    sub.top_k = 10;
    sub.artifacts_url = "s3://private-bucket/results";
    sub.schema_version = "2.0";
    const errors = validateSubmission(sub).errors;
    expect(errors).toContain("$: unknown field(s): top_k");
    expect(errors).toContain("$.artifacts_url: expected https URL");
    expect(errors).toContain('$.schema_version: expected "1.0"');
  });
});

describe("JSON Schema", () => {
  test("the committed schema matches the validator (no drift)", () => {
    const committed = JSON.parse(readFileSync(SCHEMA_PATH, "utf8"));
    expect(committed).toEqual(leaderboardJsonSchema());
  });

  test("both tracks require the core fields", () => {
    const schema = leaderboardJsonSchema() as {
      oneOf?: Array<{ required: string[] }>;
    };
    const branches = schema.oneOf ?? [];
    expect(branches).toHaveLength(2);
    for (const branch of branches) {
      expect(branch.required).toEqual(
        expect.arrayContaining([
          "schema_version",
          "track",
          "dataset",
          "runs",
          "metrics",
          "config",
          "disclosures",
          "artifacts_url",
          "reproduction_command",
          "sessions_in_corpus",
        ]),
      );
    }
  });
});

describe("CLI argument expansion", () => {
  test("expands globs and directories itself (Windows shells do not)", () => {
    const viaGlob = expandArgs([join(FIXTURES, "invalid", "*.json")]);
    const viaDir = expandArgs([join(FIXTURES, "invalid")]);
    expect(viaGlob).toHaveLength(3);
    expect(viaDir).toEqual(viaGlob);
  });
});
