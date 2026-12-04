/**
 * Leaderboard submission validator — see docs/benchmark-leaderboard.md.
 *
 * The zod schema below is the single source of truth. The committed
 * `benchmarks/leaderboard.schema.json` is generated from it
 * (`--write-schema`) and checked for drift (`--check-schema`, and the
 * leaderboard-schema test), so the two cannot disagree.
 *
 * Structural rules live in the schema (and therefore in the JSON Schema);
 * rules that compare fields — `top_k < sessions_in_corpus`, the run-count
 * policy — run in `validateSubmission`.
 *
 * Usage:
 *   pnpm validate:leaderboard                      # benchmarks/leaderboard/*.json
 *   pnpm validate:leaderboard <file|dir|glob>...   # globs are expanded here
 *   pnpm validate:leaderboard --write-schema       # regenerate the JSON Schema
 *   pnpm validate:leaderboard --check-schema       # fail if it is stale
 *
 * Exit code 1 when any submission is rejected (or the schema is stale).
 */

import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { z } from "zod";

export const SCHEMA_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "benchmarks",
  "leaderboard.schema.json",
);
export const SUBMISSIONS_DIR = resolve(dirname(SCHEMA_PATH), "leaderboard");
export const MIN_RUNS = 3;

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

const nonEmpty = (what = "non-empty string") =>
  z
    .string({ error: `expected ${what}` })
    .trim()
    .min(1, { error: `expected ${what}` });

const unit = z
  .number({ error: "expected number 0..1" })
  .min(0, { error: "expected number 0..1" })
  .max(1, { error: "expected number 0..1" });

const positiveInt = z
  .number({ error: "expected integer >= 1" })
  .int({ error: "expected integer >= 1" })
  .min(1, { error: "expected integer >= 1" });

const measured = z
  .number({ error: "expected number >= 0 or null" })
  .min(0, { error: "expected number >= 0 or null" })
  .nullable();

const sha256 = z
  .string({ error: "expected 64-character lowercase hex SHA-256" })
  .regex(/^[0-9a-f]{64}$/, {
    error: "expected 64-character lowercase hex SHA-256",
  });

const config = z
  .object({
    embedder: z.string({ error: "expected string or null" }).nullable(),
    reranker: z.string({ error: "expected string or null" }).nullable(),
    chunking: nonEmpty(),
    contextual_header: z.boolean({ error: "expected boolean" }),
    top_k: positiveInt,
    ingestion_llm: z
      .string({ error: "expected string or null" })
      .nullable()
      .optional(),
  })
  .describe("Ingestion and retrieval configuration (rule 3).");

const cost = z
  .object({
    tokens_per_query: measured.optional(),
    latency_p50_ms: measured.optional(),
    index_build_seconds: measured.optional(),
  })
  .describe("Measured on the recorded run; null when not measured.");

const common = {
  schema_version: z.literal("1.0", { error: 'expected "1.0"' }),
  system: nonEmpty(),
  system_version: nonEmpty(),
  system_commit: z
    .string({ error: "expected git commit hash" })
    .regex(/^[0-9a-f]{7,40}$/, { error: "expected git commit hash" })
    .nullable()
    .optional(),
  dataset: z
    .string({ error: "expected lowercase dataset slug" })
    .regex(/^[a-z0-9][a-z0-9._-]*$/, {
      error: "expected lowercase dataset slug",
    }),
  dataset_version: nonEmpty().optional(),
  split: nonEmpty().optional(),
  sessions_in_corpus: positiveInt.describe(
    "Smallest number of sessions in any question's retrieval corpus. config.top_k must be smaller (rule 4).",
  ),
  runs: positiveInt.describe(
    `Number of runs averaged. Fewer than ${MIN_RUNS} is provisional (rule 1).`,
  ),
  stddev: z.record(z.string(), measured).optional(),
  cost: cost.optional(),
  config,
  artifacts_url: z
    .string({ error: "expected https URL" })
    .regex(/^https:\/\/[^\s/]+\.[^\s/]+\/\S*$/, {
      error: "expected https URL",
    }),
  reproduction_command: nonEmpty(),
  submitted_by: nonEmpty(),
  submitted_at: z
    .string({ error: "expected date YYYY-MM-DD" })
    .regex(/^\d{4}-\d{2}-\d{2}$/, { error: "expected date YYYY-MM-DD" }),
  hardware: nonEmpty().optional(),
  notes: z.string().optional(),
  retracted: z
    .object({
      reason: nonEmpty(),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    })
    .optional()
    .describe(
      "Rule 7: retractions are permanent; the row stays visible with this note.",
    ),
};

