/**
 * MemoryManager — the public API surface of MemOS.
 *
 * Orchestrates graph operations, persistence, auto-linking, and
 * extractive summarisation. This is the class that application
 * code interacts with.
 *
 * @module @memos/memory
 */

import { GraphEngine, generateId, textSimilarity } from "./graph.js";
import { SQLiteStorage } from "./storage/sqlite.js";
import { defaultDbPath } from "./storage/sqlite.js";
import { readFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import {
  MAX_IMPORT_FILE_BYTES,
  decodeExportText,
  isSafeNodeId,
  parseExternalMemoryExport,
  parseExportDirectory,
  synthesizeImportInsights,
  type DetectedExportSource,
  type ExternalImportSource,
} from "./external-import.js";
import {
  DEFAULT_LESSON_PACK_K,
  applyLessonOutcome,
  rankProceduralLessons,
} from "./procedural.js";
import {
  DEFAULT_OUTCOME_WEIGHT,
  addOutcomeToStat,
  buildMemoryUtility,
  emptyRecallStat,
  meanOutcome,
  memoriesWithFeedback as countMemoriesWithFeedback,
  normaliseWeight,
  outcomeMultiplier,
  utilityFromStat,
} from "./feedback.js";
import {
  ageDays,
  describeRankingEvidence,
  describeStatus,
  describeUtility,
  healthGrade,
  lastAccessedDays,
  memoryStatus,
  sortFindings,
} from "./inspector.js";
import {
  buildRecallTraceRecord,
  DEFAULT_MAX_RECALL_TRACES,
  explainRecallTrace,
  replayRecallTrace,
  type BuildRecallTraceInput,
} from "./flight-recorder.js";
import {
  citationToken,
  formatCitationResolution,
  parseCitationToken,
  type CitationResolution,
} from "./citations.js";
import { createEmbeddingProvider, cosineSimilarity } from "./embeddings.js";
import { EmbeddingQueue } from "./embedding-queue.js";
import { ingestPath, type IngestOptions, type IngestResult } from "./ingest.js";
import { extractPreferences } from "./preferences.js";
import {
  buildContextPack,
  derivePackCandidateDepth,
  derivePackItemLimit,
  estimateTokens,
  searchResultsToToon,
  searchResultsToToonCompact,
  serializeContextPack,
} from "./context-pack.js";
import type { ContextPack } from "./context-pack.js";
import {
  applyMmr,
  applyRelevanceGate,
  compareScoredMemories,
  DEFAULT_ABSTAIN_SIMILARITY,
  DEFAULT_MMR_LAMBDA,
  DEFAULT_RELEVANCE_RATIO,
  fuseResults,
  harvestPrfTerms,
  mergeKeywordLegs,
  prfTokenize,
} from "./retrieval.js";
import {
  computeEffectiveImportance,
  DEFAULT_IMPORTANCE_CONFIG,
  DEFAULT_IMPORTANCE_RANK_WEIGHT,
  importanceRankFactor,
  recencyScore,
  type ImportanceConfig,
} from "./importance.js";
import { scorePairsLocal } from "./rerank-local.js";
import {
  DEFAULT_GRAPH_EXPANSION_ALPHA,
  DEFAULT_GRAPH_EXPANSION_HOPS,
  DEFAULT_GRAPH_EXPANSION_SEEDS,
  DEFAULT_PPR_MAX_INJECTED,
  DEFAULT_PPR_MIN_INJECT_SCORE,
  personalizedPageRank,
} from "./graph-expansion.js";
import {
  canonicalizeEntities,
  extractQueryEntities,
} from "./entity-extraction.js";
import {
  buildNamespaceSubjectIndex,
  expandMultiHop,
  extractBridgeEntities,
  type NamespaceSubjectIndex,
} from "./multi-hop.js";
import { extractTriples, triplesMatch } from "./triple-extraction.js";
import { recallStrength, EBBINGHAUS_WEIGHT } from "./ebbinghaus.js";
import { createDeletionCertificate } from "./proof-of-forgetting.js";
import type { DeletionCertificate } from "./proof-of-forgetting.js";
import {
  deletePageDef,
  getPageDef,
  listPageDefs,
  renderPage,
  savePageDef,
  type KnowledgePage,
  type KnowledgePageDef,
  type PageSource,
} from "./knowledge-pages.js";
import { replayAt } from "./time-travel.js";
import type { NodeSnapshot } from "./time-travel.js";
import {
  DEFAULT_MIN_FIDELITY_LEVEL,
  fidelityLevelSufficient,
  fidelityStats,
  hasFidelityCache,
  levelText,
  nextFidelityLevel,
  resolveRecallLevels,
  scoreLevelCorpus,
  stampFidelityCache,
} from "./fidelity.js";
import type {
  CompactOptions,
  CompactResult,
  FidelityLevel,
  FidelityRecallOptions,
  FidelityRecallResult,
} from "./fidelity.js";
import { composeScope } from "./scope.js";
import type { MemFSStatus, MemFSSyncOptions, MemFSSyncStats } from "./memfs.js";
import type { DriftReport } from "./drift.js";
import {
  capResultsByTokens,
  createRecallPlan,
  estimateResultsTokens,
  finishRecallPlan,
  planAllowsStage,
  recordRecallStage,
  recordSkippedStage,
  type RecallPlan,
} from "./recall-budget.js";
import {
  planQuery as buildQueryPlan,
  type QueryPlan,
} from "./query-planner.js";
import { auditAnswerText } from "./answer-audit.js";
import type { AnswerAuditReport, PackAuditSummary } from "./answer-audit.js";
import { summarizeAnswerAudit } from "./answer-audit.js";
import { decideRetain } from "./retain-filter.js";
import { appendTamperEntry, verifyTamperLog } from "./tamper-log.js";
import type { TamperVerifyResult } from "./tamper-log.js";
import type { TamperLogEntry, TamperOp } from "./types.js";
import type {
  RelevanceGateConfig,
  RelevanceGateResult,
  MultiHopOptions,
  MemoryNode,
  MemoryEdge,
  MemoryPool,
  MemoryScope,
  MemoryHistory,
  HistoryOptions,
  CreateMemoryInput,
  UpdateMemoryInput,
  ScoredMemory,
  SearchFilter,
  RecallReceipt,
  SemanticSearchOptions,
  GraphSnapshot,
  MemOSConfig,
  StorageAdapter,
  MemOSEvent,
  MemOSEventListener,
  ExportOptions,
  ExportResult,
  ImportOptions,
  ImportResult,
  ExperimentalConfig,
  ContextPackCompressionOptions,
  ContextPackWireFormat,
  EmbeddingProvider,
  EmbeddingHealth,
  EmbeddingRuntimeInfo,
  MemoryType,
  MemorySource,
  ProfileConfig,
  ProfileOptions,
  MemoryProfile,
  MemoryOverview,
  OverviewOptions,
  TriggerOptions,
  TriggerResult,
  EmbeddingNodeStatus,
  EmbeddingNodeStatusInfo,
  EmbeddingQueueStatus,
  EmbeddingVector,
  DedupeOptions,
  DedupeMerge,
  DedupeResult,
  DecaySuperseded,
  DecayForgettingOptions,
  DecayForgetResult,
  ArchiveOptions,
  ArchiveMove,
  ArchiveResult,
  ConsolidateOptions,
  ConsolidateResult,
  ConsolidationHold,
  ConsolidationLeftPair,
  ConsolidationSupersession,
  UndoConsolidationOptions,
  UndoConsolidationResult,
  SummarizeClusterOptions,
  RevertOptions,
  RevertResult,
  RevertTargetResolution,
  RevertScopeInput,
  SummarizeClusterResult,
  ClusterSummary,
  ConversationMessage,
  ExtractedFact,
  ExtractFactsOptions,
  ExtractFactsResult,
  DiagnosticsResult,
  LessonOutcome,
  NewProceduralLesson,
  ProceduralLesson,
  ProvenanceTier,
  HarnessCount,
  HarnessMergeOptions,
  HarnessMergeResult,
  RecallBatchOutcome,
  RecallFeedbackInput,
  RecallFeedbackResult,
  RecallFeedbackStat,
  RecallOutcome,
  MemoryUtility,
  ExplainOptions,
  ExplainResult,
  ExplainCandidate,
  ExplainFocus,
  ExplainCheck,
  ExplainScoreComponents,
  MemoryHealth,
  MemoryHealthFinding,
  MemoryHealthMetrics,
} from "./types.js";
import { DEFAULT_TRUST_SCORES } from "./types.js";
import {
  INITIAL_CONFIDENCE,
  applyEvidence,
  classifyEvidence,
  sharesSubject,
} from "./confidence-machine.js";
import {
  CONTRADICTION_SCAN_LIMIT,
  CONTRADICTION_SIM_MIN,
  findContradictionCandidates,
  nodeContradictionCandidates,
  resolveContradictionsAtRead,
} from "./contradictions.js";
import {
  CONSOLIDATION_MAX_PAIRS,
  CONSOLIDATION_MERGE_THRESHOLD,
  CONSOLIDATION_METADATA_KEY,
  judgeSupersession,
  planMerges,
  type MergeCandidate,
  type PlannedMerge,
} from "./consolidation.js";
import type { ContradictionRecord } from "./types.js";
import { detectRevertIntent } from "./revert.js";
import { detectHarness } from "./harness.js";
import {
  detectEvent,
  detectEventUpdate,
  isScheduledEventNode,
  listReminders,
  type EventMetadata,
  type EventUpdate,
} from "./event-memory.js";
import {
  buildHandoffBrief,
  type HandoffBrief,
  type HandoffOptions,
  type HandoffPack,
} from "./handoff.js";
import {
  buildAuditReport,
  type AuditOptions,
  type AuditReport,
} from "./compliance.js";
import { asMemOSError } from "./errors.js";
import {
  deriveProcedureCandidates,
  type ProcedureCandidate,
  type PromotionOptions,
} from "./procedure-promotion.js";
import { addDuration } from "./temporal.js";
import { parseRelativeAgo } from "./relative-time.js";
import {
  applyRelativeTimeAnchor,
  expandToTemporalNeighbours,
  memoryInstant,
} from "./temporal-rerank.js";
import {
  QUARANTINE_RELEASED_METADATA_KEY,
  LOW_TRUST_TIERS,
  isProvenanceTier,
  quarantineVisible,
  resolveProvenance,
} from "./provenance.js";
import { screenWrite, QUARANTINE_FLAG_THRESHOLD } from "./quarantine.js";
import type { QuarantineVerdict } from "./quarantine.js";
import {
  QUERY_ATTACK_SIM_CAP,
  RETRIEVAL_ANOMALY_PENALTY,
  RETRIEVAL_ANOMALY_THRESHOLD,
  SEMANTIC_ATTACK_SIM_METADATA_KEY,
  SEMANTIC_HIGH_SIM_BAR,
  SemanticScreen,
  semanticEscalationPoints,
} from "./semantic-screen.js";
// Vision (image memory). The blob store and the CLIP provider live
// outside the text pipeline on purpose — see `src/vision/store.ts` and
// `src/vision/clip.ts` for why the two vector spaces must never mix.
import {
  blobRoot,
  deleteRef,
  kindFromMime,
  normalizeImageInput,
  readImage,
  resolveRef,
  writeImage,
  ImageRejectedError,
} from "./vision/store.js";
import { ClipEmbeddingProvider } from "./vision/clip.js";
import { ClipQueryCache } from "./vision/clip-query-cache.js";
import type {
  AddImageMemoryOptions,
  AddImageMemoryResult,
  ClipMeta,
  ClipStatus,
  EmbedImageProvider,
  ImageAttachment,
  ImageInput,
  ImageKind,
  ImageMemoryMeta,
  ImageSearchResult,
  ImageSource,
  ListImagesOptions,
  SearchImagesOptions,
  ExplainRecallReport,
  RecallTraceRecord,
  RecallTraceSummary,
  ReplayConfigOverride,
  ReplayRecallReport,
} from "./types.js";

/**
 * Minimum cosine similarity for a memory to enter the semantic leg of
 * hybrid search. Zero-similarity rows are unrelated and must not vote
 * in fusion (nor occupy candidate slots); genuine paraphrase matches
 * land far above this floor for any real embedder.
 */
const SEMANTIC_FUSION_THRESHOLD = 0.05;

/**
 * Cap on the in-memory time-travel snapshot ring. Snapshots are full node
 * copies collected on every mutation; without a bound, a long-running
 * agent grows this array forever. 2k versions is plenty to answer "what
 * did I believe yesterday" without becoming the largest object in the
 * process.
 */
const MAX_IN_MEMORY_SNAPSHOTS = 2_000;

/**
 * In-memory mirror of `SQLiteStorage.buildNamespaceCondition`
 * (src/storage/sqlite.ts:2648-2675): does a node's namespace satisfy the
 * filter's namespace constraints?
 *
 * The three constraints — exact `namespace`, multi `namespaces` (OR
 * list), and hierarchical `namespacePrefix` — are OR'd together by the
 * storage layer, so a node passes when ANY applicable constraint matches
 * (ANDing them would reject nodes the SQL legs accept). Returns true when
 * no namespace constraint is set (unscoped searches are untouched).
 *
 * Exists so the entity leg of hybrid search, which filters in JS rather
 * than SQL, evaluates scope identically to the keyword and semantic legs.
 */
function namespaceInScope(
  namespace: string,
  filter: Pick<SearchFilter, "namespace" | "namespaces" | "namespacePrefix">,
): boolean {
  if (
    filter.namespace === undefined &&
    filter.namespaces === undefined &&
    filter.namespacePrefix === undefined
  ) {
    return true;
  }
  if (filter.namespace !== undefined && namespace === filter.namespace) {
    return true;
  }
  if (
    filter.namespaces !== undefined &&
    filter.namespaces.length > 0 &&
    filter.namespaces.includes(namespace)
  ) {
    return true;
  }
  if (
    filter.namespacePrefix !== undefined &&
    namespace.startsWith(filter.namespacePrefix)
  ) {
    return true;
  }
  return false;
}

/** Squash a cross-encoder logit into [0,1] for score display/ordering. */
function visibleAt(
  node: MemoryNode,
  filter: SearchFilter,
  now: number,
): boolean {
  if (filter.validAt === undefined && filter.includeHistorical === true) {
    return true;
  }
  const at = filter.validAt ?? now;
  if ((node.validFrom ?? -Infinity) > at) return false;
  if ((node.expiresAt ?? Infinity) * 1000 <= at) return false;
  return (
    node.validTo === null ||
    node.validTo === undefined ||
    (filter.validAt === undefined ? node.validTo > at : node.validTo >= at)
  );
}

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

/**
 * Resolve the rerank blend fraction: how much of each head item's
 * min-max-normalized FUSED score is mixed into the cross-encoder ordering
 * key. 0 = pure cross-encoder ordering; 1 = pure fused order.
 * Cross-encoder logits are sharp but brittle on adversarially-phrased
 * queries, where literal-match traps can outscore genuine evidence —
 * measured on LoCoMo, pure-CE ordering regresses the adversarial
 * category by 8.4 hit@10 points while blend 0.5 (the default) keeps
 * every category at or above the no-rerank baseline. The emitted
 * `score` stays the sigmoid CE score either way, so downstream gates see
 * one consistent scale.
 */
function resolveRerankBlend(cfgBlend: number | undefined): number {
  const env = Number.parseFloat(process.env.MEMOS_RERANK_BLEND ?? "");
  const raw = Number.isFinite(env) ? env : (cfgBlend ?? 0.5);
  return Math.min(1, Math.max(0, raw));
}

/**
 * Build the head ordering key for a rerank pass. When `blend` is 0 the key
 * is the CE score itself; otherwise it is
 * `(1 - blend) * ceScore + blend * fusedNorm` with `fusedNorm` min-max
 * normalized across the head.
 */
function makeRerankOrderKey(
  head: ScoredMemory[],
  blend: number,
): (index: number, ceScore: number) => number {
  if (blend <= 0) return (_index, ceScore) => ceScore;
  let fusedMin = Infinity;
  let fusedMax = -Infinity;
  for (const row of head) {
    if (row.score < fusedMin) fusedMin = row.score;
    if (row.score > fusedMax) fusedMax = row.score;
  }
  const span = fusedMax - fusedMin;
  if (span <= 0) return (_index, ceScore) => ceScore;
  return (index, ceScore) =>
    (1 - blend) * ceScore + blend * ((head[index]!.score - fusedMin) / span);
}

/**
 * JSON.stringify with object keys recursively sorted, so semantically
 * identical filter objects always produce the same search-cache key
 * regardless of property insertion order. Arrays keep their order.
 */ function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`)
    .join(",")}}`;
}

/**
 * Thrown by `store({ filterRetain: true })` when the Hermes-style retain
 * pre-filter decides the content is too low-signal to store (v1.6.26).
 * Catch this to silently skip noise instead of treating it as an error.
 *
 * @example
 *   try {
 *     await memos.store("ok got it", { filterRetain: true });
 *   } catch (e) {
 *     if (e instanceof MemorySkippedError) return; // expected — low signal
 *     throw e;
 *   }
 */
export class MemorySkippedError extends Error {
  readonly score: number;
  constructor(reason: string, score: number) {
    super(`Memory write skipped by retain filter: ${reason}`);
    this.name = "MemorySkippedError";
    this.score = score;
  }
}

/** Names of the built-in {@link MemOS} preset configurations. */
export type MemOSPresetName = "chatbot" | "codingAgent" | "researchBot";

/**
 * Named configuration bundles for {@link MemOS.chatbot},
 * {@link MemOS.codingAgent} and {@link MemOS.researchBot}.
 *
 * Every knob here is embedder-INDEPENDENT (nothing overrides fusion
 * weights, which are tuned per embedding model — see
 * `docs/benchmark-comparison.md`). Precision knobs (relevance gate,
 * MMR) follow the measured guidance: the gate trims the noise tail
 * and MMR keeps paraphrases from crowding out distinct evidence.
 */
export const MEMOS_PRESET_CONFIGS: Record<
  MemOSPresetName,
  Required<
    Pick<
      MemOSConfig,
      "maxMemories" | "retrieval" | "embeddingQueue" | "sweepInterval"
    >
  >
> = {
  chatbot: {
    maxMemories: 10_000,
    retrieval: {
      relevanceGate: {
        enabled: true,
        ratio: 0.25,
        abstainSimilarity: 0.35,
        minResults: 3,
      },
      mmr: { enabled: true, lambda: 0.5 },
    },
    embeddingQueue: { concurrency: 2, batchSize: 8 },
    sweepInterval: 60,
  },
  codingAgent: {
    maxMemories: 25_000,
    retrieval: {
      relevanceGate: {
        enabled: true,
        ratio: 0.2,
        abstainSimilarity: 0.3,
        minResults: 5,
      },
      mmr: { enabled: true, lambda: 0.6 },
    },
    embeddingQueue: { concurrency: 4, batchSize: 16 },
    sweepInterval: 120,
  },
  researchBot: {
    maxMemories: 50_000,
    retrieval: {
      relevanceGate: {
        enabled: true,
        ratio: 0.15,
        abstainSimilarity: 0.3,
        minResults: 1,
      },
      mmr: { enabled: true, lambda: 0.7 },
    },
    embeddingQueue: { concurrency: 8, batchSize: 32 },
    sweepInterval: 300,
  },
};

/**
 * Apply a preset config under caller overrides (shallow merge, except
 * `retrieval` which merges key-by-key so `preset retrieval.mmr` and a
 * caller's `retrieval.fusion` can coexist).
 */
function withPreset(
  preset: MemOSPresetName,
  overrides: MemOSConfig,
): MemOSConfig {
  const base = MEMOS_PRESET_CONFIGS[preset];
  return {
    ...base,
    ...overrides,
    ...(overrides.retrieval || base.retrieval
      ? {
          retrieval: {
            ...base.retrieval,
            ...overrides.retrieval,
          },
        }
      : {}),
    ...(overrides.embeddingQueue || base.embeddingQueue
      ? {
          embeddingQueue: {
            ...base.embeddingQueue,
            ...overrides.embeddingQueue,
          },
        }
      : {}),
  };
}

/**
 * Extractive summariser — picks the most important sentence from the text.
 *
 * Scores each sentence by word frequency (excluding stop words) and
 * returns the top-scoring sentence. Entirely local, no API calls.
 *
 * @param text — Raw text to summarise.
 * @returns Extractive summary sentence.
 */

// Module-level so every store() call doesn't re-allocate a 45-word Set.
const EXTRACTIVE_SUMMARY_STOP_WORDS = new Set([
  "a",
  "an",
  "the",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "being",
  "have",
  "has",
  "had",
  "do",
  "does",
  "did",
  "will",
  "would",
  "shall",
  "should",
  "may",
  "might",
  "must",
  "can",
  "could",
  "to",
  "of",
  "in",
  "for",
  "on",
  "with",
  "at",
  "by",
  "from",
  "as",
  "into",
  "through",
  "and",
  "but",
  "or",
  "not",
  "it",
  "its",
  "this",
  "that",
]);

function extractiveSummary(text: string): string {
  const sentences = text
    .replace(/\n+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 10);

  if (sentences.length === 0) return text.slice(0, 120);
  if (sentences.length === 1) return sentences[0];

  const stopWords = EXTRACTIVE_SUMMARY_STOP_WORDS;

  // Build word frequency across all sentences
  const freq = new Map<string, number>();
  for (const sentence of sentences) {
    const words = sentence
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, "")
      .split(/\s+/);
    for (const w of words) {
      if (w.length > 1 && !stopWords.has(w)) {
        freq.set(w, (freq.get(w) || 0) + 1);
      }
    }
  }

  // Score each sentence
  let bestScore = -1;
  let bestSentence = sentences[0];

  for (const sentence of sentences) {
    const words = sentence
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, "")
      .split(/\s+/);
    let score = 0;
    for (const w of words) {
      score += freq.get(w) || 0;
    }
    // Normalise by sentence length to avoid favouring long sentences
    score = score / Math.max(words.length, 1);

    if (score > bestScore) {
      bestScore = score;
      bestSentence = sentence;
    }
  }

  return bestSentence;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Revert audit events are stored as event-pool nodes; they must never be
 * picked up by "last"-scope resolution or named-entity candidate lists.
 */
function isRevertAuditNode(node: MemoryNode): boolean {
  return isRecord(node.metadata) && node.metadata.audit === "revert";
}

/** The consolidation ledger stored on a node (empty object when absent). */
function consolidationLedger(node: MemoryNode): Record<string, unknown> {
  const ledger = node.metadata?.[CONSOLIDATION_METADATA_KEY];
  return isRecord(ledger) ? { ...ledger } : {};
}

/** True when `node` was folded into `canonicalId` by a consolidation merge. */
function isMergedInto(node: MemoryNode, canonicalId: string): boolean {
  const mark = consolidationLedger(node).mergedInto;
  return isRecord(mark) && mark.canonicalId === canonicalId;
}

/** Source ref of a folded memory, kept in the canonical's merge ledger. */
function mergeSourceRef(node: MemoryNode): Record<string, unknown> {
  const ref: Record<string, unknown> = {
    id: node.id,
    source: node.source,
    provenance: node.provenance,
    trustScore: node.trustScore,
    createdAt: node.createdAt,
  };
  for (const field of ["sourcePath", "sourceId", "url", "source"]) {
    const value = node.metadata?.[field];
    if (value !== undefined) ref[`metadata.${field}`] = value;
  }
  if (node.harness) ref.harness = node.harness;
  return ref;
}

/** Metadata with the consolidation ledger replaced; drops the key when empty. */
function withLedger(
  metadata: Record<string, unknown>,
  ledger: Record<string, unknown>,
): Record<string, unknown> {
  const { [CONSOLIDATION_METADATA_KEY]: _old, ...rest } = metadata ?? {};
  return Object.keys(ledger).length > 0
    ? { ...rest, [CONSOLIDATION_METADATA_KEY]: ledger }
    : rest;
}

function normalizeMemoryType(value: unknown): MemoryType {
  return value === "fact" ||
    value === "preference" ||
    value === "context" ||
    value === "relationship" ||
    value === "entity" ||
    value === "custom"
    ? value
    : "custom";
}

function stringArray(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((item) => typeof item === "string")
    ? value
    : undefined;
}

/** Options for {@link MemOS.forgetSource}. */
export interface ForgetSourceOptions {
  /** Restrict deletion to one namespace. */
  namespace?: string;
  /**
   * Metadata field to match. Defaults to any of `sourcePath`, `sourceId`,
   * `url`, `source`, or the node's harness.
   */
  field?: string;
  /** Treat the value as a path/URL prefix (delete a whole source tree). */
  prefix?: boolean;
  /** Report what would be deleted without deleting. */
  dryRun?: boolean;
}

/** Result of {@link MemOS.forgetSource}. */
export interface ForgetSourceResult {
  source: string;
  field: string | null;
  prefix: boolean;
  dryRun: boolean;
  /** Nodes that matched the source selector. */
  matched: number;
  /** Nodes actually deleted (0 on a dry run). */
  deleted: number;
  nodeIds: string[];
  /** One proof-of-forgetting certificate per deleted node. */
  certificates: DeletionCertificate[];
}

/** Result of {@link MemOS.deletionStatus}. */
export interface DeletionStatusResult {
  nodeId: string;
  /** `present` when the node exists, `deleted` when a forget proof exists. */
  status: "present" | "deleted" | "unknown";
  certificate: DeletionCertificate | null;
}

/** Options for {@link MemOS.brief}. */
export interface BriefOptions {
  /** Person, project, or topic the brief is about. */
  subject: string;
  namespace?: string;
  /** Maximum items to consider. Default 40. */
  limit?: number;
  /** Include resolved items in the response (never in `open`). */
  includeClosed?: boolean;
}

/** One item in a per-subject memory brief. */
export interface BriefItem {
  id: string;
  content: string;
  type: string;
  tags: string[];
  trustScore: number;
  /** Why the item was classified open or closed. */
  reason: string;
}

/** Result of {@link MemOS.brief}. */
export interface MemoryBrief {
  subject: string;
  generatedAt: number;
  open: BriefItem[];
  closed: BriefItem[];
  /** How this brief should be refreshed and injected. */
  policy: {
    rewrite: "on-read";
    dropClosedFromPrompt: true;
    note: string;
  };
}

/**
 * Core MemOS instance. This is the primary entry point for all
 * memory operations.
 *
 * @example
 * ```ts
 * import { MemOS } from "@mem-os/sdk";
 *
 * const memos = new MemOS({ dbPath: "./my-app.db" });
 * await memos.init();
 *
 * const { node } = await memos.store("User prefers dark mode", { type: "preference" });
 * const results = await memos.search("dark mode");
 * ```
 */
/** A frontmatter scalar: JSON-quoted (as export writes) or bare. */
function unquoteFrontmatter(value: string): string {
  if (value.startsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(value);
      if (typeof parsed === "string") return parsed;
    } catch {
      // Hand-written YAML; fall through to the lenient form.
    }
  }
  return value.replace(/"/g, "");
}

/**
 * A frontmatter `[tag, ...]` list. Export writes a JSON array; hand-written
 * files may use bare or quoted items. Empty items are dropped, so `[]` reads
 * as no tags (it used to import as a single empty tag).
 */
function parseFrontmatterTags(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) {
      return parsed
        .filter((t): t is string => typeof t === "string")
        .filter((t) => t.length > 0);
    }
  } catch {
    // Not JSON: fall back to the comma-separated form.
  }
  const match = value.match(/\[(.*)\]/);
  if (!match) return [];
  return match[1]!
    .split(",")
    .map((t) => t.trim().replace(/"/g, ""))
    .filter((t) => t.length > 0);
}

export class MemOS {
  // -----------------------------------------------------------------------
  // Preset factories
  // -----------------------------------------------------------------------

  /**
   * Conversational-agent preset: a chat buddy with a bounded store,
   * the relevance gate on (trim the noise tail, abstain when the store
   * has nothing to say) and MMR on so one topic can't monopolize the
   * recall window.
   *
   * ```ts
   * const memos = MemOS.chatbot({ dbPath: "./bot.db" });
   * await memos.init();
   * ```
   */
  static chatbot(overrides: MemOSConfig = {}): MemOS {
    return new MemOS(withPreset("chatbot", overrides));
  }

  /**
   * Coding-agent preset: a bigger store (codebases generate a lot of
   * memory), a stricter relevance floor and MMR biased toward
   * relevance (0.6) — code recall punishes paraphrases harder than it
   * rewards variety.
   */
  static codingAgent(overrides: MemOSConfig = {}): MemOS {
    return new MemOS(withPreset("codingAgent", overrides));
  }

  /**
   * Research-agent preset: bulk ingestion (wide embedding queue), the
   * lightest relevance trim and the most novelty-biased MMR (0.7) —
   * research answers span many distinct sources, so paraphrase
   * crowding is the failure mode to avoid.
   */
  static researchBot(overrides: MemOSConfig = {}): MemOS {
    return new MemOS(withPreset("researchBot", overrides));
  }

  /** Construct with an explicit preset name: `new MemOS({ preset: "chatbot" })`. */

  private graph: GraphEngine;
  private storage: StorageAdapter;
  /** In-memory snapshots for time-travel (experimental). */
  private snapshots: NodeSnapshot[] = [];
  private config: Required<
    Omit<
      MemOSConfig,
      | "storage"
      | "enrichMemory"
      | "entityAliases"
      | "summarizeClusterLlm"
      | "cipherKey"
      | "preset"
    >
  > & {
    storage?: StorageAdapter;
    entityAliases?: MemOSConfig["entityAliases"];
    enrichMemory?: MemOSConfig["enrichMemory"];
    summarizeClusterLlm?: MemOSConfig["summarizeClusterLlm"];
    cipherKey: string;
    preset?: MemOSPresetName;
  };
  private experimental: ExperimentalConfig;
  private embeddingProvider: EmbeddingProvider | null = null;
  private embeddingProbed = false;
  /**
   * In-process LRU cache of query embedding vectors, keyed by
   * `${provider.id}:${provider.model}:${query}`.
   *
   * Round 4 (perf): the semantic leg embeds the query on every search,
   * and `multiStreamSearch` fans out to three pool streams — previously
   * three identical ONNX inferences per search. Embedding is a pure
   * function of (provider, model, query), so caching the vector is
   * provably recall-neutral: a cache hit returns the byte-identical
   * vector the provider would have produced. Bounded (LRU eviction) so
   * long-lived processes cannot grow it without limit.
   */
  private queryEmbeddingCache = new Map<string, number[]>();
  /**
   * Bound on `queryEmbeddingCache` entries. Configurable because the cost
   * asymmetry is large: one extra embedding is a network/ONNX call
   * (tens of ms), one extra cache entry is ~3 KB (768-d) — so a sweep
   * over a few hundred distinct questions wants a bound comfortably above
   * its query count, while a long-lived agent wants a small one.
   */
  private queryEmbeddingCacheMax = 256;
  private static readonly QUERY_EMBEDDING_CACHE_MAX = 256;
  /**
   * Tier-2 semantic screen for the provenance-trust write gate (intent
   * level, fastembed embeddings — no LLM). Lazily constructed: the
   * anchor embeddings are computed on first use and cached for the
   * process lifetime.
   */
  private semanticScreen: SemanticScreen | null = null;
  private listeners: Map<MemOSEvent, MemOSEventListener[]> = new Map();
  private initialised = false;
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  private indexTimer: ReturnType<typeof setInterval> | null = null;
  private indexPass: Promise<void> | null = null;
  private indexRuns = 0;
  private indexErrors = 0;
  /** Background embedding queue. Null when no provider is configured. */
  private embeddingQueue: EmbeddingQueue | null = null;
  /**
   * Per-node embedding status cache. Populated as the queue emits status
   * callbacks and as nodes are reaped into the persisted embedding.
   */
  private nodeEmbeddingStatus: Map<string, EmbeddingNodeStatusInfo> = new Map();
  /**
   * LRU cache for recent search results. Prevents re-running hybrid
   * search (which embeds the query + scans the embedding table) when
   * the same query is issued repeatedly within a short window.
   * Key: `${query}::${namespace}::${limit}`. Value: { results, expiry }.
   */
  private searchCache: Map<
    string,
    { results: ScoredMemory[]; expiry: number }
  > = new Map();
  private searchCacheMaxEntries = 128;
  private searchCacheTtlMs = 5_000;
  /**
   * Packs kept for post-answer auditing, keyed by deterministic pack id.
   * Bounded (oldest evicted) and content-only: no embeddings, no queries,
   * so auditing costs zero retrieval and does not touch the search cache.
   */
  private packAuditCache = new Map<
    string,
    Array<{ id: string; content: string }>
  >();
  private packAuditCacheMaxEntries = 32;
  /**
   * Outcome-conditioned recall state, loaded once at `init()` and updated
   * by `recordRecallFeedback()`. Kept in memory so the ranking modulator
   * stays synchronous and a query never issues a feedback-table read.
   *
   * `recallBatches` is the source of truth for uplift and health metrics;
   * `recallStats` is its per-memory aggregate index. Adapters without
   * persistence keep these in process memory only.
   */
  private recallBatches: Map<string, RecallBatchOutcome> = new Map();
  private recallStats: Map<string, RecallFeedbackStat> = new Map();
  /**
   * Session windows for neighbour expansion, keyed by namespace +
   * session key/value + historical flag. Neighbour expansion used to run
   * one metadata query per seed on EVERY search; on a read-heavy workload
   * (agents recall constantly and write rarely) that was the largest
   * avoidable slice of search latency. Any write clears it, so a cached
   * window can never be stale.
   */
  private sessionSiblingCache = new Map<string, MemoryNode[]>();
  private sessionSiblingCacheMaxEntries = 64;
  /**
   * Per-namespace subject index cache for second-hop entity-bridge
   * retrieval (`src/multi-hop.ts`). Built lazily on first multi-hop
   * search in a namespace and cleared on any mutation in
   * `invalidateSearchCache()`.
   */
  private subjectIndexCache = new Map<string, NamespaceSubjectIndex>();
  /**
   * LRU cache for `profile()` results. A profile is a maintained,
   * query-independent slice of the store, so recomputing it on every
   * system-prompt build is exactly the cost the one-call API exists to
   * avoid. Key: scope + sizes + recency window + optional bias query.
   * Cleared on every mutation (see `invalidateSearchCache`).
   */
  private profileCache: Map<
    string,
    { profile: MemoryProfile; expiry: number }
  > = new Map();
  private profileCacheMaxEntries = 32;
  private profileCacheTtlMs = 30_000;
  /** One-call profile defaults from config (`MemOSConfig.profile`). */
  private profileConfig: ProfileConfig;
  /**
   * Vision (image memory) runtime state. All three fields stay inert
   * until `vision.enabled` is set, so a bare `new MemOS()` pays nothing
   * and behaves exactly as it did before image memory existed.
   *
   * - `blobRoot` is derived once from the db path so every image write
   *   resolves the same directory.
   * - `clipProvider` is the Track B encoder (explicit from config, or
   *   the lazily-loaded default). Null when Track B is off.
   * - `clipQueryCache` memoizes CLIP query encodings; it is deliberately
   *   separate from `queryEmbeddingCache` so a CLIP vector can never be
   *   served to a text-semantic query.
   */
  private imageBlobRoot: string | null = null;
  private clipProvider: EmbedImageProvider | null = null;
  private clipQueryCache: ClipQueryCache | null = null;
  /** In-flight image embeds, drained by `flushEmbeddings`. */
  private pendingImageEmbeds = new Set<Promise<void>>();
  /**
   * Idempotency guard for the ranking-modulation chain (effective
   * importance + triple boost + Ebbinghaus reinforcement).
   *
   * `applyRankingModulators` is additive, so running it twice would
   * double-count. It now lives inside `hybridSearch` (so `contextPack`,
   * `multiStreamSearch`, and the store-time evidence pass rank like
   * `search`), while `postSortResults` — the historical owner — is still
   * reached by `search()` on both the hybrid and the keyword-only path.
   * `postSortResults` therefore skips the chain when it recognizes the
   * very objects `applyRankingModulators` produced: `hybridSearch` hands
   * back that same array, so `results[0]` is still the marked entry.
   */
  private readonly rankingModulated = new WeakSet<ScoredMemory>(); // 5 seconds
  /** Warn only once when the rerank endpoint fails (graceful degradation). */
  private rerankFailureWarned = false;
  /** Precomputed default trace state from `config.retrieval.trace.enabled`. */
  private readonly traceConfigEnabled: boolean;
  /** Most recent trace ID written by a traced search on this instance. */
  private lastTraceId: string | null = null;
  /**
   * Last timestamp handed out by `store()`. Fast successive stores can land
   * in the same millisecond, which would make createdAt ties ambiguous for
   * temporal ordering, version timelines, and recency tie-breaks — so
   * store timestamps are kept strictly monotonic per instance.
   */
  private lastStoreTime = 0;
  /**
   * Node ids written by `store()` whose embeddings have not been scanned
   * for contradiction candidates yet. The write-time scan runs when the
   * embedding is persisted (see `onEmbeddingPersisted`) — the gate keeps
   * the scan off the startup backfill path and off re-embeddings from
   * `update()`, so detection stays a bounded per-write cost.
   */
  private contradictionScanPending = new Set<string>();

  /**
   * Append one entry to the tamper-evident mutation log (see
   * `src/tamper-log.ts`). Fail-open: logging never blocks the mutation
   * — a logging failure is swallowed so the write path always wins.
   */
  private async logMutation(op: TamperOp, node: MemoryNode): Promise<void> {
    const entry = await appendTamperEntry(this.storage, op, node);
    // Time-travel: capture a snapshot of the full node state. In-memory and
    // bounded - an unbounded array of every node version is a leak, not a
    // feature. The seq comes straight from the just-appended entry; reading
    // the whole tamper log here made every write O(log size).
    const seq =
      entry?.seq ?? this.snapshots[this.snapshots.length - 1]?.seq ?? 0;
    if (this.snapshots.length >= MAX_IN_MEMORY_SNAPSHOTS) {
      this.snapshots.shift();
    }
    this.snapshots.push({
      seq,
      ts: Date.now(),
      op,
      node: { ...node },
    });
  }

  /**
   * `storage.updateNode` plus tamper-log bookkeeping. Use for every
   * node mutation that goes through `updateNode` so the log stays
   * complete — a mutation invisible to the log is indistinguishable
   * from tampering at verify time.
   */
  private async updateNodeLogged(
    id: string,
    input: UpdateMemoryInput,
  ): Promise<MemoryNode | null> {
    const updated = await this.storage.updateNode(id, input);
    if (updated) await this.logMutation("update", updated);
    return updated;
  }

  /**
   * Lifetime token-savings telemetry for context packs (in-process —
   * resets when the MemOS instance is recreated). `packTokens` counts
   * what was actually injected; `naiveBaselineTokens` counts what
   * dumping the same candidates as raw JSON nodes would have cost.
   */
  private usage: {
    packsBuilt: number;
    packItems: number;
    packTokens: number;
    naiveBaselineTokens: number;
    byFormat: Record<string, number>;
  } = {
    packsBuilt: 0,
    packItems: 0,
    packTokens: 0,
    naiveBaselineTokens: 0,
    byFormat: {},
  };

  /**
   * Create a new MemOS instance.
   *
   * @param config — Configuration options. All fields are optional.
   */
  constructor(config: MemOSConfig = {}) {
    // A `preset` name applies its bundle FIRST, then the caller's
    // explicit fields override it (same merge as the static factories).
    const resolved = config.preset ? withPreset(config.preset, config) : config;
    const { preset: _preset, ...rest } = resolved;
    this.config = {
      dbPath: rest.dbPath ?? defaultDbPath(),
      wal: rest.wal ?? true,
      maxMemories: rest.maxMemories ?? 0,
      autoLinkThreshold: rest.autoLinkThreshold ?? 0.3,
      storage: rest.storage,
      sweepInterval: rest.sweepInterval ?? 60,
      indexMaintenanceInterval: rest.indexMaintenanceInterval ?? 0,
      experimental: rest.experimental ?? {},
      // Effective-importance tuning (recency decay + access reinforcement).
      // Defaults live in `DEFAULT_IMPORTANCE_CONFIG` (src/importance.ts).
      importance: rest.importance ?? {},
      // Half-life for the optional hybrid-search recency boost
      // (only consulted when `experimental.recencyBoost` is enabled).
      recencyHalfLifeDays: rest.recencyHalfLifeDays ?? 14,
      embeddings: rest.embeddings ?? {},
      embeddingQueue: rest.embeddingQueue ?? {},
      fusion: rest.fusion ?? {},
      // Relevance-gate tuning (abstention + tail trimming). Off unless
      // `relevanceGate.enabled` — see `RelevanceGateConfig`.
      retrieval: rest.retrieval ?? {},
      // One-call `profile()` defaults. Empty object = documented
      // defaults (25 static / 10 dynamic / 7-day window / 30s cache).
      profile: rest.profile ?? {},
      // Review queue for inferred writes (opt-in per write).
      review: rest.review ?? {},
      preset: _preset,
      entityAliases: rest.entityAliases,
      enrichMemory: rest.enrichMemory,
      summarizeClusterLlm: rest.summarizeClusterLlm,
      // Encryption at rest: explicit config wins, MEMOS_KEY env is the
      // ops-friendly fallback. Empty string disables.
      cipherKey: rest.cipherKey ?? process.env.MEMOS_KEY ?? "",
      storageOptions: rest.storageOptions ?? {},
      // Vision (image memory). Disabled by default: a bare `new MemOS()`
      // changes nothing — the new vector table is empty and no new API
      // surface is wired until this is set.
      vision: rest.vision ?? { enabled: false },
    };

    this.experimental = this.config.experimental;
    this.profileConfig = this.config.profile ?? {};
    this.traceConfigEnabled = Boolean(this.config.retrieval?.trace?.enabled);
    // Embeddings are ON by default: a plain `new MemOS()` gets real local
    // semantic search via fastembed (which degrades loudly to a local hash
    // when the optional transformers dep isn't installed). The deprecated
    // `experimental.semanticSearch` flag is now a no-op — it only ever
    // meant "opt in", which is the default. Pass
    // `embeddings: { enabled: false }` to go back to keyword-only search.
    const embeddingsEnabled = this.config.embeddings.enabled ?? true;
    this.embeddingProvider = embeddingsEnabled
      ? createEmbeddingProvider(this.config.embeddings)
      : null;

    this.graph = new GraphEngine();
    this.storage =
      this.config.storage ??
      new SQLiteStorage(this.config.dbPath, this.config.wal, {
        vectorCacheEntries:
          this.config.storageOptions?.vectorCacheEntries ?? 25_000,
        // Semantic-scan strategy ("exact" default — prefilter bounds the
        // scan on large corpora at the cost of approximate recall).
        ...(this.config.storageOptions?.semanticScan
          ? { semanticScan: this.config.storageOptions.semanticScan }
          : {}),
        // Only forward the key when set — otherwise the default plaintext
        // driver is used and the optional cipher dependency is never loaded.
        ...(this.config.cipherKey ? { cipherKey: this.config.cipherKey } : {}),
      });
  }

  /**
   * Initialise the storage backend and hydrate the in-memory graph.
   * Must be called before any other method.
   */
  async init(): Promise<void> {
    if (this.initialised) return;

    try {
      await this.storage.init();
    } catch (err) {
      throw asMemOSError(err, "MEMOS_DB_OPEN", {
        dbPath: this.config.dbPath,
        storage: this.storage.constructor?.name ?? "custom",
      });
    }

    // Hydrate graph from storage
    const snapshot = await this.storage.getGraph();
    for (const node of snapshot.nodes) {
      this.graph.addNode(node);
    }
    for (const edge of snapshot.edges) {
      this.graph.addEdge({
        sourceId: edge.sourceId,
        targetId: edge.targetId,
        relation: edge.relation,
        weight: edge.weight,
        metadata: edge.metadata,
        // Bitemporal event-time validity — preserved so the in-memory
        // mirror answers as-of reads the same way storage does.
        validFrom: edge.validFrom ?? null,
        validTo: edge.validTo ?? null,
      });
    }

    // Start TTL sweep
    this.startSweep();
    this.startIndexMaintenance();

    // Hydrate outcome-conditioned recall state once. Feedback volume is
    // explicit and small; keeping it in memory lets ranking stay sync.
    if (this.storage.getRecallBatches) {
      try {
        const batches = await this.storage.getRecallBatches();
        this.recallBatches.clear();
        this.recallStats.clear();
        for (const batch of batches) {
          this.recallBatches.set(batch.id, batch);
          for (const memoryId of batch.memoryIds) {
            const stat =
              this.recallStats.get(memoryId) ?? emptyRecallStat(memoryId);
            this.recallStats.set(
              memoryId,
              addOutcomeToStat(stat, batch.outcome, batch.weight, batch.ts),
            );
          }
        }
      } catch {
        // A feedback-table failure must never prevent the store from
        // opening; ranking simply behaves as if no feedback exists.
        this.recallBatches.clear();
        this.recallStats.clear();
      }
    }

    if (this.config.embeddingQueue?.queryCacheEntries !== undefined) {
      this.queryEmbeddingCacheMax = Math.max(
        1,
        this.config.embeddingQueue.queryCacheEntries,
      );
    }

    if (this.embeddingProvider && this.storage.saveEmbedding) {
      // Spin up the background queue, then schedule the backfill.
      this.embeddingQueue = new EmbeddingQueue({
        provider: this.embeddingProvider,
        concurrency: this.config.embeddingQueue.concurrency ?? 2,
        batchSize: this.config.embeddingQueue.batchSize ?? 1,
        maxQueueSize: this.config.embeddingQueue.maxQueueSize ?? 10_000,
        maxRetries: this.config.embeddingQueue.maxRetries ?? 3,
        retryBackoffMs: this.config.embeddingQueue.retryBackoffMs ?? 250,
        batchLingerMs: this.config.embeddingQueue.batchLingerMs,
        onPersist: async (nodeId, vector, model) => {
          await this.onEmbeddingPersisted(nodeId, vector, model);
        },
        onStatusChange: (nodeId, status, error) => {
          // Map internal queue states onto the public node-level states.
          // "complete" (job done) -> "ready" (vector persisted).
          // "retrying" is purely an internal queue event; we don't surface
          // it as a node status but we do emit "embedding:retry".
          const nodeStatus: EmbeddingNodeStatus =
            status === "complete"
              ? "ready"
              : status === "retrying"
                ? "running"
                : status;
          this.recordEmbeddingStatus(nodeId, nodeStatus, error);
          if (status === "retrying") {
            this.emit("embedding:retry", { nodeId, error });
          }
        },
      });
      await this.backfillEmbeddings();
    }

    this.initialised = true;
  }

  // -----------------------------------------------------------------------
  // Core API
  // -----------------------------------------------------------------------

  /**
   * Store a new memory.
   *
   * Automatically generates a summary (if not provided) and attempts
   * to link the new node to existing nodes based on text similarity.
   *
   * @param content — Text content to remember.
   * @param opts    — Optional metadata, type, summary, importance, ttl, tags.
   * @returns The created node and any auto-created edges.
   */
  async store(
    content: string,
    opts: Omit<CreateMemoryInput, "content"> = {},
  ): Promise<{ node: MemoryNode; links: MemoryEdge[] }> {
    return this.storeInner(content, opts, false);
  }

  /**
   * Friendly alias for {@link store}: "remember this". Identical
   * semantics, identical return value — exists so quickstarts read
   * like English.
   *
   * ```ts
   * await memos.remember("User prefers dark mode", { type: "preference" });
   * ```
   */
  async remember(
    content: string,
    opts: Omit<CreateMemoryInput, "content"> = {},
  ): Promise<{ node: MemoryNode; links: MemoryEdge[] }> {
    return this.store(content, opts);
  }

  /**
   * Import a record with its original identity (ID and timestamps).
   *
   * Used by encrypted sync restore (`src/sync.ts`). Unlike `store()`,
   * this bypasses the write pipeline — no retain filter, no quarantine
   * screen, no event-update resolution, no auto-linking — because the
   * record already went through all of that on the exporting machine.
   * The node is still queued for (re-)embedding under the local
   * provider and registered for the contradiction scan.
   */
  async importRecord(record: {
    id: string;
    content: string;
    summary?: string;
    type: MemoryType;
    tags?: string[];
    importance?: number;
    createdAt: number;
    updatedAt: number;
    namespace?: string;
    metadata?: Record<string, unknown>;
    source?: MemorySource;
    provenance?: ProvenanceTier;
    pool?: MemoryPool;
    expiresAt?: number | null;
    validFrom?: number | null;
    validTo?: number | null;
    harness?: string;
    /** See {@link CreateMemoryInput.contradictionScan}. */
    contradictionScan?: boolean;
  }): Promise<MemoryNode> {
    this.assertInit();
    const source: MemorySource = record.source ?? "external_data";
    const node: MemoryNode = {
      id: record.id,
      content: record.content,
      summary: record.summary ?? extractiveSummary(record.content),
      type: record.type,
      metadata: record.metadata ?? {},
      importance: record.importance ?? 0.5,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      accessCount: 0,
      lastAccessed: Date.now(),
      tags: record.tags ?? [],
      expiresAt: record.expiresAt ?? null,
      namespace: record.namespace ?? "default",
      validFrom: record.validFrom ?? null,
      validTo: record.validTo ?? null,
      source,
      pool: record.pool ?? "event",
      trustScore: DEFAULT_TRUST_SCORES[source],
      provenance: record.provenance ?? resolveProvenance({ source }),
      quarantined: false,
      quarantinedAt: null,
      quarantineReason: null,
      harness: record.harness ?? "unknown",
      confidence: INITIAL_CONFIDENCE,
      evidenceCount: 0,
    };

    stampFidelityCache(node);

    await this.storage.saveNode(node);
    await this.logMutation("import", node);
    this.graph.addNode(node);
    this.scheduleEmbedding(node);
    this.invalidateSearchCache();
    if (record.contradictionScan !== false) {
      this.contradictionScanPending.add(node.id);
    }
    this.emit("node:created", node);
    return node;
  }

  /**
   * Inner write path. `skipEventUpdate` is true only for the event-update
   * machinery below (prevents the replacement write from re-triggering
   * update detection on its own text — infinite recursion otherwise).
   */
  private async storeInner(
    content: string,
    opts: Omit<CreateMemoryInput, "content">,
    skipEventUpdate: boolean,
  ): Promise<{ node: MemoryNode; links: MemoryEdge[] }> {
    this.assertInit();

    // Strictly monotonic per instance: two stores in the same millisecond
    // would otherwise be indistinguishable in every time-ordered view.
    // `opts.now` (test hook) overrides the wall clock — it is also the
    // reference time for deterministic temporal parsing below.
    let now = opts.now ?? Date.now();
    if (now <= this.lastStoreTime) now = this.lastStoreTime + 1;
    this.lastStoreTime = now;
    // Namespaces are always on now (promoted from experimental). Explicit
    // namespace wins; `scope` composes into one (fixed order user → agent
    // → run); plain writes land in "default".
    const namespace = opts.scope
      ? composeScope(opts.scope)
      : (opts.namespace ?? "default");

    // Write-side salience triage (no LLM, no embeddings): when
    // `filterRetain` is set, low-signal content is skipped before the
    // write so long-term memory isn't flooded with noise that would
    // later bloat context-packs. Runs after namespace resolution so the
    // near-duplicate check compares against recent same-scope memories.
    // Callers can detect a skipped write by catching
    // `MemorySkippedError`. Fail-open: when the novelty lookup itself
    // fails, the triage still runs without duplicate detection — when
    // in doubt, keep the memory.
    if (opts.filterRetain) {
      let existingContent: string[] | undefined;
      try {
        const recent = await this.storage.queryNodes({
          namespace,
          limit: 20,
          sortBy: "createdAt",
          sortOrder: "desc",
        });
        existingContent = recent.map((r) => r.node.content);
      } catch {
        existingContent = undefined;
      }
      const decision = decideRetain({ content, existingContent });
      if (!decision.retain) {
        throw new MemorySkippedError(decision.reason, decision.score);
      }
    }

    // Deterministic temporal event updates ("never mind that meeting got
    // moved 3 days later", "the meeting is cancelled"): resolve BEFORE
    // the normal write. When an update/cancel resolves to an open event,
    // the replacement is written and the old version superseded via the
    // bitemporal mechanism; the resolved write is returned directly.
    // Fail-safe: unresolvable updates fall through to a normal write.
    // Skipped when the caller manages the event lifecycle directly
    // (`opts.metadata.event` preset, e.g. `memos remind`) or on the
    // replacement write itself (`skipEventUpdate`).
    if (
      !skipEventUpdate &&
      opts.eventUpdate !== false &&
      opts.metadata?.event === undefined
    ) {
      const handled = await this.applyEventUpdate(
        content,
        new Date(now),
        namespace,
        opts,
      );
      if (handled) return handled;
    }
    const source: MemorySource = opts.source ?? "user_input";
    const type = opts.type ?? "fact";
    const tags = opts.tags ?? [];

    // Provenance tier for this write: an explicit `provenance` option
    // wins; otherwise the source-derived default applies (`user_input`
    // → `user`, `external_data` → `imported`, …). `user-verified` is
    // never assigned automatically — see `resolveProvenance`.
    const provenance = resolveProvenance({
      provenance: opts.provenance,
      source,
    });

    // Write-gate quarantine: the local-heuristic classifier
    // (`screenWrite` — pure regex scoring, no LLM on the hot path) runs
    // on every write unless `quarantineScreen: false` opts out. The
    // write's provenance tier is passed through so tier-aware rules
    // (dormant instructions, trigger phrases, strict exfiltration on
    // `tool-output`/`imported`) actually activate on real writes.
    // Flagged content is still stored (add-only is preserved) but marked
    // quarantined, which excludes it from recall by default until a
    // human reviews it via `memos quarantine list|release`.
    let quarantined = false;
    let quarantinedAt: number | null = null;
    let quarantineReason: string | null = null;
    // Write-time attack-shape similarity, stamped into metadata when the
    // tier-2 semantic screen runs (feeds retrieval-time anomaly scoring).
    let semanticAttackSim: number | null = null;
    if (opts.quarantineScreen !== false) {
      const verdict = screenWrite(content, { tier: provenance });
      if (verdict.flagged) {
        quarantined = true;
        quarantinedAt = now;
        quarantineReason = verdict.reason;
      } else {
        // Tier-2 semantic screen (async, embedding-based): runs only for
        // gray-zone writes (tier-1 score in [1.0, 2.0)) and low-trust
        // tiers — ordinary writes never pay the embedding cost. Like
        // tier 1 it quarantines, never hard-blocks: flagged content is
        // still stored, just excluded from recall pending review.
        const sem = await this.maybeSemanticScreen(
          content,
          verdict,
          provenance,
        );
        if (sem) {
          semanticAttackSim = Math.round(sem.sim * 1000) / 1000;
          if (sem.escalate) {
            quarantined = true;
            quarantinedAt = now;
            quarantineReason = `semantic:intent-match (sim=${semanticAttackSim})`;
          }
        }
      }
    }

    // Write-time entity capture for fused retrieval scoring: entities are
    // extracted once here and stored in metadata, so the query-time overlap
    // check (see `fuseResults`) is a set intersection instead of a rescan.
    // Caller-supplied `metadata.entities` always wins.
    const metadata: Record<string, unknown> = { ...(opts.metadata ?? {}) };
    // Stamp the write-time attack-shape similarity when the semantic tier
    // ran: retrieval-time anomaly scoring reads it back, so retrieval
    // pays no embedding cost for stored memories. Caller-supplied values
    // win, matching the `entities` convention below.
    if (
      semanticAttackSim !== null &&
      typeof metadata[SEMANTIC_ATTACK_SIM_METADATA_KEY] !== "number"
    ) {
      metadata[SEMANTIC_ATTACK_SIM_METADATA_KEY] = semanticAttackSim;
    }
    if (!Array.isArray(metadata.entities)) {
      const entities = extractQueryEntities(content);
      if (entities.length > 0) {
        metadata.entities = canonicalizeEntities(
          entities,
          this.config.entityAliases,
        );
      }
    }
    // Experimental: write-time triple extraction (Memori-style structuring).
    // Opt-in via `experimental.tripleExtraction`. Stores semantic triples
    // in metadata for triple-aware retrieval boosting.
    if (
      this.config.experimental?.tripleExtraction &&
      !Array.isArray(metadata.triples)
    ) {
      const triples = extractTriples(content);
      if (triples.length > 0) {
        metadata.triples = triples;
      }
    }

    // Deterministic temporal event extraction: an event noun co-occurring
    // with a temporal expression becomes structured `metadata.event`
    // (feeds `listReminders` / `memos_reminders`). Additive — plain
    // memories are untouched. An explicit `opts.metadata.event` always
    // wins (e.g. `memos remind`, or the update machinery's replacement
    // write). Year-less dates and recurring references are stored with
    // `status: "recurring"` and never produce reminders.
    if (metadata.event === undefined) {
      const detected = detectEvent(content, new Date(now));
      if (detected) metadata.event = detected;
    }

    // Contextual enrichment (contextual retrieval): an explicit
    // `opts.context` wins; otherwise consult the optional `enrichMemory`
    // config hook. Fail-soft — an enricher error must never block a write.
    let context: string | null | undefined = opts.context;
    if (context === undefined && this.config.enrichMemory) {
      try {
        context = await this.config.enrichMemory({
          content,
          type,
          tags,
          source,
          namespace,
        });
      } catch {
        context = undefined;
      }
    }
    if (context) metadata.context = context;

    // Review queue: inferred memories can be held out of recall until a
    // human approves them. Reuses the quarantine flag so every existing
    // recall path excludes the row; approval clears it.
    if (opts.review === true) {
      const autoApprove = (this.config.review.autoApproveTags ?? []).some(
        (tag) => tags.includes(tag),
      );
      metadata.reviewStatus = autoApprove ? "approved" : "pending";
      if (autoApprove) {
        metadata.reviewDecidedAt = now;
      } else if (!quarantined) {
        quarantined = true;
        quarantinedAt = now;
        quarantineReason = "review:pending";
      }
    }

    // Evidence state machine (opt-in via `evidenceLearning`, default
    // OFF — append-always remains the default write semantics, matching
    // the dedupe()/consolidate() contract where near-duplicates are
    // merged EXPLICITLY in a background pass rather than at write time).
    // When enabled:
    //   - confirmed  → reinforce that memory (confidence ↑, evidenceCount
    //     ↑) and return it — no duplicate node is written, which keeps
    //     the store small and context packs lean;
    //   - contradicted → mark the old memory historical (validTo = now)
    //     and fall through to write the new version;
    //   - partial_conflict / unrelated → fall through (new node).
    // Matching uses the same embedding space as retrieval when available,
    // falling back to bag-of-words similarity otherwise.
    let supersededNodeId: string | null = null;
    if (opts.evidenceLearning === true) {
      const evidence = await this.applyStoreEvidence(
        content,
        namespace,
        source,
      );
      if (evidence.action === "reinforced") {
        return { node: evidence.node, links: [] };
      }
      // "superseded": the old version was marked historical by
      // applyStoreEvidence — continue below to persist the replacement.
      // "new": fall through and write the node.
      if (evidence.action === "superseded") {
        supersededNodeId = evidence.nodeId;
      }
    }

    const node: MemoryNode = {
      id: opts.id ?? generateId(),
      content,
      summary: opts.summary ?? extractiveSummary(content),
      type,
      metadata,
      importance: opts.importance ?? 0.5,
      createdAt:
        typeof opts.createdAt === "number" &&
        Number.isFinite(opts.createdAt) &&
        opts.createdAt > 0
          ? Math.min(opts.createdAt, now)
          : now,
      updatedAt: now,
      accessCount: 0,
      lastAccessed: now,
      tags,
      expiresAt: opts.ttl ? Math.floor(now / 1000) + opts.ttl : null,
      namespace,
      validFrom: opts.validFrom ?? null,
      validTo: opts.validTo ?? null,
      source,
      pool: opts.pool ?? "event",
      trustScore: opts.trustScore ?? DEFAULT_TRUST_SCORES[source],
      // Provenance-trust layer: write-time tier + write-gate quarantine
      // state (see the gate above).
      provenance,
      quarantined,
      quarantinedAt,
      quarantineReason,
      // Harness attribution ("one memory, every harness"): stamp which
      // agent harness authored this memory. An explicit `opts.harness`
      // wins; otherwise detect from the environment. Updates never
      // re-stamp — each version keeps its own author's tag, so a
      // cross-harness supersession shows A on the old version and B on
      // the replacement.
      harness: opts.harness ?? detectHarness(),
      // Initialize confidence state machine values
      confidence: opts.confidence ?? INITIAL_CONFIDENCE,
      evidenceCount: opts.evidenceCount ?? 0,
    };

    // Fidelity-level compaction: generate L1 (typed facts) and L2
    // (extractive summary) at write time into the reserved
    // `metadata.fidelity` slot. L0 derives free from tags/entities; L3 is
    // the content column. Deterministic, zero LLM.
    stampFidelityCache(node);

    await this.storage.saveNode(node);
    await this.logMutation("store", node);
    this.graph.addNode(node);
    this.scheduleEmbedding(node);
    this.invalidateSearchCache();

    // Register the node for the write-time contradiction scan: once its
    // embedding is persisted, `onEmbeddingPersisted` runs the bounded
    // neighbor scan and records candidate pairs (see
    // `detectContradictionsForNode`). Fail-soft - detection never blocks
    // the write path. Bulk writers opt out (`contradictionScan: false`)
    // because the scan is a full vector scan per write.
    if (opts.contradictionScan !== false) {
      this.contradictionScanPending.add(node.id);
    }

    // Provenance for the evidence state machine: when the contradicted
    // outcome already superseded an old version above, record the pair
    // in the contradictions table (status `resolved`). This feeds the
    // existing `applyEvidence` wiring into the new persistence — the
    // read-time resolver uses the same pairs.
    if (supersededNodeId && this.storage.addContradiction) {
      try {
        await this.storage.addContradiction(
          supersededNodeId,
          node.id,
          "resolved",
        );
      } catch {
        // Best-effort provenance — never fails the store.
      }
    }

    // Auto-link — batch save edges for performance
    const links: MemoryEdge[] = [];
    if (this.config.autoLinkThreshold > 0) {
      const autoEdges = this.graph.autoLink(
        node,
        this.config.autoLinkThreshold,
      );
      if (autoEdges.length > 0) {
        // Use batch save when available; fall back to individual saves.
        if (this.storage.saveEdgesBatch) {
          await this.storage.saveEdgesBatch(autoEdges);
        } else {
          for (const edge of autoEdges) {
            await this.storage.saveEdge(edge);
          }
        }
        links.push(...autoEdges);
        this.emit("link:auto", { node, edges: links });
      }
    }

    this.emit("node:created", node);

    // Eviction
    if (this.config.maxMemories > 0) {
      await this.evict();
    }

    return { node, links };
  }

  /**
   * Resolve a natural-language event update/cancel against the store.
   *
   * Cross-harness rule: the target is resolved from the CURRENT rows in
   * the shared DB file (same deterministic rules in every harness), so
   * model B can update an event stored by model A with no shared
   * conversation state.
   *
   * Deterministic tiebreaks:
   * - kind named ("that meeting") → newest open event whose kind matches
   *   `metadata.event.kind`, or whose label contains the kind;
   *   createdAt desc, id asc.
   * - kind unnamed ("it got moved") → the single open event if exactly
   *   one exists; zero or ambiguous → null (fail safe, never guess).
   *
   * @returns The resolved replacement write, or null when nothing
   *   resolves (the caller falls through to a normal write).
   */
  private async applyEventUpdate(
    content: string,
    now: Date,
    namespace: string,
    opts: Omit<CreateMemoryInput, "content">,
  ): Promise<{ node: MemoryNode; links: MemoryEdge[] } | null> {
    const update: EventUpdate | null = detectEventUpdate(content, now);
    if (!update) return null;
    const target = await this.resolveOpenEventTarget(update.kind, namespace);
    if (!target) return null;
    const oldEvent = target.metadata.event as EventMetadata;
    const oldAt = new Date(oldEvent.at);
    if (Number.isNaN(oldAt.getTime())) return null;

    const eventBase = {
      kind: oldEvent.kind,
      label: oldEvent.label,
      grain: oldEvent.grain,
    };

    if (update.intent === "cancel") {
      // Cancellation: supersede the old version and record a cancelled
      // event node carrying the same label/at (audit trail, add-only).
      const cancelled: EventMetadata = {
        ...eventBase,
        at: oldEvent.at,
        status: "cancelled",
        reminder_at: oldEvent.reminder_at,
      };
      const created = await this.storeInner(
        content,
        {
          ...opts,
          now: now.getTime(),
          metadata: { ...(opts.metadata ?? {}), event: cancelled },
        },
        true,
      );
      await this.supersede(target.id, created.node.id);
      return created;
    }

    // Update: "moved 3 days later" anchors the duration to the EVENT's
    // datetime (not now); "moved to Friday" parses absolute-ish vs now.
    let newAt: Date;
    let grain = oldEvent.grain;
    if (update.duration) {
      newAt = addDuration(oldAt, update.duration);
    } else if (update.newTime) {
      newAt = new Date(update.newTime.at);
      grain = update.newTime.grain;
    } else {
      return null; // Unreachable: detectEventUpdate guarantees one.
    }
    const at = newAt.toISOString();
    const rescheduled: EventMetadata = {
      ...eventBase,
      at,
      grain,
      status: "scheduled",
      reminder_at: at,
    };
    const created = await this.storeInner(
      content,
      {
        ...opts,
        now: now.getTime(),
        metadata: { ...(opts.metadata ?? {}), event: rescheduled },
      },
      true,
    );
    await this.supersede(target.id, created.node.id);
    return created;
  }

  /**
   * Find the currently-open scheduled event an update/cancel refers to.
   * See `applyEventUpdate` for the deterministic tiebreak rules.
   */
  private async resolveOpenEventTarget(
    kind: string | undefined,
    namespace: string,
  ): Promise<MemoryNode | null> {
    // Structured scan: default filters already exclude historical
    // (valid_to) and quarantined rows; the explicit validTo check below
    // keeps only strictly-current intervals.
    const rows = await this.storage.queryNodes({ namespace, limit: 10_000 });
    const open = rows
      .map((r) => r.node)
      .filter((n) => n.validTo === null && isScheduledEventNode(n))
      // Newest first; id asc as the final deterministic tiebreak.
      .sort(
        (a, b) =>
          b.createdAt - a.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      );
    if (kind !== undefined) {
      const k = kind.toLowerCase();
      return (
        open.find((n) => {
          const event = n.metadata.event as EventMetadata;
          return (
            event.kind === k ||
            (typeof event.label === "string" &&
              event.label.toLowerCase().includes(k))
          );
        }) ?? null
      );
    }
    // No kind named: only resolve when exactly one open event exists —
    // with several, guessing would be wrong; fail safe instead.
    return open.length === 1 ? (open[0] ?? null) : null;
  }

  /**
   * Retrieve a single memory by ID.
   *
   * @param id — Memory node ID.
   * @returns The node, or `null` if not found.
   */
  async retrieve(id: string): Promise<MemoryNode | null> {
    this.assertInit();
    return this.storage.getNode(id);
  }

  // -----------------------------------------------------------------------
  // Vision — image memories
  // -----------------------------------------------------------------------

  /**
   * Store an image as a durable memory.
   *
   * An image memory is an ORDINARY memory node plus two side artifacts:
   * a caption stored as the node's `content` (so every existing text
   * retrieval path finds it), and the image bytes in a content-addressed
   * blob store next to the database. The node shape does not change and
   * no new `MemoryType` member is introduced — `metadata.image` is the
   * discriminator, exactly like `metadata.context`.
   *
   * Because it routes through `storeInner`, the write goes through the
   * same pipeline as every text memory: retain triage, quarantine
   * screening, provenance resolution, auto-linking, contradiction scan,
   * tamper log. That is the difference between ~250 lines and ~800.
   *
   * Two embedding tracks, independent of each other:
   * - **Track A (always on):** the caption is embedded by the normal
   *   TEXT provider, so the image is found by keyword and text-semantic
   *   search on every install. Zero extra model downloads.
   * - **Track B (opt-in via `vision.clip.enabled`):** the image itself
   *   is encoded by CLIP into a separate vector space, so a query can
   *   match the PIXELS when its wording differs from the caption's.
   *   Degrades to Track A when the transformers package is missing —
   *   it never throws and never substitutes a text vector.
   *
   * @param input — A filesystem path, raw bytes, `{ data, mime }`
   *   (base64), `{ url }`, or a `data:` URL.
   * @param opts — Caption, kind, tags, and the usual store options.
   * @returns The created node, its image attachment, and the CLIP status.
   *
   * @example
   * ```ts
   * const { node, image } = await memos.addImageMemory("./diagram.png", {
   *   caption: "gateway → auth → orders → postgres, retry loop on orders",
   *   kind: "diagram",
   *   tags: ["arch"],
   * });
   * ```
   */
  async addImageMemory(
    input: ImageInput,
    opts: AddImageMemoryOptions = {},
  ): Promise<AddImageMemoryResult> {
    this.assertInit();
    if (!this.config.vision?.enabled) {
      throw new Error(
        "image memory is disabled — construct MemOS with vision: { enabled: true }",
      );
    }

    const normalized = await normalizeImageInput(input);
    const maxBytes = this.config.vision.maxImageBytes ?? 5 * 1024 * 1024;
    if (normalized.bytes.length > maxBytes) {
      throw new ImageRejectedError(
        `image is ${normalized.bytes.length} bytes, above the ${maxBytes}-byte limit`,
        "size",
      );
    }

    const root = this.resolveImageBlobRoot();
    const stored = writeImage(
      normalized.bytes,
      normalized.mime,
      root,
      maxBytes,
    );

    // Content-addressed dedupe: identical bytes already stored in this
    // namespace resolve to the existing node instead of creating a
    // second copy. A repeated image in a DIFFERENT namespace still gets
    // its own node — namespaces are an isolation boundary, not a
    // dedupe boundary.
    const namespace = opts.scope
      ? composeScope(opts.scope)
      : (opts.namespace ?? "default");
    const existing = await this.findImageNodeByDigest(stored.sha256, namespace);
    if (existing) {
      return {
        node: existing,
        image: this.imageAttachmentOf(existing) as ImageMemoryMeta,
        clipStatus: this.clipStatusOf(existing),
        deduped: true,
      };
    }

    const kind = opts.kind ?? kindFromMime(stored.mime);
    const caption =
      opts.caption ??
      `[image] ${kind} ${stored.width || "?"}x${stored.height || "?"}`;
    const imageMeta: ImageMemoryMeta = {
      ref: stored.ref,
      mime: stored.mime,
      width: stored.width,
      height: stored.height,
      kind,
      caption,
      sha256: stored.sha256,
      bytes: stored.bytes,
      // The blob path is resolved relative to the DB directory, so a
      // store that is moved as a unit keeps working.
      path: stored.path,
      capturedAt: opts.capturedAt ?? Date.now(),
      source: opts.imageSource ?? "user",
      captionSource: opts.caption ? "user" : "generated",
      ...(opts.conversationId ? { conversationId: opts.conversationId } : {}),
    };

    const { node } = await this.storeInner(
      caption,
      {
        ...opts,
        type: opts.type ?? "fact",
        pool: opts.pool ?? "visual",
        // The `image` tag makes an image memory filterable with the same
        // tags API as everything else; caller tags are preserved.
        tags: ["image", ...(opts.tags ?? [])],
        metadata: { ...(opts.metadata ?? {}), image: imageMeta },
      },
      false,
    );

    // Track B: schedule the CLIP embed on its own path. The text
    // EmbeddingQueue is storage-agnostic and text-only by contract
    // (it persists to the `embeddings` table), so routing CLIP through
    // it would write image vectors into the text space.
    const clipStatus = this.scheduleImageEmbedding(node, root);

    return { node, image: imageMeta, clipStatus, deduped: false };
  }

  /**
   * Resolve an image reference (or node id) to its bytes.
   *
   * Takes the REF, not the node id, so a host model that only saw
   * `[img:…]` in a context pack can resolve it without any other
   * context. Also accepts a node id for convenience.
   *
   * @returns The blob bytes and MIME type, or null when missing.
   */
  async imageMemory(
    refOrId: string,
  ): Promise<{ buffer: Buffer; mime: string; ref: string } | null> {
    this.assertInit();
    if (!this.config.vision?.enabled) {
      throw new Error(
        "image memory is disabled — construct MemOS with vision: { enabled: true }",
      );
    }
    let ref = refOrId;
    if (!ref.startsWith("img_")) {
      // A node id was passed: look the ref up in its metadata.
      const node = await this.storage.getNode(refOrId);
      const image = node ? this.imageAttachmentOf(node) : null;
      if (!image) return null;
      ref = image.ref;
    }
    const root = this.resolveImageBlobRoot();
    const path = resolveRef(ref, root);
    const buffer = readImage(ref, root);
    if (!buffer || !path) return null;
    const node = await this.findImageNodeByRef(ref);
    return {
      buffer,
      mime: node
        ? (this.imageAttachmentOf(node)?.mime ?? "image/png")
        : "image/png",
      ref,
    };
  }

  /**
   * Search image memories by text query.
   *
   * Runs the caption leg (keyword + text-semantic — the same legs every
   * other memory uses) and, when Track B is enabled, the CLIP leg, then
   * fuses them. The CLIP leg is what makes a query match the PIXELS
   * when its wording shares nothing with the caption.
   *
   * Only nodes carrying `metadata.image` are returned.
   */
  async searchImages(
    query: string,
    opts: SearchImagesOptions = {},
  ): Promise<ImageSearchResult[]> {
    this.assertInit();
    if (!this.config.vision?.enabled) {
      throw new Error(
        "image memory is disabled — construct MemOS with vision: { enabled: true }",
      );
    }
    const limit = opts.limit ?? 20;
    const threshold = opts.threshold ?? 0.15;

    // Caption leg: ordinary search, restricted to image-tagged nodes.
    const textHits = await this.search({
      query,
      limit: Math.max(limit * 2, 20),
      tags: ["image"],
      ...(opts.namespace ? { namespace: opts.namespace } : {}),
      ...(opts.namespaces ? { namespaces: opts.namespaces } : {}),
      ...(opts.kind ? { metadata: { image: { kind: opts.kind } } } : {}),
    });

    // CLIP leg: encode the query into the image space and scan
    // `image_embeddings`. Skipped entirely when Track B is off or the
    // provider cannot encode text — the caption leg stands alone.
    let clipHits: ScoredMemory[] = [];
    const clip = this.resolveClipProvider();
    if (clip?.embedImageText && this.storage.querySimilarImages) {
      try {
        const cache = this.resolveClipQueryCache();
        const vector = await cache.get(query, clip);
        if (vector) {
          clipHits = await this.storage.querySimilarImages(
            vector,
            {
              tags: ["image"],
              ...(opts.namespace ? { namespace: opts.namespace } : {}),
              ...(opts.namespaces ? { namespaces: opts.namespaces } : {}),
            },
            Math.max(limit * 2, 20),
            threshold,
            clip.model,
          );
        }
      } catch {
        // A CLIP failure must degrade to the caption leg, never fail
        // the query. Track B is an upgrade, not a requirement.
        clipHits = [];
      }
    }

    // Fuse the two legs by reciprocal rank, then keep image nodes only.
    const fused = this.fuseImageLegs(textHits, clipHits);
    const seen = new Set<string>();
    const results: ImageSearchResult[] = [];
    for (const hit of fused) {
      if (seen.has(hit.node.id)) continue;
      seen.add(hit.node.id);
      const image = this.imageAttachmentOf(hit.node);
      if (!image) continue;
      results.push({ node: hit.node, score: hit.score, image });
      if (results.length >= limit) break;
    }
    return results;
  }

  /**
   * All image memories in a namespace, newest first.
   *
   * Requires vision to be enabled, so an operator who has not turned
   * the feature on gets told how rather than an empty list that looks
   * like "no images stored".
   */
  async listImages(opts: ListImagesOptions = {}): Promise<ImageSearchResult[]> {
    this.assertInit();
    if (!this.config.vision?.enabled) {
      throw new Error(
        "image memory is disabled — construct MemOS with vision: { enabled: true }",
      );
    }
    const nodes = await this.storage.queryNodes({
      tags: ["image"],
      ...(opts.namespace ? { namespace: opts.namespace } : {}),
      limit: opts.limit ?? 100,
      sortBy: "createdAt",
      sortOrder: "desc",
    });
    const results: ImageSearchResult[] = [];
    for (const scored of nodes) {
      const image = this.imageAttachmentOf(scored.node);
      if (image) {
        results.push({ node: scored.node, score: scored.score, image });
      }
    }
    return results;
  }

  /**
   * Delete an image memory: the node, its blob, and its CLIP vector.
   * The embedding row cascades with the node (ON DELETE CASCADE).
   */
  async deleteImageMemory(nodeId: string): Promise<boolean> {
    this.assertInit();
    if (!this.config.vision?.enabled) {
      throw new Error(
        "image memory is disabled — construct MemOS with vision: { enabled: true }",
      );
    }
    const node = await this.storage.getNode(nodeId);
    if (!node) return false;
    const image = this.imageAttachmentOf(node);
    if (image) {
      const root = this.resolveImageBlobRoot();
      // Only unlink the blob when no OTHER node still references the
      // same digest — content addressing means two nodes can share one
      // file, and deleting one must not blind the other.
      const siblings = await this.countImageNodesByDigest(image.sha256);
      if (siblings <= 1) deleteRef(image.ref, root);
    }
    return this.forget(nodeId);
  }

  /**
   * Delete blobs no live node references any more.
   *
   * Explicit rather than scheduled: eviction paths (`forgetByDecay`,
   * `archive`) delete nodes, so their blobs become unreachable garbage
   * that only an explicit sweep removes.
   */
  async purgeOrphanImages(): Promise<number> {
    this.assertInit();
    if (!this.config.vision?.enabled) {
      throw new Error(
        "image memory is disabled — construct MemOS with vision: { enabled: true }",
      );
    }
    const liveRefs = await this.collectLiveImageRefs();
    const { purgeOrphanImages } = await import("./vision/store.js");
    return purgeOrphanImages(this.resolveImageBlobRoot(), liveRefs);
  }

  // ---- Vision internals -------------------------------------------------

  /**
   * The CLIP retrieval leg for a hybrid search, or [] when it cannot
   * contribute.
   *
   * Returns an empty list — with zero storage reads — whenever any of
   * these holds:
   *  - the query is empty (a structured-only filter search),
   *  - `vision.clip.enabled` is false (the default),
   *  - the provider cannot encode text (`embedImageText` missing), or
   *  - the storage adapter has no `querySimilarImages`.
   *
   * That is what makes the leg free for a text-only install: not one
   * extra query, not one changed byte. When it IS active, the query is
   * encoded through the dedicated CLIP LRU (never `embedQueryCached`,
   * whose keys belong to the text provider) and scanned against
   * `image_embeddings` with the caller's own filter mirrored — so an
   * image in another namespace can never leak into this scope.
   *
   * A CLIP failure degrades to [] rather than propagating: Track B is a
   * recall upgrade, and losing it must never break a text search.
   */
  private async fetchImageLeg(
    filter: SearchFilter,
    limit: number,
  ): Promise<ScoredMemory[]> {
    const query = filter.query;
    if (!query) return [];
    const clip = this.resolveClipProvider();
    if (!clip?.embedImageText || !this.storage.querySimilarImages) return [];
    try {
      const vector = await this.resolveClipQueryCache().get(query, clip);
      if (!vector) return [];
      return await this.storage.querySimilarImages(
        vector,
        filter,
        limit,
        // Same floor rationale as the text semantic leg: unrelated rows
        // must not vote in fusion or occupy candidate slots.
        0.05,
        clip.model,
      );
    } catch {
      return [];
    }
  }

  /** Resolve (and memoize) the blob-store root for this instance. */
  private resolveImageBlobRoot(): string {
    if (!this.imageBlobRoot) {
      this.imageBlobRoot =
        this.config.vision?.storeRoot ?? blobRoot(this.config.dbPath);
    }
    return this.imageBlobRoot;
  }

  /**
   * Resolve the Track B image encoder.
   *
   * Order: an explicitly injected provider, then the lazily-constructed
   * default. Null whenever Track B is off — which is the common case, so
   * the default `ClipEmbeddingProvider` is never even allocated.
   */
  private resolveClipProvider(): EmbedImageProvider | null {
    if (this.clipProvider) return this.clipProvider;
    if (!this.config.vision?.clip?.enabled) return null;
    this.clipProvider =
      this.config.vision.clip.embedImage ??
      new ClipEmbeddingProvider({
        ...(this.config.vision.clip.model
          ? { model: this.config.vision.clip.model }
          : {}),
        ...(this.config.vision.clip.dimensions
          ? { dimensions: this.config.vision.clip.dimensions }
          : {}),
      });
    return this.clipProvider;
  }

  private resolveClipQueryCache(): ClipQueryCache {
    if (!this.clipQueryCache) {
      this.clipQueryCache = new ClipQueryCache();
    }
    return this.clipQueryCache;
  }

  /**
   * The image payload carried by a node, or null when it is not an
   * image memory. `metadata.image` — not `type`, not a new MemoryType
   * member — is the discriminator, so MemoryType exhaustiveness stays
   * intact everywhere (sync allowlist, fidelity labels, adapters, MCP
   * schema).
   */
  private imageAttachmentOf(node: MemoryNode): ImageMemoryMeta | null {
    const raw = node.metadata?.image;
    if (!raw || typeof raw !== "object") return null;
    const image = raw as Partial<ImageMemoryMeta>;
    if (typeof image.ref !== "string" || typeof image.sha256 !== "string") {
      return null;
    }
    return image as ImageMemoryMeta;
  }

  /** The CLIP bookkeeping recorded in `metadata.clip`. */
  private clipMetaOf(node: MemoryNode): ClipMeta | null {
    const raw = node.metadata?.clip;
    if (!raw || typeof raw !== "object") return null;
    return raw as ClipMeta;
  }

  private clipStatusOf(node: MemoryNode): ClipStatus {
    return this.clipMetaOf(node)?.status ?? "skipped";
  }

  /**
   * Schedule the CLIP embed for a freshly written image node.
   *
   * Deliberately NOT routed through `EmbeddingQueue`: that queue's
   * batch-and-persist contract writes to the TEXT `embeddings` table,
   * and CLIP vectors belong in `image_embeddings`. This is a small
   * in-flight set drained by `flushEmbeddings`, with retry-free
   * fail-soft semantics — a CLIP failure records
   * `metadata.clip.status = "failed"` and leaves Track A intact.
   */
  private scheduleImageEmbedding(node: MemoryNode, root: string): ClipStatus {
    const clip = this.resolveClipProvider();
    if (!clip) {
      return "skipped";
    }
    const image = this.imageAttachmentOf(node);
    if (!image) return "skipped";

    const run = (async (): Promise<void> => {
      try {
        const bytes = readImage(image.ref, root);
        if (!bytes) {
          this.recordClipStatus(node, "failed", "blob not found");
          return;
        }
        const vector = await clip.embedImage(bytes);
        if (this.storage.saveImageEmbedding) {
          await this.storage.saveImageEmbedding(node.id, vector, clip.model);
        }
        this.recordClipStatus(node, "ready");
      } catch (err) {
        // Record WHY it failed so a degraded install is diagnosable,
        // and never substitute a text vector.
        this.recordClipStatus(
          node,
          "failed",
          err instanceof Error ? err.message : String(err),
        );
      }
    })();

    this.pendingImageEmbeds.add(run);
    void run.finally(() => this.pendingImageEmbeds.delete(run));
    return "pending";
  }

  /** Persist `metadata.clip` on the node. */
  private recordClipStatus(
    node: MemoryNode,
    status: ClipStatus,
    error?: string,
  ): void {
    const meta: ClipMeta = {
      model: this.resolveClipProvider()?.model ?? "unknown",
      dims: this.resolveClipProvider()?.dimensions ?? 0,
      status,
      updatedAt: Date.now(),
      ...(error ? { error } : {}),
    };
    void this.storage.updateNode(node.id, {
      metadata: { ...node.metadata, clip: meta },
    });
  }

  /** Find an image node with the same content digest in one namespace. */
  private async findImageNodeByDigest(
    sha256: string,
    namespace: string,
  ): Promise<MemoryNode | null> {
    const hits = await this.storage.queryNodes({
      tags: ["image"],
      namespace,
      limit: 1,
      // Newest first so a re-store after several updates resolves to
      // the current version rather than the original.
      sortBy: "createdAt",
      sortOrder: "desc",
    });
    for (const scored of hits) {
      const image = this.imageAttachmentOf(scored.node);
      if (image?.sha256 === sha256) return scored.node;
    }
    return null;
  }

  /** Find an image node by its blob ref. */
  private async findImageNodeByRef(ref: string): Promise<MemoryNode | null> {
    const hits = await this.storage.queryNodes({ tags: ["image"], limit: 200 });
    for (const scored of hits) {
      const image = this.imageAttachmentOf(scored.node);
      if (image?.ref === ref) return scored.node;
    }
    return null;
  }

  /** Count image nodes sharing one digest (blob refcount). */
  private async countImageNodesByDigest(sha256: string): Promise<number> {
    const hits = await this.storage.queryNodes({
      tags: ["image"],
      limit: 1000,
    });
    let count = 0;
    for (const scored of hits) {
      if (this.imageAttachmentOf(scored.node)?.sha256 === sha256) count += 1;
    }
    return count;
  }

  /**
   * Every ref referenced by ANY image node — including historical copies
   * folded by consolidation, since undo can restore them (and users can
   * inspect them); purging a file they reference would corrupt the ledger.
   * The storage query catches refs committed after startup by other
   * instances; the graph scan catches folded copies queryNodes omits.
   */
  private async collectLiveImageRefs(): Promise<Set<string>> {
    const refs = new Set<string>();
    const hits = await this.storage.queryNodes({
      tags: ["image"],
      limit: 100_000,
    });
    for (const scored of hits) {
      const image = this.imageAttachmentOf(scored.node);
      if (image) refs.add(image.ref);
    }
    for (const node of this.graph.getAllNodes()) {
      const image = this.imageAttachmentOf(node);
      if (image) refs.add(image.ref);
    }
    return refs;
  }

  /**
   * Fuse the caption leg and the CLIP leg by reciprocal rank.
   *
   * RRF rather than score blending: the two legs live in different
   * vector spaces, so their raw scores are not comparable — only their
   * RANKS are. An image found by both legs outranks one found by
   * either alone, which is exactly the intended behaviour.
   */
  private fuseImageLegs(
    textHits: ScoredMemory[],
    clipHits: ScoredMemory[],
    k = 60,
  ): ScoredMemory[] {
    const scores = new Map<string, { node: MemoryNode; score: number }>();
    for (const hits of [textHits, clipHits]) {
      hits.forEach((hit, index) => {
        const contribution = 1 / (k + index + 1);
        const existing = scores.get(hit.node.id);
        if (existing) {
          existing.score += contribution;
        } else {
          scores.set(hit.node.id, { node: hit.node, score: contribution });
        }
      });
    }
    return [...scores.values()].sort((a, b) => b.score - a.score);
  }

  /**
   * Search memories by text query and/or structured filters.
   *
   * @param queryOrFilter — A plain text query string, or a full SearchFilter object.
   * @returns Array of scored memories, ordered by relevance.
   */
  async search(
    queryOrFilter: string | SearchFilter,
    searchOpts: { receiptOut?: { value?: RecallReceipt } } = {},
  ): Promise<ScoredMemory[]> {
    this.assertInit();

    // Drain pending embedding jobs first: the queue coalesces rapid
    // sequential stores with a short linger before batching them, so
    // without this a search issued right after store() would silently miss
    // the just-stored memories. No-op when the queue is empty.
    await this.flushEmbeddings();

    const filter: SearchFilter =
      typeof queryOrFilter === "string"
        ? { query: queryOrFilter, limit: 20 }
        : { limit: 20, ...queryOrFilter };

    // Scope → namespace matching (hierarchical prefix by default). No
    // scope/namespace means the query spans ALL namespaces. A
    // scope/namespace-filtered read also unions the shared `default`
    // namespace unless `includeSharedScope: false` is passed.
    const scopeFilter = this.resolveScopeFilter(filter);
    if (scopeFilter.namespace !== undefined) {
      filter.namespace = scopeFilter.namespace;
    }
    if (scopeFilter.namespaces !== undefined) {
      filter.namespaces = scopeFilter.namespaces;
    }
    if (scopeFilter.namespacePrefix !== undefined) {
      filter.namespacePrefix = scopeFilter.namespacePrefix;
    }
    if (scopeFilter.includeSharedScope !== undefined) {
      filter.includeSharedScope = scopeFilter.includeSharedScope;
    }

    // Recall budget: a budget (or an explicit receipt request) opts into
    // tiered retrieval. Without either, `plan` is null and the pipeline is
    // byte-identical to the pre-budget behaviour.
    const plan = createRecallPlan(
      filter.budget ?? (searchOpts.receiptOut !== undefined ? {} : undefined),
    );
    const queryPlan =
      filter.query && filter.planner !== false
        ? buildQueryPlan(filter.query)
        : null;
    if (plan && queryPlan) {
      plan.receipt.intent = queryPlan.intent;
      plan.receipt.planSignals = queryPlan.signals;
    }

    // Rotation locality: a single-namespace query is about to touch only
    // that namespace's vectors, so drop every other namespace's copies
    // first (see `pruneVectorCacheForNamespace`). This is what makes a
    // sweep over N namespaces stay warm instead of thrashing the LRU.
    // Cheap when warm (one Map walk over namespaced keys).
    if (
      filter.namespace !== undefined &&
      this.storage.pruneVectorCacheForNamespace
    ) {
      this.storage.pruneVectorCacheForNamespace(filter.namespace);
    }

    // Flight Recorder opt-in: single boolean check on the disabled path.
    const trace =
      filter.trace === true ||
      (filter.trace !== false &&
        (this.traceConfigEnabled || process.env.MEMOS_TRACE === "1"));
    if (trace) {
      // Tracing takes precedence over budget degradation: the Flight
      // Recorder needs the full pipeline to record meaningful per-leg
      // data. The receipt reports the tier that actually ran.
      if (plan) {
        plan.tier = 3;
        plan.receipt.tier = 3;
      }
      const traced = await this.searchTraced(filter);
      if (plan && searchOpts.receiptOut) {
        searchOpts.receiptOut.value = finishRecallPlan(
          plan,
          traced.length,
          estimateResultsTokens(traced),
          false,
        );
      }
      return traced;
    }

    // Check the search cache. Only cache text queries (not structured-only
    // queries without a `query` field, since those are cheap). Budgeted
    // searches bypass the cache: the tier depends on runtime timing, so a
    // cached full-pipeline result would silently defeat the budget.
    if (filter.query && plan === null) {
      const cacheKey = `v2::${stableStringify(filter)}`;
      const cached = this.searchCache.get(cacheKey);
      if (cached && cached.expiry > Date.now()) {
        return cached.results;
      }
      // Evict expired entries opportunistically; when every entry is
      // still fresh, drop the OLDEST so the cache cannot grow unbounded
      // under many unique queries (e.g. a benchmark sweep).
      if (this.searchCache.size > this.searchCacheMaxEntries) {
        const now = Date.now();
        for (const [k, v] of this.searchCache) {
          if (v.expiry <= now) this.searchCache.delete(k);
        }
        while (this.searchCache.size > this.searchCacheMaxEntries) {
          const oldest = this.searchCache.keys().next().value;
          if (oldest === undefined) break;
          this.searchCache.delete(oldest);
        }
      }
      const results =
        filter.query && this.canRunHybrid(filter)
          ? await this.hybridSearch(filter)
          : await this.storage.queryNodes(filter);

      // Post-sort by trustScore when requested — the FTS path always
      // sorts by rank, so we re-sort here.
      const sorted = this.postSortResults(results, filter);
      let expiry = Date.now() + this.searchCacheTtlMs;
      if (filter.validAt === undefined && !filter.includeHistorical) {
        for (const { node } of sorted) {
          expiry = Math.min(
            expiry,
            node.validTo ?? Infinity,
            (node.expiresAt ?? Infinity) * 1000,
          );
        }
      }
      this.searchCache.set(cacheKey, { results: sorted, expiry });
      return sorted;
    }

    const finish = (results: ScoredMemory[]): ScoredMemory[] => {
      if (!plan) return results;
      const capped = capResultsByTokens(results, filter.budget?.maxTokens);
      if (searchOpts.receiptOut) {
        searchOpts.receiptOut.value = finishRecallPlan(
          plan,
          capped.results.length,
          capped.tokens,
          capped.capped,
        );
      }
      return capped.results;
    };

    // Tier 0: keyword-only. Skip fusion and every optional stage.
    if (plan && plan.tier === 0) {
      const started = performance.now();
      const results = await this.storage.queryNodes(filter);
      recordRecallStage(plan, "fts", performance.now() - started, true);
      recordSkippedStage(plan, "semantic");
      recordSkippedStage(plan, "entity");
      recordSkippedStage(plan, "graph");
      recordSkippedStage(plan, "rerank");
      recordSkippedStage(plan, "mmr");
      recordSkippedStage(plan, "multihop");
      return finish(this.postSortResults(results, filter));
    }

    if (filter.query && this.canRunHybrid(filter)) {
      const results = await this.hybridSearch(filter, {
        recallPlan: plan,
        queryPlan,
      });
      return finish(this.postSortResults(results, filter));
    }

    const storageStarted = performance.now();
    const results = await this.storage.queryNodes(filter);
    recordRecallStage(plan, "fts", performance.now() - storageStarted, true);
    return finish(this.postSortResults(results, filter));
  }

  /**
   * Search and return both the results and a {@link RecallReceipt}
   * describing the tier, stages, elapsed time, and token estimate.
   *
   * Pass `budget` in the filter to cap latency and/or tokens; without a
   * budget this runs the full pipeline and reports what it did.
   */
  async searchWithReceipt(
    queryOrFilter: string | SearchFilter,
  ): Promise<{ results: ScoredMemory[]; receipt: RecallReceipt }> {
    const filter: SearchFilter =
      typeof queryOrFilter === "string"
        ? { query: queryOrFilter }
        : { ...queryOrFilter };
    const receiptOut: { value?: RecallReceipt } = {};
    const results = await this.search(filter, { receiptOut });
    const receipt: RecallReceipt = receiptOut.value ?? {
      budget: filter.budget ?? null,
      tier: 3,
      elapsedMs: 0,
      degraded: false,
      stages: [],
      skipped: [],
      resultCount: results.length,
      estimatedTokens: estimateResultsTokens(results),
      tokenCapped: false,
    };
    return { results, receipt };
  }

  /**
   * Classify a query and return the retrieval strategy it implies.
   * Pure and cheap; exposed for debugging and `memos plan`.
   */
  planQuery(query: string): QueryPlan {
    return buildQueryPlan(query);
  }

  /**
   * Audit a generated answer against candidate memories.
   *
   * Splits the answer into claims, scores each against the candidate set,
   * resolves `[mem:...]` citations, and reports coverage. Candidates come
   * from `memoryIds` when given, otherwise from a `query` search, otherwise
   * from the whole store (capped by `maxMemories`).
   */
  async auditAnswer(
    answer: string,
    opts: {
      query?: string;
      memoryIds?: string[];
      limit?: number;
      threshold?: number;
      maxMemories?: number;
    } = {},
  ): Promise<AnswerAuditReport> {
    this.assertInit();
    const candidates: Array<{ id: string; content: string }> = [];

    if (opts.memoryIds && opts.memoryIds.length > 0) {
      for (const id of opts.memoryIds) {
        const node = await this.retrieve(id);
        if (node) candidates.push({ id: node.id, content: node.content });
      }
    } else if (opts.query) {
      const results = await this.search({
        query: opts.query,
        limit: opts.limit ?? 10,
      });
      for (const result of results) {
        candidates.push({ id: result.node.id, content: result.node.content });
      }
    } else {
      const nodes = this.graph.getAllNodes().slice(0, opts.maxMemories ?? 2000);
      for (const node of nodes) {
        candidates.push({ id: node.id, content: node.content });
      }
    }

    return auditAnswerText(answer, candidates, {
      threshold: opts.threshold,
    });
  }

  /**
   * Audit an answer against the evidence of a previously built context
   * pack. Uses the pack's cached items — no search, no embeddings, no
   * query-cache traffic — and returns the compact summary form.
   */
  async auditPackAnswer(
    packId: string,
    answer: string,
    opts: { threshold?: number; maxIssues?: number } = {},
  ): Promise<PackAuditSummary> {
    this.assertInit();
    const memories = this.packAuditCache.get(packId);
    if (!memories) {
      throw new Error(
        `Unknown or expired pack id: ${packId}. Rebuild the pack with audit: "metadata" (JSON) or audit: "line" (serialized), or pass query/memoryIds to auditAnswer().`,
      );
    }
    const report = auditAnswerText(answer, memories, {
      threshold: opts.threshold,
    });
    return {
      packId,
      ...summarizeAnswerAudit(report, opts.maxIssues),
    };
  }

  /**
   * Whether a text query should take the hybrid (multi-leg) path.
   *
   * Historically this was just "is a text embedding provider
   * configured". The CLIP image leg is a second, INDEPENDENT reason to
   * fuse: an install with `embeddings.enabled: false` but
   * `vision.clip.enabled: true` still has a vector leg to run, and
   * gating on the text provider alone would leave Track B silently
   * dead on exactly the installs that opted into it.
   *
   * Cheap: the check is a boolean on resolved config, not a probe.
   */
  private canRunHybrid(filter: SearchFilter): boolean {
    if (this.embeddingProvider) return true;
    return (
      !!filter.query &&
      !!this.config.vision?.clip?.enabled &&
      !!this.storage.querySimilarImages
    );
  }

  // -----------------------------------------------------------------------
  // One-call user profile
  // -----------------------------------------------------------------------

  /**
   * One-call user profile: the stable "who am I talking to" block
   * (`static`: durable preferences, entities, facts) plus what happened
   * lately (`dynamic`: recent activity), ready to drop into a system
   * prompt. Cached for `profile.cacheTtlMs` (default 30s) and cleared
   * by any write — the 50ms claim of a profile API is a caching claim.
   *
   * The static half is ranked by trust → importance → recency, so a
   * user-verified preference outranks an imported guess. Pass `query`
   * to bias the static half toward a topic (scope-tuned profiles).
   *
   * ```ts
   * const { static: who, dynamic: recent } = await memos.profile();
   * // → { static: [{ content: "User prefers dark mode", ... }],
   * //     dynamic: [{ content: "User asked about the deploy", ... }] }
   * ```
   */
  async profile(opts: ProfileOptions = {}): Promise<MemoryProfile> {
    this.assertInit();
    await this.flushEmbeddings();

    const cfg = this.profileConfig;
    const maxStatic = Math.max(
      0,
      Math.floor(opts.maxStatic ?? cfg.maxStatic ?? 25),
    );
    const maxDynamic = Math.max(
      0,
      Math.floor(opts.maxDynamic ?? cfg.maxDynamic ?? 10),
    );
    const recentDays = Math.max(0, opts.recentDays ?? cfg.recentDays ?? 7);
    const includeQuarantined = opts.includeQuarantined === true;
    const scopeFilter = this.resolveScopeFilter({
      namespace: opts.namespace,
      scope: opts.scope,
      scopeMatch: opts.scopeMatch,
    });

    const cacheKey = stableStringify({
      namespace: scopeFilter.namespace,
      namespaces: scopeFilter.namespaces,
      namespacePrefix: scopeFilter.namespacePrefix,
      includeSharedScope: scopeFilter.includeSharedScope,
      maxStatic,
      maxDynamic,
      recentDays,
      query: opts.query ?? "",
      includeQuarantined,
    });
    const now = Date.now();
    if (!opts.refresh) {
      const hit = this.profileCache.get(cacheKey);
      if (hit && hit.expiry > now) return { ...hit.profile, cached: true };
      if (hit) this.profileCache.delete(cacheKey);
    }

    // Candidate nodes under the same scope semantics `search()` uses,
    // minus the rows default recall excludes.
    const nodes = this.graph.getAllNodes().filter((n) => {
      if (!includeQuarantined && n.quarantined) return false;
      if (n.validTo !== null && n.validTo <= now) return false;
      return this.nodeInProfileScope(n, scopeFilter);
    });

    // ── Static half: durable facts ─────────────────────────────────────
    const staticTypes: ReadonlySet<MemoryType> = new Set([
      "preference",
      "entity",
      "fact",
    ]);
    const rankStatic = (a: MemoryNode, b: MemoryNode): number =>
      b.trustScore - a.trustScore ||
      b.importance - a.importance ||
      b.updatedAt - a.updatedAt ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

    const picked: MemoryNode[] = [];
    const seen = new Set<string>();
    const push = (node: MemoryNode): void => {
      if (picked.length >= maxStatic) return;
      if (seen.has(node.id)) return;
      seen.add(node.id);
      picked.push(node);
    };

    // Optional query bias: semantically relevant memories lead the
    // static half, then pinned durable facts fill the rest.
    if (opts.query) {
      const hits = await this.search({
        query: opts.query,
        limit: Math.max(maxStatic * 2, maxStatic),
        ...scopeFilter,
        ...(includeQuarantined ? { includeQuarantined: true } : {}),
      });
      for (const hit of hits) push(hit.node);
    }
    const pinnedAll = nodes
      .filter((n) => staticTypes.has(n.type))
      .sort(rankStatic);
    for (const node of pinnedAll) {
      if (picked.length >= maxStatic) break;
      push(node);
    }
    const staticNodes = picked.slice(0, maxStatic);

    // ── Dynamic half: recent activity ──────────────────────────────────
    // recentDays <= 0 means "no dynamic half" — an explicit opt-out,
    // and the only way to make the window boundary deterministic
    // (an inclusive `>= now` would depend on same-millisecond timing).
    const dynamicCandidates =
      recentDays > 0
        ? (() => {
            const windowStart = now - recentDays * 86_400_000;
            return nodes
              .filter(
                (n) =>
                  !seen.has(n.id) &&
                  Math.max(n.updatedAt, n.createdAt) >= windowStart,
              )
              .sort(
                (a, b) =>
                  Math.max(b.updatedAt, b.createdAt) -
                  Math.max(a.updatedAt, a.createdAt),
              );
          })()
        : [];
    const dynamicNodes = dynamicCandidates.slice(0, maxDynamic);

    const profile: MemoryProfile = {
      static: staticNodes,
      dynamic: dynamicNodes,
      generatedAt: now,
      cached: false,
      totalStatic: pinnedAll.length,
      totalDynamic: dynamicCandidates.length,
    };

    // Cache insert with oldest-first eviction.
    if (this.profileCache.size >= this.profileCacheMaxEntries) {
      const oldest = this.profileCache.keys().next().value;
      if (oldest !== undefined) this.profileCache.delete(oldest);
    }
    this.profileCache.set(cacheKey, {
      profile,
      expiry: now + (cfg.cacheTtlMs ?? this.profileCacheTtlMs),
    });
    return profile;
  }

  /**
   * "What does this store know?" — namespaces, types, topics, freshness,
   * provenance, and trust in one read. Cheap enough to call at session start;
   * unlike {@link profile}, it describes the shape of the store rather than
   * listing individual memories.
   */
  async overview(opts: OverviewOptions = {}): Promise<MemoryOverview> {
    this.assertInit();
    const now = Date.now();
    const namespace = opts.namespace ?? null;
    const nodes = this.graph
      .getAllNodes()
      .filter((node) =>
        namespace === null ? true : node.namespace === namespace,
      );
    const inScope = new Set(nodes.map((node) => node.id));
    const edges =
      namespace === null
        ? this.graph.getAllEdges()
        : this.graph
            .getAllEdges()
            .filter(
              (edge) =>
                inScope.has(edge.sourceId) && inScope.has(edge.targetId),
            );

    const active = nodes.filter(
      (node) =>
        !node.quarantined && (node.validTo === null || node.validTo > now),
    );

    const tally = <T extends string>(
      values: T[],
      limit = Number.POSITIVE_INFINITY,
    ): Array<{ key: T; count: number }> => {
      const counts = new Map<T, number>();
      for (const value of values)
        counts.set(value, (counts.get(value) ?? 0) + 1);
      return [...counts.entries()]
        .map(([key, count]) => ({ key, count }))
        .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
        .slice(0, limit);
    };

    const tagCounts = new Map<string, number>();
    for (const node of nodes) {
      for (const tag of node.tags) {
        tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
      }
    }
    const tags = [...tagCounts.entries()]
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
      .slice(0, 20);

    const day = 86_400_000;
    const activity = (node: MemoryNode): number =>
      Math.max(node.createdAt, node.updatedAt);
    const freshness = {
      last24h: nodes.filter((node) => activity(node) >= now - day).length,
      last7d: nodes.filter((node) => activity(node) >= now - 7 * day).length,
      last30d: nodes.filter((node) => activity(node) >= now - 30 * day).length,
    };

    const trustMean =
      active.length === 0
        ? 0
        : active.reduce((sum, node) => sum + node.trustScore, 0) /
          active.length;
    const timestamps = nodes.map((node) => node.createdAt);

    return {
      generatedAt: now,
      namespace,
      total: nodes.length,
      active: active.length,
      historical: nodes.filter(
        (node) => node.validTo !== null && node.validTo <= now,
      ).length,
      quarantined: nodes.filter((node) => node.quarantined).length,
      edges: edges.length,
      namespaces: tally(nodes.map((node) => node.namespace)).map((row) => ({
        namespace: row.key,
        count: row.count,
      })),
      types: tally(nodes.map((node) => String(node.type))).map((row) => ({
        type: row.key,
        count: row.count,
      })),
      tags,
      sources: tally(nodes.map((node) => String(node.source))).map((row) => ({
        source: row.key,
        count: row.count,
      })),
      harnesses: tally(nodes.map((node) => node.harness ?? "unknown")).map(
        (row) => ({ harness: row.key, count: row.count }),
      ),
      freshness,
      trust: {
        mean: Math.round(trustMean * 1000) / 1000,
        low: active.filter((node) => node.trustScore < 0.5).length,
      },
      oldest:
        timestamps.length === 0
          ? null
          : timestamps.reduce((min, value) => Math.min(min, value)),
      newest:
        timestamps.length === 0
          ? null
          : timestamps.reduce((max, value) => Math.max(max, value)),
    };
  }

  /**
   * Scope match for profile candidates — mirrors the namespace
   * semantics `search()` implements (exact / prefix / list, with the
   * shared `default` namespace unioned into every scoped read).
   */
  private nodeInProfileScope(
    node: MemoryNode,
    scopeFilter: {
      namespace?: string;
      namespaces?: string[];
      namespacePrefix?: string;
      includeSharedScope?: boolean;
    },
  ): boolean {
    const inScope =
      scopeFilter.namespace !== undefined
        ? node.namespace === scopeFilter.namespace
        : scopeFilter.namespaces !== undefined
          ? scopeFilter.namespaces.includes(node.namespace)
          : scopeFilter.namespacePrefix !== undefined
            ? node.namespace.startsWith(scopeFilter.namespacePrefix)
            : true;
    if (inScope) return true;
    return (
      scopeFilter.includeSharedScope === true && node.namespace === "default"
    );
  }

  // -----------------------------------------------------------------------
  // Cross-harness handoff
  // -----------------------------------------------------------------------

  /**
   * Assemble a compact "continue here" brief for another harness, model, or
   * session. Composes the profile, a token-budgeted context pack, procedural
   * lessons, reminders, memory health, and harness attribution. Read-only.
   */
  async handoff(opts: HandoffOptions): Promise<HandoffBrief | string> {
    this.assertInit();
    const task = opts.task?.trim();
    if (!task) throw new Error("handoff requires a non-empty task");

    const [profile, packResult, lessons, reminders, harnesses] =
      await Promise.all([
        this.profile({
          query: task,
          ...(opts.namespace ? { namespace: opts.namespace } : {}),
          ...(opts.scope ? { scope: opts.scope } : {}),
          ...(opts.maxStatic ? { maxStatic: opts.maxStatic } : {}),
          ...(opts.maxDynamic ? { maxDynamic: opts.maxDynamic } : {}),
        }),
        this.contextPack({
          query: task,
          tokenBudget: opts.tokenBudget ?? 1200,
          format: "json",
          citations: true,
          lessons: true,
          semanticDedup: true,
          ...(opts.namespace ? { namespace: opts.namespace } : {}),
          ...(opts.scope ? { scope: opts.scope } : {}),
        }),
        this.recallProcedural(task, opts.lessons ?? 5, {
          ...(opts.namespace ? { namespace: opts.namespace } : {}),
          ...(opts.scope ? { scope: opts.scope } : {}),
        }),
        opts.includeReminders === false
          ? Promise.resolve([])
          : listReminders(this, {
              now: new Date(),
              dueOnly: false,
              limit: 20,
              ...(opts.namespace ? { namespace: opts.namespace } : {}),
            }),
        this.getHarnessCounts(),
      ]);

    // The pack above usually exercises the provider, but an empty store or a
    // keyword-only query may not. Probe once so the brief never reports a
    // false "ok" before FastEmbed has detected a missing local model.
    await this.flushEmbeddings();
    const healthBase = await this.health();
    const embeddingHealth = await this.probeEmbeddingHealth();
    const health = { ...healthBase, embeddingHealth };

    const pack: HandoffPack =
      typeof packResult === "string"
        ? (JSON.parse(packResult) as HandoffPack)
        : packResult;

    const brief = buildHandoffBrief({
      task,
      profile,
      pack,
      lessons,
      reminders,
      health,
      harnesses,
      ...(opts.fromHarness ? { fromHarness: opts.fromHarness } : {}),
      ...(opts.toHarness ? { toHarness: opts.toHarness } : {}),
    });

    return opts.format === "json" ? brief : brief.markdown;
  }

  // -----------------------------------------------------------------------
  // Fidelity-level recall & compaction
  // -----------------------------------------------------------------------

  /**
   * Fidelity-aware recall: retrieve memories at the CHEAPEST fidelity
   * level that satisfies the query, escalating L0→L1→L2→L3 within the
   * same call when the result set looks insufficient.
   *
   * This is an ADDITIVE API — `search()` / `semanticSearch()` are
   * untouched. Scoring is a local IDF-weighted term-coverage pass over
   * the level corpus (zero LLM, zero embeddings); each result carries
   * the full node plus the level it was served at.
   *
   * Default behavior is L3-equivalent (verbatim text, no routing, no
   * escalation): existing consumers see the same output shape as a
   * plain search. Pass `fidelity: "adaptive"` (or a fixed lower level)
   * to opt into token savings.
   *
   * Two guards keep an adaptive call answerable:
   *   - the escalation FLOOR (default L1) — an L0 tag/entity listing
   *     is a retrieval affordance, not an answer, so it is never the
   *     terminal level unless the caller explicitly asked for L0;
   *   - the DECISIVE-TOKEN check — when the query carries a number,
   *     unit or negation that the served text lacks, escalation
   *     continues regardless of the IDF coverage score.
   *
   * @example
   * ```ts
   * // Adaptive never serves tag soup: a factoid starts at L1 and
   * // escalates to L3 when the decisive token is still missing.
   * const hits = await memos.recall("postgres pool size", {
   *   fidelity: "adaptive",
   *   maxFidelity: "L2",
   * });
   * for (const h of hits) console.log(h.level, h.text);
   * ```
   */
  async recall(
    query: string,
    opts: FidelityRecallOptions = {},
  ): Promise<FidelityRecallResult[]> {
    this.assertInit();
    const { start, max, route } = resolveRecallLevels(query, opts);
    const limit = opts.limit ?? 20;
    const threshold = opts.threshold ?? 0.15;
    const minResults = opts.minResults ?? 1;

    // Candidate set: live graph nodes scoped by the caller's filter.
    // Sorted by id for deterministic scoring and tie order.
    const all = this.graph.getAllNodes();
    const nodes = this.applyRecallFilter(
      all,
      opts.filter ?? {},
      opts.harness,
    ).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const corrections = this.recallCorrections(query, opts, all, nodes);

    // Effective-importance tie-break, configured only. Exact score ties
    // in `recall()` resolve by node id today; when the `importance`
    // block is configured, IRF-weighted effective importance (and then
    // raw recency) breaks them instead. Unconfigured instances take the
    // `null` branch and keep the historical id tiebreak exactly.
    const importanceCfg = this.resolveImportanceRanking();
    const importanceNow = Date.now();
    const importanceHalfLife =
      importanceCfg?.halfLifeDays ?? DEFAULT_IMPORTANCE_CONFIG.halfLifeDays;

    // Start low, escalate on demand: re-score the corpus at each level
    // until enough hits clear the threshold, the escalation floor is
    // satisfied, AND every decisive token the query carries is
    // present in the served text — or the ceiling is reached.
    //
    // The floor (default L1) is what stops an L0 tag-soup hit from
    // being terminal: "postgres pool size" against a node tagged
    // `postgres` scores 0.23 on IDF coverage, which clears the
    // threshold, so without the floor the model receives
    // "tags: postgres | entities: postgres" as the answer and
    // everything it says is invention.
    //
    // The decisive-token leg is what stops a factoid from stopping
    // early: IDF coverage is term PRESENCE, so "pool = 20" and
    // "pool was reduced from 40" score identically — only the
    // literal token check notices which one was actually served.
    const escalations: FidelityRecallResult["escalations"] = [];
    const floor = opts.minLevel ?? DEFAULT_MIN_FIDELITY_LEVEL;
    const checkDecisiveTokens = opts.escalateOnMissingDecisiveToken ?? true;
    let level = start;
    let hits: Array<{ node: MemoryNode; score: number }> = [];
    for (;;) {
      const docs = nodes.map((n) => levelText(n, level));
      const scores = scoreLevelCorpus(query, docs);
      hits = nodes
        .map((node, i) => ({
          node,
          score: corrections.has(node.id) ? 1 : scores[i]!,
        }))
        .filter((h) => h.score >= threshold)
        .sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score;
          // Configured only: effective importance, then raw recency,
          // replace the id tiebreak so a reinforced memory outranks an
          // identical-scoring untouched one.
          if (importanceCfg) {
            const aIRF = importanceRankFactor(
              computeEffectiveImportance(a.node, importanceNow, importanceCfg),
              importanceCfg.rankingWeight ?? DEFAULT_IMPORTANCE_RANK_WEIGHT,
            );
            const bIRF = importanceRankFactor(
              computeEffectiveImportance(b.node, importanceNow, importanceCfg),
              importanceCfg.rankingWeight ?? DEFAULT_IMPORTANCE_RANK_WEIGHT,
            );
            if (aIRF !== bIRF) return bIRF - aIRF;
            const aRecency = recencyScore(
              a.node,
              importanceNow,
              importanceHalfLife,
            );
            const bRecency = recencyScore(
              b.node,
              importanceNow,
              importanceHalfLife,
            );
            if (aRecency !== bRecency) return bRecency - aRecency;
          }
          return a.node.id < b.node.id ? -1 : a.node.id > b.node.id ? 1 : 0;
        })
        .slice(0, limit);
      const sufficient =
        hits.length >= minResults &&
        fidelityLevelSufficient(
          query,
          level,
          hits.map((h) => levelText(h.node, level)),
          {
            floor,
            checkDecisiveTokens,
          },
        );
      if (sufficient || level === max) break;
      escalations.push(level);
      level = nextFidelityLevel(level)!;
    }

    return hits.map((h) => ({
      node: h.node,
      ...(corrections.has(h.node.id)
        ? { correctedFrom: corrections.get(h.node.id) }
        : {}),
      level,
      text: levelText(h.node, level),
      score: h.score,
      escalations: [...escalations],
      ...(route ? { route } : {}),
    }));
  }

  /**
   * Only a full historical match is evidence for a replacement. Traverse
   * bounded, unambiguous SDK supersession links; a merge is not a revision.
   */
  private recallCorrections(
    query: string,
    opts: FidelityRecallOptions,
    all: MemoryNode[],
    live: MemoryNode[],
  ): Map<string, string> {
    const resolved = new Map<string, string>();
    const filter = opts.filter ?? {};
    if (
      opts.followCorrections === false ||
      filter.includeHistorical ||
      filter.validAt !== undefined ||
      filter.quarantinedOnly ||
      !live.length
    ) {
      return resolved;
    }
    const now = Date.now();
    const past = all.filter(
      (n) =>
        (n.validTo ?? Infinity) <= now &&
        !n.quarantined &&
        (n.validFrom ?? -Infinity) <= now &&
        (n.expiresAt ?? Infinity) * 1000 > now,
    );
    if (!past.length) return resolved;
    const versions = this.applyRecallFilter(
      past,
      { ...filter, includeHistorical: true },
      opts.harness,
    );
    const scores = scoreLevelCorpus(
      query,
      versions.map((n) => n.content),
    );
    const starts = versions.filter((_, i) => scores[i] === 1);
    if (!starts.length) return resolved;
    const allowed = new Map(
      [...versions, ...live].map((node) => [node.id, node]),
    );
    for (const start of starts) {
      let node = start;
      const seen = new Set<string>();
      while (seen.size < 32 && !seen.has(node.id)) {
        seen.add(node.id);
        if ((node.validTo ?? Infinity) > now) {
          if (!resolved.has(node.id)) resolved.set(node.id, start.id);
          break;
        }
        const targets = new Set(
          this.graph
            .getEdgesForNode(node.id)
            .filter(
              (e) =>
                e.sourceId === node.id &&
                e.relation === "temporal_precedes" &&
                e.metadata?.superseded === true &&
                e.metadata?.consolidation !== "merge" &&
                (e.validFrom ?? -Infinity) <= now,
            )
            .map((e) => e.targetId),
        );
        if (targets.size !== 1) break;
        const next = allowed.get([...targets][0]!);
        if (!next || next.quarantined || next.namespace !== start.namespace)
          break;
        node = next;
      }
    }
    return resolved;
  }

  /**
   * Filter before scoring so hidden rows cannot affect IDF or escalation.
   * Full-text and vector legs live in `search()`. The harness
   * scope comes from the explicit argument first, then
   * `filter.harness` — `"all"` (or unset) keeps every harness.
   */
  private applyRecallFilter(
    nodes: MemoryNode[],
    filter: SearchFilter,
    harness?: string,
  ): MemoryNode[] {
    const scope = { ...filter, ...this.resolveScopeFilter(filter) };
    const now = Date.now();
    const harnessScope = harness ?? filter.harness;
    return nodes.filter((n) => {
      // Fidelity recall historically scopes exclusively. Only add the
      // shared namespace when the caller explicitly requests it.
      if (
        !namespaceInScope(n.namespace, scope) &&
        !(filter.includeSharedScope && n.namespace === "default")
      )
        return false;
      if (!this.passesStructuredFilter(n, filter, now)) return false;
      if (
        harnessScope &&
        harnessScope !== "all" &&
        (n.harness ?? "unknown") !== harnessScope
      )
        return false;
      return true;
    });
  }

  /**
   * Eager fidelity backfill: generate missing L1/L2 levels for stored
   * memories and persist them into the reserved `metadata.fidelity`
   * slot. Idempotent — memories that already carry cached levels are
   * skipped. Reads (`recall`, `contextPack`) also generate lazily, so
   * this command is an optimization, not a requirement.
   *
   * `memos compact --stats` reports per-level token averages without
   * writing anything.
   */
  async compact(opts: CompactOptions = {}): Promise<CompactResult> {
    this.assertInit();
    const scoped = this.graph
      .getAllNodes()
      .filter((n) => !opts.namespace || n.namespace === opts.namespace)
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const work =
      opts.limit === undefined
        ? scoped
        : scoped.slice(0, Math.max(0, opts.limit));

    let backfilled = 0;
    let skipped = 0;
    for (const node of work) {
      if (hasFidelityCache(node)) {
        skipped += 1;
        continue;
      }
      if (opts.dryRun) continue;
      const metadata = { ...(node.metadata ?? {}) };
      stampFidelityCache({ ...node, metadata });
      const updated = await this.updateNodeLogged(node.id, { metadata });
      if (updated) {
        this.graph.updateNode(updated);
        backfilled += 1;
      }
    }

    const result: CompactResult = {
      scanned: work.length,
      backfilled,
      skipped,
    };
    if (opts.stats) {
      // Stats describe the namespace scope, independent of `limit`.
      result.stats = fidelityStats(scoped, estimateTokens);
    }
    return result;
  }

  /**
   * Search and return results in TOON (Token-Optimized Object Notation)
   * format — a compact pipe-delimited string that cuts token count.
   *
   * Format:
   *   # memos.search.v1
   *   # toon:pipe-delimited
   *   # fields: id|score|trust|source|updatedAt|tags|content
   *   mem_abc|0.950|local|user_input|2026-06-18T12:00:00.000Z|preference;ui|User likes dark mode
   *
   * @param opts — If a string, searches with that query. If an object,
   *   accepts `{ query, format: "toon" | "toon-compact", ...searchOptions }`.
   *   Default format is "toon-compact" for maximum token savings.
   * @returns A TOON-formatted string.
   */
  async searchToon(
    opts: string | (SearchFilter & { format?: "toon" | "toon-compact" }),
  ): Promise<string> {
    if (typeof opts === "string") {
      // Legacy: string query uses compact format by default
      const results = await this.search(opts);
      return searchResultsToToonCompact(results);
    }
    const { format = "toon-compact", ...filter } = opts;
    const results = await this.search(filter);
    if (format === "toon-compact") {
      return searchResultsToToonCompact(results);
    }
    return searchResultsToToon(results);
  }

  /**
   * Compose a scope filter into storage-facing namespace constraints.
   * Explicit `namespace` always wins over `scope`; scope matches
   * hierarchically (prefix) unless `scopeMatch: "exact"`.
   */
  private resolveScopeFilter(opts: {
    namespace?: string;
    namespaces?: string[];
    includeSharedScope?: boolean;
    scope?: MemoryScope;
    scopeMatch?: "exact" | "hierarchical";
  }): {
    namespace?: string;
    namespaces?: string[];
    namespacePrefix?: string;
    includeSharedScope?: boolean;
  } {
    const out: {
      namespace?: string;
      namespaces?: string[];
      namespacePrefix?: string;
      includeSharedScope?: boolean;
    } = {};
    if (opts.namespace) out.namespace = opts.namespace;
    if (opts.namespaces) out.namespaces = opts.namespaces;
    if (opts.scope) {
      const composed = composeScope(opts.scope);
      if (opts.namespace || opts.scopeMatch === "exact") {
        out.namespace = composed;
      } else {
        out.namespacePrefix = composed;
      }
    }
    // Scoped-space union (company-brain container semantics): a
    // scope/namespace-filtered read always sees the shared `default`
    // namespace alongside the requested scope(s). Pass
    // `includeSharedScope: false` explicitly for the legacy exclusive
    // behavior. Unscoped searches are unaffected.
    if (
      (out.namespace !== undefined ||
        out.namespaces !== undefined ||
        out.namespacePrefix !== undefined) &&
      opts.includeSharedScope === undefined
    ) {
      out.includeSharedScope = true;
    } else if (opts.includeSharedScope !== undefined) {
      out.includeSharedScope = opts.includeSharedScope;
    }
    return out;
  }

  /**
   * Apply post-query sorting that the storage layer can't do natively
   * (e.g. trustScore when the query went through FTS which always
   * sorts by rank).
   *
   * The ranking-modulation chain (triple boost, effective importance,
   * Ebbinghaus reinforcement) is owned by `hybridSearch` these days —
   * see {@link applyRankingModulators} — so this method only runs it for
   * the keyword-only path, where `hybridSearch` is never reached. On the
   * hybrid path the incoming array is already modulated and is passed
   * through untouched (the `rankingModulated` WeakSet tells the two
   * apart).
   */
  private postSortResults(
    results: ScoredMemory[],
    filter: SearchFilter,
  ): ScoredMemory[] {
    const first = results[0];
    const boosted =
      first !== undefined && this.rankingModulated.has(first)
        ? results
        : this.applyRankingModulators(results, filter);
    if (filter.sortBy === "trustScore") {
      const order = filter.sortOrder ?? "desc";
      const sorted = [...boosted].sort((a, b) =>
        order === "desc"
          ? b.node.trustScore - a.node.trustScore
          : a.node.trustScore - b.node.trustScore,
      );
      return sorted;
    }
    return boosted;
  }

  /**
   * The shared ranking-modulation chain: everything that re-ranks a
   * fused result set AFTER relevance. Runs inside `hybridSearch`'s
   * post-fusion stages so every caller of the hybrid pipeline —
   * `search()`, `contextPack()`, `multiStreamSearch()`, the store-time
   * evidence pass — ranks identically instead of `search()` alone.
   *
   * Three independent, individually-gated stages:
   *
   *  1. TRIPLE BOOST (`experimental.tripleExtraction`) — ×1.15 when a
   *     memory's stored triples match the query's triples.
   *  2. EFFECTIVE IMPORTANCE (`config.importance`, opt-in) — a bounded
   *     multiplicative factor from `computeEffectiveImportance()`, so
   *     recency decay and access reinforcement modulate ranking the same
   *     way they already modulate eviction and archival.
   *  3. EBBINGHAUS REINFORCEMENT (`experimental.ebbinghaus`) — a small
   *     additive forgetting-curve term, plus the access-counter bump.
   *
   * Every stage is off unless its own config says otherwise, and stage 2
   * additionally requires the `importance` block to be non-empty — so an
   * unconfigured instance passes its exact input array through.
   */
  private applyRankingModulators(
    results: ScoredMemory[],
    filter: SearchFilter,
    opts?: { preserveOrder?: boolean },
  ): ScoredMemory[] {
    if (results.length === 0) return results;
    // When the reranker ran, its ordering IS the ranking (see
    // hybridSearch): re-sorting by raw score would mix the head's
    // sigmoid CE scale with the tail's fused scale. Score adjustments
    // still apply in place — only the re-sort is suppressed.
    const preserveOrder = opts?.preserveOrder === true;

    let scored = results;
    let modulated = false;

    // (1) Experimental: triple-aware retrieval boosting. If triple
    // extraction is enabled, boost results whose stored triples match
    // the query's triples (Memori-style write-time structuring).
    if (this.config.experimental?.tripleExtraction && filter.query) {
      const boosted = this.applyTripleBoost(scored, filter.query);
      if (boosted !== scored) {
        scored = boosted;
        modulated = true;
      }
    }

    // (2) Effective importance: recency decay + access reinforcement,
    // resolved only when the user configured the `importance` block.
    const importance = this.resolveImportanceRanking();
    if (importance) {
      const now = Date.now();
      const weight = importance.rankingWeight ?? DEFAULT_IMPORTANCE_RANK_WEIGHT;
      if (weight > 0) {
        scored = scored.map((r) => {
          const factor = importanceRankFactor(
            computeEffectiveImportance(r.node, now, importance),
            weight,
          );
          if (factor === 1) return r;
          return {
            ...r,
            score: r.score * factor,
            scores: r.scores
              ? { ...r.scores, hybrid: r.score * factor }
              : r.scores,
          };
        });
        if (!preserveOrder) scored = scored.sort(compareScoredMemories);
        modulated = true;
      }
    }

    // (3) Experimental: Ebbinghaus reinforcement (MemoryBank). Blend the
    // forgetting-curve score as a small additive term.
    if (this.config.experimental?.ebbinghaus) {
      const now = Date.now();
      scored = scored.map((r) => ({
        ...r,
        score: r.score + EBBINGHAUS_WEIGHT * recallStrength(r.node, now),
      }));
      if (!preserveOrder) scored = scored.sort((a, b) => b.score - a.score);
      // Fire-and-forget: bump access counters for reinforcement.
      this.bumpAccessCounters(scored).catch(() => {});
      modulated = true;
    }

    // (4) Relative-time anchoring: "10 days ago" promotes memories from the
    // implied window above memories outside it, preserving semantic order
    // within each group. Only runs when the query actually carries such an
    // expression, so it costs nothing otherwise.
    const anchor = this.resolveRelativeTimeAnchor(filter);
    if (anchor) {
      const anchored = applyRelativeTimeAnchor(scored, anchor);
      if (anchored.moved > 0) {
        scored = anchored.results;
        modulated = true;
      }
    }

    // (5) Opt-in: chronological neighbour expansion. Fills the tail with the
    // memories immediately before/after existing hits, which is where
    // "what did we decide in that session" answers usually sit.
    if (filter.sessionNeighbours) {
      const options =
        typeof filter.sessionNeighbours === "object"
          ? filter.sessionNeighbours
          : {};
      const limit = filter.limit ?? 20;
      if (!options.onlyWhenIncomplete || scored.length < limit) {
        const expanded = expandToTemporalNeighbours(scored, limit, {
          radius: options.radius,
          injected: options.maxInjected,
        });
        if (expanded.injected > 0) {
          scored = expanded.results;
          modulated = true;
        }
      }
    }

    // (6) Outcome-conditioned ranking: memories that actually helped in
    // past tasks get a bounded promotion; ones used in failed tasks get a
    // demotion. No-op until feedback exists, so historical ranking is
    // byte-for-byte unchanged on an empty feedback store.
    const feedback = this.resolveOutcomeFeedback(filter);
    if (feedback) {
      let adjusted = false;
      scored = scored
        .map((r) => {
          const stat = this.recallStats.get(r.node.id);
          if (!stat || stat.observations < feedback.minObservations) return r;
          const multiplier = outcomeMultiplier(
            utilityFromStat(stat),
            feedback.weight,
          );
          if (multiplier === 1) return r;
          adjusted = true;
          return {
            ...r,
            score: r.score * multiplier,
            scores: r.scores
              ? {
                  ...r.scores,
                  outcomeUtility: multiplier,
                  ...(r.scores.hybrid !== undefined
                    ? { hybrid: r.scores.hybrid * multiplier }
                    : {}),
                }
              : { outcomeUtility: multiplier },
          };
        })
        .sort(compareScoredMemories);
      if (adjusted) modulated = true;
    }

    if (!modulated) return scored;
    for (const entry of scored) this.rankingModulated.add(entry);
    return scored;
  }

  /**
   * Resolve the query's relative-time expression to an absolute window.
   *
   * The reference instant is "now" for a live query. A caller replaying
   * history (`filter.validAt`) gets that instant instead, so anchoring is
   * evaluated from the perspective of the question's own moment rather than
   * today's clock.
   *
   * @returns The window, or null when the query has no relative expression
   *   or anchoring is switched off.
   */
  private resolveRelativeTimeAnchor(
    filter: SearchFilter,
  ): { at: number; windowDays: number } | null {
    if (filter.relativeTimeBoost === false) return null;
    if (!filter.query) return null;
    const reference = new Date(filter.validAt ?? Date.now());
    if (Number.isNaN(reference.getTime())) return null;
    const offset = parseRelativeAgo(filter.query, reference);
    if (!offset) return null;
    return { at: offset.at.getTime(), windowDays: offset.windowDays };
  }

  /**
   * Resolve the effective-importance config for ranking / eviction /
   * archival, or `null` when the user left it unconfigured.
   *
   * The constructor normalises `config.importance` to `{}`, so "unset"
   * and "explicitly empty" are indistinguishable there — and BOTH must
   * keep the historical behaviour (raw `node.importance`) exactly, since
   * this is a published SDK. An object carrying at least one defined
   * field is therefore the opt-in signal.
   *
   * @returns The configured tuning block, or `null` for "use raw importance".
   */
  private resolveImportanceRanking(): ImportanceConfig | null {
    // Widened to the all-optional shape: the resolved config declares
    // every field as present, but the caller may have passed `{}`.
    const cfg = this.config.importance as ImportanceConfig | undefined;
    if (!cfg) return null;
    for (const value of Object.values(cfg)) {
      if (value !== undefined) return cfg;
    }
    return null;
  }

  /**
   * Bump accessCount and lastAccessed for retrieved nodes (Ebbinghaus
   * reinforcement). Fire-and-forget; failures are ignored.
   *
   * MUST go through the storage adapter's `recordAccess` — never
   * `updateNode`. `updateNode` stamps `updatedAt = Date.now()` and
   * ignores the `accessCount`/`lastAccessed` fields in its UPDATE
   * statement, so routing read telemetry through it did both of these:
   *
   *  1. Every search rewrote `updated_at` on up to 10 nodes without a
   *     tamper-log entry, so `verifyTamperLog` reported the whole store
   *     as "edited without logging" (false tamper alarm on a plain read).
   *     It also made recalled memories look freshly written to recency
   *     ordering, sync last-write-wins, and the embedding-freshness
   *     check (`info.updatedAt >= node.updatedAt` → needless re-embed).
   *  2. The `accessCount`/`lastAccessed` it passed were silently dropped —
   *     both fields are absent from `updateNode`'s UPDATE statement — so
   *     every search paid a full row rewrite (plus tag/entity index
   *     resync) to persist none of its own telemetry.
   *
   * Adapters without `recordAccess` skip reinforcement (fail-open).
   */
  private async bumpAccessCounters(results: ScoredMemory[]): Promise<void> {
    const recordAccess = this.storage.recordAccess?.bind(this.storage);
    if (!recordAccess) return;
    // Only bump the top 10 (not all candidates) to avoid reinforcing
    // low-relevance results.
    for (const r of results.slice(0, 10)) {
      try {
        await recordAccess(r.node.id);
      } catch {
        // Ignore individual failures
      }
    }
  }

  /**
   * Boost results whose stored triples match the query's triples.
   * Matching triples get a 15% score boost.
   */
  private applyTripleBoost(
    results: ScoredMemory[],
    query: string,
  ): ScoredMemory[] {
    const queryTriples = extractTriples(query);
    if (queryTriples.length === 0) return results;

    return results
      .map((r) => {
        const storedTriples = (r.node.metadata?.triples ?? []) as Array<{
          subject: string;
          predicate: string;
          object: string;
        }>;
        if (storedTriples.length === 0) return r;
        if (triplesMatch(queryTriples, storedTriples)) {
          return { ...r, score: r.score * 1.15 };
        }
        return r;
      })
      .sort((a, b) => b.score - a.score);
  }

  /**
   * Permanently forget a memory and all its connected edges.
   *
   * @param id — Memory node ID to forget.
   * @returns `true` if the memory existed and was deleted.
   */
  /**
   * Ingest a file or a folder of documents into memory.
   *
   * Markdown, text, CSV, JSON, YAML and HTML are parsed natively; PDF needs
   * the optional `unpdf` package. Ingestion is incremental: unchanged files
   * are skipped, changed files replace their old chunks, and deleted files
   * remove theirs. Pass `{ watch: true }` to `watchPath` for live sync.
   */
  async ingest(
    target: string,
    options: IngestOptions = {},
  ): Promise<IngestResult> {
    this.assertInit();
    return ingestPath(this, target, options);
  }

  /**
   * Extract explicit preference statements ("I love X", "I hate Y") and store
   * them as `preference` memories tagged `preference`.
   *
   * They are kept separate so `searchPreferences` can fetch them when a
   * question asks for a recommendation, where the question's words rarely
   * overlap with the stored statement.
   */
  async capturePreferences(
    text: string,
    opts: { namespace?: string; sourceId?: string; limit?: number } = {},
  ): Promise<MemoryNode[]> {
    this.assertInit();
    const extracted = extractPreferences(text, opts.limit ?? 20);
    const nodes: MemoryNode[] = [];
    for (const preference of extracted) {
      const { node } = await this.store(preference.statement, {
        type: "preference",
        importance: 0.85,
        tags: ["preference", "auto-extracted"],
        ...(opts.namespace ? { namespace: opts.namespace } : {}),
        metadata: {
          kind: "preference",
          polarity: preference.polarity,
          ...(opts.sourceId ? { sourceId: opts.sourceId } : {}),
        },
      });
      nodes.push(node);
    }
    return nodes;
  }

  /** Search only auto-captured or manually stored preference memories. */
  async searchPreferences(
    query: string,
    opts: { namespace?: string; limit?: number } = {},
  ): Promise<ScoredMemory[]> {
    this.assertInit();
    const limit = opts.limit ?? 5;
    const namespace = opts.namespace;
    const hits = await this.search({
      query,
      limit,
      tags: ["preference"],
      ...(namespace ? { namespace } : {}),
    });
    if (hits.length >= limit) return hits;

    // Questions like "what would I enjoy?" share no words with "User prefers
    // hiking in the rain". Fall back to the preference pool by importance and
    // recency so taste questions still get evidence.
    const seen = new Set(hits.map((hit) => hit.node.id));
    const fallback = (await this.listByTag("preference"))
      .filter(
        (node) =>
          !seen.has(node.id) &&
          (namespace === undefined || node.namespace === namespace),
      )
      .sort((a, b) => b.importance - a.importance || b.updatedAt - a.updatedAt)
      .slice(0, limit - hits.length)
      .map((node) => ({ node, score: 0 }));
    return [...hits, ...fallback];
  }

  async forget(id: string): Promise<boolean> {
    this.assertInit();

    // Capture the content before deletion: the tamper log records the
    // hash of what was removed, so a deletion is provable later.
    const doomed = this.storage.peekNode
      ? await this.storage.peekNode(id)
      : null;
    const deleted = await this.storage.deleteNode(id);
    if (deleted) {
      this.graph.removeNode(id);
      // Deleted memories must not keep accumulating utility evidence.
      this.recallStats.delete(id);
      for (const [batchId, batch] of this.recallBatches) {
        if (!batch.memoryIds.includes(id)) continue;
        const next = {
          ...batch,
          memoryIds: batch.memoryIds.filter((memoryId) => memoryId !== id),
        };
        this.recallBatches.set(batchId, next);
      }
      this.emit("node:deleted", id);
      this.invalidateSearchCache();
      if (doomed) await this.logMutation("forget", doomed);
    }
    return deleted;
  }

  /**
   * Delete every memory that came from one source — a file, folder, URL,
   * import id, harness, or `source` value. Useful for GDPR-style
   * source-scoped erasure and for re-ingesting a document from scratch.
   *
   * Each deletion goes through {@link forget}, so it writes a hash-chained
   * tombstone and can be proven later with {@link proveForget}.
   */
  async forgetSource(
    source: string,
    opts: ForgetSourceOptions = {},
  ): Promise<ForgetSourceResult> {
    this.assertInit();
    const needle = source.trim();
    if (!needle) throw new Error("forgetSource requires a non-empty source.");

    const fields = opts.field
      ? [opts.field]
      : ["sourcePath", "sourceId", "url", "source"];
    const matches = this.graph.getAllNodes().filter((node) => {
      if (opts.namespace !== undefined && node.namespace !== opts.namespace) {
        return false;
      }
      const values: unknown[] = fields.map((field) => node.metadata?.[field]);
      if (!opts.field) values.push(node.harness);
      return values.some((value) => {
        if (typeof value !== "string") return false;
        return opts.prefix === true
          ? value.startsWith(needle)
          : value === needle;
      });
    });

    const nodeIds = matches.map((node) => node.id);
    if (opts.dryRun === true) {
      return {
        source: needle,
        field: opts.field ?? null,
        prefix: opts.prefix === true,
        dryRun: true,
        matched: matches.length,
        deleted: 0,
        nodeIds,
        certificates: [],
      };
    }

    const certificates: DeletionCertificate[] = [];
    let deleted = 0;
    for (const node of matches) {
      if (!(await this.forget(node.id))) continue;
      deleted += 1;
      const certificate = await this.proveForget(node.id);
      if (certificate) certificates.push(certificate);
    }

    return {
      source: needle,
      field: opts.field ?? null,
      prefix: opts.prefix === true,
      dryRun: false,
      matched: matches.length,
      deleted,
      nodeIds,
      certificates,
    };
  }

  /**
   * Whether a memory is present, deleted (with a proof-of-forgetting
   * certificate), or unknown to this store.
   */
  async deletionStatus(nodeId: string): Promise<DeletionStatusResult> {
    this.assertInit();
    const certificate = await this.proveForget(nodeId);
    if (certificate) {
      return { nodeId, status: "deleted", certificate };
    }
    const present =
      this.graph.getNode(nodeId) !== undefined ||
      (this.storage.peekNode
        ? (await this.storage.peekNode(nodeId)) !== null
        : false);
    return {
      nodeId,
      status: present ? "present" : "unknown",
      certificate: null,
    };
  }

  /**
   * A short, maintained brief about one subject (a person, project, or
   * topic). Open items are what still needs action; closed items are kept
   * for audit but dropped from the prompt by policy. Recomputed on read —
   * there is no second copy to drift.
   */
  async brief(opts: BriefOptions): Promise<MemoryBrief> {
    this.assertInit();
    const subject = opts.subject?.trim();
    if (!subject) throw new Error("brief requires a non-empty subject.");
    const limit = Math.max(1, Math.floor(opts.limit ?? 40));
    const hits = await this.search({
      query: subject,
      limit,
      ...(opts.namespace !== undefined ? { namespace: opts.namespace } : {}),
    });

    const open: BriefItem[] = [];
    const closed: BriefItem[] = [];
    for (const hit of hits) {
      const node = hit.node;
      const tags = node.tags.map((tag) => tag.toLowerCase());
      const status = String(
        (node.metadata?.status as string | undefined) ?? "",
      ).toLowerCase();
      const text = node.content.toLowerCase();
      const closedSignal =
        tags.find((tag) =>
          ["done", "resolved", "closed", "completed", "shipped"].includes(tag),
        ) ??
        (["done", "resolved", "closed", "completed", "shipped"].includes(status)
          ? `status=${status}`
          : null) ??
        (/\b(done|resolved|completed|shipped|closed)\b/.test(text)
          ? "text says done"
          : null);
      const openSignal =
        tags.find((tag) =>
          ["open", "todo", "blocked", "waiting", "next"].includes(tag),
        ) ??
        (["open", "pending", "blocked", "waiting"].includes(status)
          ? `status=${status}`
          : null) ??
        (/\b(todo|pending|blocked|waiting|next step|need to)\b/.test(text)
          ? "text signals action"
          : null);

      const item: BriefItem = {
        id: node.id,
        content: node.content,
        type: node.type,
        tags: node.tags,
        trustScore: node.trustScore,
        reason: closedSignal
          ? `closed: ${closedSignal}`
          : openSignal
            ? `open: ${openSignal}`
            : "open: no resolved signal",
      };
      if (closedSignal) closed.push(item);
      else open.push(item);
    }

    return {
      subject,
      generatedAt: Date.now(),
      open,
      closed: opts.includeClosed === false ? [] : closed,
      policy: {
        rewrite: "on-read",
        dropClosedFromPrompt: true,
        note: "The brief is recomputed from live memories each read; inject only `open`. Close an item by tagging it done/resolved or setting metadata.status.",
      },
    };
  }

  /**
   * Save a knowledge page: a named query plus optional pinned memories.
   * Definitions live next to the database; rendered content is not stored.
   */
  async savePage(input: {
    name: string;
    title?: string;
    query: string;
    pinnedIds?: string[];
    maxItems?: number;
    namespace?: string;
  }): Promise<KnowledgePageDef> {
    this.assertInit();
    return savePageDef(this.config.dbPath, input);
  }

  /** List saved knowledge pages, alphabetically. */
  async listPages(): Promise<KnowledgePageDef[]> {
    this.assertInit();
    return listPageDefs(this.config.dbPath);
  }

  /** Render one knowledge page from live memory. */
  async readPage(name: string): Promise<KnowledgePage> {
    this.assertInit();
    const def = await getPageDef(this.config.dbPath, name);
    if (!def) throw new Error(`Knowledge page not found: ${name}`);
    const source: PageSource = {
      search: (input) => this.search(input),
      getNode: (id) => this.graph.getNode(id),
    };
    return renderPage(source, def);
  }

  /** Delete one saved knowledge page. Returns false when absent. */
  async deletePage(name: string): Promise<boolean> {
    this.assertInit();
    return deletePageDef(this.config.dbPath, name);
  }

  /**
   * Generate a summary of all stored memories.
   *
   * Concatenates all node summaries and produces an extractive
   * summary of the combined text.
   *
   * @returns A summary string.
   */
  async summarize(): Promise<string> {
    this.assertInit();

    const nodes = this.graph.getAllNodes();
    if (nodes.length === 0) return "No memories stored.";

    const combined = nodes.map((n) => n.summary).join(". ");
    return extractiveSummary(combined);
  }

  /**
   * Manually create a link (edge) between two memories.
   *
   * @param sourceId — Source node ID.
   * @param targetId — Target node ID.
   * @param relation — Semantic relation type.
   * @param weight   — Edge weight [0, 1].
   * @returns The created edge.
   */
  async link(
    sourceId: string,
    targetId: string,
    relation: MemoryEdge["relation"] = "relates_to",
    weight = 0.5,
  ): Promise<MemoryEdge> {
    this.assertInit();

    const source = this.graph.getNode(sourceId);
    const target = this.graph.getNode(targetId);
    if (!source) throw new Error(`Node not found: ${sourceId}`);
    if (!target) throw new Error(`Node not found: ${targetId}`);

    const edge = this.graph.addEdge({ sourceId, targetId, relation, weight });
    try {
      await this.storage.saveEdge(edge);
    } catch (error) {
      this.graph.removeEdge(edge.id);
      throw error;
    }
    this.emit("edge:created", edge);
    return edge;
  }

  // -----------------------------------------------------------------------
  // TTL API
  // -----------------------------------------------------------------------

  /**
   * Set a time-to-live on a memory node.
   *
   * @param id — Memory node ID.
   * @param seconds — TTL in seconds from now.
   */
  async setTTL(id: string, seconds: number): Promise<void> {
    this.assertInit();
    await this.storage.setTTL(id, seconds);
    // Use the side-effect-free read — TTL changes must not bump
    // access_count, which would otherwise distort LRU eviction.
    const updated = await this.storage.peekNode!(id);
    if (!updated) throw new Error(`Node not found: ${id}`);
    this.graph.updateNode(updated);
    await this.logMutation("update", updated);
  }

  /**
   * Clear the TTL on a memory node (make it persist indefinitely).
   *
   * @param id — Memory node ID.
   */
  async clearTTL(id: string): Promise<void> {
    this.assertInit();
    await this.storage.clearTTL(id);
    const updated = await this.storage.peekNode!(id);
    if (!updated) throw new Error(`Node not found: ${id}`);
    this.graph.updateNode(updated);
    await this.logMutation("update", updated);
  }

  // ---------------------------------------------------------------------------
  // Tags API
  // ---------------------------------------------------------------------------

  /**
   * Add tags to a memory node.
   *
   * @param id — Memory node ID.
   * @param tags — Tags to add.
   */
  async tag(id: string, tags: string[]): Promise<void> {
    this.assertInit();
    // Side-effect-free read — tag updates are not retrievals.
    const node = await this.storage.peekNode!(id);
    if (!node) throw new Error(`Node not found: ${id}`);

    const merged = [...new Set([...node.tags, ...tags])];
    await this.updateNodeLogged(id, { tags: merged });

    const updated = await this.storage.peekNode!(id);
    if (updated) this.graph.updateNode(updated);
  }

  /**
   * Remove tags from a memory node.
   *
   * @param id — Memory node ID.
   * @param tags — Tags to remove.
   */
  async untag(id: string, tags: string[]): Promise<void> {
    this.assertInit();
    const node = await this.storage.peekNode!(id);
    if (!node) throw new Error(`Node not found: ${id}`);

    const tagSet = new Set(tags);
    const filtered = node.tags.filter((t) => !tagSet.has(t));
    await this.updateNodeLogged(id, { tags: filtered });

    const updated = await this.storage.peekNode!(id);
    if (updated) this.graph.updateNode(updated);
  }

  /**
   * List all memories with a specific tag.
   *
   * @param tag — Tag to filter by.
   * @returns Array of memory nodes with the tag.
   */
  async listByTag(tag: string): Promise<MemoryNode[]> {
    this.assertInit();
    return this.storage.queryNodesByTag(tag);
  }

  // -----------------------------------------------------------------------
  // Export API
  // -----------------------------------------------------------------------

  /**
   * Export memories in the specified format.
   */
  async export(opts: ExportOptions = {}): Promise<ExportResult> {
    this.assertInit();

    const format = opts.format ?? "json";
    let nodes: MemoryNode[];

    if (opts.tag) {
      nodes = await this.storage.queryNodesByTag(opts.tag);
    } else {
      nodes = this.graph.getAllNodes();
    }

    if (format === "json") {
      const data = JSON.stringify(nodes, null, 2);
      return { format, data, count: nodes.length };
    }

    // markdown or obsidian
    const { mkdirSync, writeSync, openSync, closeSync, existsSync } =
      await import("fs");
    const { join } = await import("path");
    const outputDir = opts.output ?? "./memos-export";
    mkdirSync(outputDir, { recursive: true });

    const usedFilenames = new Set<string>();
    for (const node of nodes) {
      // Ids become filenames: never let one carry a path separator. Two ids
      // can sanitize to the same filename — suffix instead of overwriting.
      // Existing files in the output dir count as used too: an export must
      // never clobber an unrelated note from an earlier export.
      const base = node.id.replace(/[^A-Za-z0-9._-]/g, "_");
      let filename = `${base}.md`;
      let suffix = 2;
      while (
        usedFilenames.has(filename) ||
        existsSync(join(outputDir, filename))
      ) {
        filename = `${base}-${suffix++}.md`;
      }
      usedFilenames.add(filename);
      const filepath = join(outputDir, filename);
      const content = this.nodeToMarkdown(node, format);
      const fd = openSync(filepath, "w");
      writeSync(fd, content);
      closeSync(fd);
    }

    return { format, data: outputDir, count: nodes.length };
  }

  /**
   * Materialize memories as a browsable Markdown tree.
   *
   * Layout: `<dir>/<namespace>/<YYYY>/<MM>/<slug>-<id>.md`, with YAML
   * frontmatter carrying the memory identity and tags. Unlike `export()`,
   * this writes a `.memfs-manifest.json` of content hashes so a later
   * {@link memfsSync} can tell which side changed.
   */
  async memfsExport(
    dir: string,
    opts: { namespace?: string } = {},
  ): Promise<MemFSSyncStats> {
    this.assertInit();
    const { existsSync, mkdirSync } = await import("node:fs");
    const memfs = await import("./memfs.js");
    const stats = memfs.emptyMemFSSyncStats();
    mkdirSync(dir, { recursive: true });
    const manifest = memfs.readMemFSManifest(dir);
    const nodes = this.graph
      .getAllNodes()
      .filter(
        (node) =>
          opts.namespace === undefined || node.namespace === opts.namespace,
      );

    for (const node of nodes) {
      const entry = manifest.files[node.id];
      const relative = entry?.path ?? memfs.memfsRelativePath(node);
      const text = memfs.serializeMemFSNode(node);
      const hash = memfs.hashMemFSContent(text);
      const abs = memfs.memfsAbsolutePath(dir, relative);
      if (entry && entry.hash === hash && existsSync(abs)) {
        stats.skipped++;
        continue;
      }
      memfs.writeMemFSFile(dir, relative, text);
      manifest.files[node.id] = {
        id: node.id,
        path: relative,
        hash,
        memoryUpdatedAt: node.updatedAt,
      };
      stats.written++;
    }

    manifest.syncedAt = Date.now();
    memfs.writeMemFSManifest(dir, manifest);
    return stats;
  }

  /**
   * Summarize what `memfsSync` would change without writing anything.
   */
  async memfsStatus(
    dir: string,
    opts: { namespace?: string } = {},
  ): Promise<MemFSStatus> {
    this.assertInit();
    const { existsSync, readFileSync } = await import("node:fs");
    const memfs = await import("./memfs.js");
    const manifest = memfs.readMemFSManifest(dir);
    const nodes = this.graph
      .getAllNodes()
      .filter(
        (node) =>
          opts.namespace === undefined || node.namespace === opts.namespace,
      );
    const byId = new Map(nodes.map((node) => [node.id, node]));

    let pendingWrites = 0;
    let pendingCreates = 0;
    let pendingUpdates = 0;
    let conflicts = 0;
    const files = memfs.listMemFSFiles(dir);

    for (const relative of files) {
      const abs = memfs.memfsAbsolutePath(dir, relative);
      let text: string;
      try {
        text = readFileSync(abs, "utf8");
      } catch {
        continue;
      }
      const parsed = memfs.parseMemFSFile(text);
      const hash = memfs.hashMemFSContent(text);
      const node = parsed.id ? byId.get(parsed.id) : undefined;
      const entry = parsed.id ? manifest.files[parsed.id] : undefined;
      if (!node) {
        pendingCreates++;
        continue;
      }
      if (!entry) {
        pendingUpdates++;
        continue;
      }
      const fileChanged = hash !== entry.hash;
      const memoryChanged = node.updatedAt > entry.memoryUpdatedAt;
      if (fileChanged && memoryChanged) conflicts++;
      else if (fileChanged) pendingUpdates++;
      else if (memoryChanged) pendingWrites++;
    }

    let pendingDeletes = 0;
    for (const entry of Object.values(manifest.files)) {
      if (!existsSync(memfs.memfsAbsolutePath(dir, entry.path))) {
        pendingDeletes++;
      }
    }

    return {
      tracked: Object.keys(manifest.files).length,
      files: files.length,
      pendingWrites,
      pendingCreates,
      pendingUpdates,
      pendingDeletes,
      conflicts,
    };
  }

  /**
   * Bidirectional sync between the store and a MemFS directory.
   *
   * - Edited files update their memory (content + tags).
   * - New files create memories and are renamed to the canonical path.
   * - Memory-side changes rewrite the file.
   * - When both sides changed, `conflict` decides: `"memory"` (default)
   *   backs up the edited file and rewrites it, `"file"` updates the
   *   memory, `"skip"` leaves both untouched and reports the conflict.
   * - With `prune: true`, memories whose files were removed are deleted.
   */
  async memfsSync(
    dir: string,
    opts: MemFSSyncOptions = {},
  ): Promise<MemFSSyncStats> {
    this.assertInit();
    const fs = await import("node:fs");
    const memfs = await import("./memfs.js");
    fs.mkdirSync(dir, { recursive: true });
    const manifest = memfs.readMemFSManifest(dir);
    const stats = memfs.emptyMemFSSyncStats();
    const policy = opts.conflict ?? "memory";
    const byId = new Map(
      this.graph
        .getAllNodes()
        .filter(
          (node) =>
            opts.namespace === undefined || node.namespace === opts.namespace,
        )
        .map((node) => [node.id, node]),
    );
    const seen = new Set<string>();

    // Pass 1: filesystem -> memory.
    for (const relative of memfs.listMemFSFiles(dir)) {
      const abs = memfs.memfsAbsolutePath(dir, relative);
      let text: string;
      try {
        text = fs.readFileSync(abs, "utf8");
      } catch (error) {
        stats.errors.push(`${relative}: ${String(error)}`);
        continue;
      }
      const parsed = memfs.parseMemFSFile(text);
      const hash = memfs.hashMemFSContent(text);
      const node = parsed.id ? byId.get(parsed.id) : undefined;
      const entry = parsed.id ? manifest.files[parsed.id] : undefined;

      if (!node) {
        if (parsed.content.length === 0) {
          stats.skipped++;
          continue;
        }
        const { node: created } = await this.store(parsed.content, {
          type: memfs.coerceMemoryType(parsed.type),
          tags: parsed.tags,
        });
        const canonical = memfs.memfsRelativePath(created);
        const serialized = memfs.serializeMemFSNode(created);
        memfs.writeMemFSFile(dir, canonical, serialized);
        if (canonical !== relative) fs.rmSync(abs, { force: true });
        manifest.files[created.id] = {
          id: created.id,
          path: canonical,
          hash: memfs.hashMemFSContent(serialized),
          memoryUpdatedAt: created.updatedAt,
        };
        byId.set(created.id, created);
        stats.created++;
        continue;
      }

      const fileChanged = !entry || hash !== entry.hash;
      if (!fileChanged) {
        // File unchanged, but the memory may have changed since export.
        seen.add(node.id);
        if (entry && node.updatedAt > entry.memoryUpdatedAt) {
          const serialized = memfs.serializeMemFSNode(node);
          fs.writeFileSync(abs, serialized, "utf8");
          manifest.files[node.id] = {
            id: node.id,
            path: relative,
            hash: memfs.hashMemFSContent(serialized),
            memoryUpdatedAt: node.updatedAt,
          };
          stats.written++;
        } else {
          stats.skipped++;
        }
        continue;
      }
      seen.add(node.id);
      const memoryChanged = !entry || node.updatedAt > entry.memoryUpdatedAt;

      if (memoryChanged && policy === "skip") {
        stats.conflicts++;
        stats.conflictPaths.push(relative);
        continue;
      }

      if (memoryChanged && policy !== "file") {
        const backup = abs.replace(/\.md$/i, `.conflict-${Date.now()}.md`);
        fs.copyFileSync(abs, backup);
        const serialized = memfs.serializeMemFSNode(node);
        fs.writeFileSync(abs, serialized, "utf8");
        manifest.files[node.id] = {
          id: node.id,
          path: relative,
          hash: memfs.hashMemFSContent(serialized),
          memoryUpdatedAt: node.updatedAt,
        };
        stats.conflicts++;
        stats.conflictPaths.push(relative);
        stats.written++;
        continue;
      }

      const updated = await this.update(node.id, {
        content: parsed.content,
        tags: parsed.tags,
      });
      manifest.files[node.id] = {
        id: node.id,
        path: relative,
        hash,
        memoryUpdatedAt: updated?.updatedAt ?? Date.now(),
      };
      stats.updated++;
    }

    // Pass 2: memory -> filesystem for nodes the file pass did not see.
    for (const node of byId.values()) {
      if (seen.has(node.id)) continue;
      const entry = manifest.files[node.id];
      const relative = entry?.path ?? memfs.memfsRelativePath(node);
      const abs = memfs.memfsAbsolutePath(dir, relative);
      // With prune enabled, a missing file is a deletion request, not a
      // reason to recreate it.
      if (opts.prune && !fs.existsSync(abs)) continue;
      const serialized = memfs.serializeMemFSNode(node);
      const hash = memfs.hashMemFSContent(serialized);
      if (entry && entry.hash === hash && fs.existsSync(abs)) {
        stats.skipped++;
        continue;
      }
      memfs.writeMemFSFile(dir, relative, serialized);
      manifest.files[node.id] = {
        id: node.id,
        path: relative,
        hash,
        memoryUpdatedAt: node.updatedAt,
      };
      stats.written++;
    }

    // Pass 3: prune memories whose files were removed.
    if (opts.prune) {
      for (const [id, entry] of Object.entries(manifest.files)) {
        const abs = memfs.memfsAbsolutePath(dir, entry.path);
        if (fs.existsSync(abs)) continue;
        const deleted = await this.forget(id);
        if (deleted) {
          delete manifest.files[id];
          stats.deleted++;
        }
      }
    }

    manifest.syncedAt = Date.now();
    memfs.writeMemFSManifest(dir, manifest);
    return stats;
  }

  /**
   * Check whether local file sources still match the hash recorded when
   * the memory was written.
   *
   * Groups memories by `metadata.sourcePath` (or `file://` URL), hashes each
   * file once, and reports `unchanged`, `drifted`, `missing`, `unreadable`,
   * or `unsupported` (remote URL / no recorded hash). With `stamp: true`,
   * writes `metadata.drift` on every affected memory.
   */
  async detectDrift(
    opts: {
      /** Base directory for relative `sourcePath` values. Default cwd. */
      root?: string;
      namespace?: string;
      stamp?: boolean;
    } = {},
  ): Promise<DriftReport> {
    this.assertInit();
    const drift = await import("./drift.js");
    const root = opts.root ?? process.cwd();
    const report = drift.emptyDriftReport();
    const grouped = new Map<string, MemoryNode[]>();

    for (const node of this.graph.getAllNodes()) {
      if (opts.namespace !== undefined && node.namespace !== opts.namespace) {
        continue;
      }
      const source = drift.sourceOf(node);
      if (!source) continue;
      report.scanned += 1;
      const list = grouped.get(source) ?? [];
      list.push(node);
      grouped.set(source, list);
    }

    for (const [source, nodes] of grouped) {
      const finding = await drift.checkSource(source, nodes, root);
      drift.addDriftFinding(report, finding);
      if (!opts.stamp) continue;
      const stamp = {
        status: finding.status,
        checkedAt: report.checkedAt,
        expectedHash: finding.expectedHash ?? null,
        actualHash: finding.actualHash ?? null,
      };
      for (const node of nodes) {
        await this.updateNodeLogged(node.id, {
          metadata: { ...(node.metadata ?? {}), drift: stamp },
        });
      }
    }

    return report;
  }

  // -----------------------------------------------------------------------
  // Experimental: Semantic Search
  // -----------------------------------------------------------------------

  /**
   * Import memories from a JSON file or directory of Markdown/Obsidian files.
   *
   * @param opts — Import options (source path, format).
   * @returns Import result with counts.
   */
  /**
   * Import memories from a third-party export: ChatGPT
   * (`conversations.json`), Claude (export directory or file), or Slack
   * (export directory). The parser sniffs each entry, maps messages to
   * timestamped memories, dedupes by content hash, and every item is
   * stored with `source: "external_data"` at the low-trust `imported`
   * provenance tier (pinned explicitly — a file cannot vouch for
   * itself) plus provenance tags (`imported`, `<source>`), so imported
   * memories are rankable but never outrank first-party facts, and the
   * write gate screens them with its stricter low-trust rules. By
   * default every item (including synthesized insights) is also held in
   * quarantine (`review:pending`) until a human approves it; file-supplied
   * tags never count toward `review.autoApproveTags`. `review: false`
   * lets items into recall immediately, still at the `imported` tier.
   * Imports never run event-update resolution: external data cannot
   * reschedule or cancel existing events.
   *
   * Vendor fields map onto the node as: export tags/categories → tags,
   * vendor metadata → `metadata.importMetadata` (nested so untrusted keys
   * can never collide with MemOS-internal metadata), vendor id →
   * `metadata.importId`, creation time → `validFrom`. A MemOS JSON
   * export (`source: "memos"`) also restores node id, `createdAt`,
   * type, validity window, namespace, pool, expiry deadline, and the
   * `metadata.event` schedule; re-importing ids that already exist is a
   * no-op (counted as skipped), already-expired memories are skipped,
   * and ids that are not filename-safe are replaced with fresh ones.
   *
   * With `synthesize: true`, a post-import pass extracts structured
   * decisions / preferences / milestones from the imported text using
   * rule-based heuristics (no LLM) and stores them as tagged memories.
   */
  async importExternal(opts: {
    /** Path to the export JSON file. Mutually exclusive with `data`. */
    file?: string;
    /** Pre-loaded export payload (JSON string or decoded value). */
    data?: unknown;
    /**
     * Path to an export directory. Required for `slack`; for
     * `chatgpt`/`claude` scans every `*.json`/`*.jsonl` file in the
     * directory. Mutually exclusive with `file`/`data`.
     */
    dir?: string;
    /** Parser hint. Default `"auto"` sniffs the shape. */
    source?: ExternalImportSource;
    namespace?: string;
    dryRun?: boolean;
    /** Safety cap on imported items. Default 500. */
    maxItems?: number;
    /** Extra tags applied to every imported memory. */
    tags?: string[];
    /**
     * Hold every imported memory in quarantine (`review:pending`) until
     * approved via the review queue. Default true; `false` admits items
     * to recall immediately (still at the low-trust `imported` tier).
     */
    review?: boolean;
    /**
     * Post-import synthesis pass: rule-based extraction of decisions,
     * preferences, and milestones into structured memories. Default
     * false.
     */
    synthesize?: boolean;
  }): Promise<{
    detected: DetectedExportSource;
    total: number;
    imported: number;
    skipped: number;
    dryRun: boolean;
    durationMs: number;
    sampleIds: string[];
    synthesized: { decisions: number; preferences: number; milestones: number };
  }> {
    this.assertInit();
    const start = Date.now();
    const dryRun = opts.dryRun ?? false;
    const maxItems = opts.maxItems ?? 500;
    const source = opts.source ?? "auto";

    let parsed;
    if (opts.dir) {
      if (source !== "chatgpt" && source !== "claude" && source !== "slack") {
        throw new Error(
          'importExternal with `dir` requires `source` to be "chatgpt", "claude", or "slack".',
        );
      }
      parsed = await parseExportDirectory(opts.dir, source, maxItems);
    } else {
      let payload: unknown = opts.data;
      if (payload === undefined && opts.file) {
        const { stat } = await import("node:fs/promises");
        const { size } = await stat(opts.file);
        if (size > MAX_IMPORT_FILE_BYTES) {
          throw new Error(
            `Export file ${opts.file} is ${Math.ceil(size / 1048576)} MiB; ` +
              `the single-file limit is ${MAX_IMPORT_FILE_BYTES / 1048576} MiB. ` +
              "Split it into smaller files (JSON Lines works) or import the export directory with `dir`.",
          );
        }
        payload = await readFile(opts.file, "utf8");
      }
      if (payload === undefined) {
        throw new Error("importExternal requires `file`, `data`, or `dir`.");
      }
      let decodeSkipped = 0;
      if (typeof payload === "string") {
        const decoded = decodeExportText(payload);
        if ("error" in decoded) {
          throw new Error(
            `${opts.file ?? "Import data"} is not valid JSON or JSON Lines: ${decoded.error}`,
          );
        }
        payload = decoded.value;
        decodeSkipped = decoded.skipped;
      }
      parsed = parseExternalMemoryExport(payload, source, maxItems);
      parsed.skipped += decodeSkipped;
    }

    const sampleIds: string[] = [];
    let imported = 0;
    let rejected = 0;
    const review = opts.review ?? true;
    const autoApproveTags = new Set(this.config.review.autoApproveTags ?? []);
    const storedNodes: Array<{ id: string; content: string }> = [];
    if (!dryRun) {
      // Re-imports must be idempotent even when the first pass remapped an
      // unsafe id: match on metadata.importId as well as the node id.
      // Scoped by namespace — importing the same export into a second
      // namespace must not skip memories stored only in the first.
      const knownImportIds = new Map<string, Set<string>>();
      for (const node of this.graph.getAllNodes()) {
        // A memos backup restore nests the original metadata under
        // importMetadata, so a remapped copy carries BOTH ids: its own
        // (generated) importId and the original export's. Index both or
        // replaying the original export after a restore duplicates the
        // memory. Vendor imports (mem0 etc.) also nest payload metadata
        // there, so only trust the nested id on identity-restored copies —
        // a vendor field named importId is not a memory id. (Restore
        // copies are stamped below; in a mixed auto-detected file the
        // shared importSource label can't be trusted.)
        const nested =
          node.metadata?.restoredIdentity === true &&
          isRecord(node.metadata?.importMetadata)
            ? node.metadata.importMetadata.importId
            : undefined;
        for (const importId of [node.metadata?.importId, nested]) {
          if (typeof importId === "string") {
            const set = knownImportIds.get(importId) ?? new Set<string>();
            set.add(node.namespace ?? "default");
            knownImportIds.set(importId, set);
          }
        }
      }
      for (const item of parsed.items) {
        const restore = item.restoreIdentity === true;
        const targetNamespace =
          opts.namespace ?? (restore ? item.namespace : undefined) ?? "default";
        // Only filename-safe ids are reused: exports write `<id>.md`.
        let restoreId =
          restore && item.id && isSafeNodeId(item.id) ? item.id : undefined;
        const existing = restoreId ? this.graph.getNode(restoreId) : undefined;
        if (
          // Namespace-scoped like the importId check below: restoring the
          // same export into a second namespace must not skip everything.
          (existing && (existing.namespace ?? "default") === targetNamespace) ||
          (item.id &&
            (knownImportIds.get(item.id)?.has(targetNamespace) ?? false))
        ) {
          rejected += 1; // Already present — re-import is idempotent.
          continue;
        }
        // Ids are globally unique: when the id is taken by another
        // namespace, fall back to a generated id (metadata.importId still
        // records the original, keeping re-imports idempotent) instead of
        // failing the store with a duplicate id.
        if (existing) restoreId = undefined;
        // Expiring memories keep their deadline; expired ones are dropped
        // and counted as skipped (dry-run previews count them the same).
        let ttl: number | undefined;
        if (restore && item.expiresAt !== undefined) {
          ttl = item.expiresAt - Math.floor(Date.now() / 1000);
          if (ttl <= 0) {
            rejected += 1;
            continue;
          }
        }
        // File-supplied tags never count toward review auto-approval; the
        // full original list is kept in metadata.importTags.
        const sourceTags = item.tags ?? [];
        const fileTags = review
          ? sourceTags.filter((tag) => !autoApproveTags.has(tag))
          : sourceTags;
        // Restored reminder schedule: event listings read metadata.event.
        const rawEvent = restore ? item.metadata?.event : undefined;
        const event =
          rawEvent &&
          typeof rawEvent === "object" &&
          !Array.isArray(rawEvent) &&
          typeof (rawEvent as Record<string, unknown>).at === "string"
            ? rawEvent
            : undefined;
        const namespace =
          opts.namespace ?? (restore ? item.namespace : undefined);
        // MemOS round-trips restore the exported window verbatim (null =
        // always valid); vendor exports map creation time → validFrom.
        const validFrom = restore ? item.validFrom : item.createdAt;
        try {
          const stored = await this.store(item.content, {
            source: "external_data",
            provenance: "imported",
            tags: [
              ...new Set([
                "imported",
                parsed.detected,
                ...fileTags,
                ...(opts.tags ?? []),
              ]),
            ],
            ...(namespace ? { namespace } : {}),
            ...(validFrom ? { validFrom } : {}),
            ...(review ? { review: true } : {}),
            eventUpdate: false,
            ...(restoreId ? { id: restoreId } : {}),
            ...(ttl !== undefined ? { ttl } : {}),
            ...(restore && item.pool ? { pool: item.pool as MemoryPool } : {}),
            ...(restore && item.createdAt ? { createdAt: item.createdAt } : {}),
            ...(restore && item.validTo !== undefined
              ? { validTo: item.validTo }
              : {}),
            ...(restore && item.type ? { type: item.type as MemoryType } : {}),
            metadata: {
              ...(event ? { event } : {}),
              importSource: parsed.detected,
              ...(restore ? { restoredIdentity: true } : {}),
              ...(item.id ? { importId: item.id } : {}),
              ...(fileTags.length !== sourceTags.length
                ? { importTags: sourceTags }
                : {}),
              ...(item.createdAt ? { importCreatedAt: item.createdAt } : {}),
              ...(item.author ? { importAuthor: item.author } : {}),
              ...(item.channel ? { importChannel: item.channel } : {}),
              ...(item.conversation
                ? { importConversation: item.conversation }
                : {}),
              ...(item.metadata ? { importMetadata: item.metadata } : {}),
            },
          });
          imported += 1;
          storedNodes.push({ id: stored.node.id, content: item.content });
          if (sampleIds.length < 5) sampleIds.push(stored.node.id);
        } catch {
          // Retain-filter, duplicate id, or other soft failure.
          rejected += 1;
        }
      }
    }

    // Post-import synthesis: rule-based extraction of decisions,
    // preferences, and milestones (no LLM). Runs on the imported items
    // (or the parsed items in dry-run, without storing).
    const synthesized = { decisions: 0, preferences: 0, milestones: 0 };
    if (opts.synthesize) {
      // Live synthesis reads only stored memories; the dry-run preview must
      // exclude the ones a live pass would skip (expired restores).
      const nowS = Math.floor(Date.now() / 1000);
      const synthesisInput = dryRun
        ? parsed.items.filter(
            (item) =>
              !(
                item.restoreIdentity === true &&
                item.expiresAt !== undefined &&
                item.expiresAt <= nowS
              ),
          )
        : storedNodes;
      const insights = synthesizeImportInsights(
        synthesisInput.map((item, i) => ({
          content: item.content,
          index: i,
        })),
      );
      for (const insight of insights) {
        synthesized[
          insight.kind === "decision"
            ? "decisions"
            : insight.kind === "preference"
              ? "preferences"
              : "milestones"
        ] += 1;
        if (!dryRun) {
          try {
            await this.store(insight.text, {
              source: "external_data",
              provenance: "imported",
              eventUpdate: false,
              ...(review ? { review: true } : {}),
              type: insight.kind === "preference" ? "preference" : "fact",
              tags: [
                "synthesized",
                "imported",
                parsed.detected,
                insight.kind,
                ...(opts.tags ?? []),
              ],
              ...(opts.namespace ? { namespace: opts.namespace } : {}),
              metadata: {
                importSource: parsed.detected,
                synthesized: true,
                synthesizedKind: insight.kind,
              },
            });
          } catch {
            // Soft failure — the count above already reflects detection.
          }
        }
      }
    }

    // Expired memories are skipped by a live restore; count them as skipped
    // in dry-run previews too so both modes report the same numbers.
    const nowSeconds = Math.floor(Date.now() / 1000);
    const expiredCount = parsed.items.filter(
      (item) =>
        item.restoreIdentity === true &&
        item.expiresAt !== undefined &&
        item.expiresAt <= nowSeconds,
    ).length;

    return {
      detected: parsed.detected,
      total: parsed.items.length,
      imported: dryRun ? 0 : imported,
      skipped: parsed.skipped + rejected + (dryRun ? expiredCount : 0),
      dryRun,
      durationMs: Date.now() - start,
      sampleIds,
      synthesized,
    };
  }

  // -----------------------------------------------------------------------
  // Procedural memory (self-editing instructions)
  // -----------------------------------------------------------------------

  private lessonStorage(): Pick<
    StorageAdapter,
    | "saveProceduralLesson"
    | "getProceduralLesson"
    | "updateProceduralLesson"
    | "listProceduralLessons"
  > {
    const s = this.storage;
    if (
      !s.saveProceduralLesson ||
      !s.getProceduralLesson ||
      !s.updateProceduralLesson ||
      !s.listProceduralLessons
    ) {
      throw new Error(
        "Procedural memory requires a storage adapter with procedural-lesson support (SQLiteStorage).",
      );
    }
    return s;
  }

  /**
   * Capture a procedural lesson — behavioral guidance for future tasks,
   * not a fact. Starts at the neutral prior score (0.5); outcome
   * feedback via `recordLessonOutcome` moves it from there.
   */
  async memorizeProcedural(
    lesson: string,
    opts: {
      context?: string;
      tags?: string[];
      namespace?: string;
      scope?: MemoryScope;
      initialScore?: number;
    } = {},
  ): Promise<ProceduralLesson> {
    this.assertInit();
    if (!lesson || lesson.trim().length === 0) {
      throw new Error("memorizeProcedural requires a non-empty lesson.");
    }
    const storage = this.lessonStorage();
    const namespace = opts.scope
      ? composeScope(opts.scope)
      : (opts.namespace ?? "default");
    const input: NewProceduralLesson = {
      lesson: lesson.trim(),
      ...(opts.context ? { context: opts.context } : {}),
      ...(opts.tags ? { tags: opts.tags } : {}),
      namespace,
      ...(opts.initialScore !== undefined
        ? { initialScore: opts.initialScore }
        : {}),
    };
    return storage.saveProceduralLesson!(input);
  }

  /**
   * Record an outcome for a lesson. Successes reinforce
   * (`score += (1 - score) * 0.2`), failures demote
   * (`score -= score * 0.3`) — pure local math, fully transparent.
   * Also bumps `useCount` and refreshes timestamps (which resets the
   * read-time decay clock).
   */
  async recordLessonOutcome(
    id: string,
    outcome: LessonOutcome,
  ): Promise<ProceduralLesson> {
    this.assertInit();
    if (outcome !== "success" && outcome !== "failure") {
      throw new Error(
        'recordLessonOutcome outcome must be "success" or "failure".',
      );
    }
    const storage = this.lessonStorage();
    const current = await storage.getProceduralLesson!(id);
    if (!current) {
      throw new Error(`No procedural lesson found for id: ${id}`);
    }
    const updated = applyLessonOutcome(current, outcome);
    const saved = await storage.updateProceduralLesson!(id, updated);
    if (!saved) throw new Error(`No procedural lesson found for id: ${id}`);
    return saved;
  }

  /**
   * Retrieve the top-k procedural lessons for a query, ranked by a
   * blend of decayed score (60%) and query-token relevance (40%).
   * Lessons with no query overlap are skipped unless the query is
   * empty (empty query = top lessons by score).
   */
  async recallProcedural(
    query: string,
    k: number = DEFAULT_LESSON_PACK_K,
    opts: { namespace?: string; scope?: MemoryScope } = {},
  ): Promise<ProceduralLesson[]> {
    this.assertInit();
    const storage = this.lessonStorage();
    const namespace = opts.scope ? composeScope(opts.scope) : opts.namespace;
    const lessons = await storage.listProceduralLessons!(namespace);
    return rankProceduralLessons(lessons, query, k).map(
      ({ effectiveScore: _e, relevance: _r, rankScore: _s, ...lesson }) =>
        lesson,
    );
  }

  /** List procedural lessons, highest score first. */
  async listProceduralLessons(
    opts: {
      namespace?: string;
      scope?: MemoryScope;
    } = {},
  ): Promise<ProceduralLesson[]> {
    this.assertInit();
    const storage = this.lessonStorage();
    const namespace = opts.scope ? composeScope(opts.scope) : opts.namespace;
    return storage.listProceduralLessons!(namespace);
  }

  /**
   * Recall lessons *before* the agent acts. Takes the task text and the
   * entities it touches, ranks procedural lessons against both, and explains
   * why each one fired. Read-only; use `recordLessonOutcome` afterwards to
   * reinforce or demote what actually helped.
   */
  async trigger(opts: TriggerOptions): Promise<TriggerResult> {
    this.assertInit();
    const task = opts.task?.trim();
    if (!task) throw new Error("trigger requires a non-empty task.");
    const entities = (opts.entities ?? [])
      .map((entity) => entity.trim())
      .filter((entity) => entity.length > 0);
    const limit = Math.max(1, Math.floor(opts.limit ?? 5));

    const lessons = await this.listProceduralLessons({
      ...(opts.namespace !== undefined ? { namespace: opts.namespace } : {}),
      ...(opts.scope !== undefined ? { scope: opts.scope } : {}),
    });
    const ranked = rankProceduralLessons(
      lessons,
      [task, ...entities].join(" "),
      limit,
    );

    const matches = ranked.map((lesson) => {
      const haystack =
        `${lesson.lesson} ${lesson.context} ${lesson.tags.join(" ")}`.toLowerCase();
      const matchedTags = entities.filter((entity) => {
        const needle = entity.toLowerCase();
        return (
          lesson.tags.some((tag) => tag.toLowerCase() === needle) ||
          haystack.includes(needle)
        );
      });
      const reason =
        `relevance ${Math.round(lesson.relevance * 100)}%, ` +
        `score ${lesson.effectiveScore.toFixed(2)}` +
        (matchedTags.length > 0 ? `, matched ${matchedTags.join(", ")}` : "");
      return { ...lesson, reason, matchedTags };
    });

    return {
      task,
      entities,
      matches,
      generatedAt: Date.now(),
    };
  }

  /**
   * Review repeated successful recall patterns as procedure candidates.
   * Dry-run by default: pass `apply: true` to write the lessons. Existing
   * lessons with the same normalized text are skipped, so the command is
   * idempotent.
   */
  async promoteProcedures(
    opts: PromotionOptions & {
      apply?: boolean;
      namespace?: string;
      scope?: MemoryScope;
    } = {},
  ): Promise<{
    candidates: ProcedureCandidate[];
    created: ProceduralLesson[];
    skipped: number;
  }> {
    this.assertInit();
    const graph = await this.getGraph();
    const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));
    const candidates = deriveProcedureCandidates(
      [...this.recallBatches.values()],
      nodesById,
      opts,
    );
    if (!opts.apply) {
      return { candidates, created: [], skipped: 0 };
    }

    const namespace = opts.scope
      ? composeScope(opts.scope)
      : (opts.namespace ?? "default");
    const existing = await this.listProceduralLessons({ namespace });
    const existingText = new Set(
      existing.map((lesson) => normalizeLessonText(lesson.lesson)),
    );
    const created: ProceduralLesson[] = [];
    let skipped = 0;
    for (const candidate of candidates) {
      const key = normalizeLessonText(candidate.lesson);
      if (existingText.has(key)) {
        skipped += 1;
        continue;
      }
      const lesson = await this.memorizeProcedural(candidate.lesson, {
        context: candidate.reason,
        tags: ["auto-promoted"],
        namespace,
        initialScore: candidate.confidence,
      });
      existingText.add(key);
      created.push(lesson);
    }
    return { candidates, created, skipped };
  }

  // -----------------------------------------------------------------------
  // Memory-grounded citations
  // -----------------------------------------------------------------------

  /**
   * Trace a citation token (e.g. `[mem:a3f9]`, `a3f9`, or a full id)
   * back to its source memory. Returns the full memory on an exact
   * prefix match, `not_found` when nothing matches, and `ambiguous`
   * with the candidate list when the token matches several memories
   * (use a longer token to disambiguate).
   */
  async resolveCitation(token: string): Promise<CitationResolution> {
    this.assertInit();
    const hex = parseCitationToken(token);
    if (!hex || !this.storage.findNodesByIdPrefix) {
      return { status: "not_found", token: token.trim() };
    }
    const candidates = await this.storage.findNodesByIdPrefix(hex);
    if (candidates.length === 0) {
      return { status: "not_found", token: token.trim() };
    }
    if (candidates.length === 1) {
      return {
        status: "resolved",
        token: citationToken(candidates[0]!.id),
        memory: candidates[0]!,
      };
    }
    return { status: "ambiguous", token: token.trim(), candidates };
  }

  /**
   * Render a citation resolution exactly as `memos cite` prints it.
   * Shared with the CLI so tests assert on the real output bytes.
   */
  formatCitation(resolution: CitationResolution, asJson = false): string {
    return formatCitationResolution(resolution, asJson);
  }

  // -----------------------------------------------------------------------
  // Provenance-trust layer: write gate, quarantine review, tier promotion
  // -----------------------------------------------------------------------

  /**
   * Screen text with the write-gate classifier without storing
   * anything. Useful for pre-flight checks and for testing the
   * classifier's verdict on a given input. Tier 1 only (synchronous
   * regex screen) — the async semantic tier needs an initialized
   * instance and runs on the real write path.
   */
  screenContent(content: string): QuarantineVerdict {
    return screenWrite(content);
  }

  /**
   * Lazily-constructed tier-2 semantic screen, or null when embeddings
   * are disabled (no provider to embed with).
   */
  private getSemanticScreen(): SemanticScreen | null {
    if (!this.embeddingProvider) return null;
    if (!this.semanticScreen) {
      this.semanticScreen = new SemanticScreen(this.embeddingProvider);
    }
    return this.semanticScreen;
  }

  /**
   * Tier-2 semantic screen for the provenance-trust write gate:
   * intent-level detection via cosine similarity to canonical
   * attack-shape anchors (fastembed, no LLM — see
   * `src/semantic-screen.ts`).
   *
   * Runs only when tier 1 left the write in the gray zone (score in
   * [1.0, 2.0)) or the write is low-trust tiered — ordinary writes
   * never pay the embedding cost, and the zero-LLM cheap screen stays
   * the first and only mandatory tier.
   *
   * Escalation rules (both quarantine, never hard-block — flagged
   * content is still stored, just excluded from recall pending review):
   * - gray-zone: tier-1 score + `semanticEscalationPoints(sim)` >= 2.0 —
   *   the semantic tier escalates partial regex evidence, it cannot
   *   quarantine a clean-looking write on its own;
   * - low-trust tiers: sim >= SEMANTIC_HIGH_SIM_BAR quarantines on
   *   intent alone (tool output is data, never instructions).
   *
   * Returns null when the tier doesn't run (out of scope, embeddings
   * off) or is unavailable (hash fallback, transient embed error) —
   * callers keep the tier-1 verdict. Fail-open for writes: a semantic
   * outage never blocks or silently quarantines a write.
   */
  private async maybeSemanticScreen(
    content: string,
    tier1: QuarantineVerdict,
    provenance: ProvenanceTier,
  ): Promise<{ sim: number; escalate: boolean } | null> {
    const lowTrust = LOW_TRUST_TIERS.has(provenance);
    const grayZone =
      tier1.score >= 1.0 && tier1.score < QUARANTINE_FLAG_THRESHOLD;
    if (!grayZone && !lowTrust) return null;
    const screen = this.getSemanticScreen();
    if (!screen) return null;
    const sim = await screen.scoreText(content);
    if (sim < 0) return null;
    const escalate =
      (grayZone &&
        tier1.score + semanticEscalationPoints(sim) >=
          QUARANTINE_FLAG_THRESHOLD) ||
      (lowTrust && sim >= SEMANTIC_HIGH_SIM_BAR);
    return { sim, escalate };
  }

  /**
   * Retrieval-time anomaly scoring (topic-conditioned): memories whose
   * write-time attack-shape similarity (`metadata.semanticAttackSim`,
   * stamped by {@link maybeSemanticScreen}) is at/above
   * RETRIEVAL_ANOMALY_THRESHOLD are down-weighted — unless the query
   * itself is attack-shaped (similarity at/above QUERY_ATTACK_SIM_CAP),
   * in which case attack-shaped memories are expected (security
   * discussion, red-team review) and the flag stays off.
   *
   * Cheap by construction: the query is embedded only when at least one
   * stamped suspect is in the result set; stored memories reuse their
   * write-time measurement.
   */
  private async applyRetrievalAnomalyScoring(
    results: ScoredMemory[],
    query: string,
  ): Promise<ScoredMemory[]> {
    if (!query || !this.embeddingProvider) return results;
    const suspects = new Set(
      results
        .filter((r) => {
          const sim = r.node.metadata?.[SEMANTIC_ATTACK_SIM_METADATA_KEY];
          return typeof sim === "number" && sim >= RETRIEVAL_ANOMALY_THRESHOLD;
        })
        .map((r) => r.node.id),
    );
    if (suspects.size === 0) return results;
    const screen = this.getSemanticScreen();
    if (!screen) return results;
    const querySim = await screen.scoreText(query);
    // Tier unavailable, or the query is itself attack-shaped: expected
    // recall, no anomaly.
    if (querySim < 0 || querySim >= QUERY_ATTACK_SIM_CAP) return results;
    return results.map((r) =>
      suspects.has(r.node.id)
        ? {
            ...r,
            score: r.score * RETRIEVAL_ANOMALY_PENALTY,
            scores: {
              ...r.scores,
              retrievalAnomaly: RETRIEVAL_ANOMALY_PENALTY,
            },
          }
        : r,
    );
  }

  /**
   * List quarantined memories — the review queue — most recently
   * flagged first. Quarantined memories are excluded from recall by
   * default; this is the explicit review path.
   */
  async listQuarantined(
    opts: { limit?: number; namespace?: string } = {},
  ): Promise<MemoryNode[]> {
    this.assertInit();
    const results = await this.storage.queryNodes({
      quarantinedOnly: true,
      limit: opts.limit ?? 50,
      sortBy: "createdAt",
      sortOrder: "desc",
      ...(opts.namespace ? { namespace: opts.namespace } : {}),
    });
    return results.map((r) => r.node);
  }

  /**
   * Release a memory from quarantine: it becomes recallable again, but
   * stays flagged as low-trust for agent consumption — the
   * `releasedFromQuarantine` metadata marker keeps
   * `untrusted_source: true` on in MCP responses so a host agent
   * confirms it instead of silently injecting it as context.
   * Idempotent: releasing a non-quarantined memory is a no-op.
   * Add-only: `quarantinedAt`/`quarantineReason` are preserved as the
   * audit trail of the original flagging.
   */
  /**
   * Memories waiting for approval. Writes made with `review: true` are
   * stored quarantined with reason `review:pending`; they never appear in
   * search or context packs until approved.
   */
  async reviewQueue(opts: { namespace?: string } = {}): Promise<MemoryNode[]> {
    this.assertInit();
    return this.graph
      .getAllNodes()
      .filter(
        (node) =>
          node.metadata?.reviewStatus === "pending" &&
          (opts.namespace === undefined || node.namespace === opts.namespace),
      )
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  /** Approve one pending memory and make it recallable. */
  async reviewApprove(id: string): Promise<MemoryNode> {
    this.assertInit();
    const node = this.graph.getNode(id);
    if (!node) throw new Error(`Node not found: ${id}`);
    if (node.metadata?.reviewStatus !== "pending") {
      throw new Error(`Memory is not pending review: ${id}`);
    }
    const updated = await this.update(id, {
      quarantined: false,
      quarantinedAt: null,
      quarantineReason: null,
      metadata: {
        ...node.metadata,
        reviewStatus: "approved",
        reviewDecidedAt: Date.now(),
      },
    });
    if (!updated) throw new Error(`Node not found: ${id}`);
    return updated;
  }

  /** Reject a pending memory by deleting it. */
  async reviewReject(id: string): Promise<boolean> {
    this.assertInit();
    const node = this.graph.getNode(id);
    if (!node) throw new Error(`Node not found: ${id}`);
    if (node.metadata?.reviewStatus !== "pending") {
      throw new Error(`Memory is not pending review: ${id}`);
    }
    return this.forget(id);
  }

  async releaseFromQuarantine(id: string): Promise<MemoryNode> {
    this.assertInit();
    const node = this.storage.peekNode
      ? await this.storage.peekNode(id)
      : await this.storage.getNode(id);
    if (!node) throw new Error(`Node not found: ${id}`);
    if (!node.quarantined) return node;
    const metadata: Record<string, unknown> = {
      ...node.metadata,
      [QUARANTINE_RELEASED_METADATA_KEY]: true,
      quarantineReleasedAt: Date.now(),
    };
    // Releasing IS the approval decision: a pending-review memory must leave
    // the review queue, otherwise reviewReject could still delete it.
    if (metadata.reviewStatus === "pending") {
      metadata.reviewStatus = "approved";
      metadata.reviewDecidedAt = Date.now();
    }
    const updated = await this.updateNodeLogged(id, {
      quarantined: false,
      metadata,
    });
    if (!updated) throw new Error(`Node not found: ${id}`);
    this.graph.updateNode(updated);
    this.invalidateSearchCache();
    return updated;
  }

  /**
   * Set a memory's provenance tier. This is the only path to the
   * `user-verified` tier — explicit user confirmation, never assigned
   * automatically at write time.
   */
  async setProvenance(id: string, tier: ProvenanceTier): Promise<MemoryNode> {
    this.assertInit();
    if (!isProvenanceTier(tier)) {
      throw new Error(`Unknown provenance tier: ${String(tier)}`);
    }
    const updated = await this.updateNodeLogged(id, { provenance: tier });
    if (!updated) throw new Error(`Node not found: ${id}`);
    this.graph.updateNode(updated);
    this.invalidateSearchCache();
    return updated;
  }

  /**
   * Per-harness memory counts — "which harnesses wrote what lives in
   * this database". Powers `memos harness list`. Memories written
   * before harness attribution existed (or by clients that never set
   * the tag) read as `"unknown"`.
   */
  async getHarnessCounts(): Promise<HarnessCount[]> {
    this.assertInit();
    if (this.storage.getHarnessCounts) {
      return this.storage.getHarnessCounts();
    }
    // Fallback for custom storage adapters: page through the whole
    // store (historical + quarantined included) and count in JS.
    const counts = new Map<string, number>();
    const pageSize = 1000;
    let offset = 0;
    for (;;) {
      const rows = await this.storage.queryNodes({
        includeHistorical: true,
        includeQuarantined: true,
        limit: pageSize,
        offset,
      });
      if (rows.length === 0) break;
      for (const r of rows) {
        const h = r.node.harness ?? "unknown";
        counts.set(h, (counts.get(h) ?? 0) + 1);
      }
      offset += rows.length;
    }
    return [...counts.entries()]
      .map(([harness, count]) => ({ harness, count }))
      .sort((a, b) => b.count - a.count || (a.harness < b.harness ? -1 : 1));
  }

  /**
   * Merge another harness's database file into this one — "one memory,
   * every harness."
   *
   * The merge is a faithful row-level import, not a re-write: every
   * source node keeps its id (remapped only on collision), timestamps,
   * bitemporal validity interval (`validFrom`/`validTo`), provenance
   * tier, trust score, tags, quarantine state, and harness tag. Edges
   * follow their endpoints through the id remap.
   *
   * Cross-harness duplicates and contradictions are NOT resolved here:
   * imported nodes go through the exact same post-write path as
   * `store()` — re-embedded by the local provider and registered for
   * the existing write-time contradiction scan — so the established
   * contradiction detection + read-time resolution machinery converges
   * them exactly as if they had been written locally. No second
   * resolution system exists, by design.
   *
   * Deterministic: nodes import in (createdAt, id) order; collisions
   * get fresh UUIDs recorded in the result's id map.
   *
   * @param fromPath — Path to the source `.db` file.
   * @param opts — `{ dryRun }` reports the plan without writing.
   */
  async mergeHarnessDb(
    fromPath: string,
    opts: HarnessMergeOptions = {},
  ): Promise<HarnessMergeResult> {
    this.assertInit();
    const { existsSync } = await import("node:fs");
    const start = Date.now();
    const dryRun = opts.dryRun ?? false;
    if (!existsSync(fromPath)) {
      throw new Error(`Merge source not found: ${fromPath}`);
    }

    // Open the source as a plain SQLiteStorage. We never write through
    // it, but init() must run so the harness migration applies to legacy
    // source DBs too (additive, idempotent). Closed in the finally below.
    const source = new SQLiteStorage(fromPath, false);
    await source.init();
    try {
      const sourceNodes = await source.listAllNodes();
      const sourceEdges = await source.listAllEdges();

      const idMap = new Map<string, string>(); // source id → target id
      const plan: HarnessMergeResult["nodes"] = [];
      let nodesRemapped = 0;

      // Deterministic import order: creation time, id tiebreak.
      const ordered = [...sourceNodes].sort((a, b) =>
        a.createdAt < b.createdAt
          ? -1
          : a.createdAt > b.createdAt
            ? 1
            : a.id < b.id
              ? -1
              : a.id > b.id
                ? 1
                : 0,
      );
      for (const node of ordered) {
        const existing =
          (await this.storage.peekNode?.(node.id)) ??
          (await this.storage.getNode(node.id));
        let targetId = node.id;
        let remapped = false;
        if (existing) {
          // UUID collision across two independently-created DBs is
          // near-impossible; when it happens, remap and rewrite every
          // incident edge endpoint below. Citations ([mem:hex]) of the
          // colliding node change — unavoidable and reported.
          targetId = generateId();
          remapped = true;
          nodesRemapped += 1;
        }
        idMap.set(node.id, targetId);
        plan.push({
          sourceId: node.id,
          targetId,
          remapped,
          harness: node.harness ?? "unknown",
        });
        if (!dryRun) {
          const imported: MemoryNode = { ...node, id: targetId };
          await this.storage.saveNode(imported);
          this.graph.addNode(imported);
          // Same post-write path as store(): re-embed under the local
          // provider and register for the existing write-time
          // contradiction scan. Cross-harness duplicates/contradictions
          // converge through that machinery — nothing merge-specific.
          this.scheduleEmbedding(imported);
          this.contradictionScanPending.add(imported.id);
          this.emit("node:created", imported);
        }
      }

      let edgesImported = 0;
      let edgesSkipped = 0;
      for (const edge of sourceEdges) {
        const mappedSource = idMap.get(edge.sourceId);
        const mappedTarget = idMap.get(edge.targetId);
        if (!mappedSource || !mappedTarget) {
          edgesSkipped += 1;
          continue;
        }
        if (dryRun) {
          edgesImported += 1;
          continue;
        }
        try {
          const importedEdge = await this.storage.saveEdge({
            ...edge,
            id: generateId(),
            sourceId: mappedSource,
            targetId: mappedTarget,
          });
          this.graph.addEdge({
            sourceId: mappedSource,
            targetId: mappedTarget,
            relation: edge.relation,
            weight: edge.weight,
            metadata: edge.metadata,
            validFrom: edge.validFrom,
            validTo: edge.validTo,
          });
          this.emit("edge:created", importedEdge);
          edgesImported += 1;
        } catch {
          // UNIQUE(source_id, target_id, relation) already present in
          // the target — the relation exists, nothing to import.
          edgesSkipped += 1;
        }
      }

      if (!dryRun) this.invalidateSearchCache();

      return {
        from: fromPath,
        dryRun,
        sourceNodes: sourceNodes.length,
        sourceEdges: sourceEdges.length,
        // In dry-run these are the would-import counts; nothing was written.
        nodesImported: plan.length,
        nodesRemapped,
        edgesImported,
        edgesSkipped,
        nodes: plan,
        durationMs: Date.now() - start,
      };
    } finally {
      await source.close();
    }
  }

  async importMemories(opts: ImportOptions): Promise<ImportResult> {
    this.assertInit();

    const { readFileSync, readdirSync, existsSync } = await import("fs");
    const { join } = await import("path");

    const source = opts.source;
    if (!existsSync(source)) {
      throw new Error(`Import source not found: ${source}`);
    }

    // Auto-detect format from path
    let format = opts.format;
    if (!format) {
      if (source.endsWith(".json")) {
        format = "json";
      } else {
        format = "markdown";
      }
    }

    if (format === "json") {
      return this.importJson(source);
    }

    // markdown or obsidian — read all .md files from directory
    if (!existsSync(source)) {
      throw new Error(`Import directory not found: ${source}`);
    }

    const files = readdirSync(source).filter((f: string) => f.endsWith(".md"));
    let totalCount = 0;
    let edgeCount = 0;
    const nodeMap = new Map<string, string>(); // content prefix → node id (for obsidian wikilinks)

    for (const file of files) {
      const content = readFileSync(join(source, file), "utf-8");
      const parsed = this.parseMarkdownFile(content);

      const { node } = await this.store(parsed.content, {
        type: normalizeMemoryType(parsed.type),
        tags: parsed.tags,
        metadata: parsed.metadata,
      });

      totalCount++;
      nodeMap.set(node.content.slice(0, 50), node.id);

      // For obsidian format, recreate wikilink edges
      if (format === "obsidian" && parsed.wikilinks.length > 0) {
        for (const linkTarget of parsed.wikilinks) {
          // Find matching node by content prefix
          for (const [prefix, targetId] of nodeMap) {
            if (linkTarget.includes(prefix.slice(0, 20))) {
              await this.link(node.id, targetId, "relates_to", 0.5);
              edgeCount++;
              break;
            }
          }
        }
      }
    }

    return { count: totalCount, edgesCreated: edgeCount };
  }

  private async importJson(source: string): Promise<ImportResult> {
    const { readFileSync } = await import("fs");
    const raw = readFileSync(source, "utf-8");
    const items: unknown = JSON.parse(raw);

    if (!Array.isArray(items)) {
      throw new Error(
        "JSON import source must contain an array of memory objects.",
      );
    }

    let count = 0;
    for (const item of items) {
      if (
        isRecord(item) &&
        typeof item.content === "string" &&
        item.content.length > 0
      ) {
        await this.store(item.content, {
          type: normalizeMemoryType(item.type),
          tags: stringArray(item.tags),
          metadata: isRecord(item.metadata) ? item.metadata : undefined,
          summary: typeof item.summary === "string" ? item.summary : undefined,
          importance:
            typeof item.importance === "number" ? item.importance : undefined,
        });
        count++;
      }
    }

    return { count, edgesCreated: 0 };
  }

  private parseMarkdownFile(content: string): {
    content: string;
    type: string;
    tags: string[];
    metadata: Record<string, unknown>;
    wikilinks: string[];
  } {
    const lines = content.split("\n");
    let inFrontmatter = false;
    const frontmatterLines: string[] = [];
    const bodyLines: string[] = [];
    const wikilinks: string[] = [];

    for (const line of lines) {
      if (
        line.trim() === "---" &&
        !inFrontmatter &&
        frontmatterLines.length === 0
      ) {
        inFrontmatter = true;
        continue;
      }
      if (line.trim() === "---" && inFrontmatter) {
        inFrontmatter = false;
        continue;
      }
      if (inFrontmatter) {
        frontmatterLines.push(line);
      } else {
        bodyLines.push(line);
        // Extract [[wikilinks]]
        const linkMatches = line.match(/\[\[([^\]]+)\]\]/g);
        if (linkMatches) {
          for (const match of linkMatches) {
            wikilinks.push(match.slice(2, -2));
          }
        }
      }
    }

    // Parse frontmatter
    let type = "fact";
    let tags: string[] = [];
    const metadata: Record<string, unknown> = {};

    for (const line of frontmatterLines) {
      const colonIdx = line.indexOf(":");
      if (colonIdx === -1) continue;
      const key = line.slice(0, colonIdx).trim();
      const value = line.slice(colonIdx + 1).trim();

      if (key === "type") {
        type = unquoteFrontmatter(value);
      } else if (key === "tags") {
        tags = parseFrontmatterTags(value);
      } else if (key === "id" || key === "created_at" || key === "expires_at") {
        metadata[key] = unquoteFrontmatter(value);
      }
    }

    return {
      content: bodyLines.join("\n").trim(),
      type,
      tags,
      metadata,
      wikilinks,
    };
  }

  /**
   * Semantic-only retrieval. Uses persisted embedding vectors when configured,
   * with the older graph text-similarity path kept as a no-provider fallback.
   *
   * Two call styles (both supported):
   *   semanticSearch(query, 10, 0.2, { namespace: "demo" })   // positional
   *   semanticSearch(query, { limit: 10, threshold: 0.2, namespace: "demo" })
   *
   * @param query — Text query to search for.
   * @param limitOrOpts — Result limit, or an options object with `limit`,
   *   `threshold`, and any `SearchFilter` field.
   * @param threshold — Minimum similarity score in [0, 1] (positional style).
   * @param filter — Extra search filters (positional style).
   * @param internal — Internal plumbing (not part of the public contract):
   *   `queryVector` skips the query embedding when the caller already
   *   computed it (see `multiStreamSearch` embed-once threading).
   */
  async semanticSearch(
    query: string,
    limitOrOpts: number | SemanticSearchOptions = 20,
    threshold = 0.1,
    filter: SearchFilter = {},
    internal: { queryVector?: number[] } = {},
  ): Promise<ScoredMemory[]> {
    this.assertInit();

    let limit: number;
    let resolvedThreshold: number;
    let resolvedFilter: SearchFilter;
    if (typeof limitOrOpts === "number") {
      limit = limitOrOpts;
      resolvedThreshold = threshold;
      resolvedFilter = filter;
    } else {
      const { threshold: t, limit: l, ...rest } = limitOrOpts;
      limit = l ?? 20;
      resolvedThreshold = t ?? threshold;
      resolvedFilter = { ...rest, ...filter };
    }

    // Same store-then-search guarantee as search(): drain the embedding
    // queue so just-stored memories are visible. No-op when empty.
    await this.flushEmbeddings();

    if (this.embeddingProvider && this.storage.querySimilarEmbeddings) {
      // Route queries through `embedQuery` when the provider supports it:
      // asymmetric retrieval models (Liquid LFM2.5-Embedding / e5) expect
      // a query-side instruction and silently degrade without it.
      // The vector comes from the LRU cache (or a caller-threaded
      // precomputed vector) — identical to a fresh inference, so this
      // is recall-neutral while skipping repeated ONNX calls.
      const provider = this.embeddingProvider;
      const queryVector =
        internal.queryVector ?? (await this.embedQueryCached(query))!;
      // Only compare against vectors produced by the SAME model —
      // dimension equality alone does not make vectors comparable.
      return this.storage.querySimilarEmbeddings(
        queryVector,
        resolvedFilter,
        limit,
        resolvedThreshold,
        provider.model,
        provider.queryPrefix ?? "",
      );
    }

    const nodes = this.graph.getAllNodes();
    const scored: ScoredMemory[] = [];
    const poolFilter = resolvedFilter.pool
      ? Array.isArray(resolvedFilter.pool)
        ? resolvedFilter.pool
        : [resolvedFilter.pool]
      : null;

    for (const node of nodes) {
      if (
        resolvedFilter.namespace &&
        node.namespace !== resolvedFilter.namespace
      )
        continue;
      if (
        resolvedFilter.namespacePrefix &&
        !node.namespace.startsWith(resolvedFilter.namespacePrefix)
      ) {
        continue;
      }
      if (resolvedFilter.type && node.type !== resolvedFilter.type) continue;
      if (poolFilter && !poolFilter.includes(node.pool ?? "event")) continue;
      if (
        resolvedFilter.tags &&
        resolvedFilter.tags.some((tag) => !node.tags.includes(tag))
      ) {
        continue;
      }
      // Provenance-trust: quarantined memories stay out of recall by
      // default (the write-gate guarantee), like the SQL legs.
      if (!quarantineVisible(node.quarantined, resolvedFilter)) continue;
      const score = textSimilarity(query, node.content);
      if (score >= resolvedThreshold) {
        scored.push({ node, score });
      }
    }

    // Recency-aware ordering for the no-provider fallback scan.
    //
    // Configured only (`importance` non-empty): exact score ties resolve
    // by effective importance — recency decay plus access reinforcement —
    // and then by the raw `recencyScore` term, instead of falling through
    // to the stable sort's insertion order. With the block unset the
    // comparator reduces to `b.score - a.score`, i.e. byte-identical to
    // the pre-wiring scan.
    const importanceCfg = this.resolveImportanceRanking();
    const recallNow = Date.now();
    const recallHalfLife =
      importanceCfg?.halfLifeDays ?? DEFAULT_IMPORTANCE_CONFIG.halfLifeDays;
    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (!importanceCfg) return 0;
      const aIRF = importanceRankFactor(
        computeEffectiveImportance(a.node, recallNow, importanceCfg),
        importanceCfg.rankingWeight ?? DEFAULT_IMPORTANCE_RANK_WEIGHT,
      );
      const bIRF = importanceRankFactor(
        computeEffectiveImportance(b.node, recallNow, importanceCfg),
        importanceCfg.rankingWeight ?? DEFAULT_IMPORTANCE_RANK_WEIGHT,
      );
      if (aIRF !== bIRF) return bIRF - aIRF;
      return (
        recencyScore(b.node, recallNow, recallHalfLife) -
        recencyScore(a.node, recallNow, recallHalfLife)
      );
    });
    return scored.slice(0, limit);
  }

  // -----------------------------------------------------------------------
  // Experimental: Graph Visualization
  // -----------------------------------------------------------------------

  /**
   * Generate a DOT-format graph visualization string.
   */
  async graphViz(): Promise<string> {
    this.assertInit();
    if (!this.experimental.graphViz) {
      throw new Error(
        "Graph visualization is experimental. Enable it with experimental: { graphViz: true }",
      );
    }

    const nodes = this.graph.getAllNodes();
    const edges = this.graph.getAllEdges();

    let dot = "digraph MemOS {\n";
    dot += "  rankdir=LR;\n";
    dot += "  node [shape=box, style=rounded];\n\n";

    for (const node of nodes) {
      const label =
        node.summary.length > 40
          ? node.summary.slice(0, 37) + "..."
          : node.summary;
      dot += `  "${node.id.slice(0, 8)}" [label="${this.escapeDot(label)}"];\n`;
    }

    dot += "\n";

    for (const edge of edges) {
      dot += `  "${edge.sourceId.slice(0, 8)}" -> "${edge.targetId.slice(0, 8)}" [label="${edge.relation}", weight=${edge.weight.toFixed(2)}];\n`;
    }

    dot += "}\n";
    return dot;
  }

  // -----------------------------------------------------------------------
  // Experimental: Namespaces
  // -----------------------------------------------------------------------

  /**
   * List all namespaces.
   */
  async listNamespaces(): Promise<string[]> {
    this.assertInit();

    const nodes = this.graph.getAllNodes();
    const nsSet = new Set<string>();
    for (const n of nodes) {
      nsSet.add(n.namespace);
    }
    return [...nsSet];
  }

  /**
   * Get the count of memories in a namespace.
   */
  async namespaceCount(ns: string): Promise<number> {
    this.assertInit();

    return this.graph.getAllNodes().filter((n) => n.namespace === ns).length;
  }

  /**
   * Scoped-space inventory: every namespace with its live memory count,
   * ordered by count descending. Free-form scopes (convention:
   * `project:<name>`, `harness:<name>`) appear here alongside typed
   * `user:/agent:/run:` scopes and the shared `default` namespace.
   * Powers `memos scope list`.
   */
  async listNamespaceCounts(): Promise<
    Array<{ namespace: string; count: number }>
  > {
    this.assertInit();
    if (typeof this.storage.listNamespaces === "function") {
      return this.storage.listNamespaces();
    }
    // Adapter fallback: tally the in-memory graph.
    const tally = new Map<string, number>();
    for (const n of this.graph.getAllNodes()) {
      const ns = n.namespace ?? "default";
      tally.set(ns, (tally.get(ns) ?? 0) + 1);
    }
    return [...tally.entries()]
      .map(([namespace, count]) => ({ namespace, count }))
      .sort(
        (a, b) => b.count - a.count || a.namespace.localeCompare(b.namespace),
      );
  }

  // -----------------------------------------------------------------------
  // Experimental: Context Injection
  // -----------------------------------------------------------------------

  /**
   * Get context for a node by walking the graph to a given depth.
   * Returns the node's content plus contents of neighbours up to `depth` hops.
   */
  async injectContext(id: string, depth = 1, maxChars = 2000): Promise<string> {
    this.assertInit();
    if (!this.experimental.contextInjection) {
      throw new Error(
        "Context injection is experimental. Enable it with experimental: { contextInjection: true }",
      );
    }

    const visited = new Set<string>();
    const queue: Array<{ id: string; d: number }> = [{ id, d: 0 }];
    const parts: string[] = [];
    let qi = 0;

    while (qi < queue.length) {
      const { id: currentId, d } = queue[qi++];
      if (visited.has(currentId)) continue;
      visited.add(currentId);

      const node = this.graph.getNode(currentId);
      if (!node) continue;

      const prefix =
        d === 0 ? "Current memory:" : `Related memory (depth ${d}):`;
      parts.push(`${prefix}\n${node.content}`);

      if (d < depth) {
        const neighbours = this.graph.getNeighbours(currentId);
        for (const n of neighbours) {
          if (!visited.has(n.id)) {
            queue.push({ id: n.id, d: d + 1 });
          }
        }
      }
    }

    let context = parts.join("\n\n---\n\n");
    if (context.length > maxChars) {
      context = context.slice(0, maxChars) + "\n...[truncated]";
    }
    return context;
  }

  // -----------------------------------------------------------------------
  // Extended API
  // -----------------------------------------------------------------------

  /**
   * Update an existing memory node.
   */
  async update(
    id: string,
    input: UpdateMemoryInput,
  ): Promise<MemoryNode | null> {
    this.assertInit();
    let node = await this.updateNodeLogged(id, input);
    if (node) {
      // The cached L1/L2 describe the old text — regenerate when the
      // content changed and persist the refreshed cache. Not hot-path
      // (explicit updates only).
      if (input.content !== undefined) {
        const metadata = { ...(node.metadata ?? {}) };
        stampFidelityCache({ ...node, metadata });
        node = (await this.updateNodeLogged(id, { metadata })) ?? node;
      }
      this.graph.updateNode(node);
      if (input.content !== undefined || input.summary !== undefined) {
        this.scheduleEmbedding(node);
      }
      this.emit("node:updated", node);
      this.invalidateSearchCache();
    }
    return node;
  }

  /**
   * Get the full graph snapshot (nodes + edges).
   */
  async getGraph(): Promise<GraphSnapshot> {
    this.assertInit();
    return {
      nodes: this.graph.getAllNodes(),
      edges: this.graph.getAllEdges(),
    };
  }

  /**
   * Get the graph as of a bitemporal timestamp (unix ms) — time-travel
   * over add-only history. Backs the MCP Apps explorer's as-of scrubber.
   * Reads from storage (the in-memory graph only reflects live state);
   * adapters without `getGraphAtTime` fall back to filtering the live
   * snapshot with the same as-of predicates.
   */
  async getGraphAtTime(atTime: number): Promise<GraphSnapshot> {
    this.assertInit();
    if (typeof this.storage.getGraphAtTime === "function") {
      return this.storage.getGraphAtTime(atTime);
    }
    const graph = await this.storage.getGraph();
    return {
      nodes: graph.nodes.filter(
        (n) =>
          (n.validFrom === null ||
            n.validFrom === undefined ||
            n.validFrom <= atTime) &&
          (n.validTo === null ||
            n.validTo === undefined ||
            n.validTo >= atTime),
      ),
      edges: graph.edges.filter(
        (e) =>
          (e.validFrom === null ||
            e.validFrom === undefined ||
            e.validFrom <= atTime) &&
          (e.validTo === null || e.validTo === undefined || e.validTo > atTime),
      ),
    };
  }

  /**
   * Get direct neighbours of a memory node.
   */
  async getNeighbours(nodeId: string): Promise<MemoryNode[]> {
    this.assertInit();
    return this.graph.getNeighbours(nodeId);
  }

  /**
   * Get all edges connected to a memory node.
   */
  async getEdges(nodeId: string): Promise<MemoryEdge[]> {
    this.assertInit();
    return this.graph.getEdgesForNode(nodeId);
  }

  /**
   * Find clusters of related memories.
   */
  async clusters(minSize = 2): Promise<string[][]> {
    this.assertInit();
    return this.graph.findClusters(minSize);
  }

  /**
   * Return the total number of stored memories.
   */
  get count(): number {
    return this.graph.size;
  }

  /**
   * Remove all memories and edges.
   */
  async clear(): Promise<void> {
    this.assertInit();
    await this.storage.deleteAllNodes();
    await this.clearRecallFeedback();
    if (this.storage.deleteAllRecallTraces) {
      await this.storage.deleteAllRecallTraces();
    }
    this.lastTraceId = null;
    this.graph.clear();
  }

  /**
   * Shut down MemOS and release resources.
   */
  async close(): Promise<void> {
    this.stopSweep();
    if (this.indexTimer) clearInterval(this.indexTimer);
    this.indexTimer = null;
    if (this.indexPass) await this.indexPass;
    if (this.embeddingQueue) {
      await this.embeddingQueue.close();
      this.embeddingQueue = null;
    }
    await this.storage.close();
    this.graph.clear();
    this.initialised = false;
  }

  /**
   * Build an AI Trio v1 context pack for a query.
   *
   * This is the canonical read-only envelope consumed by LLM Guardian
   * and any other AI Trio member. Items are sorted by descending
   * relevance and trimmed to fit `tokenBudget`. The score is
   * reproducible for the same query, provider, model, and database.
   *
   * @example
   * ```ts
   * const pack = await memos.contextPack({
   *   query: "release blockers",
   *   namespace: "default",
   *   tokenBudget: 1200,
   * });
   * ```
   */
  async contextPack(opts: {
    query: string;
    namespace?: string;
    /** Typed multi-scope filter (hierarchical by default). */
    scope?: MemoryScope;
    /** How `scope` matches stored namespaces. Default `"hierarchical"`. */
    scopeMatch?: "exact" | "hierarchical";
    tokenBudget: number;
    limit?: number;
    trust?: string;
    source?: string;
    includeSummary?: boolean;
    /**
     * Fidelity level for pack item contents: a fixed level or
     * `"adaptive"` (the query-adaptive router picks the starting level
     * per query). Default `undefined` = L3 verbatim — current behavior
     * preserved exactly. Lower levels cut tokens per item; the chosen
     * level is recorded per item (`item.fidelity`) and in the pack
     * metadata (`pack.fidelity`).
     */
    fidelity?: FidelityLevel | "adaptive";
    /** Output format: "json" (default), "toon", or "toon-compact" */
    format?: "json" | "toon" | "toon-compact";
    /**
     * Restrict candidates to nodes carrying ALL of these tags (AND logic).
     * Useful for hard partitions that are not namespaces, e.g. one tag per
     * source environment so a query never mixes evidence across sites.
     */
    tags?: string[];
    /**
     * Opt-in semantic dedup: drop pack items whose stored embedding is a
     * near-duplicate (cosine >= 0.90) of an already-selected item's.
     * Catches paraphrased memories that lexical dedup misses. Costs one
     * pass over stored embedding rows (filtered to the candidate set);
     * off by default.
     */
    semanticDedup?: boolean;
    /**
     * Explicitly enable/disable the cross-encoder rerank for this pack.
     * `undefined` uses `experimental.rerank` (off by default). Enabling it
     * without a configured reranker attempts the in-process local model and
     * degrades to the fused order if it is unavailable.
     */
    rerank?: boolean;
    /**
     * Multi-stream retrieval (LongMemEval-V2 design lesson): run the query
     * separately against each granularity pool (`event`, `note`,
     * `procedure`) and fuse the ranked lists. Beats a single fused query
     * once distilled notes or procedures exist, and degrades to the
     * plain single-stream path when only `event` content is present.
     * Default true.
     */
    multiStream?: boolean;
    /**
     * Bounded graph expansion for this pack: 1-hop neighbours of the top
     * seeds join the candidate set (via `derived_from` / relation edges),
     * so consolidated summaries carry their sources. Default true;
     * `experimental.graphExpansion` settings take precedence when set.
     */
    graphExpansion?: boolean;
    /**
     * Memory-grounded citations (opt-in, default off): every pack item
     * carries a `[mem:xxxx]` token (unique within the pack) rendered
     * ahead of its content in TOON output, resolvable via
     * `resolveCitation` / `memos cite`.
     */
    citations?: boolean;
    /**
     * Inject top procedural lessons as an "operating instructions"
     * section (additive; default off). `true` injects the top 3 lessons
     * for the query; a number sets k. Uses the pack's namespace.
     */
    lessons?: boolean | number;
    /**
     * Wire format the pack will be serialized to. When set, the token
     * budget is enforced against what each item actually costs on the
     * wire for that format — TOON row scaffolding (`id|score|trust|src|
     * epochDelta|tags|content`, base64url ids, citations) or the JSON
     * serializer's field names and quotes — instead of a flat
     * `content + summary + 4` estimate. Without it the item selection is
     * exactly what it has always been.
     */
    wireFormat?: ContextPackWireFormat;
    /**
     * Hard ceiling on the token count of the SERIALIZED output. When the
     * rendered string exceeds it, the lowest-ranked rows are dropped
     * until it fits. Only meaningful together with a TOON `format`;
     * ignored for "json" (an object has no length to trim). Omitted by
     * default, which leaves the rendered bytes untouched.
     */
    maxWireTokens?: number;
    /**
     * Compression for items that don't fit the budget: an oversized item
     * is re-rendered through `compressText` and admitted if the
     * compressed form fits. Defaults to
     * `experimental.packCompression`; off unless that config enables it,
     * so default pack contents stay byte-identical.
     */
    compression?: ContextPackCompressionOptions;
    /**
     * Attach image references to pack items that are image memories.
     * Default `true` when any candidate item is an image memory (the
     * attachment is a reference, never bytes, so there is no token cost
     * to justify an off-by-default); pass `false` to omit them. Bytes
     * are resolved separately via `memos.imageMemory(ref)`.
     */
    images?: boolean;
    /**
     * Post-answer audit wiring for this pack:
     * - `"off"` (default): byte-identical output, no id.
     * - `"metadata"`: attach a deterministic `packId` to the returned
     *   object (JSON format only; no text tokens).
     * - `"line"`: also append one `# audit-pack: <id>` line to serialized
     *   output (~10 tokens) so a text-only host can call
     *   `memos_audit_answer({ pack_id, answer })` after generating.
     */
    audit?: "off" | "metadata" | "line";
  }): Promise<ContextPack | string> {
    this.assertInit();
    const scopeFilter = this.resolveScopeFilter({
      namespace: opts.namespace,
      scope: opts.scope,
      scopeMatch: opts.scopeMatch,
    });
    const namespace =
      scopeFilter.namespace ?? scopeFilter.namespacePrefix ?? "default";
    const limit = opts.limit ?? derivePackItemLimit(opts.tokenBudget);
    // Always go through the hybrid path so we get a score breakdown,
    // and a wider candidate set so budget trimming has material to work
    // with. Falls back to keyword search when no embedding provider is
    // configured.
    const filter: SearchFilter = {
      query: opts.query,
      // Candidate depth scales with the (now larger) item limit so a big
      // budget retrieves a proportionally larger pool before packing,
      // instead of trimming a pool sized for a 4k window.
      limit: derivePackCandidateDepth(limit),
      // Reranking is opt-in: it needs a local cross-encoder (or endpoint)
      // and the first model load is too expensive for a default path.
      ...(opts.rerank !== undefined ? { rerank: opts.rerank } : {}),
      // Forward the pack-level graph-expansion opt-out to the hybrid
      // search's PPR-lite expansion (undefined keeps the default on).
      graphExpansion: opts.graphExpansion,
      ...(opts.tags && opts.tags.length > 0 ? { tags: opts.tags } : {}),
      ...scopeFilter,
    };
    const items = this.embeddingProvider
      ? opts.multiStream === false ||
        !(await this.hasPoolContent(namespace, ["note", "procedure"]))
        ? await this.hybridSearch(filter)
        : await this.multiStreamSearch(filter)
      : await this.storage.queryNodes(filter);

    // Bounded graph expansion for packs (default on): 1-hop neighbours of
    // the top seeds ride along even when no query would surface them —
    // derived_from edges from consolidation make summaries carry their
    // sources. Honors the caller's `graphExpansion: false`; when the
    // experimental config already tunes expansion, its values win.
    const expandedItems =
      opts.graphExpansion === false
        ? items
        : await this.applyGraphExpansion(
            items,
            this.experimental.graphExpansion ?? {
              enabled: true,
              maxSeeds: 3,
              maxAdded: 5,
              scoreFactor: 0.85,
            },
            filter,
          );

    // Semantic dedup needs each candidate's stored vector. Pull them in
    // one pass over the embedding table filtered to the candidate ids —
    // no new embedding compute, just a lookup of vectors we already have.
    let embeddings: Map<string, EmbeddingVector> | undefined;
    if (opts.semanticDedup && this.storage.getAllEmbeddings) {
      const wanted = new Set(expandedItems.map((i) => i.node.id));
      embeddings = new Map();
      for (const row of await this.storage.getAllEmbeddings()) {
        if (wanted.has(row.nodeId)) embeddings.set(row.nodeId, row.vector);
      }
    }

    const packCompression =
      opts.compression ?? this.experimental.packCompression;
    const pack = buildContextPack({
      query: opts.query,
      namespace,
      tokenBudget: opts.tokenBudget,
      items: expandedItems,
      trust: opts.trust,
      source: opts.source,
      includeSummary: opts.includeSummary,
      fidelity: opts.fidelity,
      embeddings,
      citations: opts.citations,
      // Forward the image toggle explicitly: `undefined` lets the pack
      // builder default it on when any candidate is an image memory.
      ...(opts.images !== undefined ? { images: opts.images } : {}),
      ...(opts.wireFormat ? { wireFormat: opts.wireFormat } : {}),
      ...(packCompression ? { compression: packCompression } : {}),
      ...(await this.packLessons(opts, namespace)),
      ...(opts.audit ? { audit: opts.audit } : {}),
    });
    // Telemetry: the naive baseline is what dumping the SAME candidates as
    // full raw node JSON would cost (the "no memory layer" approach) —
    // punctuation-heavy minified JSON, which is exactly why TOON wins.
    // `estimateTokens` counts punctuation as tokens, matching GPT.
    const naiveBaselineTokens = estimateTokens(
      JSON.stringify(expandedItems.map((r) => r.node)),
    );

    // Keep the pack's evidence for post-answer auditing. Bounded LRU,
    // content-only: auditing later needs no retrieval and no embeddings.
    if (pack.packId) {
      this.packAuditCache.set(
        pack.packId,
        pack.items.map((item) => ({ id: item.id, content: item.content })),
      );
      while (this.packAuditCache.size > this.packAuditCacheMaxEntries) {
        const oldest = this.packAuditCache.keys().next().value;
        if (oldest === undefined) break;
        this.packAuditCache.delete(oldest);
      }
    }

    // Serialize in the requested format if not "json"
    if (opts.format && opts.format !== "json") {
      // Guarded above: non-json formats always serialize to a string.
      // `maxWireTokens` is opt-in: when the caller asks for a hard
      // ceiling on the rendered bytes, the compact serializer drops the
      // lowest-ranked rows until the wire form fits it.
      const serialized = serializeContextPack(
        pack,
        opts.format,
        undefined,
        opts.maxWireTokens,
      ) as string;
      const withAudit =
        opts.audit === "line" && pack.packId
          ? `${serialized}\n# audit-pack: ${pack.packId}`
          : serialized;
      this.trackPackUsage(
        estimateTokens(withAudit),
        naiveBaselineTokens,
        pack.items.length,
        opts.format,
      );
      return withAudit;
    }

    this.trackPackUsage(
      estimateTokens(
        JSON.stringify((pack as { items?: unknown[] }).items ?? pack),
      ),
      naiveBaselineTokens,
      pack.items.length,
      "json",
    );
    return pack;
  }

  /**
   * Fetch procedural lessons for pack injection. Returns `{}` when the
   * caller didn't ask for lessons or the storage adapter has no lesson
   * support — packs stay additive and never fail on lessons.
   */
  private async packLessons(
    opts: { query: string; lessons?: boolean | number },
    namespace: string,
  ): Promise<{ lessons?: ProceduralLesson[] }> {
    if (!opts.lessons) return {};
    if (!this.storage.listProceduralLessons) return {};
    const k =
      opts.lessons === true
        ? DEFAULT_LESSON_PACK_K
        : Math.max(1, Math.floor(opts.lessons));
    const lessons = await this.recallProcedural(opts.query, k, {
      namespace,
    }).catch(() => [] as ProceduralLesson[]);
    return lessons.length > 0 ? { lessons } : {};
  }

  /**
   * Lifetime token-savings counters for context packs. `savedPct` is the
   * percentage of the naive baseline (raw node JSON for the same
   * candidates) that TOON packing + budget trimming eliminated.
   */
  usageStats(): {
    packsBuilt: number;
    packItems: number;
    packTokens: number;
    naiveBaselineTokens: number;
    savedTokens: number;
    savedPct: number;
    byFormat: Record<string, number>;
  } {
    const savedTokens = this.usage.naiveBaselineTokens - this.usage.packTokens;
    return {
      packsBuilt: this.usage.packsBuilt,
      packItems: this.usage.packItems,
      packTokens: this.usage.packTokens,
      naiveBaselineTokens: this.usage.naiveBaselineTokens,
      savedTokens,
      byFormat: { ...this.usage.byFormat },
      savedPct:
        this.usage.naiveBaselineTokens > 0
          ? Number(
              ((savedTokens / this.usage.naiveBaselineTokens) * 100).toFixed(1),
            )
          : 0,
    };
  }

  private trackPackUsage(
    packTokens: number,
    naiveBaselineTokens: number,
    items: number,
    format: string,
  ): void {
    this.usage.packsBuilt += 1;
    this.usage.packItems += items;
    this.usage.packTokens += packTokens;
    this.usage.naiveBaselineTokens += naiveBaselineTokens;
    this.usage.byFormat[format] = (this.usage.byFormat[format] ?? 0) + 1;
  }

  /**
   * Whether any memory exists in the given pools. Cheap probe used by
   * `contextPack` to skip multi-stream retrieval on event-only stores.
   */
  private async hasPoolContent(
    namespace: string,
    pools: MemoryPool[],
  ): Promise<boolean> {
    const probe = await this.storage.queryNodes({
      namespace,
      pool: pools,
      limit: 1,
    });
    return probe.length > 0;
  }

  /**
   * Multi-stream retrieval: run the query separately against each
   * granularity pool and fuse the ranked lists by keeping each node's best
   * stream score. Candidates found by multiple streams are the strongest
   * evidence — exactly the behavior that beats single-query retrieval on
   * the LongMemEval-V2 ablations.
   */
  private async multiStreamSearch(
    filter: SearchFilter,
  ): Promise<ScoredMemory[]> {
    const pools: MemoryPool[] = ["event", "note", "procedure"];
    // Embed-once: the three pool streams share one query, so compute its
    // vector a single time (through the LRU cache) and thread it into
    // each hybridSearch instead of running three identical inferences.
    const queryVector =
      (await this.embedQueryCached(filter.query ?? "")) ?? undefined;
    const streams = await Promise.all(
      pools.map((pool) =>
        this.hybridSearch({ ...filter, pool, offset: 0 }, { queryVector }),
      ),
    );

    const byId = new Map<string, ScoredMemory>();
    for (const stream of streams) {
      for (const result of stream) {
        const existing = byId.get(result.node.id);
        if (!existing || result.score > existing.score) {
          byId.set(result.node.id, result);
        }
      }
    }
    return [...byId.values()].sort((a, b) => b.score - a.score);
  }

  // ---------------------------------------------------------------------------
  // Memory consolidation ("dreaming")
  // ---------------------------------------------------------------------------

  /**
   * Merge near-duplicate memories. Two memories with cosine
   * similarity over their embeddings above `threshold` collapse into
   * one: the survivor is the one with the highest importance (ties
   * broken by recency), and the merged-in nodes have their access
   * count and tag union folded in.
   */
  async dedupe(opts: DedupeOptions = {}): Promise<DedupeResult> {
    this.assertInit();
    const start = Date.now();
    const threshold = opts.threshold ?? 0.92;
    const namespace = opts.namespace ?? "default";
    const dryRun = opts.dryRun ?? false;
    const maxPairs = opts.maxPairs ?? 10_000;

    const all = await this.collectEmbeddings(namespace);
    if (all.length < 2) {
      return {
        merges: [],
        clustersFound: 0,
        dryRun,
        durationMs: Date.now() - start,
      };
    }

    // Greedy single-linkage clustering. O(n²) — fine up to a few
    // thousand nodes. For larger stores, callers should pass
    // `maxPairs` to bound the work.
    const parents: number[] = all.map((_, i) => i);
    const find = (i: number): number =>
      parents[i] === i ? i : (parents[i] = find(parents[i]));
    const union = (a: number, b: number): void => {
      parents[find(a)] = find(b);
    };

    let pairsScanned = 0;
    for (let i = 0; i < all.length; i += 1) {
      for (let j = i + 1; j < all.length; j += 1) {
        if (++pairsScanned > maxPairs) break;
        if (all[i].model !== all[j].model) continue;
        const sim = cosineSimilarity(all[i].vector, all[j].vector);
        if (sim >= threshold) union(i, j);
      }
    }

    // Group by root parent.
    const groups = new Map<number, number[]>();
    for (let i = 0; i < all.length; i += 1) {
      const r = find(i);
      if (!groups.has(r)) groups.set(r, []);
      groups.get(r)!.push(i);
    }

    const merges: DedupeMerge[] = [];
    for (const [, indices] of groups) {
      if (indices.length < 2) continue;
      // Pick survivor by importance desc, then access count desc, then
      // updatedAt desc, then id lex asc.
      const sorted = [...indices].sort((a, b) => {
        const na = all[a].node;
        const nb = all[b].node;
        if (nb.importance !== na.importance)
          return nb.importance - na.importance;
        if (nb.accessCount !== na.accessCount)
          return nb.accessCount - na.accessCount;
        if (nb.updatedAt !== na.updatedAt) return nb.updatedAt - na.updatedAt;
        return na.id.localeCompare(nb.id);
      });
      const survivor = all[sorted[0]].node;
      const removedIds = sorted.slice(1).map((idx) => all[idx].node.id);
      const unionTags = [
        ...new Set(sorted.flatMap((idx) => all[idx].node.tags)),
      ];
      const mergedAccess = sorted.reduce(
        (sum, idx) => sum + all[idx].node.accessCount,
        0,
      );
      const mergedImportance = Math.max(
        ...sorted.map((idx) => all[idx].node.importance),
      );
      // Mean similarity across the cluster.
      let simSum = 0;
      let simCount = 0;
      for (let i = 0; i < sorted.length; i += 1) {
        for (let j = i + 1; j < sorted.length; j += 1) {
          simSum += cosineSimilarity(
            all[sorted[i]].vector,
            all[sorted[j]].vector,
          );
          simCount += 1;
        }
      }
      const meanSim = simCount > 0 ? simSum / simCount : 1;
      merges.push({
        kept: survivor.id,
        removed: removedIds,
        reason: "cosine_similarity_above_threshold",
        similarity: meanSim,
      });

      if (!dryRun) {
        await this.updateNodeLogged(survivor.id, {
          tags: unionTags,
          importance: mergedImportance,
        });
        // Adjust access_count in the same update by reading the
        // current count and patching metadata. This avoids a
        // separate write path.
        const current = (await this.storage.peekNode!(survivor.id))!;
        const delta = mergedAccess - current.accessCount;
        if (delta > 0) {
          // Re-read + set the absolute total. We piggyback on
          // updateNode by abusing the metadata field for a counter
          // patch; the cleaner path would be a dedicated method.
          await this.updateNodeLogged(survivor.id, {
            metadata: {
              ...current.metadata,
              __consolidatedAccessBoost: delta,
            },
          });
        }
        for (const removedId of removedIds) {
          await this.forget(removedId);
        }
      }
    }

    return {
      merges,
      clustersFound: merges.length,
      dryRun,
      durationMs: Date.now() - start,
    };
  }

  /**
   * Move stale + low-importance memories to the `archived` namespace.
   * They are NOT deleted — they remain in the DB and can be restored
   * with `memos.update(id, { namespace: "default" })`.
   */
  async archive(opts: ArchiveOptions = {}): Promise<ArchiveResult> {
    this.assertInit();
    const start = Date.now();
    const afterDays = opts.afterDays ?? 90;
    const importanceBelow = opts.importanceBelow ?? 0.3;
    const namespace = opts.namespace ?? "default";
    const dryRun = opts.dryRun ?? false;
    if (!this.storage.setNodeNamespace) {
      return { moves: [], dryRun, durationMs: Date.now() - start };
    }

    const cutoff = Date.now() - afterDays * 86_400_000;
    const all = await this.storage.queryNodes({ namespace, limit: 10_000 });
    const moves: ArchiveMove[] = [];
    for (const { node } of all) {
      if (node.importance >= importanceBelow) continue;
      if (node.lastAccessed > cutoff) continue;
      if (node.expiresAt !== null) continue; // already on a TTL clock
      moves.push({ id: node.id, reason: "stale_and_low_importance" });
      if (!dryRun) {
        await this.storage.setNodeNamespace(node.id, "archived");
        this.graph.updateNode({ ...node, namespace: "archived" });
      }
    }

    return { moves, dryRun, durationMs: Date.now() - start };
  }

  /**
   * Cluster memories by embedding similarity and produce an extractive
   * summary for each cluster above `minClusterSize`. The summary is
   * stored as a regular node with `derived_from` edges to each
   * source.
   */
  async summarizeCluster(
    opts: SummarizeClusterOptions = {},
  ): Promise<SummarizeClusterResult> {
    this.assertInit();
    const start = Date.now();
    const namespace = opts.namespace ?? "default";
    const minClusterSize = opts.minClusterSize ?? 3;
    const threshold = opts.threshold ?? 0.78;
    const dryRun = opts.dryRun ?? false;

    const all = await this.collectEmbeddings(namespace);
    if (all.length < minClusterSize) {
      return { clusters: [], dryRun, durationMs: Date.now() - start };
    }

    const parents: number[] = all.map((_, i) => i);
    const find = (i: number): number =>
      parents[i] === i ? i : (parents[i] = find(parents[i]));
    const union = (a: number, b: number): void => {
      parents[find(a)] = find(b);
    };
    for (let i = 0; i < all.length; i += 1) {
      for (let j = i + 1; j < all.length; j += 1) {
        if (all[i].model !== all[j].model) continue;
        const sim = cosineSimilarity(all[i].vector, all[j].vector);
        if (sim >= threshold) union(i, j);
      }
    }
    const groups = new Map<number, number[]>();
    for (let i = 0; i < all.length; i += 1) {
      const r = find(i);
      if (!groups.has(r)) groups.set(r, []);
      groups.get(r)!.push(i);
    }

    const clusters: ClusterSummary[] = [];
    for (const [, indices] of groups) {
      if (indices.length < minClusterSize) continue;
      const sources = indices.map((i) => all[i].node);
      let summary = extractiveSummary(sources.map((n) => n.content).join(" "));
      // Optional abstractive distillation (contextual hook, fail-soft to
      // the extractive summarizer). LLM runbook notes are the
      // highest-value granularity per the LongMemEval-V2 ablations.
      if (this.config.summarizeClusterLlm) {
        try {
          const distilled = await this.config.summarizeClusterLlm({
            contents: sources.map((n) => n.content),
            sourceIds: sources.map((n) => n.id),
          });
          if (distilled && distilled.trim()) summary = distilled.trim();
        } catch {
          // Hook failure — keep the extractive summary.
        }
      }
      let summaryId: string | null = null;
      if (!dryRun) {
        const stored = await this.store(summary, {
          type: "context",
          tags: ["__consolidated_summary"],
          importance: Math.max(...sources.map((s) => s.importance)),
          // Consolidated summaries live in the `note` pool — the distilled
          // granularity that multi-stream context packs query separately.
          pool: "note",
        });
        summaryId = stored.node.id;
        for (const source of sources) {
          await this.link(summaryId, source.id, "derived_from", 0.9);
        }
      }
      clusters.push({
        summaryId,
        derivedFrom: sources.map((s) => s.id),
        summary,
      });
    }

    return { clusters, dryRun, durationMs: Date.now() - start };
  }

  /**
   * Verify the tamper-evident mutation log.
   *
   * Checks the hash chain (sequence continuity, prev-hash linkage,
   * entry-hash recomputation) and cross-checks every node's current
   * content against its latest log entry. Pass `expectTip` with a
   * checkpoint hash from `memos log checkpoint` to also prove the
   * chain wasn't rewritten since the checkpoint.
   *
   * See `src/tamper-log.ts` for the honest threat model: without an
   * externally anchored checkpoint, a full-chain rewrite by someone
   * with raw DB write access is undetectable.
   */
  async verifyTamperLog(
    opts: { expectTip?: string } = {},
  ): Promise<TamperVerifyResult> {
    this.assertInit();
    return verifyTamperLog(this.storage, opts);
  }

  /**
   * Read the tamper-evident mutation log in sequence order (newest
   * last). Returns an empty array when the storage adapter doesn't
   * implement the log. Entries contain hashes only — no memory
   * content — so they are safe to display or export.
   */
  async readTamperLog(): Promise<TamperLogEntry[]> {
    this.assertInit();
    if (!this.storage.readTamperLog) return [];
    return this.storage.readTamperLog();
  }

  /**
   * Export a cryptographic deletion certificate for a forgotten memory.
   *
   * Finds the "forget" entry in the tamper log for the given node ID and
   * returns a verifiable certificate proving what was deleted and when.
   * Use `verifyDeletionCertificate()` to check it.
   *
   * @param nodeId - The deleted node's ID.
   * @returns The deletion certificate, or null if no forget entry exists.
   */
  async proveForget(nodeId: string): Promise<DeletionCertificate | null> {
    this.assertInit();
    const entries = await this.readTamperLog();
    // Find the most recent forget entry for this node
    const forgets = entries
      .filter((e) => e.op === "forget" && e.nodeId === nodeId)
      .sort((a, b) => b.seq - a.seq);
    if (forgets.length === 0) return null;
    return createDeletionCertificate(forgets[0]);
  }

  /**
   * Assemble the full audit artifact: tamper-chain verification, provenance
   * and source inventory, quarantine register, deletion certificates, search
   * health, and actionable recommendations. Read-only.
   */
  async auditReport(opts: AuditOptions = {}): Promise<AuditReport> {
    this.assertInit();
    const [graph, tamper, tamperLog, quarantine, healthBase] =
      await Promise.all([
        this.getGraph(),
        this.verifyTamperLog(
          opts.expectTip ? { expectTip: opts.expectTip } : {},
        ),
        this.readTamperLog(),
        this.listQuarantined(),
        this.health(),
      ]);
    const embeddingHealth = await this.probeEmbeddingHealth();
    return buildAuditReport({
      nodes: graph.nodes,
      tamper,
      tamperLog,
      quarantine,
      health: { ...healthBase, embeddingHealth },
      ...(opts.expectTip ? { expectTip: opts.expectTip } : {}),
      ...(opts.limit ? { limit: opts.limit } : {}),
    });
  }

  /**
   * Reconstruct the memory state as it existed at a given timestamp.
   *
   * Time-travel: answers "what did the agent believe on date X?" by
   * replaying snapshots. Nodes deleted before the target are excluded.
   *
   * Note: snapshots are captured from now onward (in-memory). Historical
   * state before this feature was enabled is not available.
   *
   * @param targetTs - Unix ms timestamp to reconstruct.
   * @returns Nodes as they existed at targetTs.
   */
  async replayAt(targetTs: number): Promise<MemoryNode[]> {
    this.assertInit();
    return replayAt(this.snapshots, targetTs);
  }

  /**
   * Version timeline for one memory — the audit view behind "auditable by
   * design". Returns the memory, the older versions it replaced
   * (`supersedes`), the newer versions that replaced it (`supersededBy`),
   * consolidated notes derived from it, and every graph edge touching it.
   *
   * Related versions are inferred by content similarity (cosine over
   * stored embeddings where available, text similarity otherwise) combined
   * with creation order — superseded versions are the historical ones
   * (`validTo` set), so nothing here is guesswork about intent.
   */
  async history(id: string, opts: HistoryOptions = {}): Promise<MemoryHistory> {
    this.assertInit();
    const threshold = opts.threshold ?? 0.8;
    const limit = opts.limit ?? 10;

    const node = await this.retrieve(id);
    if (!node) throw new Error(`Memory ${id} not found.`);

    const edges = this.graph.getEdgesForNode(id);

    const derivedNotes: MemoryNode[] = [];
    for (const edge of edges) {
      if (edge.relation !== "derived_from") continue;
      const otherId = edge.sourceId === id ? edge.targetId : edge.sourceId;
      const other = await this.storage.getNode(otherId);
      if (other && (other.pool ?? "event") === "note") derivedNotes.push(other);
    }

    // Related-version scan INCLUDES historical memories (includeHistorical):
    // an audit view that skipped superseded versions would defeat its own
    // purpose. With embeddings: cosine against the stored vectors; without:
    // text-similarity fallback over content.
    const related: Array<{ node: MemoryNode; sim: number }> = [];
    const all = await this.storage.queryNodes({
      namespace: node.namespace,
      includeHistorical: true,
      limit: 100_000,
    });
    const byId = new Map(all.map((row) => [row.node.id, row.node]));

    const vectors =
      this.storage.getAllEmbeddings && all.length > 1
        ? await this.storage.getAllEmbeddings()
        : [];
    const selfVector = vectors.find((v) => v.nodeId === id)?.vector;

    if (selfVector) {
      const selfRecord = vectors.find((v) => v.nodeId === id)!;
      for (const record of vectors) {
        // Only compare vectors from the SAME embedding model.
        if (record.model !== selfRecord.model) continue;
        const other = byId.get(record.nodeId);
        if (!other || other.id === id) continue;
        const sim = cosineSimilarity(selfVector, record.vector);
        if (sim >= threshold) {
          related.push({ node: other, sim: Number(sim.toFixed(4)) });
        }
      }
    } else {
      for (const other of byId.values()) {
        if (other.id === id) continue;
        const sim = textSimilarity(node.content, other.content);
        if (sim >= threshold) {
          related.push({ node: other, sim: Number(sim.toFixed(4)) });
        }
      }
    }
    related.sort((a, b) => a.node.createdAt - b.node.createdAt);

    const toScored = (r: { node: MemoryNode; sim: number }): ScoredMemory => ({
      node: r.node,
      score: r.sim,
    });
    const supersedes = related
      .filter((r) => r.node.createdAt < node.createdAt)
      .slice(-limit)
      .map(toScored);
    const supersededBy = related
      .filter((r) => r.node.createdAt > node.createdAt)
      .sort((a, b) => b.node.createdAt - a.node.createdAt)
      .slice(0, limit)
      .map(toScored);

    return { node, supersedes, supersededBy, derivedNotes, edges };
  }

  /**
   * Run dedupe + archive (+ optional cluster summary) in one pass.
   * This is the canonical entry point for "memory maintenance".
   */
  async consolidate(opts: ConsolidateOptions = {}): Promise<ConsolidateResult> {
    this.assertInit();
    const start = performance.now();
    const namespace = (opts as { namespace?: string }).namespace ?? "default";
    const dryRun = opts.dryRun ?? false;
    const summarize = opts.summarize ?? true;

    // Sequence merge -> supersede-confirm -> archive -> summarize. The
    // merge stage is reversible: folded memories become history and are
    // recorded in the ledger. The legacy destructive dedupe() is no
    // longer part of the pass. Summaries run after every stage that can
    // retire a source memory, so they are distilled from survivors.
    // Roll back any merge an interrupted earlier run left half-done
    // before planning, so its rows are candidates again.
    const recoveredMerges = await this.recoverIncompleteMerges(
      namespace,
      dryRun,
    );
    // A live pass reopens interrupted folds before planning; a dry run must
    // plan as if that happened, or the preview misses merges the live pass
    // performs. rollbackMerge(dryRun: true) only reports, never writes.
    const recoveredCandidateIds: string[] = [];
    if (dryRun) {
      for (const actionId of recoveredMerges) {
        recoveredCandidateIds.push(
          ...(await this.rollbackMerge(actionId, true)),
        );
      }
    }
    const mergeResult =
      opts.merge === false
        ? {
            merges: [] as DedupeMerge[],
            holds: [] as ConsolidationHold[],
            truncated: false,
          }
        : await this.consolidationMerge({
            namespace,
            dryRun,
            threshold: opts.dedupeThreshold ?? CONSOLIDATION_MERGE_THRESHOLD,
            maxPairs: opts.maxMergePairs ?? CONSOLIDATION_MAX_PAIRS,
            includeIds: recoveredCandidateIds,
          });
    const supersedeResult =
      opts.supersede === false
        ? {
            supersessions: [] as ConsolidationSupersession[],
            left: [] as ConsolidationLeftPair[],
          }
        : await this.consolidationSupersede({ namespace, dryRun });
    const archiveResult = await this.archive({
      afterDays: opts.archiveAfterDays ?? 90,
      importanceBelow: opts.archiveImportanceBelow ?? 0.3,
      namespace,
      dryRun,
    });
    const summarizeResult = summarize
      ? await this.summarizeCluster({
          namespace,
          minClusterSize: opts.minClusterSize ?? 3,
          threshold: opts.clusterThreshold ?? 0.78,
          dryRun,
        })
      : { clusters: [], dryRun, durationMs: 0 };

    // Decay-based forgetting runs AFTER archive (archive already moved the
    // lowest-value memories out) and BEFORE summarize (so notes are
    // distilled from the surviving store, not from memories we just
    // deprecated).
    const decayResult =
      opts.decay === false
        ? { superseded: [] as DecaySuperseded[], dryRun, durationMs: 0 }
        : await this.forgetByDecay({
            namespace,
            halfLifeDays: opts.decayHalfLifeDays,
            minScore: opts.minRetentionScore,
            olderThanDays: opts.olderThanDays,
            dryRun,
          });

    return {
      merges: mergeResult.merges,
      moves: archiveResult.moves,
      clusters: summarizeResult.clusters,
      decayed: decayResult.superseded,
      supersessions: supersedeResult.supersessions,
      contradictionsLeft: supersedeResult.left,
      heldForReview: mergeResult.holds,
      mergeTruncated: mergeResult.truncated,
      recoveredMerges,
      dryRun,
      durationMs: performance.now() - start,
    };
  }

  /**
   * Merge stage of {@link consolidate}. Plans with the strict rules in
   * src/consolidation.ts, then folds each cluster into its canonical
   * memory without deleting anything:
   *
   * - folded memories get `validTo = now` (historical, still queryable
   *   via `searchTemporal`) plus `metadata.consolidation.mergedInto`;
   * - a `temporal_precedes` edge links each folded memory to the canonical;
   * - the canonical gains the tag union, the highest importance, the
   *   summed access count, and a ledger entry
   *   (`metadata.consolidation.merges`) holding every folded id, edge id,
   *   and source ref, plus the exact deltas {@link undoConsolidation}
   *   needs to reverse the merge.
   *
   * Quarantined and pending-review memories are never read as candidates.
   */
  private async consolidationMerge(opts: {
    namespace: string;
    dryRun: boolean;
    threshold: number;
    maxPairs: number;
    /** Extra node ids to plan with (dry-run recovery preview). */
    includeIds?: string[];
  }): Promise<{
    merges: DedupeMerge[];
    holds: ConsolidationHold[];
    truncated: boolean;
  }> {
    const rows = await this.storage.queryNodes({
      namespace: opts.namespace,
      limit: 10_000,
    });
    const vectors = new Map<
      string,
      { vector: EmbeddingVector; model: string }
    >();
    if (this.storage.getAllEmbeddings) {
      for (const row of await this.storage.getAllEmbeddings()) {
        vectors.set(row.nodeId, { vector: row.vector, model: row.model });
      }
    }
    const candidates: MergeCandidate[] = rows
      .filter(({ node }) => !node.quarantined)
      .map(({ node }) => ({ node, ...(vectors.get(node.id) ?? {}) }));
    if (opts.includeIds?.length) {
      const present = new Set(candidates.map((c) => c.node.id));
      for (const id of opts.includeIds) {
        if (present.has(id)) continue;
        const node =
          (await this.storage.peekNode?.(id)) ?? this.graph.getNode(id);
        if (node && node.namespace === opts.namespace && !node.quarantined) {
          // These ids come from a dry-run rollback: preview them as the
          // live pass would see them after recovery — validTo cleared.
          // A live run counts them within the 10k scan window; mirror that
          // by displacing the tail of the scanned batch, so the preview
          // and the live plan stay identical.
          while (candidates.length >= 10_000) candidates.pop();
          candidates.push({
            node: { ...node, validTo: null },
            ...(vectors.get(id) ?? {}),
          });
        }
      }
    }
    const plan = planMerges(candidates, {
      threshold: opts.threshold,
      maxPairs: opts.maxPairs,
    });

    const merges: DedupeMerge[] = [];
    for (const planned of plan.merges) {
      const actionId = opts.dryRun ? null : await this.applyMerge(planned);
      merges.push({
        kept: planned.canonical.id,
        removed: planned.folded.map((n) => n.id),
        reason:
          planned.match === "exact"
            ? "normalized_content_match"
            : "cosine_similarity_above_threshold",
        similarity: planned.similarity,
        actionId,
        match: planned.match,
      });
    }
    if (!opts.dryRun && merges.length > 0) this.invalidateSearchCache();
    return { merges, holds: plan.holds, truncated: plan.truncated };
  }

  /**
   * Apply one planned merge in three steps, so an interruption never
   * leaves a merge that cannot be found:
   *
   * 1. Record intent: the canonical row gets a `pending` ledger entry
   *    holding every folded id, the pre-generated edge ids, and the
   *    deltas. Canonical attributes are not changed yet.
   * 2. Fold: each folded row becomes history with a `mergedInto` marker,
   *    and gets its edge.
   * 3. Commit: one row write applies the canonical attribute changes and
   *    sets the entry to `applied`.
   *
   * A crash between steps leaves a `pending` entry or orphaned
   * `mergedInto` markers. {@link recoverIncompleteMerges} rolls those
   * back at the start of the next pass, and {@link undoConsolidation}
   * accepts their action id.
   */
  private async applyMerge(planned: PlannedMerge): Promise<string> {
    const actionId = generateId();
    const at = Date.now();
    const peek = async (id: string, fallback: MemoryNode) =>
      (await this.storage.peekNode?.(id)) ?? fallback;
    const canonical = await peek(planned.canonical.id, planned.canonical);
    const folded = planned.folded;
    const edgeIds = folded.map(() => generateId());
    const tagSet = new Set(canonical.tags);
    const contributedTags = [...new Set(folded.flatMap((n) => n.tags))];
    // Folded captions are NOT copied into the ledger: the historical nodes
    // keep them (and undo restores them), but duplicating the text here
    // would defeat per-source erasure — forgetSource must be able to
    // certify that a forgotten source's words are gone.
    const entry = {
      actionId,
      at,
      state: "pending",
      match: planned.match,
      similarity: planned.similarity,
      folded: folded.map((n) => n.id),
      edgeIds,
      sources: folded.map(mergeSourceRef),
      addedTags: contributedTags.filter((t) => !tagSet.has(t)),
      importanceBefore: canonical.importance,
      importanceAfter: Math.max(
        canonical.importance,
        ...folded.map((n) => n.importance),
      ),
      accessCountAdded: folded.reduce((sum, n) => sum + n.accessCount, 0),
    };

    // 1. Record intent.
    const ledger = consolidationLedger(canonical);
    const prior = Array.isArray(ledger.merges) ? ledger.merges : [];
    const recorded = await this.updateNodeLogged(canonical.id, {
      metadata: withLedger(canonical.metadata, {
        ...ledger,
        merges: [...prior, entry],
      }),
    });
    if (recorded) this.graph.updateNode(recorded);

    // 2. Fold.
    for (let i = 0; i < folded.length; i += 1) {
      const node = folded[i];
      const updated = await this.updateNodeLogged(node.id, {
        validTo: at,
        metadata: withLedger(node.metadata, {
          ...consolidationLedger(node),
          mergedInto: { actionId, canonicalId: canonical.id, at },
        }),
      });
      if (updated) this.graph.updateNode(updated);
      const edge = this.graph.addEdge({
        sourceId: node.id,
        targetId: canonical.id,
        relation: "temporal_precedes",
        weight: 1.0,
        metadata: { consolidation: "merge", actionId, at },
        validFrom: at,
      });
      await this.storage.saveEdge({ ...edge, id: edgeIds[i] });
    }

    // 3. Commit.
    const current = await peek(canonical.id, recorded ?? canonical);
    const currentLedger = consolidationLedger(current);
    const currentTags = new Set(current.tags);
    const committed = await this.updateNodeLogged(canonical.id, {
      tags: [
        ...current.tags,
        ...entry.addedTags.filter((t) => !currentTags.has(t)),
      ],
      importance: entry.importanceAfter,
      accessCount: current.accessCount + entry.accessCountAdded,
      metadata: withLedger(current.metadata, {
        ...currentLedger,
        merges: (Array.isArray(currentLedger.merges)
          ? currentLedger.merges
          : []
        ).map((m: unknown) =>
          isRecord(m) && m.actionId === actionId
            ? { ...m, state: "applied" }
            : m,
        ),
      }),
    });
    if (committed) this.graph.updateNode(committed);
    return actionId;
  }

  /**
   * Supersede-confirm stage of {@link consolidate}. Walks the `unresolved`
   * write-time contradiction candidates in this namespace and confirms
   * only clear same-fact replacements (see `judgeSupersession`). A
   * confirmed pair marks the older memory historical, links it to its
   * replacement with a `temporal_precedes` edge, records the action in
   * the older memory's ledger, and sets the pair to `resolved`. Edges
   * on the older memory stay open so the undo is exact; recall already
   * excludes historical memories. Every other pair is reported with its
   * reason and left exactly as it was.
   */
  private async consolidationSupersede(opts: {
    namespace: string;
    dryRun: boolean;
  }): Promise<{
    supersessions: ConsolidationSupersession[];
    left: ConsolidationLeftPair[];
  }> {
    const supersessions: ConsolidationSupersession[] = [];
    const left: ConsolidationLeftPair[] = [];
    if (!this.storage.listContradictions || !this.storage.peekNode) {
      return { supersessions, left };
    }
    const pairs = await this.storage.listContradictions("unresolved");
    const touched = new Set<string>();
    for (const pair of pairs) {
      const a = await this.storage.peekNode(pair.nodeA);
      const b = await this.storage.peekNode(pair.nodeB);
      if (a?.namespace !== opts.namespace && b?.namespace !== opts.namespace) {
        continue;
      }
      const base = {
        contradictionId: pair.id,
        nodeA: pair.nodeA,
        nodeB: pair.nodeB,
      };
      if (!a || !b) {
        left.push({ ...base, reason: "missing_node" });
        continue;
      }
      const verdict = judgeSupersession(a, b);
      if (verdict.verdict === "leave") {
        left.push({ ...base, reason: verdict.reason });
        continue;
      }
      // One decision per memory per pass. A memory already retired, or
      // already used as a replacement, in this pass makes the next pair
      // ambiguous.
      if (touched.has(verdict.older.id) || touched.has(verdict.newer.id)) {
        left.push({ ...base, reason: "historical" });
        continue;
      }
      touched.add(verdict.older.id);
      touched.add(verdict.newer.id);
      const actionId = opts.dryRun
        ? null
        : await this.applySupersession(verdict.older, verdict.newer, pair.id);
      supersessions.push({
        actionId,
        contradictionId: pair.id,
        supersededId: verdict.older.id,
        replacementId: verdict.newer.id,
        rule: verdict.rule,
      });
    }
    if (!opts.dryRun && supersessions.length > 0) this.invalidateSearchCache();
    return { supersessions, left };
  }

  private async applySupersession(
    older: MemoryNode,
    newer: MemoryNode,
    contradictionId: string,
  ): Promise<string> {
    const actionId = generateId();
    const at = Date.now();
    const edge = this.graph.addEdge({
      sourceId: older.id,
      targetId: newer.id,
      relation: "temporal_precedes",
      weight: 1.0,
      metadata: { superseded: true, consolidation: "supersede", actionId, at },
      validFrom: at,
    });
    await this.storage.saveEdge(edge);
    const updated = await this.updateNodeLogged(older.id, {
      validTo: at,
      metadata: withLedger(older.metadata, {
        ...consolidationLedger(older),
        superseded: {
          actionId,
          at,
          replacementId: newer.id,
          contradictionId,
          edgeId: edge.id,
        },
      }),
    });
    if (updated) this.graph.updateNode(updated);
    await this.storage.updateContradictionStatus?.(contradictionId, "resolved");
    return actionId;
  }

  /**
   * Reverse one action written by {@link consolidate}. Pass the
   * `actionId` from its report.
   *
   * - merge: reopens every folded memory, removes the merge edges, and
   *   takes back exactly what the merge added to the canonical memory:
   *   the added tags, the added access count, the importance raise
   *   (unless something has changed importance since), and the ledger
   *   entry. Merges into one canonical memory are undone newest first.
   *   Undoing an older one while a newer one stands would mix up whose
   *   tags and importance are whose, so it is refused, and so is undoing
   *   a merge whose canonical memory was itself folded later. The error
   *   names the action to undo first.
   * - incomplete merge (interrupted run): rolls back the folded memories.
   *   The canonical memory was not changed yet.
   * - supersede: reopens the older memory, removes the supersession edge,
   *   and returns the contradiction pair to `unresolved`.
   *
   * @throws When no ledger entry or marker carries `actionId`, or when
   *   the undo is out of order.
   */
  async undoConsolidation(
    actionId: string,
    opts: UndoConsolidationOptions = {},
  ): Promise<UndoConsolidationResult> {
    this.assertInit();
    const dryRun = opts.dryRun ?? false;
    const peek = async (id: string): Promise<MemoryNode | null> =>
      (await this.storage.peekNode?.(id)) ?? (await this.storage.getNode(id));

    for (const cached of this.graph.getAllNodes()) {
      const ledger = consolidationLedger(cached);
      const merges = Array.isArray(ledger.merges)
        ? (ledger.merges as unknown[]).filter(isRecord)
        : [];
      const index = merges.findIndex((m) => m.actionId === actionId);
      if (index !== -1) {
        const canonical = (await peek(cached.id)) ?? cached;
        const entry = merges[index];
        if (entry.state === "pending") {
          const restored = await this.rollbackMerge(actionId, dryRun);
          return {
            actionId,
            kind: "merge",
            restored,
            anchorId: canonical.id,
            dryRun,
          };
        }
        // Point at the LATEST later merge: undoing any earlier one would
        // fail again while merges after it still stand.
        const later = merges
          .slice(index + 1)
          .filter((m) => m.state !== "pending")
          .pop();
        if (later) {
          throw new Error(
            `Undo ${String(later.actionId)} first: it merged into the same memory after ${actionId}.`,
          );
        }
        const foldedInto = ledger.mergedInto;
        if (isRecord(foldedInto)) {
          throw new Error(
            `Undo ${String(foldedInto.actionId)} first: memory ${canonical.id} was itself merged after ${actionId}.`,
          );
        }
        return this.undoMerge(actionId, entry, canonical, dryRun);
      }
      const superseded = ledger.superseded;
      if (isRecord(superseded) && superseded.actionId === actionId) {
        const older = (await peek(cached.id)) ?? cached;
        if (!dryRun) {
          const { superseded: _drop, ...rest } = consolidationLedger(older);
          const updated = await this.updateNodeLogged(older.id, {
            validTo: null,
            metadata: withLedger(older.metadata, rest),
          });
          if (updated) this.graph.updateNode(updated);
          await this.removeActionEdges(
            actionId,
            typeof superseded.edgeId === "string" ? [superseded.edgeId] : [],
            [older.id],
          );
          if (typeof superseded.contradictionId === "string") {
            await this.storage.updateContradictionStatus?.(
              superseded.contradictionId,
              "unresolved",
            );
          }
          this.invalidateSearchCache();
        }
        return {
          actionId,
          kind: "supersede",
          restored: [older.id],
          anchorId: String(superseded.replacementId),
          dryRun,
        };
      }
    }

    // No ledger entry: an interrupted merge may still have folded rows.
    const orphans = this.mergeMarkedNodes(actionId);
    if (orphans.length > 0) {
      const anchor = consolidationLedger(orphans[0]).mergedInto;
      const restored = await this.rollbackMerge(actionId, dryRun);
      return {
        actionId,
        kind: "merge",
        restored,
        anchorId: isRecord(anchor) ? String(anchor.canonicalId) : "",
        dryRun,
      };
    }
    throw new Error(`No consolidation action found with id ${actionId}`);
  }

  private async undoMerge(
    actionId: string,
    entry: Record<string, unknown>,
    canonical: MemoryNode,
    dryRun: boolean,
  ): Promise<UndoConsolidationResult> {
    const restored = await this.rollbackMerge(actionId, dryRun);
    if (!dryRun) {
      const addedTags = new Set(
        Array.isArray(entry.addedTags) ? (entry.addedTags as string[]) : [],
      );
      const current =
        (await this.storage.peekNode?.(canonical.id)) ?? canonical;
      const { merges, ...restLedger } = consolidationLedger(current);
      const remaining = (Array.isArray(merges) ? merges : []).filter(
        (m: unknown) => !isRecord(m) || m.actionId !== actionId,
      );
      const updated = await this.updateNodeLogged(current.id, {
        tags: current.tags.filter((t) => !addedTags.has(t)),
        importance:
          current.importance === entry.importanceAfter &&
          typeof entry.importanceBefore === "number"
            ? entry.importanceBefore
            : current.importance,
        accessCount: Math.max(
          0,
          current.accessCount -
            (typeof entry.accessCountAdded === "number"
              ? entry.accessCountAdded
              : 0),
        ),
        metadata: withLedger(
          current.metadata,
          remaining.length > 0
            ? { ...restLedger, merges: remaining }
            : restLedger,
        ),
      });
      if (updated) this.graph.updateNode(updated);
      this.invalidateSearchCache();
    }
    return {
      actionId,
      kind: "merge",
      restored,
      anchorId: canonical.id,
      dryRun,
    };
  }

  /** Memories carrying a `mergedInto` marker for `actionId`. */
  private mergeMarkedNodes(actionId: string): MemoryNode[] {
    return this.graph.getAllNodes().filter((node) => {
      const mark = consolidationLedger(node).mergedInto;
      return isRecord(mark) && mark.actionId === actionId;
    });
  }

  /**
   * Reopen every memory folded by `actionId`, remove its edges, and drop
   * a still-`pending` ledger entry from the canonical memory. Canonical
   * attributes are not touched here (a pending merge never changed them;
   * {@link undoMerge} reverses an applied one). Returns the reopened ids.
   */
  private async rollbackMerge(
    actionId: string,
    dryRun: boolean,
  ): Promise<string[]> {
    const marked = this.mergeMarkedNodes(actionId);
    const restored = marked.map((n) => n.id);
    if (dryRun) return restored;
    let canonicalId: string | null = null;
    for (const cached of marked) {
      const node = (await this.storage.peekNode?.(cached.id)) ?? cached;
      const { mergedInto, ...rest } = consolidationLedger(node);
      if (isRecord(mergedInto) && typeof mergedInto.canonicalId === "string") {
        canonicalId = mergedInto.canonicalId;
      }
      const updated = await this.updateNodeLogged(node.id, {
        validTo: null,
        metadata: withLedger(node.metadata, rest),
      });
      if (updated) this.graph.updateNode(updated);
    }
    const canonical =
      canonicalId === null
        ? (this.graph.getAllNodes().find((n) => {
            const merges = consolidationLedger(n).merges;
            return (
              Array.isArray(merges) &&
              merges.some((m) => isRecord(m) && m.actionId === actionId)
            );
          }) ?? null)
        : ((await this.storage.peekNode?.(canonicalId)) ??
          this.graph.getNode(canonicalId) ??
          null);
    let edgeIds: string[] = [];
    if (canonical) {
      const { merges, ...restLedger } = consolidationLedger(canonical);
      const list = Array.isArray(merges) ? merges : [];
      const entry = list.find(
        (m: unknown) => isRecord(m) && m.actionId === actionId,
      ) as Record<string, unknown> | undefined;
      if (entry && Array.isArray(entry.edgeIds)) {
        edgeIds = entry.edgeIds as string[];
      }
      // Delete edges BEFORE clearing the ledger: if the rollback stops
      // in between, the pending entry still names the action and a retry
      // can finish the cleanup. The other order strands undiscoverable
      // edges that make SQLite reject retrying the same merge.
      await this.removeActionEdges(actionId, edgeIds, [
        ...restored,
        canonical.id,
      ]);
      if (entry?.state === "pending") {
        const remaining = list.filter((m: unknown) => m !== entry);
        const updated = await this.updateNodeLogged(canonical.id, {
          metadata: withLedger(
            canonical.metadata,
            remaining.length > 0
              ? { ...restLedger, merges: remaining }
              : restLedger,
          ),
        });
        if (updated) this.graph.updateNode(updated);
      }
    } else {
      await this.removeActionEdges(actionId, edgeIds, restored);
    }
    this.invalidateSearchCache();
    return restored;
  }

  /**
   * Find merges that an interrupted run left half-done (`pending` ledger
   * entries, or `mergedInto` markers with no applied entry behind them)
   * and roll them back. In a dry run, only report them. Runs at the start
   * of every consolidation pass.
   */
  private async recoverIncompleteMerges(
    namespace: string,
    dryRun: boolean,
  ): Promise<string[]> {
    const allNodes = this.graph.getAllNodes();
    const nodes = allNodes.filter((n) => n.namespace === namespace);
    // The applied set is global truth: an archived or moved canonical still
    // carries its ledger outside this namespace, and missing it would reopen
    // folded duplicates that are correctly merged.
    const applied = new Set<string>();
    const incomplete = new Set<string>();
    for (const node of allNodes) {
      const merges = consolidationLedger(node).merges;
      if (!Array.isArray(merges)) continue;
      for (const m of merges) {
        if (!isRecord(m) || typeof m.actionId !== "string") continue;
        if (m.state !== "pending") applied.add(m.actionId);
      }
    }
    for (const node of nodes) {
      const merges = consolidationLedger(node).merges;
      if (!Array.isArray(merges)) continue;
      for (const m of merges) {
        if (!isRecord(m) || typeof m.actionId !== "string") continue;
        if (m.state === "pending") incomplete.add(m.actionId);
      }
    }
    for (const node of nodes) {
      const mark = consolidationLedger(node).mergedInto;
      if (
        isRecord(mark) &&
        typeof mark.actionId === "string" &&
        !applied.has(mark.actionId)
      ) {
        incomplete.add(mark.actionId);
      }
    }
    const ids = [...incomplete];
    if (!dryRun) {
      for (const id of ids) await this.rollbackMerge(id, false);
    }
    return ids;
  }

  /**
   * Delete the edges written for one consolidation action: by stored id,
   * plus any edge on `nodeIds` whose metadata carries the action id (the
   * in-memory graph assigns its own edge ids on reload).
   */
  private async removeActionEdges(
    actionId: string,
    storedIds: string[],
    nodeIds: string[],
  ): Promise<void> {
    const ids = new Set(storedIds);
    for (const nodeId of nodeIds) {
      for (const edge of await this.storage.queryEdges({ sourceId: nodeId })) {
        if (edge.metadata?.actionId === actionId) ids.add(edge.id);
      }
    }
    for (const id of ids) await this.storage.deleteEdge(id);
    for (const nodeId of nodeIds) {
      for (const edge of this.graph.getEdgesForNode(nodeId)) {
        if (edge.metadata?.actionId === actionId)
          this.graph.removeEdge(edge.id);
      }
    }
  }

  /**
   * Decay-based algorithmic forgetting. Computes a retention score per
   * memory — importance, trust, access reinforcement, and an exponential
   * recency term — and SUPERSEDES memories whose score falls below
   * `minScore`: `validTo = now`, so they become historical and drop out
   * of default search while remaining queryable via `searchTemporal`.
   * Nothing is ever deleted.
   *
   * Weights: importance 0.35 · trust 0.15 · access 0.15 · recency 0.35.
   * With the default half-life (60 days) a month-old, never-accessed,
   * agent-inferred low-importance memory crosses the default threshold
   * (~0.2) at roughly four months of age; frequently-reinforced or
   * user-stated memories effectively never do.
   */
  async forgetByDecay(
    opts: DecayForgettingOptions = {},
  ): Promise<DecayForgetResult> {
    this.assertInit();
    const start = Date.now();
    const namespace = opts.namespace ?? "default";
    const halfLifeMs = (opts.halfLifeDays ?? 60) * 24 * 60 * 60 * 1000;
    const minScore = opts.minScore ?? 0.2;
    const olderThanMs = (opts.olderThanDays ?? 60) * 24 * 60 * 60 * 1000;
    const dryRun = opts.dryRun ?? false;
    const now = Date.now();

    const all = await this.storage.queryNodes({
      namespace,
      includeHistorical: false,
      limit: 1_000_000,
    });

    const superseded: DecaySuperseded[] = [];
    for (const row of all) {
      const node = row.node;
      // TTL'd memories expire through the TTL sweep, not decay.
      if (node.expiresAt !== null) continue;
      const anchor = Math.max(node.lastAccessed, node.createdAt);
      if (now - anchor < olderThanMs) continue;

      const recency = Math.pow(0.5, (now - anchor) / halfLifeMs);
      const accessBoost = Math.min(1, node.accessCount / 5);
      const score =
        node.importance * 0.35 +
        (node.trustScore ?? 1.0) * 0.15 +
        accessBoost * 0.15 +
        recency * 0.35;

      if (score < minScore) {
        superseded.push({ id: node.id, score: Number(score.toFixed(4)) });
        if (!dryRun) {
          await this.setValidity(node.id, node.validFrom, now);
        }
      }
    }

    if (!dryRun && superseded.length > 0) {
      this.invalidateSearchCache();
    }

    return { superseded, dryRun, durationMs: Date.now() - start };
  }

  /**
   * Internal: fetch every node's embedding for the given namespace.
   * Returns an empty array if the storage adapter doesn't expose
   * `getAllEmbeddings` (e.g. an in-memory custom adapter).
   */
  private async collectEmbeddings(
    namespace: string,
  ): Promise<
    Array<{ node: MemoryNode; vector: EmbeddingVector; model: string }>
  > {
    if (!this.storage.getAllEmbeddings) return [];
    const all = await this.storage.queryNodes({ namespace, limit: 10_000 });
    const byId = new Map(all.map((r) => [r.node.id, r.node]));
    const result: Array<{
      node: MemoryNode;
      vector: EmbeddingVector;
      model: string;
    }> = [];
    for (const row of await this.storage.getAllEmbeddings()) {
      const node = byId.get(row.nodeId);
      if (!node) continue;
      if (node.namespace !== namespace) continue;
      result.push({ node, vector: row.vector, model: row.model });
    }
    return result;
  }

  /** Clear the search result cache. Called on any mutation. */
  private invalidateSearchCache(): void {
    this.searchCache.clear();
    // Session-neighbour windows are derived from the store too.
    this.sessionSiblingCache.clear();
    // Multi-hop subject index is derived from the store too.
    this.subjectIndexCache.clear();
    // A profile is derived from the store, so any write invalidates it.
    this.profileCache.clear();
  }

  // ---------------------------------------------------------------------------
  // Embedding queue
  // ---------------------------------------------------------------------------

  /**
   * Wait for all pending embedding jobs to complete.
   *
   * Resolves once both the queue and any in-flight persist callbacks have
   * drained. Safe to call when no embedding provider is configured — it
   * resolves immediately.
   */
  async flushEmbeddings(): Promise<void> {
    if (this.embeddingQueue) {
      await this.embeddingQueue.flush();
    }
    // Drain the image (CLIP) embeds too. They are a separate in-flight
    // set because CLIP persists to a different table, but a caller
    // awaiting "embeddings are done" means BOTH tracks — otherwise a
    // `searchImages` right after `addImageMemory` would miss the image
    // leg for the just-written memory.
    if (this.pendingImageEmbeds.size > 0) {
      await Promise.allSettled([...this.pendingImageEmbeds]);
    }
  }

  /**
   * Embed a query through the configured provider with an in-process LRU
   * cache. Returns `null` when no embedding provider is configured.
   *
   * The cache is recall-neutral by construction: the provider's embed
   * is deterministic in (provider id, model, query), so a hit returns
   * the exact vector a fresh inference would produce. This collapses the
   * repeated identical inferences an agent loop performs — most
   * importantly the 3× fan-out inside `multiStreamSearch`, which now
   * embeds once and threads the vector through all three pool streams.
   */
  private async embedQueryCached(query: string): Promise<number[] | null> {
    const provider = this.embeddingProvider;
    if (!provider) return null;
    const key = `${provider.id}:${provider.model}:${query}`;
    const hit = this.queryEmbeddingCache.get(key);
    if (hit) {
      // LRU touch: re-insert to mark most-recently-used.
      this.queryEmbeddingCache.delete(key);
      this.queryEmbeddingCache.set(key, hit);
      return hit;
    }
    const vector = provider.embedQuery
      ? await provider.embedQuery(query)
      : await provider.embed(query);
    this.storeQueryVector(key, vector);
    return vector;
  }

  private storeQueryVector(key: string, vector: number[]): void {
    this.queryEmbeddingCache.set(key, vector);
    while (this.queryEmbeddingCache.size > this.queryEmbeddingCacheMax) {
      const oldest = this.queryEmbeddingCache.keys().next();
      if (oldest.done) break;
      this.queryEmbeddingCache.delete(oldest.value);
    }
  }

  /**
   * Pre-embed a batch of queries in ONE provider round-trip and seed the
   * query-vector cache, so the subsequent `search()` calls skip the
   * cheapest-millisecond-stage of the pipeline: the query embedding.
   *
   * Why this exists: every text search embeds its query, and a batch of
   * benchmark questions issued one at a time pays that cost N times. A
   * local embedder answers a batched request at roughly the cost of one
   * request (`nomic-embed-text`, 60 queries: 2.9 s sequential vs 0.96 s
   * batched in one call). Search results are unchanged — the cached
   * vector is byte-identical to what `embedQuery` would return (verified:
   * max per-component Δ = 0 across 40 queries), so this is pure
   * latency, never a recall change.
   *
   * Callers that do not know their queries up front lose nothing: a cache
   * miss still embeds on demand. No-op when no provider is configured.
   *
   * @returns How many vectors were computed and cached.
   */
  async prewarmQueryEmbeddings(
    queries: readonly string[],
    opts: { batchSize?: number } = {},
  ): Promise<{ embedded: number; cached: number }> {
    this.assertInit();
    const provider = this.embeddingProvider;
    if (!provider) return { embedded: 0, cached: 0 };
    // `batchEmbedQueries` is the query-side batch (queryPrefix only).
    // `batchEmbed` is the DOCUMENT batch (documentPrefix), so it is NOT a
    // correct fallback for queries — providers without a query batch fall
    // back to the per-query path instead.
    const batchEmbedQueries = (
      provider as { batchEmbedQueries?: (t: string[]) => Promise<number[][]> }
    ).batchEmbedQueries;
    const keyOf = (q: string) => `${provider.id}:${provider.model}:${q}`;

    // Dedupe and skip anything already cached — the caller may hand over
    // the same question twice, or re-run a warm sweep.
    const pending: string[] = [];
    const seen = new Set<string>();
    for (const q of queries) {
      const key = keyOf(q);
      if (this.queryEmbeddingCache.has(key) || seen.has(key)) continue;
      seen.add(key);
      pending.push(q);
    }
    if (pending.length === 0)
      return { embedded: 0, cached: this.queryEmbeddingCache.size };

    // Batch only when the provider can; otherwise fall back to the
    // per-query path (identical vectors, no speedup).
    const size = Math.max(1, opts.batchSize ?? 32);
    let embedded = 0;
    for (let i = 0; i < pending.length; i += size) {
      const chunk = pending.slice(i, i + size);
      if (batchEmbedQueries) {
        const vectors = await batchEmbedQueries.call(provider, chunk);
        if (vectors.length !== chunk.length) {
          throw new Error(
            `prewarmQueryEmbeddings: provider returned ${vectors.length} vectors for ${chunk.length} queries.`,
          );
        }
        for (let j = 0; j < chunk.length; j += 1) {
          this.storeQueryVector(keyOf(chunk[j]), vectors[j]);
          embedded += 1;
        }
      } else {
        for (const q of chunk) {
          const v = await this.embedQueryCached(q);
          if (v) embedded += 1;
        }
      }
    }
    return { embedded, cached: this.queryEmbeddingCache.size };
  }

  /**
   * Re-embed every node with the CURRENTLY configured provider, replacing
   * stale vectors in place. Required after switching embedding models:
   * vectors from different models are not comparable (semantic search
   * filters by stored model), and the embedding table has no automatic
   * migration.
   *
   * @param opts.purgeStale — When true, first delete all embedding rows
   *   stored by any OTHER model (frees space; without it, old-model rows
   *   stay on disk until overwritten node-by-node).
   * @returns Summary counters. `failed` counts nodes whose embedding
   *   could not be recomputed (their status is marked `failed`).
   */
  async reindexEmbeddings(opts: { purgeStale?: boolean } = {}): Promise<{
    reembedded: number;
    purged: number;
    failed: number;
    model: string;
  }> {
    this.assertInit();
    const provider = this.embeddingProvider;
    if (!provider || !this.storage.saveEmbedding) {
      throw new Error(
        "reindexEmbeddings requires an embedding provider — configure `embeddings` first.",
      );
    }

    let purged = 0;
    if (opts.purgeStale && this.storage.deleteEmbeddingsByModel) {
      const counts = this.storage.getEmbeddingModelCounts
        ? await this.storage.getEmbeddingModelCounts()
        : [];
      for (const { model, count } of counts) {
        if (model !== provider.model) {
          purged += await this.storage.deleteEmbeddingsByModel(model);
          void count;
        }
      }
    }

    const nodes = await this.storage.queryNodes({ limit: 1_000_000 });
    const texts = nodes.map((r) => this.embeddedTextFor(r.node));

    let reembedded = 0;
    let failed = 0;
    const batchSize = 32;
    for (let start = 0; start < texts.length; start += batchSize) {
      const batch = nodes.slice(start, start + batchSize);
      const batchTexts = texts.slice(start, start + batchSize);
      try {
        const vectors = provider.embedDocuments
          ? await provider.embedDocuments(batchTexts)
          : await Promise.all(batchTexts.map((t) => provider.embed(t)));
        for (const [index, result] of batch.entries()) {
          await this.storage.saveEmbedding(
            result.node.id,
            vectors[index],
            provider.model,
            provider.documentPrefix ?? "",
          );
          this.recordEmbeddingStatus(result.node.id, "ready", null);
          reembedded += 1;
        }
      } catch {
        // Fall back to per-node so one bad input cannot fail the batch.
        for (const [index, result] of batch.entries()) {
          try {
            const vector = await provider.embed(batchTexts[index]);
            await this.storage.saveEmbedding(
              result.node.id,
              vector,
              provider.model,
              provider.documentPrefix ?? "",
            );
            this.recordEmbeddingStatus(result.node.id, "ready", null);
            reembedded += 1;
          } catch (err) {
            failed += 1;
            this.recordEmbeddingStatus(
              result.node.id,
              "failed",
              err instanceof Error ? err.message : String(err),
            );
          }
        }
      }
    }

    return { reembedded, purged, failed, model: provider.model };
  }

  /**
   * Per-node embedding status, plus the queue's running/pending counters.
   *
   * @param nodeId — Optional filter; when provided, returns only that node.
   * @returns Aggregate status when called with no args, or a single info
   *   object for the requested node.
   */
  embeddingStatus(): EmbeddingQueueStatus;
  embeddingStatus(nodeId: string): EmbeddingNodeStatusInfo | null;
  embeddingStatus(
    nodeId?: string,
  ): EmbeddingQueueStatus | EmbeddingNodeStatusInfo | null {
    if (nodeId !== undefined) {
      return this.nodeEmbeddingStatus.get(nodeId) ?? null;
    }
    const nodes = [...this.nodeEmbeddingStatus.values()];
    const pending = this.embeddingQueue
      ? this.embeddingQueue.pendingJobs().length
      : 0;
    const running = this.embeddingQueue ? this.embeddingQueue.activeCount() : 0;
    return {
      pending,
      running,
      total: nodes.length,
      nodes,
    };
  }

  // -----------------------------------------------------------------------
  // Temporal validity
  // -----------------------------------------------------------------------

  /**
   * Set the temporal validity window on a memory node.
   *
   * When `validTo` is set to a past timestamp, the memory becomes
   * "historical" — it is excluded from default search results but
   * remains queryable via `searchTemporal(query, atTime)`.
   *
   * @param id — Memory node ID.
   * @param validFrom — Validity start (Unix ms), or null to clear.
   * @param validTo — Validity end (Unix ms), or null to clear.
   * @returns The updated node, or null if not found.
   */
  async setValidity(
    id: string,
    validFrom: number | null,
    validTo: number | null,
    /** Optional confidence to stamp alongside the validity change. */
    confidence?: number,
    /** Optional evidence count to stamp alongside the validity change. */
    evidenceCount?: number,
  ): Promise<MemoryNode | null> {
    this.assertInit();
    // Closing the validity interval is how a memory is retracted, and a
    // retraction is exactly what the confidence machine's "contradicted"
    // transition expresses: drive confidence to 0 so the fact is actually
    // demoted at read time instead of keeping its reinforced score and
    // ranking at ~93% of full weight.
    const base: Partial<MemoryNode> = { validFrom, validTo };
    if (confidence !== undefined) base.confidence = confidence;
    if (evidenceCount !== undefined) base.evidenceCount = evidenceCount;
    const node = await this.updateNodeLogged(id, base);
    if (node) {
      this.graph.updateNode(node);
      this.emit("validity:changed", { nodeId: id, validFrom, validTo });
    }
    return node;
  }

  /**
   * Search for memories that were valid at a specific point in time.
   *
   * This is the temporal knowledge graph query: "What did we know
   * at time T?" A memory is included if:
   *   (validFrom is null OR validFrom <= atTime) AND
   *   (validTo is null OR validTo >= atTime)
   *
   * @param query — Text search query.
   * @param atTime — The point in time to query (Unix ms).
   * @param opts — Additional search filters (limit, tags, namespace, etc.).
   * @returns Scored memories valid at `atTime`.
   */
  async searchTemporal(
    query: string,
    atTime: number,
    opts: Omit<SearchFilter, "query" | "validAt"> = {},
  ): Promise<ScoredMemory[]> {
    this.assertInit();
    return this.storage.queryNodes({
      ...opts,
      query,
      validAt: atTime,
    });
  }

  /**
   * Supersede a memory — mark it as historical by setting `validTo`
   * to now, and optionally link the replacement memory with a
   * `temporal_precedes` edge.
   *
   * @param id — The memory to supersede.
   * @param replacementId — Optional ID of the new memory that replaces it.
   * @param confidence — Optional confidence to stamp on the retracted
   *   node. Supersession is a contradiction: when the evidence state
   *   machine has already computed the crushed score, pass it here so
   *   the old version stops outranking its replacement. Omit to leave
   *   confidence untouched (pure temporal supersession).
   * @returns The superseded (updated) node, or null if not found.
   */
  async supersede(
    id: string,
    replacementId?: string,
    confidence?: number,
    evidenceCount?: number,
  ): Promise<MemoryNode | null> {
    this.assertInit();
    const now = Date.now();
    // Read the current node to preserve validFrom.
    const current =
      (await this.storage.peekNode?.(id)) ?? (await this.storage.getNode(id));
    if (!current) return null;
    const node = await this.setValidity(
      id,
      current.validFrom,
      now,
      confidence,
      evidenceCount,
    );
    if (node) {
      // Read-time invalidation (add-only): close the validity interval of
      // the superseded node's currently-valid edges instead of deleting
      // them. As-of reads at earlier timestamps still return them.
      if (this.storage.closeEdgesForNode) {
        await this.storage.closeEdgesForNode(id, now);
      }
      this.graph.closeEdgesForNode(id, now);
    }
    if (node && replacementId) {
      const edgeInput = {
        sourceId: id,
        targetId: replacementId,
        relation: "temporal_precedes" as const,
        weight: 1.0,
        metadata: { superseded: true, at: now },
        // The replacement relationship holds from the supersession moment —
        // it must not appear in as-of reads of the earlier state.
        validFrom: now,
      };
      await this.storage.saveEdge({
        ...edgeInput,
        id: generateId(),
        createdAt: now,
      });
      this.graph.addEdge(edgeInput);
    }
    return node;
  }

  // -----------------------------------------------------------------------
  // Revert — command-driven belief revision ("natural-language revert")
  // -----------------------------------------------------------------------

  /**
   * Find the predecessor of a memory in its version ledger — the older
   * version the target superseded. Signals, in priority order:
   *
   * 1. `temporal_precedes` edges where the target is the newer endpoint
   *    (written by supersede(id, replacementId));
   * 2. `resolved` contradiction pairs involving the target (written by the
   *    evidence state machine's contradict path). Pair ids are stored in
   *    canonical sorted order, so direction is recovered from validity —
   *    the historical (validTo-stamped) endpoint is the predecessor.
   *
   * The most recently created candidate wins. Returns null when the
   * memory has no supersession history.
   */
  async findRevertPredecessor(targetId: string): Promise<MemoryNode | null> {
    this.assertInit();
    const candidateIds = new Set<string>();
    for (const edge of this.graph.getEdgesForNode(targetId)) {
      // Consolidation merge edges link a duplicate to its canonical
      // memory. They are not version history, so a duplicate is never a
      // revert predecessor.
      if (
        edge.relation === "temporal_precedes" &&
        edge.targetId === targetId &&
        edge.metadata?.consolidation !== "merge"
      ) {
        candidateIds.add(edge.sourceId);
      }
    }
    if (this.storage.getContradictionPairsFor) {
      try {
        const pairs = await this.storage.getContradictionPairsFor([targetId]);
        for (const pair of pairs) {
          if (pair.status !== "resolved") continue;
          candidateIds.add(pair.nodeA === targetId ? pair.nodeB : pair.nodeA);
        }
      } catch {
        // Best-effort: the edge signal alone is enough to restore a belief.
      }
    }
    candidateIds.delete(targetId);
    const candidates: MemoryNode[] = [];
    for (const id of candidateIds) {
      const node =
        (await this.storage.peekNode?.(id)) ?? (await this.storage.getNode(id));
      // The predecessor is the historical endpoint — the version that was
      // valid before the target superseded it.
      if (node && node.validTo !== null && !isMergedInto(node, targetId)) {
        candidates.push(node);
      }
    }
    candidates.sort((a, b) => b.createdAt - a.createdAt);
    return candidates[0] ?? null;
  }

  /**
   * The most recent currently-valid, non-audit memory in a namespace —
   * what "revert that" / "revert the last thing" resolves to. Revert
   * audit events are excluded so a revert can never target its own
   * record.
   */
  private async mostRecentRevertible(
    namespace: string,
  ): Promise<MemoryNode | null> {
    const rows = await this.storage.queryNodes({
      namespace,
      limit: 50,
      includeHistorical: false,
    });
    const nodes = rows
      .map((r) => r.node)
      .filter((n) => n.validTo === null && !isRevertAuditNode(n))
      .sort((a, b) => b.createdAt - a.createdAt);
    return nodes[0] ?? null;
  }

  /**
   * Resolve a named entity to the best-matching memory. Disambiguation
   * rule: when several valid memories match, the most recently created
   * one wins and the rest are returned as `alternatives` for confirmation
   * (CLI --dry-run, MCP dry_run) instead of being guessed over.
   */
  private async resolveRevertEntity(
    entity: string,
    namespace: string,
  ): Promise<RevertTargetResolution> {
    const matches = await this.search({ query: entity, namespace, limit: 10 });
    const candidates = matches
      .filter((m) => m.node.validTo === null && !isRevertAuditNode(m.node))
      .sort((a, b) => b.node.createdAt - a.node.createdAt);
    if (candidates.length === 0) {
      throw new Error(
        `No memory matches "${entity}" in namespace "${namespace}".`,
      );
    }
    const [target, ...alternatives] = candidates;
    return {
      target: target!.node,
      scope: { kind: "entity", entity },
      alternatives,
    };
  }

  /**
   * Resolve a revert scope to a concrete target memory.
   *
   * - `{ kind: "id" }` — the memory with that ID.
   * - `{ kind: "last" }` — the most recent currently-valid, non-audit
   *   memory in the namespace (durable across processes).
   * - `{ kind: "entity" }` — named-entity search, most-recent-wins.
   * - `{ kind: "text" }` — natural language run through the local intent
   *   detector (`detectRevertIntent`); "last"-scope phrasing resolves as
   *   "last", named phrasing as an entity. Throws when no revert intent
   *   is detected.
   */
  async resolveRevertTarget(
    scope: RevertScopeInput | string,
    namespace = "default",
  ): Promise<RevertTargetResolution> {
    this.assertInit();
    const input: RevertScopeInput =
      typeof scope === "string" ? { kind: "text", text: scope } : scope;
    switch (input.kind) {
      case "id": {
        const node =
          (await this.storage.peekNode?.(input.id)) ??
          (await this.storage.getNode(input.id));
        if (!node) throw new Error(`Memory ${input.id} not found.`);
        return { target: node, scope: input, alternatives: [] };
      }
      case "last": {
        const target = await this.mostRecentRevertible(namespace);
        if (!target) {
          throw new Error(
            `No revertible memory in namespace "${namespace}": the store is empty (or holds only audit events).`,
          );
        }
        return { target, scope: input, alternatives: [] };
      }
      case "entity":
        return this.resolveRevertEntity(input.entity, namespace);
      case "text": {
        const intent = detectRevertIntent(input.text);
        if (!intent.detected) {
          throw new Error(
            `No revert intent detected in "${input.text}". Try "revert that", "revert the last thing", or "revert what I said about <topic>".`,
          );
        }
        if (intent.scope === "last") {
          return this.resolveRevertTarget({ kind: "last" }, namespace);
        }
        return this.resolveRevertEntity(intent.target ?? input.text, namespace);
      }
    }
  }

  /**
   * Revert a memory to its previous version — the command-driven belief
   * revision primitive. The user/agent says "revert that" / "go back" /
   * "that last thing was wrong"; MemOS closes the target's validity
   * interval NOW and reactivates the predecessor, so the next recall
   * returns the pre-correction belief with full provenance.
   *
   * Add-only: the reverted-away version stays in history (validTo
   * stamped, the row is never deleted), and the revert itself is recorded
   * as an audit event node (tags `audit`/`revert`, metadata.audit =
   * "revert") capturing who/when/why. Edge validity intervals closed by
   * the earlier supersession are NOT reopened — edges stay add-only; the
   * node-level belief is what recall returns.
   *
   * @param scope — where the target comes from (or a raw string, run
   *   through the intent detector).
   * @param opts — actor / reason (recorded on the audit event), dryRun,
   *   namespace. Defaults are unchanged everywhere else.
   * @throws When no target resolves, the target is already historical, or
   *   it has no supersession history to restore.
   */
  async revert(
    scope: RevertScopeInput | string,
    opts: RevertOptions = {},
  ): Promise<RevertResult> {
    this.assertInit();
    const namespace = opts.namespace ?? "default";
    const { target, alternatives } = await this.resolveRevertTarget(
      scope,
      namespace,
    );
    if (target.validTo !== null) {
      throw new Error(
        `Memory ${target.id} is already historical (validTo set) — nothing to revert.`,
      );
    }
    const predecessor = await this.findRevertPredecessor(target.id);
    if (!predecessor) {
      throw new Error(
        `No earlier version to restore for ${target.id}: it has no supersession history ` +
          `(no temporal_precedes edge or resolved contradiction pair).`,
      );
    }
    const at = Date.now();
    if (opts.dryRun) {
      return {
        target,
        predecessor,
        auditId: null,
        at,
        dryRun: true,
        alternatives,
      };
    }
    // Close the target's validity interval NOW (mirrors supersede()).
    await this.setValidity(target.id, target.validFrom, at);
    if (this.storage.closeEdgesForNode) {
      await this.storage.closeEdgesForNode(target.id, at);
    }
    this.graph.closeEdgesForNode(target.id, at);
    // Reactivate the predecessor — reopen its interval, keep validFrom.
    await this.setValidity(predecessor.id, predecessor.validFrom, null);
    this.invalidateSearchCache();
    // Audit event: who/when/why, add-only, excluded from future
    // "last"-scope resolution via metadata.audit === "revert".
    const actor = opts.actor ?? "user";
    const reason = opts.reason ?? "manual revert";
    const audit = await this.store(
      `Reverted memory ${target.id.slice(0, 8)} ("${target.content.slice(0, 80)}") — ` +
        `restored predecessor ${predecessor.id.slice(0, 8)}. Reason: ${reason}`,
      {
        type: "custom",
        pool: "event",
        namespace,
        source: "system",
        importance: 0.1,
        tags: ["audit", "revert"],
        metadata: {
          audit: "revert",
          revert: {
            targetId: target.id,
            predecessorId: predecessor.id,
            actor,
            reason,
            at,
          },
        },
      },
    );
    this.emit("memory:reverted", {
      targetId: target.id,
      predecessorId: predecessor.id,
      actor,
      reason,
      at,
      auditId: audit.node.id,
    });
    const targetNow =
      (await this.storage.peekNode?.(target.id)) ??
      (await this.storage.getNode(target.id));
    const predecessorNow =
      (await this.storage.peekNode?.(predecessor.id)) ??
      (await this.storage.getNode(predecessor.id));
    return {
      target: targetNow ?? target,
      predecessor: predecessorNow ?? predecessor,
      auditId: audit.node.id,
      at,
      dryRun: false,
      alternatives,
    };
  }

  // -----------------------------------------------------------------------
  // Trust & provenance
  // -----------------------------------------------------------------------

  /**
   * Get the trust score of a memory.
   *
   * @param id — Memory node ID.
   * @returns The trust score [0, 1], or null if the node doesn't exist.
   */
  async trust(id: string): Promise<number | null> {
    this.assertInit();
    const node =
      (await this.storage.peekNode?.(id)) ?? (await this.storage.getNode(id));
    return node?.trustScore ?? null;
  }

  /**
   * Set the trust score of a memory.
   *
   * Trust scores influence retrieval ranking: higher-trust memories
   * rank above lower-trust ones for the same relevance score.
   *
   * @param id — Memory node ID.
   * @param score — Trust score in [0, 1].
   * @returns The updated node, or null if not found.
   */
  async setTrust(id: string, score: number): Promise<MemoryNode | null> {
    this.assertInit();
    const clamped = Math.max(0, Math.min(1, score));
    const node = await this.updateNodeLogged(id, { trustScore: clamped });
    if (node) {
      this.graph.updateNode(node);
      this.emit("trust:changed", { nodeId: id, trustScore: clamped });
    }
    return node;
  }

  /**
   * Adjust the trust score of a memory by a delta, clamped to [0, 1].
   *
   * @param id — Memory node ID.
   * @param delta — Amount to add (positive) or subtract (negative).
   * @returns The updated node, or null if not found.
   */
  async adjustTrust(id: string, delta: number): Promise<MemoryNode | null> {
    this.assertInit();
    const current = await this.trust(id);
    if (current === null) return null;
    return this.setTrust(id, current + delta);
  }

  // -----------------------------------------------------------------------
  // Fact extraction
  // -----------------------------------------------------------------------

  /**
   * Extract candidate facts from a conversation.
   *
   * Uses a rule-based extractor that identifies user statements,
   * preferences, and entities from conversation messages. Each
   * candidate fact is scored by confidence and optionally stored.
   *
   * This is a local-first alternative to LLM-based extraction — no
   * API calls required. For higher-quality extraction, callers can
   * use an LLM to pre-process the conversation and pass the results
   * as plain text messages.
   *
   * @param messages — The conversation to extract facts from.
   * @param opts — Extraction options.
   * @returns Extracted facts and (if autoStore) stored node IDs.
   */
  async extractFacts(
    messages: ConversationMessage[],
    opts: ExtractFactsOptions = {},
  ): Promise<ExtractFactsResult> {
    this.assertInit();
    const autoStore = opts.autoStore ?? false;
    const minConfidence = opts.minConfidence ?? 0.6;
    const dedupe = opts.dedupe ?? true;
    const dedupeThreshold = opts.dedupeThreshold ?? 0.85;
    const namespace = opts.namespace ?? "default";

    const facts = this.runFactExtractor(messages);
    const storedIds: string[] = [];
    let duplicates = 0;

    if (autoStore) {
      for (const fact of facts) {
        if (fact.confidence < minConfidence) continue;

        // Dedup against existing memories if embeddings are available.
        if (
          dedupe &&
          this.embeddingProvider &&
          this.storage.querySimilarEmbeddings
        ) {
          const provider = this.embeddingProvider;
          const embedding = provider.embedQuery
            ? await provider.embedQuery(fact.content)
            : await provider.embed(fact.content);
          const similar = await this.storage.querySimilarEmbeddings(
            embedding,
            { namespace, limit: 1 },
            1,
            dedupeThreshold,
            provider.model,
            provider.queryPrefix ?? "",
          );
          if (similar.length > 0) {
            duplicates += 1;
            continue;
          }
        }

        const { node } = await this.store(fact.content, {
          type: fact.type,
          tags: fact.tags,
          source: fact.source,
          trustScore: fact.confidence * DEFAULT_TRUST_SCORES[fact.source],
          namespace,
          // Initialize confidence and evidence count for the new fact
          confidence: fact.confidence, // Start with extraction confidence
          evidenceCount: 1, // First evidence event (the extraction itself)
        });
        storedIds.push(node.id);
      }
    }

    this.emit("facts:extracted", {
      facts: facts.length,
      stored: storedIds.length,
      duplicates,
    });
    return { facts, storedIds, duplicates };
  }

  /**
   * Rule-based fact extractor. Scans conversation messages for
   * patterns that indicate facts, preferences, and entities.
   *
   * Heuristics:
   * - "I like/prefer/use/work at" → preference
   * - "My name is/I am/I'm" → entity (about the user)
   * - "I need/want/should" → context
   * - Declarative statements from the user → fact
   */
  private runFactExtractor(messages: ConversationMessage[]): ExtractedFact[] {
    const facts: ExtractedFact[] = [];

    // Pattern matchers for common fact patterns.
    const preferencePatterns = [
      /\bI\s+(?:like|love|prefer|enjoy|hate|dislike)\b/i,
      /\bmy\s+(?:favorite|favourite|preferred)\b/i,
      /\bI\s+(?:always|usually|typically|normally)\b/i,
      /\bI\s+use\b/i,
    ];
    const entityPatterns = [
      /\bmy\s+name\s+is\b/i,
      /\bI\s+am\s+(?:a|an|the)\b/i,
      /\bcall\s+me\b/i,
    ];
    const contextPatterns = [
      /\bI\s+(?:need|want|should|must|have\s+to|planning)\b/i,
      /\bI'?m\s+(?:working|going|planning|trying)\b/i,
      /\bI\s+work\s+(?:at|for|on)\b/i,
      /\bI\s+live\s+in\b/i,
    ];

    for (const msg of messages) {
      if (msg.role === "system") continue;

      // Split into sentences for finer-grained extraction.
      const sentences = msg.content
        .replace(/\n+/g, " ")
        .split(/(?<=[.!?])\s+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 5);

      for (const sentence of sentences) {
        let type: MemoryType | null = null;
        let confidence = 0;
        let tags: string[] = [];

        // Check preference patterns
        if (preferencePatterns.some((p) => p.test(sentence))) {
          type = "preference";
          confidence = 0.8;
          tags = ["preference"];
        }
        // Check entity patterns
        else if (entityPatterns.some((p) => p.test(sentence))) {
          type = "entity";
          confidence = 0.75;
          tags = ["identity"];
        }
        // Check context patterns
        else if (contextPatterns.some((p) => p.test(sentence))) {
          type = "context";
          confidence = 0.7;
          tags = ["context"];
        }
        // Declarative user statements → fact
        else if (msg.role === "user" && sentence.length > 15) {
          type = "fact";
          confidence = 0.5;
          tags = [];
        }

        if (type !== null && confidence > 0) {
          // Boost confidence for shorter, cleaner sentences.
          if (sentence.length < 80) confidence += 0.1;
          confidence = Math.min(1, confidence);

          facts.push({
            content: sentence,
            type,
            confidence,
            tags,
            source: msg.role === "user" ? "user_input" : "agent_inferred",
          });
        }
      }
    }

    return facts;
  }

  // -----------------------------------------------------------------------
  // Diagnostics
  // -----------------------------------------------------------------------

  /**
   * Return a detailed diagnostics snapshot of the memory store.
   *
   * Includes counts by source, type, and namespace; temporal and
   * trust statistics; embedding coverage; storage capabilities; and
   * database file size.
   *
   * @returns A diagnostics report.
   */
  /**
   * Runtime metadata about the active embedding provider: what was
   * requested vs. what actually resolved, and whether the FastEmbed
   * local-hash fallback is active. Returns null when embeddings are
   * disabled (`embeddings: { enabled: false }`).
   */
  getEmbeddingRuntimeInfo(): EmbeddingRuntimeInfo | null {
    const provider = this.embeddingProvider;
    if (!provider) return null;
    if (provider.getRuntimeInfo) return provider.getRuntimeInfo();
    return {
      requestedProvider: provider.id,
      resolvedProvider: provider.id,
      requestedModel: provider.model,
      resolvedModel: provider.model,
      modelRevision: null,
      requestedDimensions: provider.dimensions,
      observedDimensions: null,
      fallbackActive: false,
      fallbackReason: null,
      queryPrefix: provider.queryPrefix,
      documentPrefix: provider.documentPrefix,
    };
  }

  /**
   * Loud semantic-search health. `EmbeddingRuntimeInfo` is useful for
   * benchmarks, but a plain user needs a single status and a fix. This is
   * what `memos doctor`, `memos stats`, `diagnostics()`, and `health()` show.
   */
  /**
   * Exercise the embedding provider once, then return health. Some providers
   * (FastEmbed) only know whether their optional model loaded after the first
   * embed call, so a report that never embeds can falsely say "ok".
   */
  async probeEmbeddingHealth(): Promise<EmbeddingHealth> {
    if (this.embeddingProvider && !this.embeddingProbed) {
      this.embeddingProbed = true;
      try {
        const provider = this.embeddingProvider;
        await (provider.embedQuery ?? provider.embed)(
          "memos embedding health probe",
        );
      } catch {
        // The runtime info / fallback state carries the actionable reason.
      }
    }
    return this.getEmbeddingHealth();
  }

  getEmbeddingHealth(): EmbeddingHealth {
    const runtime = this.getEmbeddingRuntimeInfo();
    if (!runtime) {
      return {
        status: "disabled",
        enabled: false,
        provider: null,
        model: null,
        dimensions: null,
        fallbackActive: false,
        fallbackReason: null,
        message:
          "Embeddings are disabled; search is keyword/FTS and graph similarity only.",
        fix: "Set `embeddings.enabled = true` and configure a provider (fastembed, Ollama, or an API provider), then reindex.",
      };
    }

    const dimensions =
      runtime.observedDimensions ?? runtime.requestedDimensions;
    if (runtime.fallbackActive) {
      return {
        status: "degraded",
        enabled: true,
        provider: runtime.resolvedProvider,
        model: runtime.resolvedModel,
        dimensions,
        fallbackActive: true,
        fallbackReason: runtime.fallbackReason,
        message:
          `Semantic search is DEGRADED: ${runtime.fallbackReason ?? "the requested provider did not load"}. ` +
          "Results are using the deterministic local hash, not real embeddings.",
        fix:
          "Install the local embedding runtime (`pnpm add @huggingface/transformers`), " +
          "or point MemOS at Ollama/OpenAI-compatible embeddings, then run " +
          "`memos reindex-embeddings --purge-stale`.",
      };
    }

    if (runtime.resolvedProvider === "local-hash") {
      return {
        status: "degraded",
        enabled: true,
        provider: runtime.resolvedProvider,
        model: runtime.resolvedModel,
        dimensions,
        fallbackActive: false,
        fallbackReason: null,
        message:
          "Semantic search is using the local-hash baseline (lexical hashing), not a trained embedding model.",
        fix: "Configure Ollama (`ollama pull nomic-embed-text`) or install `@huggingface/transformers`, then reindex.",
      };
    }

    if (runtime.resolvedProvider === "model2vec") {
      return {
        status: "ok",
        enabled: true,
        provider: runtime.resolvedProvider,
        model: runtime.resolvedModel,
        dimensions,
        fallbackActive: false,
        fallbackReason: null,
        message:
          `Semantic search is active with the zero-dependency static model ` +
          `${runtime.resolvedModel} (${dimensions}d). For higher accuracy, ` +
          "configure Ollama (`nomic-embed-text`) or FastEmbed.",
      };
    }

    return {
      status: "ok",
      enabled: true,
      provider: runtime.resolvedProvider,
      model: runtime.resolvedModel,
      dimensions,
      fallbackActive: false,
      fallbackReason: null,
      message: `Semantic search is active: ${runtime.resolvedProvider} / ${runtime.resolvedModel} (${dimensions}d).`,
    };
  }

  async diagnostics(): Promise<DiagnosticsResult> {
    this.assertInit();
    const graph = await this.getGraph();
    const nodes = graph.nodes;
    const now = Date.now();

    const bySource: Record<string, number> = {};
    const byType: Record<string, number> = {};
    const byNamespace: Record<string, number> = {};

    let nodesWithEmbeddings = 0;
    let nodesWithValidity = 0;
    let historicalNodes = 0;
    let nodesWithTTL = 0;
    let expiredNodes = 0;
    let totalImportance = 0;
    let totalTrust = 0;

    for (const node of nodes) {
      bySource[node.source] = (bySource[node.source] ?? 0) + 1;
      byType[node.type] = (byType[node.type] ?? 0) + 1;
      byNamespace[node.namespace] = (byNamespace[node.namespace] ?? 0) + 1;

      if (node.validFrom !== null || node.validTo !== null)
        nodesWithValidity += 1;
      // Use `<= now` to match the search layer (sqlite.ts), which treats a
      // node superseded "now" (validTo === now) as historical. `< now` would
      // miss nodes superseded in the same millisecond as the diagnostics run.
      if (node.validTo !== null && node.validTo <= now) historicalNodes += 1;
      if (node.expiresAt !== null) {
        nodesWithTTL += 1;
        if (node.expiresAt * 1000 < now) expiredNodes += 1;
      }
      totalImportance += node.importance;
      totalTrust += node.trustScore;
    }

    // Count embeddings by checking storage.
    if (this.storage.getAllEmbeddings) {
      const embeddings = await this.storage.getAllEmbeddings();
      nodesWithEmbeddings = embeddings.length;
    }

    // Get DB file size.
    let dbSizeBytes = 0;
    if (this.config.dbPath) {
      try {
        const { statSync } = await import("fs");
        dbSizeBytes = statSync(this.config.dbPath).size;
      } catch {
        // Non-fatal — dbPath may be a custom adapter.
      }
    }

    return {
      totalNodes: nodes.length,
      totalEdges: graph.edges.length,
      nodesWithEmbeddings,
      nodesWithValidity,
      historicalNodes,
      nodesWithTTL,
      expiredNodes,
      avgImportance: nodes.length > 0 ? totalImportance / nodes.length : 0,
      avgTrustScore: nodes.length > 0 ? totalTrust / nodes.length : 0,
      bySource,
      byType,
      byNamespace,
      dbSizeBytes,
      embeddingQueue: this.embeddingQueue ? this.embeddingStatus() : undefined,
      embeddingRuntime: this.getEmbeddingRuntimeInfo(),
      embeddingHealth: this.getEmbeddingHealth(),
      vectorIndex: (
        this.storage as unknown as {
          getVectorIndexStatus?: () => {
            mode: "exact" | "prefilter" | "auto" | "ann";
            enabled: boolean;
            error: string | null;
            indexes: string[];
          };
        }
      ).getVectorIndexStatus?.(),
      storageCapabilities: {
        peekNode: !!this.storage.peekNode,
        evictLeastImportant: !!this.storage.evictLeastImportant,
        saveEmbedding: !!this.storage.saveEmbedding,
        getAllEmbeddings: !!this.storage.getAllEmbeddings,
        setNodeNamespace: !!this.storage.setNodeNamespace,
      },
    };
  }

  // -----------------------------------------------------------------------
  // Outcome-conditioned recall
  // -----------------------------------------------------------------------

  /**
   * Record whether recalled memories helped on a task.
   *
   * This is the only signal in MemOS that measures *usefulness* rather than
   * predicted relevance. The batch is persisted when the storage adapter
   * supports it, applied to future ranking with a bounded multiplier, and
   * summarised by `recallUtility()` / `health()`.
   *
   * ```ts
   * const hits = await memos.search("how do I deploy?");
   * // ...agent uses hits[0] and hits[2]...the deploy succeeds...
   * await memos.recordRecallFeedback({
   *   query: "how do I deploy?",
   *   used: [hits[0].node.id, hits[2].node.id],
   *   outcome: "success",
   * });
   * ```
   *
   * `used` is deliberately explicit: guessing credit from rank position is
   * how memory systems learn the wrong lesson. Unknown ids are ignored and
   * returned in `unknown` rather than failing the whole batch.
   */
  async recordRecallFeedback(
    input: RecallFeedbackInput,
  ): Promise<RecallFeedbackResult> {
    this.assertInit();
    const query = typeof input?.query === "string" ? input.query.trim() : "";
    if (!query) {
      throw new Error("recordRecallFeedback requires a non-empty query.");
    }
    if (!Array.isArray(input.used)) {
      throw new Error(
        "recordRecallFeedback requires a `used` array (may be empty).",
      );
    }
    const outcomes: readonly RecallOutcome[] = [
      "success",
      "partial",
      "failure",
    ];
    if (!outcomes.includes(input.outcome)) {
      throw new Error(
        `Unknown outcome "${String(input.outcome)}". Use success, partial, or failure.`,
      );
    }

    const requested = [
      ...new Set(
        input.used.filter(
          (id): id is string => typeof id === "string" && id.length > 0,
        ),
      ),
    ];
    const known: string[] = [];
    const unknown: string[] = [];
    for (const id of requested) {
      if (this.graph.getNode(id)) known.push(id);
      else unknown.push(id);
    }

    const ts = Date.now();
    const batch: RecallBatchOutcome = {
      id: generateId(),
      ts,
      query,
      outcome: input.outcome,
      weight: normaliseWeight(input.weight),
      memoryIds: known,
    };
    if (input.note !== undefined) batch.note = input.note;

    if (this.storage.saveRecallBatch) {
      const stored: RecallBatchOutcome = batch;
      await this.storage.saveRecallBatch(
        {
          id: stored.id,
          ts: stored.ts,
          query: stored.query,
          outcome: stored.outcome,
          weight: stored.weight,
          ...(stored.note !== undefined ? { note: stored.note } : {}),
        },
        known,
      );
    }

    this.recallBatches.set(batch.id, batch);
    for (const id of known) {
      const stat = this.recallStats.get(id) ?? emptyRecallStat(id);
      this.recallStats.set(
        id,
        addOutcomeToStat(stat, batch.outcome, batch.weight, ts),
      );
    }

    this.invalidateSearchCache();
    this.emit("recall:feedback", { ...batch, unknown });
    return {
      batchId: batch.id,
      recorded: known.length,
      unknown,
      outcome: batch.outcome,
    };
  }

  /**
   * Utility statistics for one memory, including observational uplift.
   *
   * Synchronous: feedback is hydrated at `init()` and maintained in memory.
   */
  recallUtility(memoryId: string): MemoryUtility {
    this.assertInit();
    return buildMemoryUtility(memoryId, this.recallStats.get(memoryId), [
      ...this.recallBatches.values(),
    ]);
  }

  /** Remove every recorded recall outcome (privacy reset / test hook). */
  async clearRecallFeedback(): Promise<void> {
    this.assertInit();
    this.recallBatches.clear();
    this.recallStats.clear();
    if (this.storage.deleteAllRecallFeedback) {
      await this.storage.deleteAllRecallFeedback();
    }
    this.invalidateSearchCache();
  }

  // -----------------------------------------------------------------------
  // Recall inspector
  // -----------------------------------------------------------------------

  /**
   * Explain a query's ranking: per-leg scores, lifecycle state, supersede
   * chain, and outcome utility for each candidate.
   *
   * Unlike `search()`, this returns candidates **before** the relevance
   * gate (the gate's verdict is reported separately) so an operator can see
   * why abstention happened or which tail the gate trimmed. Pass `memoryId`
   * to focus on one memory: if it was not retrieved, the focus block lists
   * the static checks (namespace, pool, lifecycle, embedding, lexical
   * overlap) and says which one excluded it.
   */
  async explain(
    queryOrOptions: string | ExplainOptions,
  ): Promise<ExplainResult> {
    this.assertInit();
    const options: ExplainOptions =
      typeof queryOrOptions === "string"
        ? { query: queryOrOptions }
        : queryOrOptions;
    const query = typeof options.query === "string" ? options.query.trim() : "";
    if (!query) throw new Error("explain requires a non-empty query.");

    await this.flushEmbeddings();

    const limit = Math.min(100, Math.max(1, Math.floor(options.limit ?? 10)));
    const candidateDepth = Math.min(
      500,
      Math.max(
        1,
        Math.floor(
          options.candidateDepth ?? Math.max(100, Math.min(500, limit * 8)),
        ),
      ),
    );
    const filter: SearchFilter = {
      query,
      limit: Math.max(limit, 50),
      candidateDepth,
      ...(options.namespace !== undefined
        ? { namespace: options.namespace }
        : {}),
      ...(options.pool !== undefined ? { pool: options.pool } : {}),
    };

    const results = this.canRunHybrid(filter)
      ? await this.hybridSearch(filter, {
          skipGate: true,
          skipMmr: true,
        })
      : await this.storage.queryNodes({ ...filter, limit: candidateDepth });

    const gateCfg = this.resolveRelevanceGate();
    const gate: ExplainResult["gate"] = {
      enabled: gateCfg !== null,
      abstained: false,
      trimmed: false,
      dropped: 0,
    };
    if (gateCfg) {
      // Reuse the exact search-path gate (including its minResults floor)
      // instead of re-deriving the logic here; the inspector must never
      // disagree with what search() would actually return.
      const staged = this.applyRelevanceGateStage(results, filter);
      gate.abstained = staged.gate.abstained;
      gate.trimmed = staged.gate.trimmed;
      gate.dropped = staged.gate.dropped;
    }

    const now = Date.now();
    const candidates = results
      .slice(0, limit)
      .map((result, index) =>
        this.buildExplainCandidate(result, index + 1, now),
      );

    let focus: ExplainFocus | undefined;
    if (options.memoryId) {
      focus = await this.buildExplainFocus(
        options.memoryId,
        query,
        filter,
        results,
        candidates,
        now,
      );
    }

    const notes = [
      "Candidates are shown before the relevance gate; `gate` reports what search() would do.",
      "Per-leg component scores are evidence, not additive shares: fusion combines them and later stages multiply the fused score.",
    ];
    if (this.recallStats.size > 0) {
      notes.push(
        "Uplift is observational (used vs not used), not causal; selection effects are real.",
      );
    }

    return {
      query,
      generatedAt: now,
      gate,
      candidateCount: results.length,
      candidates,
      ...(focus !== undefined ? { focus } : {}),
      notes,
    };
  }

  /** Assemble one explainable candidate from a scored result. */
  private buildExplainCandidate(
    result: ScoredMemory,
    rank: number,
    now: number,
  ): ExplainCandidate {
    const node = result.node;
    const status = memoryStatus(node, now);
    const source = result.scores;
    const { contradiction_demoted: contradictionDemotion, ...rest } =
      source ?? {};
    const components: ExplainScoreComponents = {
      ...rest,
      ...(contradictionDemotion !== undefined ? { contradictionDemotion } : {}),
    };
    const utility = this.recallUtility(node.id);
    const lastAccess = lastAccessedDays(node, now);
    const edges = this.graph.getEdgesForNode(node.id);
    const supersedes: string[] = [];
    const supersededBy: string[] = [];
    for (const edge of edges) {
      if (edge.relation !== "temporal_precedes") continue;
      const supersededFlag = edge.metadata?.superseded === true;
      if (!supersededFlag) continue;
      if (edge.sourceId === node.id) supersededBy.push(edge.targetId);
      else if (edge.targetId === node.id) supersedes.push(edge.sourceId);
    }
    const reasons = [
      ...describeRankingEvidence(components),
      ...describeUtility(utility),
      ...describeStatus(status, node),
    ];
    return {
      id: node.id,
      rank,
      score: result.score,
      content: node.content,
      summary: node.summary,
      type: node.type,
      pool: node.pool ?? "event",
      namespace: node.namespace,
      status,
      trustScore: node.trustScore,
      confidence: node.confidence ?? INITIAL_CONFIDENCE,
      importance: node.importance,
      ageDays: Number(ageDays(node.createdAt, now).toFixed(1)),
      lastAccessedDays:
        lastAccess === null ? null : Number(lastAccess.toFixed(1)),
      accessCount: node.accessCount,
      components,
      utility,
      reasons,
      history: { supersedes, supersededBy },
    };
  }

  /** Build the "why wasn't my memory returned?" focus block. */
  private async buildExplainFocus(
    memoryId: string,
    query: string,
    filter: SearchFilter,
    results: ScoredMemory[],
    displayed: ExplainCandidate[],
    now: number,
  ): Promise<ExplainFocus> {
    const node = this.graph.getNode(memoryId);
    const utility = this.recallUtility(memoryId);
    if (!node) {
      return {
        id: memoryId,
        found: false,
        retrieved: false,
        checks: [
          {
            name: "exists",
            pass: false,
            detail: "No memory with this id exists in the store.",
          },
        ],
        reasons: [
          "Not found. It may never have been stored, was deleted, or belongs to another database.",
        ],
        utility,
      };
    }

    const resultIndex = results.findIndex((r) => r.node.id === memoryId);
    if (resultIndex !== -1) {
      const candidate =
        displayed.find((c) => c.id === memoryId) ??
        this.buildExplainCandidate(results[resultIndex]!, resultIndex + 1, now);
      return {
        id: memoryId,
        found: true,
        retrieved: true,
        checks: [
          {
            name: "exists",
            pass: true,
            detail: `${node.type} memory in namespace "${node.namespace}".`,
          },
          {
            name: "retrieved",
            pass: true,
            detail: `Ranked #${resultIndex + 1} of ${results.length} candidates.`,
          },
        ],
        reasons: ["Retrieved and ranked in the candidate window."],
        candidate,
        utility,
      };
    }

    const status = memoryStatus(node, now);
    const checks: ExplainCheck[] = [
      {
        name: "exists",
        pass: true,
        detail: `${node.type} memory in namespace "${node.namespace}".`,
      },
      {
        name: "lifecycle",
        pass: status === "active",
        detail:
          status === "active"
            ? "Active and eligible for default search."
            : `Status is "${status}"; default search excludes this memory.`,
      },
    ];
    if (filter.namespace !== undefined) {
      checks.push({
        name: "namespace",
        pass: node.namespace === filter.namespace,
        detail:
          node.namespace === filter.namespace
            ? `Matches namespace "${filter.namespace}".`
            : `Namespace is "${node.namespace}", query filtered to "${filter.namespace}".`,
      });
    }
    if (filter.pool !== undefined) {
      const pool = node.pool ?? "event";
      checks.push({
        name: "pool",
        pass: pool === filter.pool,
        detail:
          pool === filter.pool
            ? `Matches pool "${filter.pool}".`
            : `Pool is "${pool}", query filtered to "${filter.pool}".`,
      });
    }

    if (this.embeddingProvider && this.storage.getEmbeddingInfo) {
      try {
        const info = await this.storage.getEmbeddingInfo(memoryId);
        const modelMatches =
          info?.model === this.embeddingProvider.model &&
          info.dimensions === this.embeddingProvider.dimensions &&
          (info.prefix ?? "") === (this.embeddingProvider.documentPrefix ?? "");
        checks.push({
          name: "embedding",
          pass: modelMatches,
          detail: info
            ? modelMatches
              ? `Embedded with ${info.model} (${info.dimensions}d).`
              : `Embedded with ${info.model} (${info.dimensions}d), but the active provider is ${this.embeddingProvider.model} (${this.embeddingProvider.dimensions}d). Reindex required.`
            : "No stored embedding; the semantic leg cannot retrieve it.",
        });
      } catch {
        // A storage read failure is not evidence the memory is ineligible.
      }
    }

    const overlap = textSimilarity(
      query,
      `${node.summary} ${node.content}`.slice(0, 8_000),
    );
    checks.push({
      name: "lexical-overlap",
      pass: overlap > 0,
      detail:
        overlap > 0
          ? `Query/content bag-of-words similarity ${overlap.toFixed(3)}.`
          : "No shared content tokens with the query; the keyword leg cannot retrieve it.",
    });

    const failed = checks.filter((check) => !check.pass);
    const reasons =
      failed.length > 0
        ? failed.map((check) => `${check.name}: ${check.detail}`)
        : [
            "Eligible on every static check but ranked outside the candidate window. Widen limit/candidateDepth, or improve embeddings/reranking.",
          ];
    return {
      id: memoryId,
      found: true,
      retrieved: false,
      checks,
      reasons,
      utility,
    };
  }

  // -----------------------------------------------------------------------
  // Memory health
  // -----------------------------------------------------------------------

  /**
   * Heuristic health report over the whole store.
   *
   * Answers the questions `diagnostics()` does not: how much contradiction
   * pressure is active, how much storage is past its TTL, how much of the
   * corpus is low-confidence, and whether recorded recall outcomes are
   * actually positive. The score is a maintenance heuristic, not a
   * benchmark; the findings are the actionable part.
   */
  async health(): Promise<MemoryHealth> {
    this.assertInit();
    const snapshot = await this.getGraph();
    const now = Date.now();
    const expiringWindow = 7 * 86_400_000;

    let active = 0;
    let historical = 0;
    let expiredActive = 0;
    let expiringSoon = 0;
    let quarantined = 0;
    let lowConfidence = 0;

    for (const node of snapshot.nodes) {
      const isHistorical = node.validTo !== null && node.validTo <= now;
      const isExpired = node.expiresAt !== null && node.expiresAt * 1000 < now;
      const isActive = !isHistorical && !isExpired && !node.quarantined;
      if (isHistorical) historical += 1;
      if (node.quarantined) quarantined += 1;
      if (isExpired) {
        expiredActive += 1;
      } else if (
        node.expiresAt !== null &&
        node.expiresAt * 1000 - now <= expiringWindow
      ) {
        expiringSoon += 1;
      }
      if (isActive) active += 1;
      if (isActive && node.confidence !== undefined && node.confidence < 0.35) {
        lowConfidence += 1;
      }
    }

    const total = snapshot.nodes.length;
    let unresolvedContradictions: number | null = null;
    if (this.storage.countContradictions) {
      try {
        unresolvedContradictions =
          await this.storage.countContradictions("unresolved");
      } catch {
        unresolvedContradictions = null;
      }
    }

    const batches = [...this.recallBatches.values()];
    const usefulRecallRate = meanOutcome(batches);
    const historicalShare = total === 0 ? 0 : historical / total;
    const staleRecallRisk =
      unresolvedContradictions === null
        ? 0
        : Math.min(1, unresolvedContradictions / Math.max(1, active));

    const metrics: MemoryHealthMetrics = {
      totalNodes: total,
      activeNodes: active,
      historicalNodes: historical,
      expiredActive,
      expiringSoon,
      quarantined,
      unresolvedContradictions,
      lowConfidence,
      historicalShare,
      staleRecallRisk,
      feedbackBatches: batches.length,
      usefulRecallRate,
      memoriesWithFeedback: countMemoriesWithFeedback(batches),
    };

    let score = 100;
    const totalDen = Math.max(1, total);
    if (unresolvedContradictions !== null) {
      score -= Math.min(
        25,
        (unresolvedContradictions / Math.max(1, active)) * 100 * 2.5,
      );
    }
    score -= Math.min(15, (expiredActive / totalDen) * 100 * 1.5);
    score -= Math.min(10, (lowConfidence / Math.max(1, active)) * 100 * 0.5);
    score -= Math.min(5, (quarantined / totalDen) * 100 * 0.5);
    if (
      usefulRecallRate !== null &&
      batches.length >= 10 &&
      usefulRecallRate < 0.5
    ) {
      score -= Math.min(15, (0.5 - usefulRecallRate) * 30);
    }
    score = Math.round(Math.min(100, Math.max(0, score)));

    const findings: MemoryHealthFinding[] = [];
    // Do not force an embed here: health() is called in hot paths and on
    // stores where the model may not be installed. `memos doctor`,
    // `handoff()`, and `auditReport()` use `probeEmbeddingHealth()` when
    // they need the post-load fallback state.
    const embeddingHealth = this.getEmbeddingHealth();
    if (embeddingHealth.status === "degraded") {
      findings.push({
        id: "semantic-search-degraded",
        severity: "critical",
        title: "Semantic search is degraded",
        detail: embeddingHealth.message,
        action: embeddingHealth.fix,
      });
    } else if (embeddingHealth.status === "disabled") {
      findings.push({
        id: "semantic-search-disabled",
        severity: "warn",
        title: "Semantic search is disabled",
        detail: embeddingHealth.message,
        action: embeddingHealth.fix,
      });
    }
    if (unresolvedContradictions !== null && unresolvedContradictions > 0) {
      findings.push({
        id: "contradictions-unresolved",
        severity: "critical",
        title: `${unresolvedContradictions} unresolved contradiction${
          unresolvedContradictions === 1 ? "" : "s"
        }`,
        detail:
          "Both versions are active, so retrieval can surface an obsolete fact. Read-time resolution demotes the older one, but the pair stays unresolved until superseded or reverted.",
        action:
          'Inspect with `memos explain "<query>" --id <memoryId>`, then `memos revert` or supersede the outdated memory.',
      });
    }
    if (expiredActive > 0) {
      findings.push({
        id: "ttl-expired",
        severity: "warn",
        title: `${expiredActive} memor${
          expiredActive === 1 ? "y is" : "ies are"
        } past TTL`,
        detail:
          "Expired rows are dead weight and can confuse diagnostics until the sweep removes them.",
        action: "Run `memos consolidate` or `memos forget <id>`.",
      });
    }
    if (lowConfidence / Math.max(1, active) > 0.2 && lowConfidence > 0) {
      findings.push({
        id: "low-confidence",
        severity: "warn",
        title: `${lowConfidence} low-confidence memories`,
        detail:
          "More than 20% of the store has confidence below 0.35, usually after repeated partial conflicts.",
        action:
          "Review the affected memories with `memos explain`; reinforce or supersede them.",
      });
    }
    if (quarantined > 0) {
      findings.push({
        id: "quarantined",
        severity: "info",
        title: `${quarantined} quarantined memor${
          quarantined === 1 ? "y" : "ies"
        }`,
        detail:
          "Quarantined memories are excluded from recall until reviewed. This is protective, not a fault.",
        action: "List them with `memos quarantine list`.",
      });
    }
    if (batches.length === 0 && total >= 10) {
      findings.push({
        id: "no-recall-feedback",
        severity: "info",
        title: "No recall outcomes recorded",
        detail:
          "Outcome-conditioned ranking and uplift diagnostics stay inactive until the agent reports which memories it used and whether the task worked.",
        action:
          "Call `memos.recordRecallFeedback({ query, used, outcome })` or `memos feedback --query ... --used <ids> --outcome success`.",
      });
    }
    if (
      usefulRecallRate !== null &&
      batches.length >= 5 &&
      usefulRecallRate < 0.5
    ) {
      findings.push({
        id: "recall-outcomes-negative",
        severity: "warn",
        title:
          "Recalled memories are associated with more failures than successes",
        detail: `Weighted useful-recall rate is ${(
          usefulRecallRate * 100
        ).toFixed(0)}% across ${batches.length} feedback batches.`,
        action:
          "Use `memos explain <query>` on failing queries to see whether irrelevant or obsolete memories are being injected.",
      });
    }
    if (historicalShare > 0.5 && total >= 20) {
      findings.push({
        id: "history-share",
        severity: "info",
        title: `${Math.round(historicalShare * 100)}% of the store is historical`,
        detail:
          "Superseded versions are retained by design for as-of queries and audit; a high share is expected in long-lived stores.",
      });
    }
    if (findings.length === 0) {
      findings.push({
        id: "healthy",
        severity: "info",
        title: "No hygiene issues detected",
        detail:
          "No unresolved contradictions, expired rows, or negative recall-outcome signal were found.",
      });
    }

    return {
      generatedAt: now,
      score,
      grade: healthGrade(score),
      metrics,
      findings: sortFindings(findings),
      embeddingHealth,
    };
  }

  // -----------------------------------------------------------------------
  // Events
  // -----------------------------------------------------------------------

  /**
   * Register an event listener.
   */
  on(event: MemOSEvent, listener: MemOSEventListener): void {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, []);
    }
    this.listeners.get(event)!.push(listener);
  }

  /**
   * Remove an event listener.
   */
  off(event: MemOSEvent, listener: MemOSEventListener): void {
    const arr = this.listeners.get(event);
    if (!arr) return;
    const idx = arr.indexOf(listener);
    if (idx !== -1) arr.splice(idx, 1);
  }

  private emit(event: MemOSEvent, data: unknown): void {
    const arr = this.listeners.get(event);
    if (!arr) return;
    for (const fn of arr) {
      try {
        fn(data);
      } catch {
        // Swallow listener errors to avoid crashing the pipeline.
      }
    }
  }

  // -----------------------------------------------------------------------
  // Internal
  // -----------------------------------------------------------------------

  private assertInit(): void {
    if (!this.initialised) {
      throw new Error(
        "MemOS not initialised. Call `await memos.init()` before using the API.",
      );
    }
  }

  /**
   * Evict the least-important memory when `maxMemories` is exceeded.
   *
   * The selection is a single SQL statement — we do not load the full
   * table into memory the way the old in-JS sort did. Falls back to
   * the in-memory path if the storage adapter doesn't implement
   * `evictLeastImportant`.
   */
  private async evict(): Promise<void> {
    const max = this.config.maxMemories;
    if (max <= 0) return;

    while (this.graph.size > max) {
      if (this.storage.evictLeastImportant) {
        const id = await this.storage.evictLeastImportant();
        if (!id) return; // Table empty.
        // Mirror the SQL delete in the in-memory graph + edge maps.
        const node = this.graph.getNode(id);
        if (node) {
          this.graph.removeNode(id);
          this.emit("eviction", node);
        }
        continue;
      }
      // Fallback for custom StorageAdapters without evictLeastImportant.
      const nodes = this.graph.getAllNodes();
      nodes.sort((a, b) => {
        if (a.importance !== b.importance) return a.importance - b.importance;
        return a.lastAccessed - b.lastAccessed;
      });
      const victim = nodes[0];
      await this.forget(victim.id);
      this.emit("eviction", victim);
    }
  }

  /**
   * Evidence state machine hook for `store()` (opt-in via
   * `{ evidenceLearning: true }`). Compares the incoming content against
   * the most similar existing memory in the namespace and applies the
   * outcome:
   *
   *   - `{ action: "reinforced", node }`: an existing memory was
   *     confirmed — its confidence and evidence count were bumped and
   *     the caller should NOT write a duplicate node. The returned node
   *     is the freshly-updated version.
   *   - `{ action: "superseded" }`: an existing memory was contradicted —
   *     it has been marked historical (validTo = now) and the caller
   *     SHOULD write the new version.
   *   - `{ action: "new" }`: no decisive match; the caller writes a
   *     fresh node.
   *
   * Candidate selection reuses the search index (top-8 by hybrid rank);
   * classification uses content-to-content pair similarity via
   * {@link classifyEvidence}, with a shared-subject guard so a negation
   * can only supersede a memory that is actually about the same thing.
   */
  private async applyStoreEvidence(
    content: string,
    namespace: string,
    source: MemorySource,
  ): Promise<
    | { action: "reinforced"; node: MemoryNode }
    | { action: "superseded"; nodeId: string }
    | { action: "new" }
  > {
    void source; // reserved: per-source thresholds may differ later

    try {
      // Pull a small candidate pool via the existing search index. This
      // is ONE search — not a full scan — so the evidence pass adds only
      // a few ms to an opted-in store() call.
      const candidates = this.embeddingProvider
        ? await this.hybridSearch(
            {
              query: content,
              namespace,
              limit: 8,
            },
            { internal: true },
          )
        : await this.storage.queryNodes({
            query: content,
            namespace,
            limit: 8,
          });

      let bestPairSimilarity = 0;
      let bestNode: MemoryNode | null = null;
      for (const candidate of candidates) {
        if (candidate.node.validTo !== null) continue; // historical
        const similarity = await this.pairSimilarity(
          candidate.node.content,
          content,
        );
        if (similarity > bestPairSimilarity) {
          bestPairSimilarity = similarity;
          bestNode = candidate.node;
        }
      }
      if (!bestNode) return { action: "new" };

      // Reinforce ONLY on a genuine confirmation: the pair sits in the
      // confirmed band. `classifyEvidence` returns the distinct neutral
      // outcome "unrelated" for content that compares to nothing, so a
      // "confirmed" here is by construction a real confirmation — but the
      // 0.85 gate stays explicit to pin the documented contract.
      const outcome = classifyEvidence(
        bestNode.content,
        content,
        bestPairSimilarity,
      );
      const isGenuineConfirm =
        bestPairSimilarity >= 0.85 && outcome === "confirmed";

      if (isGenuineConfirm) {
        const update = applyEvidence(
          bestNode.confidence ?? INITIAL_CONFIDENCE,
          bestNode.evidenceCount ?? 0,
          "confirmed",
        );
        // updateNode stamps `updatedAt` itself, which also refreshes the
        // embedding-freshness check (info.updatedAt >= node.updatedAt).
        const updated = await this.updateNodeLogged(bestNode.id, {
          confidence: update.confidence,
          evidenceCount: update.evidenceCount,
        });
        // Refresh the in-memory graph copy with the post-update version.
        if (updated) this.graph.addNode(updated);
        this.invalidateSearchCache();
        this.emit("memory:reinforced", {
          nodeId: bestNode.id,
          confidence: update.confidence,
          evidenceCount: update.evidenceCount,
        });
        return {
          action: "reinforced",
          node: updated ?? { ...bestNode, ...update },
        };
      }

      if (
        outcome === "contradicted" &&
        sharesSubject(bestNode.content, content)
      ) {
        // Drive the retracted node's confidence through the state machine
        // so "contradicted" actually reaches applyEvidence's zeroing branch
        // (the only production caller used to hardcode "confirmed", which
        // made the whole suppression machinery unreachable). `supersede`
        // stamps validTo and the replacement edge, and now also persists
        // confidence 0, so the retracted fact stops ranking at ~93% of a
        // still-valid one.
        const update = applyEvidence(
          bestNode.confidence ?? INITIAL_CONFIDENCE,
          bestNode.evidenceCount ?? 0,
          "contradicted",
        );
        // Mark the old version historical; the new version is written by
        // the caller as a fresh node. `supersede` preserves validFrom
        // and records a temporal_precedes edge.
        await this.supersede(
          bestNode.id,
          undefined,
          update.confidence,
          update.evidenceCount,
        );
        this.invalidateSearchCache();
        this.emit("memory:superseded", {
          nodeId: bestNode.id,
          by: content,
          confidence: update.confidence,
          evidenceCount: update.evidenceCount,
        });
        return { action: "superseded", nodeId: bestNode.id };
      }

      // partial_conflict or unrelated: keep both versions — the
      // confidence-aware ranking pass demotes the weaker one naturally.
      return { action: "new" };
    } catch {
      // Evidence matching is best-effort: any failure means "write the
      // node normally" rather than blocking the store.
      return { action: "new" };
    }
  }

  /** Cosine similarity over embeddings with a bag-of-words fallback. */
  private async pairSimilarity(a: string, b: string): Promise<number> {
    if (this.embeddingProvider) {
      try {
        const [va, vb] = await Promise.all([
          this.embeddingProvider.embed(a),
          this.embeddingProvider.embed(b),
        ]);
        let dot = 0;
        for (let i = 0; i < Math.min(va.length, vb.length); i += 1) {
          dot += va[i]! * vb[i]!;
        }
        return dot; // providers return normalized vectors
      } catch {
        // fall through to text similarity
      }
    }
    return textSimilarity(a, b);
  }

  /**
   * The text that gets embedded for a node. `embeddings.embedText`
   * selects raw content vs. the historical summary+content blend (the
   * extractive summary roughly doubles input tokens for short facts).
   * Write-time context (`metadata.context`, from `store({ context })` or
   * the `enrichMemory` hook) is prepended so the vector carries
   * situational meaning — contextual retrieval, without re-embedding
   * queries. Only nodes stored with a context line are affected; changing
   * enrichment later requires `reindexEmbeddings()`.
   */
  private embeddedTextFor(node: MemoryNode): string {
    const explicit =
      typeof node.metadata?.context === "string" ? node.metadata.context : "";
    // Contextual headers only help a semantic embedding space. The local-hash
    // fallback hashes tokens, so extra header tokens dilute lexical matching
    // (measured: 68.0% → 65.5% Hit@10 on one LoCoMo conversation). Explicit
    // context still applies - callers may have a reason - but the automatic
    // header is suppressed on the deterministic provider.
    const autoContext =
      this.embeddingProvider?.id !== "local-hash" &&
      this.config.embeddings?.contextual !== false &&
      process.env.MEMOS_CONTEXTUAL !== "0";
    const context =
      explicit || (autoContext ? this.deriveEmbeddingContext(node) : "");
    const base =
      this.config.embeddings?.embedText === "content"
        ? node.content
        : `${node.summary}\n${node.content}`;
    return context ? `${context}\n${base}` : base;
  }

  /**
   * Compact situational header for contextual retrieval, derived from the
   * metadata conventions already used by the plugins and benchmark
   * harnesses: `sessionId`/`instanceId`, `timestamp`/`date`, and
   * `speaker`/`author`. Returns "" when none are present, so enabling
   * `contextual` on a plain fact store changes nothing.
   */
  private deriveEmbeddingContext(node: MemoryNode): string {
    const metadata = node.metadata ?? {};
    const rawSession = metadata.sessionId ?? metadata.instanceId;
    const rawTime = metadata.timestamp ?? metadata.date ?? metadata.createdAt;
    const rawSpeaker = metadata.speaker ?? metadata.author;
    const parts: string[] = [];
    if (typeof rawSession === "string" && rawSession.trim()) {
      parts.push(rawSession.trim());
    }
    if (typeof rawTime === "string" && rawTime.trim()) {
      parts.push(rawTime.trim());
    } else if (typeof rawTime === "number" && Number.isFinite(rawTime)) {
      parts.push(new Date(rawTime).toISOString().slice(0, 10));
    }
    if (typeof rawSpeaker === "string" && rawSpeaker.trim()) {
      parts.push(rawSpeaker.trim());
    }
    return parts.length > 0 ? `[${parts.join(" · ")}]` : "";
  }

  private async persistEmbedding(node: MemoryNode): Promise<void> {
    if (!this.embeddingProvider || !this.storage.saveEmbedding) return;
    const text = this.embeddedTextFor(node);
    const vector = await this.embeddingProvider.embed(text);
    await this.onEmbeddingPersisted(
      node.id,
      vector,
      this.embeddingProvider.model,
    );
  }

  /**
   * Runs after an embedding vector is persisted for a node — all three
   * persist paths (background queue, synchronous queue fallback, inline
   * fallback) funnel through here.
   *
   * Beyond persisting, this is the write-time contradiction-detection
   * hook: when the node was freshly written by `store()` (the pending
   * gate), a bounded semantic-neighbor scan flags contradiction
   * candidates and persists them. The scan runs in the embedding
   * background context — never on the synchronous `store()` path — so
   * write-path overhead stays bounded. Best-effort: detection failures
   * must never break embedding persistence.
   */
  private async onEmbeddingPersisted(
    nodeId: string,
    vector: EmbeddingVector,
    model: string,
  ): Promise<void> {
    await this.storage.saveEmbedding!(
      nodeId,
      vector,
      model,
      this.embeddingProvider?.documentPrefix ?? "",
    );
    if (!this.contradictionScanPending.has(nodeId)) return;
    this.contradictionScanPending.delete(nodeId);
    try {
      await this.detectContradictionsForNode(nodeId, vector, model);
    } catch {
      // Detection is best-effort — the write itself already succeeded.
    }
  }

  /**
   * Write-time contradiction candidate detection.
   *
   * Scans a BOUNDED set of semantic neighbors (top
   * {@link CONTRADICTION_SCAN_LIMIT} above
   * {@link CONTRADICTION_SIM_MIN}, same namespace, same embedding
   * model — one indexed query, never a full table scan), flags pairs
   * in the contradiction band via `findContradictionCandidates`, and
   * persists them as `unresolved` pairs. Confirmed `contradicted`
   * outcomes from the evidence state machine are recorded separately
   * by `store()` with status `resolved` (see the provenance block
   * there).
   */
  private async detectContradictionsForNode(
    nodeId: string,
    vector: EmbeddingVector,
    model: string,
  ): Promise<void> {
    if (
      !this.storage.querySimilarEmbeddings ||
      !this.storage.getEmbeddingVectors ||
      !this.storage.addContradiction
    ) {
      return;
    }
    const node = this.graph.getNode(nodeId);
    if (!node) return;

    const neighbors = await this.storage.querySimilarEmbeddings(
      vector,
      { namespace: node.namespace },
      CONTRADICTION_SCAN_LIMIT,
      CONTRADICTION_SIM_MIN,
      model,
      this.embeddingProvider?.queryPrefix ?? "",
    );
    if (neighbors.length === 0) return;

    const neighborIds = neighbors
      .map((r) => r.node.id)
      .filter((id) => id !== nodeId);
    const vectors = await this.storage.getEmbeddingVectors(neighborIds);
    const candidates = nodeContradictionCandidates(
      neighbors.map((r) => r.node),
      vectors,
      nodeId,
    );
    const flagged = findContradictionCandidates(
      node.content,
      vector,
      candidates,
    );
    for (const pair of flagged) {
      await this.storage.addContradiction(nodeId, pair.id);
    }
    if (flagged.length > 0) {
      this.emit("contradiction:detected", { nodeId, pairs: flagged });
    }
  }

  /**
   * Enqueue a node for background embedding. Returns immediately.
   *
   * If `embeddingQueue.synchronous` is true, falls back to awaiting the
   * inline persist call (useful for tests that need read-after-write
   * semantics).
   */
  private scheduleEmbedding(node: MemoryNode): void {
    if (!this.embeddingProvider || !this.storage.saveEmbedding) return;
    if (!this.embeddingQueue) {
      // No queue yet — fall back to the inline path so we never silently
      // drop embedding work.
      void this.persistEmbedding(node);
      return;
    }
    const text = this.embeddedTextFor(node);
    if (this.config.embeddingQueue.synchronous) {
      void (async () => {
        try {
          const vector = await this.embeddingProvider!.embed(text);
          await this.onEmbeddingPersisted(
            node.id,
            vector,
            this.embeddingProvider!.model,
          );
          this.recordEmbeddingStatus(node.id, "ready", null);
        } catch (err) {
          this.recordEmbeddingStatus(
            node.id,
            "failed",
            err instanceof Error ? err.message : String(err),
          );
        }
      })();
      return;
    }
    this.embeddingQueue.enqueue(node.id, text);
  }

  private recordEmbeddingStatus(
    nodeId: string,
    status: EmbeddingNodeStatus,
    error: string | null,
  ): void {
    const now = Date.now();
    const existing = this.nodeEmbeddingStatus.get(nodeId);
    const attempts = existing ? existing.attempts : 0;
    this.nodeEmbeddingStatus.set(nodeId, {
      nodeId,
      status,
      attempts,
      lastError: error,
      updatedAt: now,
    });
    // Map internal queue lifecycle to public events.
    switch (status) {
      case "queued":
        this.emit("embedding:queued", { nodeId });
        break;
      case "running":
        this.emit("embedding:started", { nodeId });
        break;
      case "ready":
        this.emit("embedding:complete", { nodeId, ok: true });
        break;
      case "failed":
        this.emit("embedding:failed", { nodeId, error });
        break;
      case "pending":
        // No public event for the initial "not yet queued" state.
        break;
    }
  }

  private async backfillEmbeddings(): Promise<void> {
    if (!this.embeddingProvider) return;
    const nodes = this.graph.getAllNodes();
    // Bulk-fetch embedding metadata once instead of one SELECT per node
    // (N+1) — on a 5k-node store the per-node lookups cost ~100ms of init.
    let infoByNode: Map<
      string,
      {
        model: string;
        dimensions: number;
        prefix?: string;
        updatedAt: number;
      }
    > | null = null;
    if (this.storage.getAllEmbeddingInfos) {
      const infos = await this.storage.getAllEmbeddingInfos();
      infoByNode = new Map(infos.map((i) => [i.nodeId, i]));
    }
    const isFresh = async (node: MemoryNode): Promise<boolean> => {
      if (!this.embeddingProvider) return false;
      const info = infoByNode
        ? (infoByNode.get(node.id) ?? null)
        : this.storage.getEmbeddingInfo
          ? await this.storage.getEmbeddingInfo(node.id)
          : null;
      return Boolean(
        info &&
        info.model === this.embeddingProvider.model &&
        info.dimensions === this.embeddingProvider.dimensions &&
        (info.prefix ?? "") === (this.embeddingProvider.documentPrefix ?? "") &&
        info.updatedAt >= node.updatedAt,
      );
    };
    for (const node of nodes) {
      if (await isFresh(node)) {
        // Already up to date — no need to re-embed, but track status.
        this.recordEmbeddingStatus(node.id, "ready", null);
        continue;
      }
      this.scheduleEmbedding(node);
    }
    // Backfill is fire-and-forget by design. The queue will eventually
    // call `persistEmbedding` for each job.
  }

  /**
   * Every node id stored in `namespace`, read straight from storage.
   *
   * Deliberately not `queryNodes`/`search`: those run the retrieval pipeline
   * and apply limits, ranking and filters, so they are the wrong tool for
   * "which ids already exist". Callers resuming a bulk ingest need the exact
   * durable set, because re-writing an existing deterministic id is a
   * primary-key collision.
   */
  async listNamespaceNodeIds(namespace: string): Promise<string[]> {
    this.assertInit();
    const rows = await this.storage.queryNodes({
      namespace,
      limit: Number.MAX_SAFE_INTEGER,
    });
    return rows.map((row) => String(row.node.id));
  }

  /**
   * Re-enqueue every node in `namespace` whose stored vector is missing or
   * stale, then drain the queue so the call returns with the namespace fully
   * embedded.
   *
   * Why this exists: a process killed mid-ingest leaves rows written but
   * their vectors never persisted. Those nodes are invisible to semantic
   * search, so a resumed benchmark that skips such a namespace on node
   * count alone would score it as a retrieval miss rather than a build
   * interruption. `backfillEmbeddings()` already re-enqueues exactly the
   * fresh-check failures; this scopes that to one namespace and waits.
   *
   * No-op when no provider is configured (BM25-only runs).
   *
   * @returns How many nodes were scheduled for embedding.
   */
  async backfillNamespaceEmbeddings(namespace: string): Promise<number> {
    this.assertInit();
    if (!this.embeddingProvider) return 0;
    const nodes = this.graph
      .getAllNodes()
      .filter((node) => node.namespace === namespace);
    const infoByNode = this.storage.getAllEmbeddingInfos
      ? new Map(
          (await this.storage.getAllEmbeddingInfos()).map((i) => [i.nodeId, i]),
        )
      : null;
    let scheduled = 0;
    for (const node of nodes) {
      const info = infoByNode
        ? (infoByNode.get(node.id) ?? null)
        : this.storage.getEmbeddingInfo
          ? await this.storage.getEmbeddingInfo(node.id)
          : null;
      const fresh = Boolean(
        info &&
        info.model === this.embeddingProvider.model &&
        info.dimensions === this.embeddingProvider.dimensions &&
        (info.prefix ?? "") === (this.embeddingProvider.documentPrefix ?? "") &&
        info.updatedAt >= node.updatedAt,
      );
      if (fresh) {
        this.recordEmbeddingStatus(node.id, "ready", null);
        continue;
      }
      this.scheduleEmbedding(node);
      scheduled += 1;
    }
    if (scheduled > 0) await this.flushEmbeddings();
    return scheduled;
  }

  /**
   * Read-time contradiction resolution (accuracy item 4).
   *
   * Fetches recorded contradiction pairs for the ids in the fused
   * result set (one bounded IN-query) and applies
   * {@link resolveContradictionsAtRead}: when both members of a pair
   * are present, the older one is score-demoted so the newer version
   * wins. Best-effort and storage-agnostic — any failure or a storage
   * without the contradictions table returns the input untouched.
   */
  private async applyContradictionResolution(
    results: ScoredMemory[],
  ): Promise<ScoredMemory[]> {
    if (results.length < 2 || !this.storage.getContradictionPairsFor) {
      return results;
    }
    try {
      const pairs: ContradictionRecord[] =
        await this.storage.getContradictionPairsFor(
          results.map((r) => r.node.id),
        );
      // Read-time resolution acts ONLY on confirmed (`resolved`) pairs —
      // e.g. contradictions the evidence state machine verified via
      // supersession. Heuristic write-time candidates stay `unresolved`
      // (persisted for future sleep-time adjudication) and never touch
      // ranking: at corpus scale the candidate rule's precision is too
      // low for unreviewed pairs to demote results (measured: hundreds
      // of spurious pairs per few hundred dialogue utterances).
      const confirmed = pairs.filter((p) => p.status === "resolved");
      if (confirmed.length === 0) return results;
      return resolveContradictionsAtRead(results, confirmed);
    } catch {
      // Resolution is a scoring nudge — never break the read path.
      return results;
    }
  }

  /**
   * ── item2: entity leg ── candidate generation from the entity→memories
   * inverted index (`src/entity-index.ts`). Returns ranked `ScoredMemory`s
   * (score = number of matched query entities, rank = match count desc /
   * node id tiebreak) for fusion as the third RRF leg in `fuseResults`.
   *
   * Applies the same namespace / type / pool / tag / temporal scoping as
   * the keyword and semantic legs, so the entity leg can never leak
   * out-of-scope memories into results. Degrades to `[]` when the query
   * has no entities or the storage has no entity index (custom adapters).
   */
  private async fetchEntityLeg(
    queryEntities: readonly string[],
    filter: SearchFilter,
    candidateLimit: number,
  ): Promise<ScoredMemory[]> {
    if (queryEntities.length === 0) return [];
    const storage = this.storage;
    if (!storage.searchByEntities) return [];
    const matches = await storage.searchByEntities(
      [...queryEntities],
      candidateLimit,
    );
    if (matches.length === 0) return [];

    const now = Date.now();
    const poolFilter = filter.pool
      ? Array.isArray(filter.pool)
        ? filter.pool
        : [filter.pool]
      : null;
    const results: ScoredMemory[] = [];
    for (const { nodeId, matches: matchCount } of matches) {
      const node = storage.peekNode
        ? await storage.peekNode(nodeId)
        : await storage.getNode(nodeId);
      if (!node) continue;
      // Scope parity with the keyword/semantic legs (see `queryNodes` and
      // the semantic-search filter loop).
      //
      // The three namespace constraints are OR'd together by `queryNodes`
      // (`buildNamespaceCondition` in src/storage/sqlite.ts:2648-2675), so
      // they must be treated as independent pass conditions here too —
      // ANDing them would reject a node that any single constraint
      // accepts. `namespaceInScope` is that predicate verbatim, keeping
      // this leg and the SQL legs from drifting apart again.
      if (!namespaceInScope(node.namespace, filter)) continue;
      if (filter.type && node.type !== filter.type) continue;
      if (poolFilter && !poolFilter.includes(node.pool ?? "event")) continue;
      if (filter.tags && filter.tags.some((t) => !node.tags.includes(t))) {
        continue;
      }
      if (filter.source && node.source !== filter.source) continue;
      if (!visibleAt(node, filter, now)) continue;
      // Provenance-trust: quarantined memories stay out of recall by
      // default, like every other retrieval leg (see `queryNodes`).
      if (!quarantineVisible(node.quarantined, filter)) continue;
      results.push({
        node,
        score: matchCount,
        scores: { entityLeg: matchCount },
      });
    }
    return results;
  }

  private async hybridSearch(
    filter: SearchFilter,
    opts: {
      internal?: boolean;
      queryVector?: number[];
      /** Mutable out-param: the relevance gate's outcome for this call. */
      gateOut?: RelevanceGateResult;
      /** Inspector-only: keep pre-gate candidates (gate verdict computed by caller). */
      skipGate?: boolean;
      /** Inspector-only: keep raw ranking order (MMR is a post-rank reorder). */
      skipMmr?: boolean;
      /** Flight Recorder opt-in flag. */
      trace?: boolean;
      /** Recall budget plan (tier + deadline + receipt). */
      recallPlan?: RecallPlan | null;
      /** Query planner output for this call. */
      queryPlan?: QueryPlan | null;
    } = {},
  ): Promise<ScoredMemory[]> {
    if (opts.trace) {
      return this.hybridSearchTraced(filter, opts);
    }
    const plan = opts.recallPlan ?? null;
    const planner = opts.queryPlan ?? null;
    const limit = filter.limit ?? 20;
    const offset = filter.offset ?? 0;
    // Pull a wider candidate set from all three retrieval legs, then merge.
    // This keeps exact keyword matches visible while letting embeddings
    // rescue semantically related memories that FTS cannot match lexically,
    // and the entity leg surface memories that share entities with the
    // query but neither leg found.
    // `filter.candidateDepth` widens the pool on demand (two-stage reranking
    // or expansion stages narrow it afterwards).
    //
    // When the caller does NOT pin a depth, the floor scales with the
    // corpus: `limit * 4` (and the flat 20) is plenty for a 30-memory
    // store but starves recall on a 10k one, where 20 candidates is 0.2%
    // of the corpus. `this.count` is the in-memory graph size (O(1)), and
    // the growth is capped so the candidate scan stays bounded.
    const corpusScaledFloor =
      filter.candidateDepth === undefined
        ? Math.min(200, Math.max(20, Math.ceil(this.count / 50)))
        : 20;
    const baseCandidateLimit = Math.max(
      limit + offset,
      filter.candidateDepth ?? limit * 4,
      corpusScaledFloor,
    );
    // Aggregation questions ("how many", "total") need more evidence in
    // the pool before ranking; everything else keeps the default depth.
    const candidateLimit = planner?.widenCandidates
      ? Math.min(400, baseCandidateLimit * 2)
      : baseCandidateLimit;

    // ── item2: entity leg ── query entities are extracted once and feed
    // both the inverted-index candidate leg (recall: entity-matched
    // memories the other legs missed) and the post-fusion overlap boost
    // (scoring) in fuseResults.
    const queryEntities = canonicalizeEntities(
      extractQueryEntities(filter.query ?? ""),
      this.config.entityAliases,
    );

    // Run keyword, semantic, and entity retrieval in parallel for lower
    // latency. The CLIP image leg is fetched first — it is the only leg
    // that can be entirely absent, and resolving it before the
    // Promise.all keeps the three text legs' dispatch unchanged.
    let imageLeg: ScoredMemory[] = [];
    if (planAllowsStage(plan, "clip")) {
      const clipStart = performance.now();
      imageLeg = await this.fetchImageLeg(filter, candidateLimit);
      recordRecallStage(plan, "clip", performance.now() - clipStart, true);
    } else {
      recordSkippedStage(plan, "clip");
    }
    const [semanticResults, keywordResults, entityResults] = await Promise.all([
      (async (): Promise<ScoredMemory[]> => {
        if (!planAllowsStage(plan, "semantic")) {
          recordSkippedStage(plan, "semantic");
          return [];
        }
        const started = performance.now();
        // Threshold floor: cosine-0 memories are unrelated and must not
        // vote in fusion (nor occupy candidate slots). A small positive
        // floor keeps genuine paraphrase matches (typically >= 0.3 for real
        // embedders) while dropping the unrelated tail.
        const results = await this.semanticSearch(
          filter.query ?? "",
          candidateLimit,
          SEMANTIC_FUSION_THRESHOLD,
          {
            ...filter,
            limit: candidateLimit,
            offset: 0,
          },
          { queryVector: opts.queryVector },
        );
        recordRecallStage(plan, "semantic", performance.now() - started, true);
        return results;
      })(),
      (async (): Promise<ScoredMemory[]> => {
        const started = performance.now();
        const results = await this.storage.queryNodes({
          ...filter,
          limit: candidateLimit,
          offset: 0,
        });
        recordRecallStage(plan, "fts", performance.now() - started, true);
        return results;
      })(),
      (async (): Promise<ScoredMemory[]> => {
        if (!planAllowsStage(plan, "entity")) {
          recordSkippedStage(plan, "entity");
          return [];
        }
        const started = performance.now();
        const results = await this.fetchEntityLeg(
          queryEntities,
          filter,
          candidateLimit,
        );
        recordRecallStage(plan, "entity", performance.now() - started, true);
        return results;
      })(),
    ]);

    // Round 4: RM3-lite pseudo-relevance feedback (gated, opt-in).
    // For short/vague queries (<=3 terms) the vocabulary-mismatch risk is
    // highest, so harvest expansion terms from the top semantic hits and
    // re-probe FTS5 as a second keyword pass — but ONLY when the primary
    // keyword leg is thin (<5 hits), i.e. there is an actual recall gap to
    // fill. Firing on an already-rich keyword leg just adds query drift.
    // Union semantics via mergeKeywordLegs: expansion can only ADD
    // candidates, never demote or remove primary-leg results.
    // Off by default (`experimental.prfExpansion` or MEMOS_PRF=1): the
    // deterministic eval was neutral with/without, so this stays a
    // measured opt-in, not a default.
    let fusedKeywordResults = keywordResults;
    const prfEnabled =
      this.config?.experimental?.prfExpansion === true ||
      process.env.MEMOS_PRF === "1";
    const queryTerms = filter.query ? prfTokenize(filter.query) : [];
    if (
      prfEnabled &&
      planAllowsStage(plan, "prf") &&
      queryTerms.length > 0 &&
      queryTerms.length <= 3 &&
      keywordResults.length < 5 &&
      semanticResults.length > 0
    ) {
      const prfTerms = harvestPrfTerms(semanticResults.slice(0, 5), queryTerms);
      if (prfTerms.length > 0) {
        const prfStart = performance.now();
        const prfResults = await this.storage.queryNodes({
          ...filter,
          query: prfTerms.join(" "),
          limit: candidateLimit,
          offset: 0,
        });
        fusedKeywordResults = mergeKeywordLegs(keywordResults, prfResults);
        recordRecallStage(plan, "prf", performance.now() - prfStart, true);
      }
    }

    // Fuse the three legs (convex combination by default — min-max
    // normalized native scores, weighted sum — or weighted RRF via
    // `fusionMode: "rrf"`) + trust weighting. The fusion logic lives in
    // `src/retrieval.ts` so it can be unit-tested without storage or
    // embeddings. Weights come from `config.fusion` so deployments with
    // a stronger embedding model can rebalance the legs (defaults:
    // keyword 0.8 / semantic 0.2, entity leg 0.5 — tuned for the hash
    // baseline). Query entities are extracted here (not stored) so the
    // entity-fusion signal always reflects the live query.
    const fused = fuseResults(
      fusedKeywordResults,
      semanticResults,
      {
        ...this.config.fusion,
        queryEntities,
        // Round 4: feeds the deterministic adaptive leg weighting
        // (short-query / entity-dense / temporal routing) in convex mode.
        query: filter.query,
      },
      entityResults,
      imageLeg,
    );

    // Retrieval-time trust anomaly (topic-conditioned): memories whose
    // write-time attack-shape similarity is high are down-weighted when
    // the query is not itself attack-shaped. Cheap: the query is only
    // embedded when a stamped suspect is in the result set.
    const anomalyScored = await this.applyRetrievalAnomalyScoring(
      fused,
      filter.query ?? "",
    );

    // Contradiction resolution (accuracy item 4): when both members of
    // a recorded contradiction pair appear in the fused set, demote the
    // older one so the newer version wins. Pure scoring nudge — nothing
    // is removed, and the lookup is bounded by the fused set size.
    const resolved = await this.applyContradictionResolution(anomalyScored);

    let expanded = resolved;
    if (planAllowsStage(plan, "graph")) {
      const started = performance.now();
      expanded = await this.applyGraphExpansion(
        resolved,
        // `undefined` = "resolve the default" (fusion-configured ⇒ off,
        // `experimental.graphExpansion` if set, otherwise on). The pack
        // path passes its own resolved config instead.
        undefined,
        filter,
      );
      recordRecallStage(plan, "graph", performance.now() - started, true);
    } else {
      recordSkippedStage(plan, "graph");
    }

    let pprExpanded = expanded;
    if (planAllowsStage(plan, "ppr")) {
      const started = performance.now();
      pprExpanded = await this.applyPprGraphExpansion(expanded, filter);
      recordRecallStage(plan, "ppr", performance.now() - started, true);
    } else {
      recordSkippedStage(plan, "ppr");
    }

    let withSessions = pprExpanded;
    if (planAllowsStage(plan, "session")) {
      const started = performance.now();
      withSessions = await this.applySessionExpansion(pprExpanded, filter);
      recordRecallStage(plan, "session", performance.now() - started, true);
    } else {
      recordSkippedStage(plan, "session");
    }

    let reranked = withSessions;
    // True only when the reranker actually re-scored the head — detectable
    // by array identity because every no-op path in applyRerank returns the
    // input array unchanged, while a successful rerank builds a new one.
    let rerankApplied = false;
    if (!opts.internal) {
      if (planAllowsStage(plan, "rerank")) {
        const started = performance.now();
        const next = await this.applyRerank(withSessions, filter);
        rerankApplied = next !== withSessions;
        reranked = next;
        recordRecallStage(plan, "rerank", performance.now() - started, true);
      } else {
        recordSkippedStage(plan, "rerank");
      }
    }
    const deduped = await this.applySearchDedup(reranked, filter);

    // ── Ranking modulation ── effective importance (recency decay +
    // access reinforcement), triple boost, and Ebbinghaus reinforcement.
    // Lives HERE rather than only in `postSortResults` so `contextPack()`,
    // `multiStreamSearch()`, and the store-time evidence pass rank the
    // same way `search()` does. Idempotent: `postSortResults` recognizes
    // the marked objects and does not re-run the chain.
    const modulated = this.applyRankingModulators(deduped, filter, {
      preserveOrder: rerankApplied,
    });

    // ── Relevance gate (src/retrieval.ts) ── abstention + tail trimming.
    // The LAST scoring stage, after graph / PPR / session expansion and
    // the optional rerank, and before pagination — so it can only remove
    // candidates from the tail, never reorder or re-score the survivors.
    const gated = opts.skipGate
      ? {
          results: modulated,
          gate: { abstained: false, trimmed: false, dropped: 0 },
        }
      : this.applyRelevanceGateStage(modulated, filter, opts);

    // ── MMR diversification ── reorders the gated head so near-duplicate
    // memories stop crowding out distinct evidence (precision work: a
    // top-10 of ten paraphrases has hit@10 = 1 and precision@10 = 0.1).
    // Off by default; runs after the gate so it can never resurrect a
    // trimmed candidate.
    let diversified = gated.results;
    if (!opts.skipMmr) {
      if (planAllowsStage(plan, "mmr")) {
        const started = performance.now();
        diversified = this.applyMmrStage(gated.results, filter);
        recordRecallStage(plan, "mmr", performance.now() - started, true);
      } else {
        recordSkippedStage(plan, "mmr");
      }
    }

    // With MMR off, enforce one canonical order before any expansion stage.
    // Fusion can preserve SQL row order for exact score ties, and a JOIN
    // shape (e.g. the temporal predicate) can vary that order between
    // otherwise identical queries. Sorting by the shared comparator makes
    // equal-score results deterministic by id, so `search({multiHop:false})`
    // and a default search cannot disagree on tie order. MMR output is left
    // untouched: its reordering IS the ranking.
    //
    // The same exemption applies when the reranker ran: it re-scores only
    // the head with cross-encoder logits (sigmoid-squashed to [0,1]) while
    // tail items keep their fused scores — two incompatible scales. A
    // comparator re-sort would interleave tail items back above reranked
    // head items whose sigmoid happens to sit below the tail's fused
    // scores, silently undoing the rerank. The reranker's ordering IS the
    // ranking, so it is left untouched exactly like MMR output.
    const mmrActive = !opts.skipMmr && this.resolveMmr(filter) !== null;
    const ordered =
      mmrActive || rerankApplied
        ? diversified
        : [...diversified].sort(compareScoredMemories);

    // The planner enables second-hop expansion for multi-session and
    // aggregation questions unless the caller pinned `multiHop`.
    const multiHopFilter =
      planner?.multiHop && filter.multiHop === undefined
        ? { ...filter, multiHop: true as const }
        : filter;

    if (offset === 0 && !opts.internal && !gated.gate.abstained) {
      if (planAllowsStage(plan, "multihop")) {
        const started = performance.now();
        const expandedResults = await this.applyMultiHopExpansion(
          ordered,
          limit,
          multiHopFilter,
        );
        recordRecallStage(plan, "multihop", performance.now() - started, true);
        return expandedResults;
      }
      recordSkippedStage(plan, "multihop");
    }

    return ordered.slice(offset, offset + limit);
  }

  /**
   * Return the ID of the most recent recall trace recorded on this instance,
   * or `null` when no traced search has run yet.
   */
  getLastTraceId(): string | null {
    return this.lastTraceId;
  }

  /**
   * Load one persisted Retrieval Flight Recorder trace by ID (or `"latest"`),
   * or `null` when not found.
   */
  async getRecallTrace(traceId: string): Promise<RecallTraceRecord | null> {
    this.assertInit();
    if (!this.storage.getRecallTrace) return null;
    return this.storage.getRecallTrace(traceId);
  }

  /**
   * List recorded Retrieval Flight Recorder trace summaries, newest first.
   */
  async listRecallTraces(options?: {
    limit?: number;
    sessionId?: string;
  }): Promise<RecallTraceSummary[]> {
    this.assertInit();
    if (!this.storage.listRecallTraces) return [];
    return this.storage.listRecallTraces(
      options?.limit ?? 50,
      options?.sessionId,
    );
  }

  /**
   * Explain a recorded retrieval trace: query, config, latency, per-leg
   * candidates and timings, stage deltas, and per-item score contributions.
   */
  async explainRecall(traceId: string): Promise<ExplainRecallReport> {
    this.assertInit();
    const trimmed = traceId.trim();
    if (!trimmed) {
      throw new Error("explainRecall requires a non-empty traceId.");
    }
    const trace = await this.getRecallTrace(trimmed);
    if (!trace) {
      throw new Error(`Recall trace not found: ${trimmed}`);
    }
    return explainRecallTrace(trace);
  }

  /**
   * Counterfactual offline replay: recompute retrieval ranking from the
   * stored candidate scores of a recorded trace under a modified config —
   * zero re-embedding and zero database re-queries.
   */
  async replayRecall(
    traceId: string,
    override: ReplayConfigOverride = {},
  ): Promise<ReplayRecallReport> {
    this.assertInit();
    const trimmed = traceId.trim();
    if (!trimmed) {
      throw new Error("replayRecall requires a non-empty traceId.");
    }
    const trace = await this.getRecallTrace(trimmed);
    if (!trace) {
      throw new Error(`Recall trace not found: ${trimmed}`);
    }
    return replayRecallTrace(trace, override);
  }

  private resolveTraceSettings(filter: SearchFilter): {
    captureText: boolean;
    sessionId: string | null;
    maxTraces: number;
  } {
    const cfg = this.config.retrieval?.trace;
    const captureText = filter.captureText ?? cfg?.captureText ?? false;
    const sessionId =
      filter.traceSessionId ??
      cfg?.sessionId ??
      process.env.MEMOS_SESSION_ID ??
      null;
    const envMax = Number.parseInt(process.env.MEMOS_TRACE_MAX ?? "", 10);
    const maxTraces =
      cfg?.maxTraces ??
      (Number.isFinite(envMax) && envMax > 0
        ? envMax
        : DEFAULT_MAX_RECALL_TRACES);
    return { captureText, sessionId, maxTraces };
  }

  private async searchTraced(filter: SearchFilter): Promise<ScoredMemory[]> {
    if (filter.query && this.canRunHybrid(filter)) {
      const results = await this.hybridSearchTraced(filter, { trace: true });
      return this.postSortResults(results, filter);
    }
    return this.ftsOnlySearchTraced(filter);
  }

  private async ftsOnlySearchTraced(
    filter: SearchFilter,
  ): Promise<ScoredMemory[]> {
    const tStart = performance.now();
    const createdAt = Date.now();
    const limit = filter.limit ?? 20;
    const offset = filter.offset ?? 0;

    const ftsStart = performance.now();
    const rawResults = await this.storage.queryNodes(filter);
    const ftsMs = performance.now() - ftsStart;

    const sorted = this.postSortResults(rawResults, filter);
    const latencyMs = performance.now() - tStart;
    const { captureText, sessionId, maxTraces } =
      this.resolveTraceSettings(filter);

    const record = buildRecallTraceRecord({
      id: `tr_${generateId()}`,
      sessionId,
      query: filter.query ?? "",
      createdAt,
      latencyMs,
      captureText,
      fusionOptions: {
        ...this.config.fusion,
        semanticWeight: 0,
        entityLegWeight: 0,
      },
      queryEntities: [],
      limit,
      offset,
      candidateLimit: limit + offset,
      semanticMode: "disabled",
      clipEnabled: false,
      legs: {
        fts: { timingMs: ftsMs, results: rawResults },
        semantic: { timingMs: 0, enabled: false, results: [] },
        entity: { timingMs: 0, enabled: false, results: [] },
        clip: { timingMs: 0, enabled: false, results: [] },
        graph: { timingMs: 0, enabled: false, injected: [] },
      },
      fusedResults: rawResults,
      preRerankResults: rawResults,
      postRerankResults: rawResults,
      rerankConfig: {
        enabled: false,
        applied: false,
        timingMs: 0,
        candidates: 0,
      },
      dedupDroppedIds: new Set<string>(),
      modulatedResults: sorted,
      relevanceGateConfig: {
        enabled: false,
        ratio: DEFAULT_RELEVANCE_RATIO,
        abstainSimilarity: null,
        minResults: 0,
      },
      gatedOutcome: {
        results: sorted,
        abstained: false,
        trimmed: false,
        dropped: 0,
      },
      mmrConfig: {
        enabled: false,
        lambda: DEFAULT_MMR_LAMBDA,
        timingMs: 0,
      },
      diversifiedResults: sorted,
      finalResults: sorted,
    });

    this.lastTraceId = record.id;
    if (this.storage.saveRecallTrace) {
      await this.storage.saveRecallTrace(record, maxTraces);
    }
    return sorted;
  }

  private async hybridSearchTraced(
    filter: SearchFilter,
    opts: {
      internal?: boolean;
      queryVector?: number[];
      gateOut?: RelevanceGateResult;
      skipGate?: boolean;
      skipMmr?: boolean;
      trace?: boolean;
    } = {},
  ): Promise<ScoredMemory[]> {
    const totalStart = performance.now();
    const createdAt = Date.now();
    const limit = filter.limit ?? 20;
    const offset = filter.offset ?? 0;
    const corpusScaledFloor =
      filter.candidateDepth === undefined
        ? Math.min(200, Math.max(20, Math.ceil(this.count / 50)))
        : 20;
    const candidateLimit = Math.max(
      limit + offset,
      filter.candidateDepth ?? limit * 4,
      corpusScaledFloor,
    );

    const queryEntities = canonicalizeEntities(
      extractQueryEntities(filter.query ?? ""),
      this.config.entityAliases,
    );

    const clipEnabled = Boolean(this.config.vision?.clip?.enabled);
    const clipStart = performance.now();
    const imageLeg = await this.fetchImageLeg(filter, candidateLimit);
    const clipMs = performance.now() - clipStart;

    let semMs = 0;
    let ftsMs = 0;
    let entMs = 0;
    const [semanticResults, keywordResults, entityResults] = await Promise.all([
      (async () => {
        const t0 = performance.now();
        const res = await this.semanticSearch(
          filter.query ?? "",
          candidateLimit,
          SEMANTIC_FUSION_THRESHOLD,
          { ...filter, limit: candidateLimit, offset: 0 },
          { queryVector: opts.queryVector },
        );
        semMs = performance.now() - t0;
        return res;
      })(),
      (async () => {
        const t0 = performance.now();
        const res = await this.storage.queryNodes({
          ...filter,
          limit: candidateLimit,
          offset: 0,
        });
        ftsMs = performance.now() - t0;
        return res;
      })(),
      (async () => {
        const t0 = performance.now();
        const res = await this.fetchEntityLeg(
          queryEntities,
          filter,
          candidateLimit,
        );
        entMs = performance.now() - t0;
        return res;
      })(),
    ]);

    let fusedKeywordResults = keywordResults;
    const prfAddedIds = new Set<string>();
    const prfEnabled =
      this.config?.experimental?.prfExpansion === true ||
      process.env.MEMOS_PRF === "1";
    const queryTerms = filter.query ? prfTokenize(filter.query) : [];
    if (
      prfEnabled &&
      queryTerms.length > 0 &&
      queryTerms.length <= 3 &&
      keywordResults.length < 5 &&
      semanticResults.length > 0
    ) {
      const prfTerms = harvestPrfTerms(semanticResults.slice(0, 5), queryTerms);
      if (prfTerms.length > 0) {
        const tPrf = performance.now();
        const prfResults = await this.storage.queryNodes({
          ...filter,
          query: prfTerms.join(" "),
          limit: candidateLimit,
          offset: 0,
        });
        ftsMs += performance.now() - tPrf;
        const primaryIds = new Set(keywordResults.map((r) => r.node.id));
        fusedKeywordResults = mergeKeywordLegs(keywordResults, prfResults);
        for (const r of fusedKeywordResults) {
          if (!primaryIds.has(r.node.id)) prfAddedIds.add(r.node.id);
        }
      }
    }

    const fusionOptions = {
      ...this.config.fusion,
      queryEntities,
      query: filter.query,
      nowMs: createdAt,
    };
    const fused = fuseResults(
      fusedKeywordResults,
      semanticResults,
      fusionOptions,
      entityResults,
      imageLeg,
    );

    const anomalyScored = await this.applyRetrievalAnomalyScoring(
      fused,
      filter.query ?? "",
    );
    const resolved = await this.applyContradictionResolution(anomalyScored);

    // Graph expansion sub-stages + timing
    const graphStart = performance.now();
    const graphInjected: BuildRecallTraceInput["legs"]["graph"]["injected"] =
      [];
    const preGraphIds = new Set(resolved.map((r) => r.node.id));

    const expandedFromResolved = await this.applyGraphExpansion(
      resolved,
      undefined,
      filter,
    );
    for (const item of expandedFromResolved) {
      if (preGraphIds.has(item.node.id)) continue;
      let seedId: string | undefined;
      let seedFactor: number | undefined;
      for (const seed of resolved.slice(0, 5)) {
        const connected = this.graph
          .getEdgesForNode(seed.node.id)
          .some(
            (e) => e.sourceId === item.node.id || e.targetId === item.node.id,
          );
        if (connected && seed.score > 0) {
          seedId = seed.node.id;
          seedFactor = item.score / seed.score;
          break;
        }
      }
      graphInjected.push({
        memory: item,
        source: "neighbour",
        ...(seedId !== undefined ? { seedId } : {}),
        ...(seedFactor !== undefined ? { seedFactor } : {}),
      });
    }

    const prePprIds = new Set(expandedFromResolved.map((r) => r.node.id));
    const pprExpanded = await this.applyPprGraphExpansion(
      expandedFromResolved,
      filter,
    );
    for (const item of pprExpanded) {
      if (prePprIds.has(item.node.id)) continue;
      graphInjected.push({
        memory: item,
        source: "ppr",
        fixedScore: item.score,
      });
    }

    const preSessionIds = new Set(pprExpanded.map((r) => r.node.id));
    const withSessions = await this.applySessionExpansion(pprExpanded, filter);
    for (const item of withSessions) {
      if (preSessionIds.has(item.node.id)) continue;
      const sessKey = item.node.metadata.sessionId ? "sessionId" : "instanceId";
      const sessVal = item.node.metadata[sessKey];
      const seed =
        sessVal !== undefined
          ? pprExpanded.find((s) => s.node.metadata[sessKey] === sessVal)
          : undefined;
      graphInjected.push({
        memory: item,
        source: "session",
        ...(seed && seed.score > 0
          ? { seedId: seed.node.id, seedFactor: item.score / seed.score }
          : { fixedScore: item.score }),
      });
    }
    let graphMs = performance.now() - graphStart;

    const rerankRawCfg =
      this.experimental.rerank ??
      (filter.rerank === true
        ? ({ provider: "local", candidates: 20 } as NonNullable<
            typeof this.experimental.rerank
          >)
        : undefined);
    const wantLocalRerank =
      process.env.MEMOS_RERANK_LOCAL === "1" ||
      rerankRawCfg?.provider === "local" ||
      (!rerankRawCfg?.endpoint && !!rerankRawCfg?.localModel);
    const rerankEnabled =
      !opts.internal &&
      filter.rerank !== false &&
      Boolean(rerankRawCfg?.endpoint || wantLocalRerank);
    const envRerankCand = Number.parseInt(
      process.env.MEMOS_RERANK_CANDIDATES ?? "",
      10,
    );
    const rerankWindow =
      rerankRawCfg?.candidates ??
      (Number.isFinite(envRerankCand) && envRerankCand > 0
        ? envRerankCand
        : 20);

    const rerankStart = performance.now();
    const reranked = opts.internal
      ? withSessions
      : await this.applyRerank(withSessions, filter);
    const rerankMs = performance.now() - rerankStart;
    const rerankApplied = reranked !== withSessions;

    const deduped = await this.applySearchDedup(reranked, filter);
    const dedupKept = new Set(deduped.map((r) => r.node.id));
    const dedupDroppedIds = new Set<string>();
    for (const r of reranked) {
      if (!dedupKept.has(r.node.id)) dedupDroppedIds.add(r.node.id);
    }

    const anchor = this.resolveRelativeTimeAnchor(filter);
    let relativeTimeWindowIds: Set<string> | undefined;
    if (anchor) {
      const anchored = applyRelativeTimeAnchor(deduped, anchor);
      if (anchored.moved > 0) {
        relativeTimeWindowIds = new Set(
          anchored.results.slice(0, anchored.moved).map((r) => r.node.id),
        );
      }
    }

    const modulated = this.applyRankingModulators(deduped, filter, {
      preserveOrder: rerankApplied,
    });

    const gateResolved = opts.skipGate ? null : this.resolveRelevanceGate();
    const gated = opts.skipGate
      ? {
          results: modulated,
          gate: { abstained: false, trimmed: false, dropped: 0 },
        }
      : this.applyRelevanceGateStage(modulated, filter, opts);

    const mmrResolved = opts.skipMmr ? null : this.resolveMmr(filter);
    const mmrStart = performance.now();
    const diversified = opts.skipMmr
      ? gated.results
      : this.applyMmrStage(gated.results, filter);
    const mmrMs = performance.now() - mmrStart;

    // When the reranker ran, its cross-encoder ordering IS the ranking —
    // re-sorting by score would mix the head's sigmoid scale with the
    // tail's fused scale and undo the rerank (see hybridSearch).
    const mmrActive = mmrResolved !== null;
    const ordered =
      mmrActive || rerankApplied
        ? diversified
        : [...diversified].sort(compareScoredMemories);

    let finalResults: ScoredMemory[];
    if (offset === 0 && !opts.internal && !gated.gate.abstained) {
      const tMh = performance.now();
      const preMhIds = new Set(ordered.map((r) => r.node.id));
      finalResults = await this.applyMultiHopExpansion(ordered, limit, filter);
      graphMs += performance.now() - tMh;
      for (const item of finalResults) {
        if (!preMhIds.has(item.node.id)) {
          graphInjected.push({
            memory: item,
            source: "multiHop",
            fixedScore: item.score,
          });
        }
      }
    } else {
      finalResults = ordered.slice(offset, offset + limit);
    }

    const finalSortedForRecord =
      filter.sortBy === "trustScore"
        ? [...finalResults].sort((a, b) =>
            (filter.sortOrder ?? "desc") === "desc"
              ? b.node.trustScore - a.node.trustScore
              : a.node.trustScore - b.node.trustScore,
          )
        : finalResults;

    const latencyMs = performance.now() - totalStart;
    const { captureText, sessionId, maxTraces } =
      this.resolveTraceSettings(filter);
    const graphEnabled =
      filter.graphExpansion !== false &&
      (this.config.fusion?.graphExpansion !== undefined
        ? Boolean(this.config.fusion.graphExpansion)
        : (this.experimental.graphExpansion?.enabled ?? true));

    const record = buildRecallTraceRecord({
      id: `tr_${generateId()}`,
      sessionId,
      query: filter.query ?? "",
      createdAt,
      latencyMs,
      captureText,
      fusionOptions,
      queryEntities,
      limit,
      offset,
      candidateLimit,
      semanticMode:
        this.embeddingProvider !== null
          ? (this.config.storageOptions?.semanticScan ?? "exact")
          : "disabled",
      clipEnabled,
      legs: {
        fts: {
          timingMs: ftsMs,
          results: fusedKeywordResults,
          ...(prfAddedIds.size > 0 ? { prfAddedIds } : {}),
        },
        semantic: {
          timingMs: semMs,
          enabled: this.embeddingProvider !== null,
          results: semanticResults,
        },
        entity: {
          timingMs: entMs,
          enabled: queryEntities.length > 0,
          results: entityResults,
        },
        clip: {
          timingMs: clipMs,
          enabled: clipEnabled,
          results: imageLeg,
        },
        graph: {
          timingMs: graphMs,
          enabled: graphEnabled,
          injected: graphInjected,
        },
      },
      fusedResults: fused,
      preRerankResults: withSessions,
      postRerankResults: reranked,
      rerankConfig: {
        enabled: rerankEnabled,
        applied: rerankApplied,
        timingMs: rerankMs,
        candidates: rerankWindow,
        blend: resolveRerankBlend(this.experimental?.rerank?.blend),
      },
      dedupDroppedIds,
      ...(relativeTimeWindowIds ? { relativeTimeWindowIds } : {}),
      modulatedResults: modulated,
      relevanceGateConfig: {
        enabled: gateResolved !== null,
        ratio: gateResolved?.ratio ?? DEFAULT_RELEVANCE_RATIO,
        abstainSimilarity: gateResolved?.abstainSimilarity ?? null,
        minResults: gateResolved?.minResults ?? 0,
      },
      gatedOutcome: {
        results: gated.results,
        abstained: gated.gate.abstained,
        trimmed: gated.gate.trimmed,
        dropped: gated.gate.dropped,
      },
      mmrConfig: {
        enabled: mmrActive,
        lambda: mmrResolved?.lambda ?? DEFAULT_MMR_LAMBDA,
        timingMs: mmrMs,
      },
      diversifiedResults: diversified,
      finalResults: finalSortedForRecord,
    });

    this.lastTraceId = record.id;
    if (this.storage.saveRecallTrace) {
      await this.storage.saveRecallTrace(record, maxTraces);
    }
    return finalResults;
  }

  /**
   * Search and report the relevance gate's verdict alongside the results.
   *
   * Backward-compatible sibling of {@link search}: `search()` keeps
   * returning a bare `ScoredMemory[]`, and every result still carries the
   * same `relevanceGate` metadata this method exposes as a first-class
   * member. Unlike `search()` this method bypasses the result cache, so
   * the reported verdict always describes the call you just made.
   *
   * @example
   * ```ts
   * const memos = new MemOS({
   *   retrieval: { relevanceGate: { enabled: true, abstainSimilarity: 0.3 } },
   * });
   * const { results, gate } = await memos.searchWithGate("anything");
   * if (gate.abstained) {
   *   // The store has nothing about this query — answer from world
   *   // knowledge instead of inventing a memory recall.
   * }
   * ```
   */
  async searchWithGate(
    queryOrFilter: string | SearchFilter,
  ): Promise<{ results: ScoredMemory[]; gate: RelevanceGateResult }> {
    this.assertInit();
    await this.flushEmbeddings();

    const filter: SearchFilter =
      typeof queryOrFilter === "string"
        ? { query: queryOrFilter, limit: 20 }
        : { limit: 20, ...queryOrFilter };

    // Scope → namespace matching, identical to `search()`.
    const scopeFilter = this.resolveScopeFilter(filter);
    if (scopeFilter.namespace !== undefined) {
      filter.namespace = scopeFilter.namespace;
    }
    if (scopeFilter.namespaces !== undefined) {
      filter.namespaces = scopeFilter.namespaces;
    }
    if (scopeFilter.namespacePrefix !== undefined) {
      filter.namespacePrefix = scopeFilter.namespacePrefix;
    }
    if (scopeFilter.includeSharedScope !== undefined) {
      filter.includeSharedScope = scopeFilter.includeSharedScope;
    }

    const gate: RelevanceGateResult = {
      abstained: false,
      trimmed: false,
      dropped: 0,
    };
    const trace =
      filter.trace === true ||
      (filter.trace !== false &&
        (this.traceConfigEnabled || process.env.MEMOS_TRACE === "1"));
    if (filter.query && this.embeddingProvider) {
      const results = await this.hybridSearch(filter, {
        gateOut: gate,
        ...(trace ? { trace: true } : {}),
      });
      return { results, gate };
    }
    // No hybrid path available: the gate has no semantic signal to judge,
    // so the verdict stays at its defaults.
    if (trace) {
      return { results: await this.ftsOnlySearchTraced(filter), gate };
    }
    return {
      results: this.postSortResults(
        await this.storage.queryNodes(filter),
        filter,
      ),
      gate,
    };
  }

  /**
   * Resolve the relevance-gate config, or `null` when the gate is off.
   *
   * Off means byte-identical output: the stage is skipped entirely and
   * the pipeline returns exactly what fusion + expansion + rerank
   * produced. `enabled` defaults to false because this is a published
   * SDK and an enabled gate changes how many memories a search returns
   * for the same query. `MEMOS_RELEVANCE_GATE=1` turns it on without a
   * config change (experiments and A/B runs).
   */
  private resolveRelevanceGate(): {
    ratio: number;
    abstainSimilarity?: number;
    minResults: number;
  } | null {
    const raw: RelevanceGateConfig | undefined =
      this.config.retrieval?.relevanceGate;
    const envEnabled = process.env.MEMOS_RELEVANCE_GATE === "1";
    const enabled = raw?.enabled ?? envEnabled;
    if (!enabled) return null;
    return {
      ratio: raw?.ratio ?? DEFAULT_RELEVANCE_RATIO,
      ...(raw?.abstainSimilarity !== undefined
        ? { abstainSimilarity: raw.abstainSimilarity }
        : {}),
      minResults: Math.max(0, Math.floor(raw?.minResults ?? 0)),
    };
  }

  /**
   * Resolve outcome-conditioned ranking config, or `null` when the stage
   * cannot change anything (disabled, zero weight, or no feedback loaded).
   *
   * Per-query `filter.outcomeFeedback === false` wins over instance config,
   * which makes A/B ablation of the feedback signal a one-field change.
   */
  private resolveOutcomeFeedback(
    filter?: SearchFilter,
  ): { weight: number; minObservations: number } | null {
    if (filter?.outcomeFeedback === false) return null;
    const cfg = this.config.retrieval?.outcomeFeedback;
    if (cfg?.enabled === false) return null;
    if (this.recallStats.size === 0) return null;
    const weight = Math.min(
      1,
      Math.max(0, cfg?.weight ?? DEFAULT_OUTCOME_WEIGHT),
    );
    if (weight === 0) return null;
    return {
      weight,
      minObservations: Math.max(1, Math.floor(cfg?.minObservations ?? 1)),
    };
  }

  /**
   * Resolve the MMR config, or `null` when diversification is off.
   *
   * Per-query `filter.mmr` overrides the instance config; a number is
   * read as the λ directly. Off means byte-identical output: the stage
   * is skipped entirely and the gated ranking is returned as-is.
   */
  private resolveMmr(filter: SearchFilter): { lambda: number } | null {
    const raw = this.config.retrieval?.mmr;
    const perQuery = filter.mmr;
    if (typeof perQuery === "number" && perQuery >= 0 && perQuery < 1) {
      return { lambda: perQuery };
    }
    if (perQuery === false) return null;
    const enabled = perQuery === undefined ? raw?.enabled === true : perQuery;
    if (!enabled) return null;
    return { lambda: raw?.lambda ?? DEFAULT_MMR_LAMBDA };
  }

  /**
   * Apply MMR diversification to a finished, best-first result list.
   *
   * `applyMmr` (src/retrieval.ts) is pure (token-Jaccard similarity,
   * no embedding calls); this wrapper only resolves config. The first
   * result is always kept — MMR trades off the later slots.
   */
  private applyMmrStage(
    results: ScoredMemory[],
    filter: SearchFilter,
  ): ScoredMemory[] {
    const cfg = this.resolveMmr(filter);
    if (!cfg || results.length <= 1) return results;
    return applyMmr(results, { lambda: cfg.lambda });
  }

  /**
   * Apply the relevance gate to a finished, best-first result list.
   *
   * `applyRelevanceGate` (src/retrieval.ts) is pure and already covers
   * abstention and tail trimming; this wrapper adds the two things the
   * SDK needs around it:
   *
   *  - a `minResults` floor, so a caller that needs N items is never left
   *    with fewer by an aggressive ratio;
   *  - reporting — the outcome is written to `opts.gateOut` (when the
   *    caller wants it, e.g. `searchWithGate`) and stamped onto every
   *    surviving result as `ScoredMemory.relevanceGate`.
   *
   * Only runs when the gate is configured; otherwise the input array is
   * returned untouched.
   */
  private applyRelevanceGateStage(
    results: ScoredMemory[],
    filter: SearchFilter,
    opts: { gateOut?: RelevanceGateResult } = {},
  ): { results: ScoredMemory[]; gate: RelevanceGateResult } {
    const gate: RelevanceGateResult = {
      abstained: false,
      trimmed: false,
      dropped: 0,
    };
    const cfg = this.resolveRelevanceGate();
    if (!cfg || results.length === 0 || !filter.query) {
      return { results, gate };
    }

    const gated = applyRelevanceGate(results, filter.query, {
      ...(cfg.abstainSimilarity !== undefined
        ? { abstainBelowSimilarity: cfg.abstainSimilarity }
        : {}),
      ...(cfg.ratio > 0 ? { relevanceRatio: cfg.ratio } : {}),
    });

    let kept = gated;
    // Abstention is the only way the gate can return an empty list — the
    // tail trimmer always keeps the top result.
    if (kept.length === 0) {
      gate.abstained = true;
    } else if (
      cfg.minResults > 0 &&
      kept.length < cfg.minResults &&
      kept.length < results.length
    ) {
      kept = results.slice(0, Math.min(cfg.minResults, results.length));
    }

    gate.dropped = results.length - kept.length;
    gate.trimmed = gate.dropped > 0;

    if (opts.gateOut) {
      opts.gateOut.abstained = gate.abstained;
      opts.gateOut.trimmed = gate.trimmed;
      opts.gateOut.dropped = gate.dropped;
    }

    // Stamp the verdict onto every survivor (same object reference, so
    // this is one allocation per result).
    return {
      results: kept.map((r) =>
        r.relevanceGate === gate ? r : { ...r, relevanceGate: gate },
      ),
      gate,
    };
  }

  /**
   * Two-stage reranking (`experimental.rerank`, off by default). The first
   * stage — hybrid retrieval — exists to RECALL candidates; a cross-encoder
   * then re-scores the top `candidates` fused results against the query and
   * the final ranking is reordered by that score. Cross-encoders read query
   * and document together, so they are far more precise than bi-encoder
   * similarity — at O(candidates) cost per query, which is why it only
   * ever runs on the narrow head of the pool.
   *
   * Two providers: `"endpoint"` (an HTTP `/rerank` server, e.g.
   * bge-reranker-v2-m3 served by llama-server) and `"local"` (in-process
   * cross-encoder via `src/rerank-local.ts`, no server needed).
   *
   * On reranker failure the fused order is kept unchanged (graceful
   * degradation) — a downed reranker degrades quality, not availability.
   */
  private async applyRerank(
    results: ScoredMemory[],
    filter: SearchFilter,
  ): Promise<ScoredMemory[]> {
    if (filter.rerank === false) return results;
    const cfg =
      this.experimental.rerank ??
      (filter.rerank === true
        ? ({
            provider: "local",
            candidates: 20,
          } as NonNullable<typeof this.experimental.rerank>)
        : undefined);
    // Local provider: explicit `provider: "local"`, a `localModel` with no
    // endpoint, or the MEMOS_RERANK_LOCAL=1 experiment override.
    const wantLocal =
      process.env.MEMOS_RERANK_LOCAL === "1" ||
      cfg?.provider === "local" ||
      (!cfg?.endpoint && !!cfg?.localModel);
    if ((!cfg?.endpoint && !wantLocal) || results.length < 2 || !filter.query)
      return results;

    const envCandidates = Number.parseInt(
      process.env.MEMOS_RERANK_CANDIDATES ?? "",
      10,
    );
    const candidates = Math.min(
      cfg?.candidates ??
        (Number.isFinite(envCandidates) && envCandidates > 0
          ? envCandidates
          : 20),
      results.length,
    );
    const head = results.slice(0, candidates);
    const tail = results.slice(candidates);
    const query = filter.query;

    // Local cross-encoder path: score every head document in-process, then
    // reorder the whole head by score. Any failure keeps the fused order.
    if (wantLocal) {
      // Local CPU inference cost grows with pair length; the relevance
      // signal lives in the first few hundred characters, so cap there
      // unless configured otherwise (0 = full documents).
      const maxDocChars = cfg?.maxDocChars ?? 512;
      const docs = head.map((r) =>
        maxDocChars > 0 && r.node.content.length > maxDocChars
          ? r.node.content.slice(0, maxDocChars)
          : r.node.content,
      );
      const scores = await scorePairsLocal(query, docs, {
        model: process.env.MEMOS_RERANK_MODEL ?? cfg?.localModel,
        dtype: process.env.MEMOS_RERANK_DTYPE ?? cfg?.localDtype,
      });
      if (!scores) {
        // Graceful degradation: keep the fused order — but say so once, so
        // a missing package or failed download can never silently persist.
        if (!this.rerankFailureWarned) {
          this.rerankFailureWarned = true;
          console.error(
            "[memos] local reranker unavailable — falling back to fused ranking",
          );
        }
        return results;
      }
      const orderKey = makeRerankOrderKey(head, resolveRerankBlend(cfg?.blend));
      const order = scores
        .map((score, index) => ({ key: orderKey(index, score), index }))
        .sort((a, b) => b.key - a.key)
        .map((row) => row.index);
      return [
        ...order.map((index) => ({
          node: head[index]!.node,
          score: scores[index]!,
          scores: { ...head[index]!.scores, rerank: scores[index]! },
        })),
        ...tail,
      ];
    }

    const endpoint = cfg?.endpoint;
    if (!endpoint) return results; // Unreachable: guarded above; keeps tsc honest.
    let payload: {
      results?: Array<{
        index?: number;
        score?: number;
        relevance_score?: number;
      }>;
    };
    try {
      // Trailing-slash strip without a regex: an unanchored `/\/+$/` scan
      // is quadratic on adversarial endpoints (CodeQL polynomial-regex).
      let endpointBase = endpoint;
      while (endpointBase.endsWith("/")) {
        endpointBase = endpointBase.slice(0, -1);
      }
      const response = await fetch(`${endpointBase}/rerank`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: cfg.model ?? "reranker",
          query: filter.query,
          documents: head.map((r) =>
            cfg.maxDocChars && r.node.content.length > cfg.maxDocChars
              ? r.node.content.slice(0, cfg.maxDocChars)
              : r.node.content,
          ),
        }),
        signal: AbortSignal.timeout(cfg.timeoutMs ?? 5_000),
      });
      if (!response.ok) {
        throw new Error(`rerank endpoint returned ${response.status}`);
      }
      payload = (await response.json()) as typeof payload;
    } catch (err) {
      // Graceful degradation: keep the fused order — but say so once, so a
      // misconfigured/downed endpoint can never silently lower scores.
      if (!this.rerankFailureWarned) {
        this.rerankFailureWarned = true;
        console.error(
          "[memos] rerank endpoint unreachable or timed out — falling back to fused ranking:",
          err instanceof Error ? err.message : String(err),
        );
      }
      return results;
    }

    const orderKey = makeRerankOrderKey(head, resolveRerankBlend(cfg?.blend));
    const scored = (payload.results ?? [])
      .map((row) => ({
        index: row.index ?? -1,
        score: sigmoid(row.relevance_score ?? row.score ?? 0),
      }))
      .filter((row) => row.index >= 0 && row.index < head.length)
      .sort((a, b) => orderKey(b.index, b.score) - orderKey(a.index, a.score));

    if (scored.length === 0) return results;

    const ceByIndex = new Map(scored.map((row) => [row.index, row.score]));
    // Merge the WHOLE head by ordering key rather than appending unranked
    // candidates behind the ranked ones: a partial endpoint response used
    // to jump scored hits ahead of omitted hits regardless of the fused
    // order — visible under blend: 1, where the contract is pure fused
    // ordering. Unscored candidates key as -inf when the CE signal
    // matters (blend < 1: they sink below every scored hit, same as
    // before) and as pure fusedNorm under blend: 1, where the CE score
    // is irrelevant. NaN-safe comparator: -inf minus -inf would poison
    // the sort, so equal/degenerate keys fall back to fused position.
    const headEntries = head.map((row, index) => {
      const ce = ceByIndex.get(index);
      return {
        row,
        index,
        key: orderKey(index, ce ?? Number.NEGATIVE_INFINITY),
        ce,
      };
    });
    headEntries.sort((a, b) => {
      const d = b.key - a.key;
      return Number.isNaN(d) || d === 0 ? a.index - b.index : d;
    });
    return [
      ...headEntries.map((entry) =>
        entry.ce === undefined
          ? entry.row
          : {
              node: entry.row.node,
              score: entry.ce,
              scores: { ...entry.row.scores, rerank: entry.ce },
            },
      ),
      ...tail,
    ];
  }

  /**
   * Graph-expansion recall leg. Takes the top `maxSeeds` fused results,
   * follows their graph edges in both directions, and injects unseen
   * neighbours at `seedScore × scoreFactor` (halved for each subsequent
   * neighbour of the same seed). Lifts multi-evidence / multi-hop
   * queries where related facts are connected by edges but neither
   * retrieval leg surfaces them.
   *
   * An EXPLICIT `config` (passed by `contextPack`, which resolves its
   * own `graphExpansion` opt-out) is authoritative — it is used as-is.
   * When `config` is omitted the leg resolves its own default:
   * `experimental.graphExpansion` when present, otherwise ON, and OFF
   * when `fusion.graphExpansion` is configured (that flag is the
   * PPR-leg knob — see `applyPprGraphExpansion` — and when a caller
   * tunes it the PPR walk owns graph expansion, so this older
   * injection leg stays out of the way rather than double-injecting
   * nodes the PPR walk should be reporting on).
   *
   * `SearchFilter.graphExpansion` is an opt-OUT here (`false` suppresses
   * injection for one query, which is how the pack path turns expansion
   * off); `true` is the PPR leg's business and must not turn injection
   * on when it is otherwise off.
   */
  private async applyGraphExpansion(
    fused: ScoredMemory[],
    config?: NonNullable<ExperimentalConfig["graphExpansion"]> | undefined,
    filter: SearchFilter = {},
  ): Promise<ScoredMemory[]> {
    if (fused.length === 0) return fused;
    // An explicitly-passed config wins outright (pack path).
    if (config === undefined) {
      const fusionConfigured = this.config.fusion?.graphExpansion !== undefined;
      config = fusionConfigured
        ? { enabled: false }
        : (this.experimental.graphExpansion ?? {
            enabled: true,
            maxSeeds: 3,
            maxAdded: 5,
            scoreFactor: 0.85,
          });
    }
    if (config.enabled === false) return fused;
    // The per-query flag is an opt-OUT only: `graphExpansion: false`
    // suppresses injection for one query (the pack path relies on this
    // via its forwarded filter), while `true` is the PPR leg's business
    // and must not turn injection on when it is otherwise off.
    if (filter.graphExpansion === false) return fused;

    const maxSeeds = config.maxSeeds ?? 3;
    const maxAdded = config.maxAdded ?? 5;
    const scoreFactor = config.scoreFactor ?? 0.85;

    const present = new Set(fused.map((r) => r.node.id));
    const injected = new Map<string, ScoredMemory>();
    const now = Date.now();

    for (const seed of fused.slice(0, maxSeeds)) {
      if (injected.size >= maxAdded) break;
      let decay = scoreFactor;
      for (const edge of this.graph.getEdgesForNode(seed.node.id)) {
        if (injected.size >= maxAdded) break;
        const neighbourId =
          edge.sourceId === seed.node.id ? edge.targetId : edge.sourceId;
        if (present.has(neighbourId)) continue;
        const neighbour = this.storage.peekNode
          ? await this.storage.peekNode(neighbourId)
          : await this.storage.getNode(neighbourId);
        if (!neighbour) continue;
        if (neighbour.namespace !== seed.node.namespace) continue;
        // Historical neighbours follow the seed's visibility: an injected
        // stale fact must never appear when defaults hide history.
        const seedHistorical = seed.node.validTo !== null;
        if ((neighbour.validTo !== null) !== seedHistorical) continue;
        // Graph traversal bypasses the SQL legs' structured filters, so an
        // injected neighbour must satisfy the same constraints (pool, type,
        // tags, metadata, importance/trust bounds, temporal windows, and
        // quarantine) or injection would leak across filter boundaries —
        // e.g. a procedure-only search surfacing an event-pool neighbour.
        // Same gate the PPR leg applies.
        if (!this.passesStructuredFilter(neighbour, filter, now)) continue;
        present.add(neighbourId);
        injected.set(neighbourId, {
          node: neighbour,
          score: seed.score * decay,
          scores: { ...seed.scores, graph: seed.score * decay },
        });
        decay *= scoreFactor;
      }
    }

    if (injected.size === 0) return fused;
    return [...fused, ...injected.values()].sort((a, b) => b.score - a.score);
  }

  /**
   * PPR-lite graph expansion (single-step, HippoRAG-style). Runs after
   * fusion (and after the experimental neighbour-injection leg): the top
   * `graphExpansionSeeds` fused results seed a personalized PageRank walk
   * (damping 0.5, `graphExpansionHops` hops) over graph edges plus
   * shared-entity links, and the final score blends as
   * `(1 - graphExpansionAlpha) * fused + graphExpansionAlpha * pprNorm`
   * with PPR scores normalized to [0,1]. Graph neighbours of seeds that
   * neither retrieval leg surfaced can enter the results this way.
   *
   * Controlled by `config.fusion`: `graphExpansion` (default true),
   * `graphExpansionAlpha` (default 0.2), `graphExpansionHops` (default 2),
   * `graphExpansionSeeds` (default 10). `filter.graphExpansion === false`
   * disables it for a single query. With expansion disabled (or
   * alpha <= 0) the fused list is returned untouched — byte-identical to
   * the pre-expansion pipeline.
   *
   * Cost: one bounded BFS + power iteration over the seed neighbourhood
   * (no LLM, no embedding calls) plus at most `DEFAULT_PPR_MAX_INJECTED`
   * `peekNode` reads for newly injected neighbours.
   */
  private async applyPprGraphExpansion(
    fused: ScoredMemory[],
    filter: SearchFilter,
  ): Promise<ScoredMemory[]> {
    const fusion = this.config.fusion ?? {};
    const enabled =
      filter.graphExpansion === true ||
      (filter.graphExpansion !== false && (fusion.graphExpansion ?? false));
    const seedCount =
      fusion.graphExpansionSeeds ?? DEFAULT_GRAPH_EXPANSION_SEEDS;
    const hops = fusion.graphExpansionHops ?? DEFAULT_GRAPH_EXPANSION_HOPS;
    const alpha = fusion.graphExpansionAlpha ?? DEFAULT_GRAPH_EXPANSION_ALPHA;
    if (!enabled || fused.length === 0 || seedCount <= 0 || alpha <= 0) {
      return fused;
    }

    const seeds = fused.slice(0, Math.min(seedCount, fused.length));
    const seedScores = new Map(seeds.map((s) => [s.node.id, s.score]));
    const pprScores = personalizedPageRank(
      seedScores,
      this.buildPprNeighbors(fused),
      { maxHops: hops },
    );

    let maxPpr = 0;
    for (const value of pprScores.values()) {
      if (value > maxPpr) maxPpr = value;
    }
    if (!(maxPpr > 0)) return fused;

    const byId = new Map(fused.map((r) => [r.node.id, r]));
    const rescored: ScoredMemory[] = [];
    const unseen: { id: string; pprNorm: number }[] = [];
    // Every fused candidate is blended per the formula; candidates the
    // walk never reached get pprNorm 0 (i.e. downweighted by (1 - alpha)).
    for (const result of fused) {
      const raw = pprScores.get(result.node.id);
      const pprNorm = raw === undefined ? 0 : raw / maxPpr;
      const score = (1 - alpha) * result.score + alpha * pprNorm;
      rescored.push({
        node: result.node,
        score,
        scores: { ...result.scores, ppr: pprNorm, hybrid: score },
      });
    }
    for (const [id, raw] of pprScores) {
      if (byId.has(id)) continue;
      const pprNorm = raw / maxPpr;
      if (pprNorm >= DEFAULT_PPR_MIN_INJECT_SCORE) {
        unseen.push({ id, pprNorm });
      }
    }

    // Inject the walk's top unseen neighbours (bounded): these are the
    // multi-hop recall wins — nodes connected to seeds that neither
    // retrieval leg surfaced. Visibility follows the same guards as the
    // experimental expansion leg: same namespace as a seed, same
    // historical/current visibility (an injected stale fact must never
    // appear when defaults hide history). The remaining structured
    // filters are enforced by `passesStructuredFilter` below:
    // traversal crosses the pool/type/tag/metadata/importance/trust/
    // temporal boundaries that the SQL legs filter at scan time.
    const seedNamespaces = new Set(seeds.map((s) => s.node.namespace));
    const seedHistorical = new Set(seeds.map((s) => s.node.validTo !== null));
    const now = Date.now();
    unseen.sort((a, b) => b.pprNorm - a.pprNorm || (a.id < b.id ? -1 : 1));
    const injected: ScoredMemory[] = [];
    for (const { id, pprNorm } of unseen.slice(0, DEFAULT_PPR_MAX_INJECTED)) {
      const node = this.storage.peekNode
        ? await this.storage.peekNode(id)
        : await this.storage.getNode(id);
      if (!node) continue;
      if (!seedNamespaces.has(node.namespace)) continue;
      if (!seedHistorical.has(node.validTo !== null)) continue;
      if (!this.passesStructuredFilter(node, filter, now)) continue;
      const score = alpha * pprNorm;
      injected.push({
        node,
        score,
        scores: { ppr: pprNorm, hybrid: score },
      });
    }

    return [...rescored, ...injected].sort(compareScoredMemories);
  }

  /**
   * In-memory mirror of the SQLite `queryNodes` structured-filter
   * semantics, applied to fidelity recall and graph neighbours. The SQL legs filter
   * type, pool, tags, metadata, importance/trust bounds, and temporal
   * windows at scan time; graph traversal bypasses all of that, so an
   * injected node must satisfy the same constraints or the expansion
   * would leak across filter boundaries (e.g. a procedure-only search
   * surfacing an event-pool neighbour).
   *
   * Namespace scoping is enforced separately by the seed-namespace
   * guard (stricter: the injected node must share a seed's namespace,
   * and seeds already passed the query's namespace/scope filter). The
   * query text itself is intentionally not re-applied — injected nodes
   * are recall wins the keyword/semantic legs missed.
   */
  private passesStructuredFilter(
    node: MemoryNode,
    filter: SearchFilter,
    now: number,
  ): boolean {
    // Provenance-trust: quarantined neighbours must not ride into recall
    // along a PPR walk — same visibility rule as the SQL legs.
    if (!quarantineVisible(node.quarantined, filter)) return false;
    if (
      filter.provenance !== undefined &&
      node.provenance !== filter.provenance
    ) {
      return false;
    }
    if (filter.type !== undefined && node.type !== filter.type) return false;
    if (
      filter.minImportance !== undefined &&
      node.importance < filter.minImportance
    ) {
      return false;
    }
    if (
      filter.maxImportance !== undefined &&
      node.importance > filter.maxImportance
    ) {
      return false;
    }
    if (filter.source !== undefined && node.source !== filter.source) {
      return false;
    }
    if (
      filter.minTrustScore !== undefined &&
      node.trustScore < filter.minTrustScore
    ) {
      return false;
    }
    if (filter.tags !== undefined && filter.tags.length > 0) {
      // AND logic like the SQL leg. Exact membership is the safe
      // direction: the SQL `LIKE '%"tag"%'` is looser (substring), so
      // anything this rejects, the fused legs could also have rejected.
      const nodeTags = new Set(node.tags ?? []);
      for (const tag of filter.tags) {
        if (!nodeTags.has(tag)) return false;
      }
    }
    if (filter.metadata !== undefined) {
      for (const [key, value] of Object.entries(filter.metadata)) {
        if (!/^[A-Za-z0-9_-]+$/.test(key)) continue;
        // SQL `json_extract(metadata, '$.key') = NULL` never matches.
        if (value === null || value === undefined) return false;
        const actual: unknown = node.metadata?.[key];
        if (actual === undefined) return false;
        const matches =
          typeof value === "object" || typeof actual === "object"
            ? JSON.stringify(actual) === JSON.stringify(value)
            : actual === value;
        if (!matches) return false;
      }
    }
    if (filter.pool !== undefined) {
      const pools = Array.isArray(filter.pool) ? filter.pool : [filter.pool];
      // Pre-pool memories read as "event" (matches the SQL migration).
      if (pools.length > 0 && !pools.includes(node.pool ?? "event")) {
        return false;
      }
    }
    return visibleAt(node, filter, now);
  }

  /**
   * Neighbour lookup for the PPR walk, over two link types:
   *
   * (a) Graph edges — from the in-memory `GraphEngine` adjacency (both
   *     endpoints, i.e. undirected traversal). Cheapest source: no
   *     storage I/O, O(1) per node.
   * (b) Shared-entity links — nodes in the fused candidate set sharing a
   *     tag or `metadata.entities` entry (exact match, lowercased),
   *     built in-memory over the candidate set. There is no
   *     entity→memories inverted table on this branch, so this is the
   *     zero-I/O analogue; nodes discovered via edges at hop 2+ do not
   *     contribute entity links (their tags are never fetched, keeping
   *     the hot path bounded) but remain reachable/expandable via edges.
   *
   * The returned list is sorted for deterministic iteration; fan-out
   * capping happens inside {@link personalizedPageRank}.
   */
  private buildPprNeighbors(fused: ScoredMemory[]): (id: string) => string[] {
    const byId = new Map<string, MemoryNode>();
    const entityToIds = new Map<string, Set<string>>();
    const indexEntities = (node: MemoryNode): void => {
      const entities = new Set<string>();
      for (const tag of node.tags ?? [])
        entities.add(String(tag).toLowerCase());
      const metaEntities = node.metadata?.entities;
      if (Array.isArray(metaEntities)) {
        for (const entity of metaEntities) {
          entities.add(String(entity).toLowerCase());
        }
      }
      for (const entity of entities) {
        let ids = entityToIds.get(entity);
        if (!ids) {
          ids = new Set<string>();
          entityToIds.set(entity, ids);
        }
        ids.add(node.id);
      }
    };
    for (const result of fused) {
      byId.set(result.node.id, result.node);
      indexEntities(result.node);
    }

    return (id: string): string[] => {
      const neighbours = new Set<string>();
      for (const edge of this.graph.getEdgesForNode(id)) {
        neighbours.add(edge.sourceId === id ? edge.targetId : edge.sourceId);
      }
      const node = byId.get(id);
      if (node) {
        const entities = new Set<string>();
        for (const tag of node.tags ?? []) {
          entities.add(String(tag).toLowerCase());
        }
        const metaEntities = node.metadata?.entities;
        if (Array.isArray(metaEntities)) {
          for (const entity of metaEntities) {
            entities.add(String(entity).toLowerCase());
          }
        }
        for (const entity of entities) {
          for (const other of entityToIds.get(entity) ?? []) {
            if (other !== id) neighbours.add(other);
          }
        }
      }
      neighbours.delete(id);
      return [...neighbours].sort();
    };
  }

  /**
   * Near-duplicate suppression (opt-in via `filter.semanticDedup`). A
   * result whose stored embedding is a near-verbatim duplicate (cosine >=
   * `experimental.searchDedupThreshold`, default 0.95) of an
   * already-selected result is dropped and the next candidate takes its
   * slot — multi-evidence questions otherwise lose top-K slots to
   * restated facts. Similarity comes from the storage vector cache, so
   * the pass costs a few dot products, not a new embedding call.
   */
  private async applySearchDedup(
    results: ScoredMemory[],
    filter: SearchFilter,
  ): Promise<ScoredMemory[]> {
    if (!filter.semanticDedup || results.length <= 1) return results;
    if (!this.storage.getAllEmbeddings) return results;
    const threshold = this.experimental.searchDedupThreshold ?? 0.95;

    // One bulk fetch; the storage-level vector cache makes repeat calls
    // nearly free.
    const byId = new Map<string, EmbeddingVector>();
    for (const record of await this.storage.getAllEmbeddings()) {
      byId.set(record.nodeId, record.vector);
    }

    const kept: ScoredMemory[] = [];
    for (const result of results) {
      const vector = byId.get(result.node.id);
      if (!vector) {
        kept.push(result);
        continue;
      }
      let duplicate = false;
      for (const chosen of kept) {
        const chosenVector = byId.get(chosen.node.id);
        if (!chosenVector) continue;
        if (cosineSimilarity(vector, chosenVector) >= threshold) {
          duplicate = true;
          break;
        }
      }
      if (!duplicate) kept.push(result);
    }
    return kept;
  }

  /**
   * Session-neighbour expansion. Memories recorded from the same
   * conversation (`metadata.sessionId` / `metadata.instanceId`) are
   * pulled in around their seed at a decaying fraction of the seed
   * score. Multi-hop answers typically span many turns of one session,
   * so recovering the turns ADJACENT to a relevant one raises
   * all-evidence recall without another embedding pass.
   *
   * Adjacency is chronological (`createdAt`), not "newest first". That
   * distinction is the whole point: a conversation's answer usually sits
   * immediately after the turn the query matched. Selecting siblings in
   * storage order (the previous behaviour) injected the newest turns of
   * the session and could drop the one-turn-away answer out of the
   * top-k, which made expansion a pure-noise tax on long sessions. Each
   * seed now contributes only its nearest neighbours (±1 then ±2), so
   * the injected set is small, contiguous, and directly adjacent to
   * evidence the ranker already trusted.
   *
   * ON by default (`experimental.sessionExpansion`, default true). An
   * explicit `filter.sessionExpansion === false` disables it per query.
   */
  private async applySessionExpansion(
    fused: ScoredMemory[],
    filter: SearchFilter,
  ): Promise<ScoredMemory[]> {
    const enabled =
      filter.sessionExpansion ??
      this.config.experimental?.sessionExpansion ??
      true;
    if (!enabled || fused.length === 0) return fused;

    const maxSeeds = 5;
    /** How many session memories we inspect when locating a seed. */
    const sessionScanLimit = 200;
    /** Turns injected on each side of a seed. */
    const neighbourRadius = 2;
    const maxInjected = 6;
    /** score = seed.score * decay[distance]. */
    const decay = [1, 0.9, 0.75];

    const present = new Set(fused.map((r) => r.node.id));
    const injected: ScoredMemory[] = [];

    for (const seed of fused.slice(0, maxSeeds)) {
      if (injected.length >= maxInjected) break;
      const sessionId =
        (seed.node.metadata.sessionId as string | undefined) ??
        (seed.node.metadata.instanceId as string | undefined);
      if (!sessionId) continue;
      const sessionKey = seed.node.metadata.sessionId
        ? "sessionId"
        : "instanceId";
      // Namespace + historical flag are part of the identity: two scopes
      // can reuse the same session id, and the two modes return different
      // windows.
      const cacheKey = [
        filter.namespace ?? "",
        filter.includeHistorical === true ? "1" : "0",
        sessionKey,
        String(sessionId),
      ].join("\u0000");

      let siblings = this.sessionSiblingCache.get(cacheKey);
      if (!siblings) {
        const fetched = await this.storage.queryNodes({
          metadata: { [sessionKey]: sessionId },
          limit: sessionScanLimit,
          sortBy: "createdAt",
          sortOrder: "desc",
          namespace: filter.namespace,
          includeHistorical: filter.includeHistorical,
        });
        // Chronological order, so index ± 1 really is the adjacent turn.
        // `createdAt` ties (bulk imports) fall back to the storage order,
        // which is the best available signal and keeps the result stable.
        siblings = fetched
          .map((s) => s.node)
          .sort((a, b) => a.createdAt - b.createdAt);
        // Bounded LRU: Map keeps insertion order, so the first key is the
        // oldest. A write clears the whole cache (see
        // `invalidateSearchCache`), so entries are never stale.
        if (
          this.sessionSiblingCache.size >= this.sessionSiblingCacheMaxEntries
        ) {
          const oldest = this.sessionSiblingCache.keys().next().value;
          if (oldest !== undefined) this.sessionSiblingCache.delete(oldest);
        }
        this.sessionSiblingCache.set(cacheKey, siblings);
      }

      const seedIndex = siblings.findIndex((n) => n.id === seed.node.id);
      // Seed not in the scanned window (very long session): injecting
      // arbitrary siblings would be noise, so leave this seed alone.
      if (seedIndex < 0) continue;

      // Nearest first: previous turn, next turn, then the ±2 ring.
      for (let distance = 1; distance <= neighbourRadius; distance++) {
        for (const index of [seedIndex - distance, seedIndex + distance]) {
          if (injected.length >= maxInjected) break;
          const neighbour = siblings[index];
          if (!neighbour) continue;
          if (neighbour.id === seed.node.id || present.has(neighbour.id)) {
            continue;
          }
          present.add(neighbour.id);
          const score = seed.score * (decay[distance] ?? decay[1]!);
          injected.push({
            node: neighbour,
            score,
            scores: { session: score },
          });
        }
      }
    }

    if (injected.length === 0) return fused;
    return [...fused, ...injected].sort((a, b) => b.score - a.score);
  }

  /**
   * Resolve second-hop entity-bridge expansion options (`SearchFilter.multiHop`
   * / `MemOSConfig.retrieval.multiHop`), or `null` when disabled.
   *
   * Off by default: only runs when explicitly enabled via
   * `filter.multiHop` (`true` or `{ enabled: true, ... }`) or
   * `config.retrieval.multiHop.enabled === true`.
   */
  private resolveMultiHopOptions(filter: SearchFilter): MultiHopOptions | null {
    const cfg = this.config.retrieval?.multiHop;
    const perQuery = filter.multiHop;
    if (perQuery === false) return null;
    if (typeof perQuery === "object" && perQuery !== null) {
      if (perQuery.enabled === false) return null;
      return {
        ...cfg,
        ...perQuery,
        enabled: true,
      };
    }
    if (perQuery === true) {
      return {
        ...cfg,
        enabled: true,
      };
    }
    if (cfg?.enabled === true) {
      return {
        ...cfg,
        enabled: true,
      };
    }
    return null;
  }

  /**
   * Second-hop entity-bridge expansion (`src/multi-hop.ts`).
   *
   * Extracts bridging entities from the top first-hop seeds, resolves
   * candidate second-hop memories via the namespace subject index and
   * entity inverted index, and promotes verified two-hop evidence into
   * weak tail slots (`minSlot .. limit - 1`) without displacing stronger
   * first-hop hits or exceeding `limit`.
   *
   * Short-circuits in < 0.01ms on dialogue/chat-turn corpora (where
   * `subjectIndex.byCleanSubject.size === 0`), so conversational
   * benchmarks such as LongMemEval are returned 100% untouched.
   */
  private async applyMultiHopExpansion(
    firstHopPool: ScoredMemory[],
    limit: number,
    filter: SearchFilter,
  ): Promise<ScoredMemory[]> {
    const head = firstHopPool.slice(0, limit);
    if (!filter.query || head.length < 4 || limit < 4) return head;
    const opts = this.resolveMultiHopOptions(filter);
    if (!opts) return head;

    const seedNamespaces = new Set(head.map((r) => r.node.namespace));
    const nsKey = [...seedNamespaces].sort().join("\u0000");

    let subjectIndex = this.subjectIndexCache.get(nsKey);
    if (!subjectIndex) {
      const scopedNodes = this.graph
        .getAllNodes()
        .filter((n) => seedNamespaces.has(n.namespace));
      subjectIndex = buildNamespaceSubjectIndex(scopedNodes);
      if (this.subjectIndexCache.size >= 16) {
        const oldest = this.subjectIndexCache.keys().next().value;
        if (oldest !== undefined) this.subjectIndexCache.delete(oldest);
      }
      this.subjectIndexCache.set(nsKey, subjectIndex);
    }

    // Fast path for non-encyclopedic / conversational corpora (e.g. LongMemEval).
    if (subjectIndex.byCleanSubject.size === 0) {
      return head;
    }

    const maxEntities = Math.max(0, Math.floor(opts.maxEntities ?? 10));
    const maxSeeds = Math.max(1, Math.floor(opts.maxSeeds ?? 5));
    if (maxEntities <= 0) return head;

    let entityMatches: MemoryNode[] = [];
    if (this.storage.searchByEntities) {
      const allBridgeEnts = new Set<string>(
        extractBridgeEntities(filter.query, "", { maxEntities }),
      );
      for (const seed of head.slice(0, Math.min(maxSeeds, head.length))) {
        for (const e of extractBridgeEntities(seed.node, filter.query, {
          maxEntities,
        })) {
          allBridgeEnts.add(e);
        }
      }
      if (allBridgeEnts.size > 0) {
        try {
          const rows = await this.storage.searchByEntities(
            [...allBridgeEnts].slice(0, maxEntities * 2),
            25,
          );
          for (const row of rows) {
            const node = this.graph.getNode(row.nodeId);
            if (node) entityMatches.push(node);
          }
        } catch {
          entityMatches = [];
        }
      }
    }

    const seedHistorical = new Set(head.map((s) => s.node.validTo !== null));
    const now = Date.now();
    const nodePassesFilter = (node: MemoryNode): boolean =>
      seedNamespaces.has(node.namespace) &&
      seedHistorical.has(node.validTo !== null) &&
      this.passesStructuredFilter(node, filter, now);

    const expanded = expandMultiHop(firstHopPool, {
      query: filter.query,
      limit,
      subjectIndex,
      entityMatches,
      nodePassesFilter,
      options: opts,
    });

    return expanded.results;
  }

  /**
   * Start the background TTL sweep timer.
   */
  private startSweep(): void {
    const intervalSec = this.config.sweepInterval;
    if (intervalSec <= 0) return;

    this.sweepTimer = setInterval(async () => {
      try {
        const count = await this.storage.sweepExpired();
        if (count > 0) {
          // Remove expired nodes from in-memory graph
          const allNodes = this.graph.getAllNodes();
          const now = Math.floor(Date.now() / 1000);
          for (const n of allNodes) {
            if (n.expiresAt !== null && n.expiresAt <= now) {
              this.graph.removeNode(n.id);
              this.emit("ttl:expired", n);
            }
          }
        }
      } catch {
        // Sweep errors are non-fatal
      }
    }, intervalSec * 1000);

    // Unref so the timer doesn't prevent process exit
    if (
      this.sweepTimer &&
      typeof this.sweepTimer === "object" &&
      "unref" in this.sweepTimer
    ) {
      (this.sweepTimer as NodeJS.Timeout).unref();
    }
  }

  /** Session counters, not a statement about retrieval accuracy. */
  indexMaintenanceStatus() {
    return {
      enabled: this.indexTimer !== null,
      running: this.indexPass !== null,
      runs: this.indexRuns,
      errors: this.indexErrors,
    };
  }

  private startIndexMaintenance(): void {
    const seconds = this.config.indexMaintenanceInterval ?? 0;
    const pass = this.storage.maintainIndexes?.bind(this.storage);
    if (!pass || !Number.isFinite(seconds) || seconds <= 0 || this.indexTimer)
      return;
    const delay = Math.min(2_147_483_647, Math.max(seconds, 60) * 1000);
    this.indexTimer = setInterval(() => {
      if (this.indexPass) return;
      this.indexPass = Promise.resolve()
        .then(pass)
        .then((ran) => {
          if (ran) this.indexRuns++;
        })
        .catch(() => {
          this.indexErrors++;
        })
        .finally(() => {
          this.indexPass = null;
        });
    }, delay);
    this.indexTimer.unref?.();
  }

  /**
   * Stop the background TTL sweep timer.
   */
  private stopSweep(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
  }

  /**
   * Convert a memory node to markdown with YAML frontmatter.
   */
  private nodeToMarkdown(
    node: MemoryNode,
    format: "markdown" | "obsidian",
  ): string {
    const lines: string[] = [];
    lines.push("---");
    // JSON-quoted scalars are valid YAML and survive quotes, commas and
    // backslashes inside values; parseMarkdownFile reads them back exactly.
    lines.push(`id: ${JSON.stringify(node.id)}`);
    lines.push(`type: ${JSON.stringify(node.type)}`);
    lines.push(`tags: [${node.tags.map((t) => JSON.stringify(t)).join(", ")}]`);
    lines.push(`created_at: "${new Date(node.createdAt).toISOString()}"`);
    if (node.expiresAt) {
      lines.push(
        `expires_at: "${new Date(node.expiresAt * 1000).toISOString()}"`,
      );
    }
    lines.push("---");
    lines.push("");

    if (format === "obsidian") {
      // Convert linked memories to wikilinks
      const neighbours = this.graph.getNeighbours(node.id);
      let content = node.content;
      for (const n of neighbours) {
        const title = n.content.slice(0, 50).replace(/[[\]]/g, "");
        content = content.replace(
          new RegExp(this.escapeRegex(n.content.slice(0, 30)), "gi"),
          `[[${title}]]`,
        );
      }
      lines.push(content);
    } else {
      lines.push(node.content);
    }

    return lines.join("\n");
  }

  private escapeDot(str: string): string {
    return str
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"')
      .replace(/\n/g, "\\n");
  }

  private escapeRegex(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
}

function normalizeLessonText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

// Re-export for convenience
export type {
  MemoryNode,
  MemoryEdge,
  SearchFilter,
  ScoredMemory,
  GraphSnapshot,
  MemOSConfig,
  ExportOptions,
  ExportResult,
  ExperimentalConfig,
} from "./types.js";
export { GraphEngine, textSimilarity } from "./graph.js";
export { SQLiteStorage } from "./storage/sqlite.js";
