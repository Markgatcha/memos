/**
 * Strict-rule planning for the consolidation pass ("sleep cycle").
 *
 * Pure functions only. `MemOS.consolidate()` reads the store, asks this
 * module what to do, and applies the plan through the ledgered write
 * path. Nothing here touches storage, so a dry run and a real run see
 * exactly the same plan.
 *
 * Two stages:
 *
 * 1. Merge ({@link planMerges}). It finds near-duplicate memories and
 *    picks one canonical memory per cluster. A pair matches when its
 *    normalized content is identical, or, when both have embeddings from
 *    the same model, when cosine similarity is at or above the threshold
 *    AND both texts have the same negation polarity AND the same number
 *    tokens. The two lexical guards stop "meeting at 3pm" from folding
 *    into "meeting at 4pm", and "likes X" from folding into "doesn't like
 *    X", even when the embeddings sit at 0.97. Clustering is a star around
 *    the strongest seed, never single-linkage, so every folded memory
 *    matches its canonical directly: A~B~C chains cannot drag in an
 *    unrelated C. Image memories merge only when their content digests
 *    are equal. Their captions are often generated, so they never decide.
 *
 * 2. Supersede-confirm ({@link judgeSupersession}). For each write-time
 *    contradiction candidate (status `unresolved`), the pair is confirmed
 *    only when it is a clear same-fact replacement: the newer memory
 *    carries a replacement cue ("now", "no longer", "switched to", ...),
 *    the older one does not, and the two statements are the same slot
 *    with a different value. That means equal-length content token
 *    sequences that share a non-empty prefix (subject and predicate) and
 *    differ only in a trailing run of at most two tokens (the value). A
 *    retraction ("no longer lives in Paris" after "lives in Paris") is
 *    also confirmed. Every other case is left alone, with the reason
 *    recorded. The rule never guesses.
 *
 * Trust gates: quarantined memories, including those pending review, are
 * never candidates. A memory released from quarantine still carries its
 * low-trust marker, so it is held for review instead of being folded
 * into, or used to replace, a trusted memory. A lower-trust memory never
 * supersedes a higher-trust one.
 *
 * @module @memos/consolidation
 */

import { cosineSimilarity } from "./embeddings.js";
import { QUARANTINE_RELEASED_METADATA_KEY } from "./provenance.js";
import type {
  ConsolidationHold,
  ConsolidationLeaveReason,
  ConsolidationMatch,
  EmbeddingVector,
  MemoryNode,
} from "./types.js";

/** Default cosine threshold for an embedding-based merge. Deliberately conservative. */
export const CONSOLIDATION_MERGE_THRESHOLD = 0.95;

/** Default cap on pairwise comparisons in one merge pass. */
export const CONSOLIDATION_MAX_PAIRS = 500_000;

/** Metadata key that holds the consolidation ledger on a node. */
export const CONSOLIDATION_METADATA_KEY = "consolidation";

/**
 * Normalize content for the exact-match merge path: NFKC, lowercase,
 * collapse whitespace, normalize quotes, and trim terminal punctuation.
 * Internal punctuation is kept, so "3.5" and "35" stay distinct.
 */