const retrievalDisclosures = z.object({
  judge_model: z
    .null({ error: "expected null for the retrieval track" })
    .optional(),
  judge_prompt_sha256: z
    .null({ error: "expected null for the retrieval track" })
    .optional(),
  reader_model: z
    .null({ error: "expected null for the retrieval track" })
    .optional(),
  post_processing: nonEmpty(),
  known_limitations: z.string().optional(),
});

const endToEndDisclosures = z.object({
  judge_model: nonEmpty("judge model name (rule 2)"),
  judge_prompt_sha256: sha256,
  judge_prompt_url: z.string().optional(),
  reader_model: nonEmpty("reader model name"),
  temperature: z.number({ error: "expected number" }).min(0).optional(),
  post_processing: nonEmpty(),
  known_limitations: z.string().optional(),
});

const retrieval = z.strictObject({
  ...common,
  track: z.literal("retrieval"),
  k: positiveInt,
  metrics: z
    .object({
      hit_at_k: unit,
      evidence_recall_at_k: unit.optional(),
      all_evidence_at_k: unit.optional(),
    })
    .catchall(unit),
  disclosures: retrievalDisclosures,
});

const endToEnd = z.strictObject({
  ...common,
  track: z.literal("end_to_end"),
  k: z.null({ error: "expected null for the end_to_end track" }),
  metrics: z.object({ accuracy: unit }).catchall(unit),
  disclosures: endToEndDisclosures,
});

export const submissionSchema = z
  .discriminatedUnion("track", [retrieval, endToEnd], {
    error: 'expected "retrieval" or "end_to_end"',
  })
  .describe(
    "Open memory benchmark leaderboard submission (docs/benchmark-leaderboard.md).",
  );

export type LeaderboardSubmission = z.infer<typeof submissionSchema>;

/** The JSON Schema generated from {@link submissionSchema}. */
export function leaderboardJsonSchema(): Record<string, unknown> {
  const generated = z.toJSONSchema(submissionSchema, {
    target: "draft-2020-12",
    io: "input",
  });
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: "https://github.com/Markgatcha/memos/blob/main/benchmarks/leaderboard.schema.json",
    title: "MemOS open memory benchmark leaderboard submission",
    $comment:
      "Generated by `pnpm validate:leaderboard --write-schema` from scripts/validate-leaderboard.ts. " +
      "Cross-field rules (config.top_k < sessions_in_corpus; runs < 3 is provisional) are enforced by the validator.",
    ...generated,
  };
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export type SubmissionStatus = "accepted" | "provisional" | "rejected";

export interface ValidationResult {
  status: SubmissionStatus;
  /** `$.path: message` strings; non-empty only when rejected. */
  errors: string[];
  warnings: string[];
}

/** JSONPath-style rendering of a zod issue path (`$.metrics.hit_at_k`). */
export function formatPath(path: ReadonlyArray<PropertyKey>): string {
  return path.reduce<string>(
    (out, part) =>
      typeof part === "number" ? `${out}[${part}]` : `${out}.${String(part)}`,
    "$",
  );
}

/** True when the last key of `path` is absent from its parent in `data`. */
function isMissing(data: unknown, path: ReadonlyArray<PropertyKey>): boolean {
  if (path.length === 0) return data === undefined;
  let parent: unknown = data;
  for (const key of path.slice(0, -1)) {
    if (parent === null || typeof parent !== "object") return false;
    parent = (parent as Record<PropertyKey, unknown>)[key];
  }
  return (
    parent !== null &&
    typeof parent === "object" &&
    !Object.prototype.hasOwnProperty.call(parent, path[path.length - 1])
  );
}

function issueMessage(issue: z.core.$ZodIssue, data: unknown): string {
  if (issue.code === "unrecognized_keys") {
    return `unknown field(s): ${issue.keys.join(", ")}`;
  }
  if (issue.code === "invalid_type" && isMissing(data, issue.path)) {
    return `required (${issue.message})`;
  }
  return issue.message;
}