export function normalizeForMerge(content: string): string {
  return content
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["'`([{\s]+|["'`)\]}\s.!?;:,]+$/g, "");
}

const NEGATION =
  /\b(?:not|never|no|none|nobody|nothing|neither|nor|without|anymore)\b|n't\b/i;
/**
 * A number with its sign. A leading `-`, `+`, or Unicode minus counts as
 * a sign only when it does not follow a letter or digit, so "-18°C" keeps
 * its minus while "us-east-1" reads as 1.
 */
const NUMBER = /(?:(?<![\p{L}\p{N}])[-+−])?\d+(?:[.,:]\d+)*/gu;

function hasNegation(text: string): boolean {
  return NEGATION.test(text);
}

/**
 * Sorted signed numbers in a text. "-18°C" and "18°C" get different
 * signatures, so opposite values never merge, even when the embedding
 * provider ignores the sign.
 */
export function numberSignature(text: string): string {
  return (text.match(NUMBER) ?? [])
    .map((n) => n.replace("−", "-").replace(/^\+/, ""))
    .sort()
    .join("|");
}

/**
 * Identity of the attachment behind a memory, when it has one. Image
 * memories are keyed by content digest: two different pictures can share
 * a generated caption ("[image] screenshot 800x600"), so their text says
 * nothing about whether they are the same memory.
 */
function attachmentIdentity(node: MemoryNode): string | null {
  const image = node.metadata?.image;
  if (image === undefined) return null;
  const sha =
    typeof image === "object" && image !== null
      ? (image as { sha256?: unknown }).sha256
      : undefined;
  // An image without a digest has no identity to compare: never merge it.
  return typeof sha === "string" && sha.length > 0
    ? `image:${sha}`
    : `image:unknown:${node.id}`;
}

/**
 * True when a node must be held for human review instead of being
 * consolidated automatically: it was released from quarantine and still
 * carries the low-trust marker.
 */
export function isReviewHeld(node: MemoryNode): boolean {
  return node.metadata?.[QUARANTINE_RELEASED_METADATA_KEY] === true;
}

/**
 * True when a node may take part in consolidation at all. Quarantined
 * rows (including pending review), historical rows, rows on a TTL clock,
 * audit records, and event-calendar rows are never touched.
 */
export function isConsolidationEligible(node: MemoryNode): boolean {
  if (node.quarantined) return false;
  if (node.metadata?.reviewStatus === "pending") return false;
  if (node.validTo !== null) return false;
  if (node.expiresAt !== null) return false;
  if (node.metadata?.audit !== undefined) return false;
  if (node.metadata?.event !== undefined) return false;
  return true;
}

/** One memory offered to the merge planner. */
export interface MergeCandidate {
  node: MemoryNode;
  vector?: EmbeddingVector;
  model?: string;
}

/** A cluster the planner wants to fold into one canonical memory. */
export interface PlannedMerge {
  canonical: MemoryNode;
  folded: MemoryNode[];
  match: ConsolidationMatch;
  /** Lowest similarity between the canonical and any folded member (1 for exact). */
  similarity: number;
}

export interface MergePlan {
  merges: PlannedMerge[];
  holds: ConsolidationHold[];
  /** True when the pair cap stopped the scan early. */
  truncated: boolean;
}

/**
 * Canonical priority: strongest provenance (trust) first, then
 * importance, reinforcement, the oldest original, then id. The canonical
 * keeps its own provenance, so "strongest provenance wins" holds without
 * rewriting any provenance field.
 */
function canonicalOrder(a: MemoryNode, b: MemoryNode): number {
  if (b.trustScore !== a.trustScore) return b.trustScore - a.trustScore;
  if (b.importance !== a.importance) return b.importance - a.importance;
  if (b.accessCount !== a.accessCount) return b.accessCount - a.accessCount;
  if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
  return a.id.localeCompare(b.id);
}

interface Prepared extends MergeCandidate {
  key: string;
  negated: boolean;
  numbers: string;
  attachment: string | null;
}

function prepare(c: MergeCandidate): Prepared {
  return {
    ...c,
    key: normalizeForMerge(c.node.content),
    negated: hasNegation(c.node.content),
    numbers: numberSignature(c.node.content),
    attachment: attachmentIdentity(c.node),
  };
}

function matchPair(
  a: Prepared,
  b: Prepared,
  threshold: number,
): { match: ConsolidationMatch; similarity: number } | null {
  if (a.node.type !== b.node.type) return null;
  // Memories backed by an attachment (images) match only when the
  // attachment itself is the same. Text never decides it — but identical
  // bytes decide it alone, even when captions differ.
  if (a.attachment !== b.attachment) return null;
  if (a.attachment !== null) return { match: "exact", similarity: 1 };
  if (a.key.length > 0 && a.key === b.key) {
    return { match: "exact", similarity: 1 };
  }
  if (!a.vector || !b.vector || a.model !== b.model) return null;
  if (a.negated !== b.negated || a.numbers !== b.numbers) return null;
  const similarity = cosineSimilarity(a.vector, b.vector);
  if (!(similarity >= threshold)) return null;
  return { match: "embedding", similarity };
}

/**
 * Plan merges over eligible candidates. Ineligible candidates are
 * dropped. Review-held candidates are never folded, but when one would
 * have matched, it is reported in `holds`.
 */
export function planMerges(
  candidates: MergeCandidate[],
  opts: { threshold?: number; maxPairs?: number } = {},
): MergePlan {
  const threshold = opts.threshold ?? CONSOLIDATION_MERGE_THRESHOLD;
  const maxPairs = opts.maxPairs ?? CONSOLIDATION_MAX_PAIRS;
  const eligible = candidates
    .filter((c) => isConsolidationEligible(c.node))
    .map(prepare);
  const actionable = eligible
    .filter((c) => !isReviewHeld(c.node))
    .sort((a, b) => canonicalOrder(a.node, b.node));
  const held = eligible.filter((c) => isReviewHeld(c.node));

  let pairs = 0;
  let truncated = false;
  const assigned = new Set<number>();
  const merges: PlannedMerge[] = [];

  for (let i = 0; i < actionable.length && !truncated; i += 1) {
    if (assigned.has(i)) continue;
    const seed = actionable[i];
    const folded: MemoryNode[] = [];
    let minSim = 1;
    let anyEmbedding = false;
    for (let j = i + 1; j < actionable.length; j += 1) {
      if (assigned.has(j)) continue;
      if (++pairs > maxPairs) {
        truncated = true;
        break;
      }
      const hit = matchPair(seed, actionable[j], threshold);
      if (!hit) continue;
      assigned.add(j);
      folded.push(actionable[j].node);
      minSim = Math.min(minSim, hit.similarity);
      if (hit.match === "embedding") anyEmbedding = true;
    }
    if (folded.length > 0) {
      merges.push({
        canonical: seed.node,
        folded,
        match: anyEmbedding ? "embedding" : "exact",
        similarity: minSim,
      });
    }
  }

  const holds: ConsolidationHold[] = [];
  for (const h of held) {
    const partner = actionable.find((a) => matchPair(h, a, threshold) !== null);
    if (partner) {
      holds.push({
        id: h.node.id,
        reason: "released_from_quarantine",
        wouldMergeWith: partner.node.id,
      });
    }
  }

  return { merges, holds, truncated };
}

// ---------------------------------------------------------------------------
// Supersede-confirm
// ---------------------------------------------------------------------------

/** Explicit replacement cues. Weak signals ("not", "never") are deliberately absent. */
const REPLACEMENT_CUE =
  /\b(?:no longer|any ?more|now|nowadays|these days|switched (?:to|from)|changed (?:to|from)|moved to|instead of|updated to|replaced (?:by|with))\b/i;
/** Cues that retract the old statement outright. */
const RETRACTION_CUE = /\b(?:no longer|any ?more)\b/i;

const CUE_WORDS = new Set([
  "no",
  "longer",
  "anymore",
  "any",
  "more",
  "now",
  "nowadays",
  "these",
  "days",
  "switched",
  "changed",
  "moved",
  "instead",
  "updated",
  "replaced",
]);

const STOP_WORDS = new Set([
  "the",
  "a",
  "an",
  "and",
  "or",
  "but",
  "if",
  "then",
  "when",
  "at",
  "by",
  "for",
  "with",
  "about",
  "into",
  "to",
  "from",
  "in",
  "on",
  "of",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "being",
  "am",
  "has",
  "have",
  "had",
  "do",
  "does",
  "did",
  "will",
  "would",
  "can",
  "could",
  "should",
  "user",
  "user's",
  "users",
  "my",
  "i",
  "i'm",
  "me",
  "their",
  "they",
  "his",
  "her",
  "its",
  "it",
  "that",
  "this",
  "as",
]);

function slotTokens(text: string): string[] {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w) && !CUE_WORDS.has(w));
}