/** Validate one parsed submission. */
export function validateSubmission(data: unknown): ValidationResult {
  const parsed = submissionSchema.safeParse(data);
  if (!parsed.success) {
    const errors = parsed.error.issues.map(
      (issue) => `${formatPath(issue.path)}: ${issueMessage(issue, data)}`,
    );
    return { status: "rejected", errors: [...new Set(errors)], warnings: [] };
  }

  const sub = parsed.data;
  const errors: string[] = [];
  const warnings: string[] = [];

  if (sub.config.top_k >= sub.sessions_in_corpus) {
    errors.push(
      `$.config.top_k: ${sub.config.top_k} must be smaller than sessions_in_corpus (${sub.sessions_in_corpus}); ` +
        "retrieving the whole corpus turns retrieval into reading comprehension (rule 4)",
    );
  }
  if (sub.track === "retrieval" && sub.k !== sub.config.top_k) {
    warnings.push(
      `$.k: ${sub.k} differs from config.top_k (${sub.config.top_k}); metrics are reported at k`,
    );
  }
  if (sub.runs < MIN_RUNS) {
    warnings.push(
      `$.runs: ${sub.runs} < ${MIN_RUNS}; the row is marked provisional (rule 1)`,
    );
  } else {
    const missing = Object.keys(sub.metrics).filter(
      (name) => sub.stddev?.[name] == null,
    );
    if (missing.length > 0) {
      warnings.push(
        `$.stddev: no standard deviation for ${missing.join(", ")} (rule 1 asks for it)`,
      );
    }
  }
  if (sub.retracted) {
    warnings.push(
      `$.retracted: retracted on ${sub.retracted.date}: ${sub.retracted.reason}`,
    );
  }

  if (errors.length > 0) return { status: "rejected", errors, warnings };
  return {
    status: sub.runs < MIN_RUNS ? "provisional" : "accepted",
    errors,
    warnings,
  };
}

/** Read and validate one file. */
export function validateFile(path: string): ValidationResult {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    return {
      status: "rejected",
      errors: [`$: invalid JSON (${(err as Error).message})`],
      warnings: [],
    };
  }
  return validateSubmission(data);
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

/** Expand files, directories (their *.json), and simple `*` / `?` globs. */
export function expandArgs(args: string[]): string[] {
  const out: string[] = [];
  for (const arg of args) {
    if (/[*?]/.test(arg)) {
      const dir = dirname(arg);
      const pattern = new RegExp(
        `^${basename(arg)
          .replace(/[.+^${}()|[\]\\]/g, "\\$&")
          .replace(/\*/g, ".*")
          .replace(/\?/g, ".")}$`,
      );
      if (existsSync(dir)) {
        for (const name of readdirSync(dir).sort()) {
          if (pattern.test(name) && statSync(join(dir, name)).isFile())
            out.push(join(dir, name));
        }
      }
    } else if (existsSync(arg) && statSync(arg).isDirectory()) {
      for (const name of readdirSync(arg).sort()) {
        if (name.endsWith(".json")) out.push(join(arg, name));
      }
    } else {
      out.push(arg);
    }
  }
  return out;
}

function schemaText(): string {
  return `${JSON.stringify(leaderboardJsonSchema(), null, 2)}\n`;
}

function main(argv: string[]): number {
  if (argv.includes("--write-schema")) {
    writeFileSync(SCHEMA_PATH, schemaText());
    console.log(`Wrote ${SCHEMA_PATH}`);
    return 0;
  }
  if (argv.includes("--check-schema")) {
    const current = existsSync(SCHEMA_PATH)
      ? readFileSync(SCHEMA_PATH, "utf8")
      : "";
    if (current.replace(/\r\n/g, "\n") !== schemaText()) {
      console.error(
        "benchmarks/leaderboard.schema.json is stale. Run: pnpm validate:leaderboard --write-schema",
      );
      return 1;
    }
    console.log("benchmarks/leaderboard.schema.json is up to date.");
    return 0;
  }

  const files = expandArgs(
    argv.length > 0 ? argv : [join(SUBMISSIONS_DIR, "*.json")],
  );
  if (files.length === 0) {
    console.log("No leaderboard submissions matched.");
    return 0;
  }
  let rejected = 0;
  for (const file of files) {
    const result = existsSync(file)
      ? validateFile(file)
      : {
          status: "rejected" as const,
          errors: ["$: file not found"],
          warnings: [],
        };
    const mark =
      result.status === "rejected"
        ? "x"
        : result.status === "provisional"
          ? "!"
          : "ok";
    console.log(`${mark} ${file}: ${result.status}`);
    for (const error of result.errors) console.log(`    error   ${error}`);
    for (const warning of result.warnings)
      console.log(`    warning ${warning}`);
    if (result.status === "rejected") rejected++;
  }
  console.log(
    `\n${files.length - rejected} of ${files.length} submission(s) valid.`,
  );
  return rejected > 0 ? 1 : 0;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  process.exitCode = main(process.argv.slice(2));
}