export type SupersessionVerdict =
  | { verdict: "confirm"; older: MemoryNode; newer: MemoryNode; rule: string }
  | { verdict: "leave"; reason: ConsolidationLeaveReason };

/**
 * Decide one contradiction candidate. Returns `confirm` only for a clear
 * same-fact replacement. Every other case is `leave`, with the reason.
 */
export function judgeSupersession(
  a: MemoryNode,
  b: MemoryNode,
): SupersessionVerdict {
  const leave = (reason: ConsolidationLeaveReason): SupersessionVerdict => ({
    verdict: "leave",
    reason,
  });
  if (a.quarantined || b.quarantined) return leave("quarantined");
  if (a.validTo !== null || b.validTo !== null) return leave("historical");
  if (isReviewHeld(a) || isReviewHeld(b)) return leave("review_hold");
  if (!isConsolidationEligible(a) || !isConsolidationEligible(b)) {
    return leave("ineligible");
  }
  if (a.namespace !== b.namespace) return leave("namespace");
  if (a.type !== b.type) return leave("type_mismatch");
  if (a.createdAt === b.createdAt) return leave("same_timestamp");

  const [older, newer] = a.createdAt < b.createdAt ? [a, b] : [b, a];
  const newerCue = REPLACEMENT_CUE.test(newer.content);
  const olderCue = REPLACEMENT_CUE.test(older.content);
  if (newerCue && olderCue) return leave("both_replacement_cues");
  if (!newerCue) return leave("no_replacement_cue");
  if (newer.trustScore < older.trustScore) {
    return leave("lower_trust_replacement");
  }

  const ot = slotTokens(older.content);
  const nt = slotTokens(newer.content);
  if (ot.length === 0 || nt.length === 0) return leave("different_subject");

  // Retraction: identical slot tokens, and the newer text withdraws them.
  if (ot.length === nt.length && ot.every((t, i) => t === nt[i])) {
    return RETRACTION_CUE.test(newer.content)
      ? { verdict: "confirm", older, newer, rule: "retraction" }
      : leave("no_value_change");
  }

  // Value swap: same length, and the only difference is a trailing run of
  // 1-2 tokens (the value) after a shared, non-empty subject + predicate
  // prefix. A difference that touches the first token changes who or what
  // the statement is about ("Alice lives in Paris" vs "Bob now lives in
  // Paris"), so it is not a replacement. Neither is a difference in the
  // middle of the sentence.
  if (ot.length !== nt.length) return leave("slot_mismatch");
  let first = -1;
  let last = -1;
  for (let i = 0; i < ot.length; i += 1) {
    if (ot[i] !== nt[i]) {
      if (first === -1) first = i;
      last = i;
    }
  }
  if (first === 0) return leave("subject_mismatch");
  const run = last - first + 1;
  if (run > 2 || last !== ot.length - 1) return leave("slot_mismatch");
  return { verdict: "confirm", older, newer, rule: "same_slot_replacement" };
}
